// Every API response is marked Cache-Control: no-store. Without it, Firefox in offline mode answered the candidate
// page's status check from its cache (an old "not started" copy) and the page jumped back to the Start screen.
// These responses are per-person and change by the second, so nothing here should ever be cached.
import { app, request, resetDb, newRecruiter, createInvite, closeDb } from './helpers';

beforeEach(resetDb);
afterAll(closeDb);

const noStore = (res: { headers: Record<string, string> }) => expect(res.headers['cache-control']).toBe('no-store');

describe('Cache-Control: no-store', () => {
  it('is set on public, recruiter, error and not-found responses', async () => {
    const a = await newRecruiter();
    const { token } = await createInvite(a.auth);
    noStore(await request(app).get('/health'));
    noStore(await request(app).get(`/public/a/${token}`));
    noStore(await request(app).get('/jobs').set('Authorization', a.auth));
    noStore(await request(app).get('/jobs')); // 401
    noStore(await request(app).get('/nothing-here')); // 404
    noStore(await request(app).post('/auth/login').send({})); // 400
  });
});
