'use client';
// Recruiter's job list + create-job form.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import Header from '@/components/Header';
import { api } from '@/lib/api';

type JobRow = { id: string; title: string; created_at: string; assessment_status: string | null };

export default function JobsPage() {
  const [jobs, setJobs] = useState<JobRow[]>([]);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');

  const load = () => api<JobRow[]>('/jobs').then(setJobs).catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api('/jobs', { method: 'POST', body: { title, description } });
      setTitle('');
      setDescription('');
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <>
      <Header />
      <h1>Your jobs</h1>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="card overflow">
        {jobs.length === 0 ? (
          <p className="muted">No jobs yet.</p>
        ) : (
          <table>
            <thead>
              <tr><th>Title</th><th>Assessment</th><th>Created</th></tr>
            </thead>
            <tbody>
              {jobs.map((j) => (
                <tr key={j.id}>
                  <td><Link href={`/jobs/${j.id}`}>{j.title}</Link></td>
                  <td>
                    <span className={`badge ${j.assessment_status === 'approved' ? 'ok' : ''}`}>
                      {j.assessment_status ?? 'none'}
                    </span>
                  </td>
                  <td className="muted">{new Date(j.created_at).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <form className="card" onSubmit={create}>
        <h2 style={{ marginTop: 0 }}>New job</h2>
        <label htmlFor="title">Title</label>
        <input id="title" required value={title} onChange={(e) => setTitle(e.target.value)} />
        <label htmlFor="desc">Description (min 10 characters)</label>
        <textarea id="desc" required value={description} onChange={(e) => setDescription(e.target.value)} />
        <button type="submit">Create job</button>
      </form>
    </>
  );
}
