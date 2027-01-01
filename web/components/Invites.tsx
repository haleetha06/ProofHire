'use client';
// Invite candidates (link shown once) and see their progress.
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

type InviteRow = {
  id: string;
  name: string;
  email: string;
  started_at: string | null;
  submitted_at: string | null;
  final_status: string | null;
  auto_submitted: boolean;
  expired: boolean;
};

function status(i: InviteRow) {
  if (i.submitted_at) return i.auto_submitted ? 'auto-submitted (time ran out)' : 'submitted';
  if (i.expired) return 'expired, no answer';
  if (i.started_at) return 'started';
  return 'invited';
}

export default function Invites({ jobId }: { jobId: string }) {
  const [rows, setRows] = useState<InviteRow[]>([]);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [link, setLink] = useState('');
  const [error, setError] = useState('');

  const load = () => api<InviteRow[]>(`/jobs/${jobId}/invites`).then(setRows).catch((e) => setError(e.message));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId]);

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLink('');
    try {
      const res = await api<{ link: string }>(`/jobs/${jobId}/invites`, { method: 'POST', body: { name, email } });
      setLink(res.link);
      setName('');
      setEmail('');
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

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
        <button type="submit">Create invite link</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {link && (
        <div className="notice" style={{ marginTop: 12 }}>
          <strong>Copy this link now. It is shown only once.</strong>
          <div className="row">
            <input readOnly value={link} onFocus={(e) => e.target.select()} aria-label="Invite link" />
            <button type="button" style={{ flex: 0 }} onClick={() => navigator.clipboard?.writeText(link)}>Copy</button>
          </div>
          <p className="muted">ProofHire doesn&apos;t send emails yet. Send this link to the candidate yourself.</p>
        </div>
      )}
      {rows.length > 0 && (
        <div className="overflow">
          <table style={{ marginTop: 12 }}>
            <thead><tr><th>Candidate</th><th>Progress</th><th>Decision</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.name}<div className="muted">{r.email}</div></td>
                  <td><span className={`badge ${r.submitted_at ? 'ok' : ''}`}>{status(r)}</span></td>
                  <td>{r.final_status ?? <span className="muted">pending</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
