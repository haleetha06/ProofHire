'use client';
// Job detail: assessment (generate / edit / approve), invites, and link to results.
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import JobNotFound from '@/components/JobNotFound';
import Header from '@/components/Header';
import AssessmentEditor, { Assessment } from '@/components/AssessmentEditor';
import Invites from '@/components/Invites';
import { api } from '@/lib/api';

type Job = { id: string; title: string; description: string };

export default function JobPage() {
  const { id } = useParams<{ id: string }>();
  const [job, setJob] = useState<Job | null>(null);
  const [assessment, setAssessment] = useState<Assessment | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<Job>(`/jobs/${id}`).then(setJob).catch((e) => setError(e.message));
  }, [id]);

  if (error === 'Not found') return (<><Header /><JobNotFound /></>);
  if (error) return (<><Header /><p className="error" role="alert">{error}</p></>);
  if (!job) return (<><Header /><p className="muted">Loading…</p></>);

  return (
    <>
      <Header />
      <h1>{job.title}</h1>
      <p className="muted" style={{ whiteSpace: 'pre-wrap' }}>{job.description}</p>
      <p><Link href={`/jobs/${id}/results`}>View results →</Link></p>

      <h2>Assessment</h2>
      <AssessmentEditor jobId={id} onChange={setAssessment} />

      <h2>Candidates</h2>
      {assessment?.status === 'approved' ? (
        <Invites jobId={id} />
      ) : (
        <p className="muted">Approve the assessment to start inviting candidates.</p>
      )}
    </>
  );
}
