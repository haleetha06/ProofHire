'use client';
// Invite candidates (link shown once) and see their progress.
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { copyText, COPY_MESSAGE, type CopyOutcome } from '@/lib/copyText';
import { canRestore, restoreNote, revokeWarning } from '@/lib/invites';

type InviteRow = {
  id: string;
  name: string;
  email: string;
  started_at: string | null;
  deadline: string | null;
  submitted_at: string | null;
  final_status: string | null;
  auto_submitted: boolean;
  expired: boolean;
  link_expired: boolean;
  expires_at: string | null;
  revoked_at: string | null;
  email_status: 'sent' | 'logged' | 'failed' | null;
  emailed_at: string | null;
};

type EmailOutcome = { status: 'sent' | 'logged' | 'failed' | 'not_configured' | 'skipped'; error?: string };
type LinkResponse = { link: string; expires_at: string; email: EmailOutcome; note: string };

const EMAIL_NOTE: Record<EmailOutcome['status'], string> = {
  sent: 'Emailed to the candidate. You can also copy the link below.',
  logged: 'Email is not set up (no RESEND_API_KEY): it was printed in the API console. Send the link yourself.',
  failed: "The email couldn't be sent. Copy the link and send it yourself.",
  not_configured: 'Email is not set up for this server. Send this link to the candidate yourself.',
  skipped: 'Not emailed. Send this link to the candidate yourself.',
};

function status(i: InviteRow) {
  if (i.submitted_at) return i.auto_submitted ? 'auto-submitted (time ran out)' : 'submitted';
  if (i.revoked_at) return 'revoked';
  if (i.link_expired) return 'link expired (never opened)';
  if (i.expired) return 'expired, no answer';
  if (i.started_at) return 'started';
  return 'invited';
}

const fmtDate = (d: string) => new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

export default function Invites({ jobId }: { jobId: string }) {
  const [rows, setRows] = useState<InviteRow[]>([]);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [sendEmail, setSendEmail] = useState(true);
  const [issued, setIssued] = useState<(LinkResponse & { who: string }) | null>(null);
  const [error, setError] = useState('');
  const [copyState, setCopyState] = useState<CopyOutcome | null>(null);
  const linkInput = useRef<HTMLInputElement>(null);

  async function copyLink() {
    if (!issued) return;
    const outcome = await copyText(issued.link);
    setCopyState(outcome);
    if (outcome === 'failed') linkInput.current?.select(); // ready for Ctrl+C
  }

  const load = () => api<InviteRow[]>(`/jobs/${jobId}/invites`).then(setRows).catch((e) => setError(e.message));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId]);

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setIssued(null);
    setCopyState(null);
    try {
      const res = await api<LinkResponse>(`/jobs/${jobId}/invites`, { method: 'POST', body: { name, email, send_email: sendEmail } });
      setIssued({ ...res, who: name });
      setCopyState(null);
      setName('');
      setEmail('');
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function revoke(r: InviteRow) {
    if (!confirm(revokeWarning(r))) return;
    setError('');
    try {
      await api(`/invites/${r.id}/revoke`, { method: 'POST' });
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function restore(r: InviteRow) {
    if (!confirm(restoreNote(r))) return;
    setError('');
    try {
      await api(`/invites/${r.id}/restore`, { method: 'POST' });
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function resend(r: InviteRow) {
    if (!confirm(`Send ${r.name} a new link? Their current link will stop working.`)) return;
    setError('');
    try {
      const res = await api<LinkResponse>(`/invites/${r.id}/resend`, { method: 'POST', body: { send_email: sendEmail } });
      setIssued({ ...res, who: r.name });
      setCopyState(null);
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const canChange = (r: InviteRow) => !r.submitted_at;
  const canResend = (r: InviteRow) => !r.submitted_at && !r.started_at;

  return (
    <div className="card">
      <form onSubmit={invite}>
        <div className="row">
          <div>
            <label htmlFor="cname">Candidate name</label>
            <input id="cname" required value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <label htmlFor="cemail">Candidate email</label>
            <input id="cemail" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
        </div>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 400 }}>
          <input type="checkbox" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} style={{ width: 'auto' }} />
          Email the link to the candidate
        </label>
        <button type="submit">Create invite link</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {issued && (
        <div className="notice" style={{ marginTop: 12 }} role="status">
          <strong>Link for {issued.who}. Copy it now: it is shown only once.</strong>
          <div className="row">
            <input ref={linkInput} readOnly value={issued.link} onFocus={(e) => e.target.select()} aria-label="Invite link" />
            <button type="button" style={{ flex: 0 }} onClick={copyLink}>Copy</button>
          </div>
          <p role="status" aria-live="polite" className={copyState === 'failed' ? 'error' : 'muted'}>{copyState ? COPY_MESSAGE[copyState] : ''}</p>
          <p className="muted">
            {EMAIL_NOTE[issued.email.status]} Works until {fmtDate(issued.expires_at)} if not opened.
          </p>
        </div>
      )}
      {rows.length > 0 && (
        <div className="overflow">
          <table style={{ marginTop: 12 }}>
            <thead><tr><th>Candidate</th><th>Progress</th><th>Decision</th><th>Link</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.name}<div className="muted">{r.email}</div></td>
                  <td><span className={`badge ${r.submitted_at ? 'ok' : ''}`}>{status(r)}</span></td>
                  <td>{r.final_status ?? <span className="muted">pending</span>}</td>
                  <td>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {r.email_status === 'sent' && r.emailed_at ? `emailed ${fmtDate(r.emailed_at)}` : r.email_status === 'failed' ? 'email failed' : 'not emailed'}
                      {r.expires_at && !r.started_at && !r.revoked_at ? ` · expires ${fmtDate(r.expires_at)}` : ''}
                    </div>
                    {canResend(r) && (
                      <button type="button" className="secondary" onClick={() => resend(r)}>New link</button>
                    )}
                    {canChange(r) && !r.revoked_at && (
                      <button type="button" className="secondary" onClick={() => revoke(r)}>Revoke</button>
                    )}
                    {canRestore(r) && (
                      <button type="button" className="secondary" onClick={() => restore(r)}>
                        {r.started_at ? 'Restore session' : 'Restore'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
