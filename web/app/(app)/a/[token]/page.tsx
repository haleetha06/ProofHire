// Server wrapper: dynamic route params are only known at request time, so the client view
// (which calls useParams) must sit inside a Suspense boundary (Next.js cacheComponents rule).
import { Suspense } from 'react';
import CandidateView from './CandidateView';

export default function Page() {
  return (
    <Suspense fallback={<p className="muted">Loading…</p>}>
      <CandidateView />
    </Suspense>
  );
}
