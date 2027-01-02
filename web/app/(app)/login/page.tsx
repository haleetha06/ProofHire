'use client';
// Recruiter login / register.
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { switchLoginMode, type LoginMode } from '@/lib/loginMode';

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<LoginMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await api(`/auth/${mode}`, {
        method: 'POST',
        body: { email, password },
        auth: false,
      });
      router.push('/jobs');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ maxWidth: 420, margin: '60px auto' }}>
      <h1>ProofHire</h1>
      <p className="muted">Hire on evidence: AI-assisted work samples, human decisions.</p>
      <form className="card" onSubmit={submit}>
        <h2 style={{ marginTop: 0 }}>{mode === 'login' ? 'Recruiter login' : 'Create recruiter account'}</h2>
        <label htmlFor="email">Email</label>
        <input id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <label htmlFor="password">Password (min 8 characters)</label>
        <input id="password" type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} />
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" disabled={busy}>{mode === 'login' ? 'Log in' : 'Register'}</button>
        <button type="button" className="secondary" onClick={() => {
          const next = switchLoginMode(mode);
          setMode(next.mode);
          setError(next.error);
        }}>
          {mode === 'login' ? 'Need an account?' : 'Have an account?'}
        </button>
      </form>
    </div>
  );
}
