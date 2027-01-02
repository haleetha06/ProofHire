'use client';
// Recruiter login / register.
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { readLoginForm, switchLoginMode, type LoginMode } from '@/lib/loginMode';

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<LoginMode>('login');
  // The fields are NOT React state: text typed before the page finished loading would be wiped on the next
  // render. The browser keeps the values and the form is read on submit (lib/loginMode.ts readLoginForm).
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const { email, password } = readLoginForm(new FormData(e.currentTarget));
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
        <input id="email" name="email" type="email" autoComplete="email" required />
        <label htmlFor="password">Password (min 8 characters)</label>
        <input id="password" name="password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required minLength={8} />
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
