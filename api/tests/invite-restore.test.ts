// Undoing a revoke: the original link and deadline come back, and it is audited (migration 009).
import { app, request, resetDb, pool, newRecruiter, createInvite, settle, closeDb } from './helpers';

beforeEach(resetDb);
afterAll(closeDb);

describe('#4 a revoked session can be restored, with its original deadline', () => {
  async function startedThenRevoked() {
    const { auth } = await newRecruiter();
    const inv = await createInvite(auth);
    await request(app).post(`/public/a/${inv.token}/start`).expect(200);
    await request(app).put(`/public/a/${inv.token}/draft`).send({ text: 'half an answer' }).expect(200);
    const before = (await pool.query('SELECT deadline, token_hash, expires_at FROM invites')).rows[0];
    await request(app).post(`/invites/${inv.inviteId}/revoke`).set('Authorization', auth).expect(200);
    return { auth, ...inv, before };
  }

  it('the resend refusal no longer claims the link keeps working after a revoke', async () => {
    const { auth, inviteId } = await startedThenRevoked();
    const res = await request(app).post(`/invites/${inviteId}/resend`).set('Authorization', auth);
    expect(res.status).toBe(409);
    expect(res.body.error).not.toMatch(/keeps working/);
    expect(res.body.error).toMatch(/Restore/);
  });

  it('restore brings back the original link; token, expiry and deadline are unchanged; the draft is kept', async () => {
    const { auth, inviteId, token, before } = await startedThenRevoked();
    expect((await request(app).get(`/public/a/${token}`)).body.state).toBe('revoked');

    const res = await request(app).post(`/invites/${inviteId}/restore`).set('Authorization', auth).expect(200);
    expect(res.body.revoked_at).toBeNull();
    const after = (await pool.query('SELECT deadline, token_hash, expires_at FROM invites')).rows[0];
    expect(after).toEqual(before);

    const view = await request(app).get(`/public/a/${token}`).expect(200);
    expect(view.body.state).toBe('in_progress');
    expect(view.body.draft_text).toBe('half an answer');
    await request(app).put(`/public/a/${token}/draft`).send({ text: 'the whole answer' }).expect(200);
    await request(app).post(`/public/a/${token}/submit`).send({ answer: 'the whole answer' }).expect(201);
    await settle();
  });

  it('is recorded in the audit log, with the unchanged deadline', async () => {
    const { auth, inviteId, jobId, before } = await startedThenRevoked();
    await request(app).post(`/invites/${inviteId}/restore`).set('Authorization', auth).expect(200);
    const audit = await request(app).get(`/jobs/${jobId}/audit?invite_id=${inviteId}`).set('Authorization', auth).expect(200);
    const ev = audit.body.find((e: { action: string }) => e.action === 'invite_restored');
    expect(ev).toBeTruthy();
    expect(new Date(ev.after_value.deadline).getTime()).toBe(new Date(before.deadline).getTime());
    expect(ev.before_value.revoked_at).toBeTruthy();
  });

  it('works for a revoked invite that was never opened, too', async () => {
    const { auth } = await newRecruiter();
    const inv = await createInvite(auth);
    await request(app).post(`/invites/${inv.inviteId}/revoke`).set('Authorization', auth).expect(200);
    await request(app).post(`/invites/${inv.inviteId}/restore`).set('Authorization', auth).expect(200);
    await request(app).post(`/public/a/${inv.token}/start`).expect(200);
  });

  it('refuses when there is nothing to restore, and for other recruiters', async () => {
    const { auth, inviteId } = await startedThenRevoked();
    const other = await newRecruiter();
    await request(app).post(`/invites/${inviteId}/restore`).set('Authorization', other.auth).expect(404);
    await request(app).post(`/invites/${inviteId}/restore`).set('Authorization', auth).expect(200);
    await request(app).post(`/invites/${inviteId}/restore`).set('Authorization', auth).expect(409); // not revoked now
  });
});
