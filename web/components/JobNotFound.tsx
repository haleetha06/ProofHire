// Shown when a job can't be loaded because it doesn't exist or belongs to another account (the API says
// "Not found" for both, on purpose, so nobody can probe which jobs exist). Always offers a way back.
import Link from 'next/link';

export default function JobNotFound() {
  return (
    <>
      <p className="error" role="alert">We couldn&apos;t find this job. It may have been removed, or it belongs to another account.</p>
      <p><Link href="/jobs">← Back to your jobs</Link></p>
    </>
  );
}
