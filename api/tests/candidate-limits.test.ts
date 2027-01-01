// Candidate route rate limits: keyed on the vouched client address (clientIp), submit never limited.
import express from 'express';
import { request, closeDb } from './helpers';
import { config } from '../src/config';

afterAll(closeDb);

describe('#3 candidate flood limits are per person behind the web proxy', () => {
  const { publicRateLimiters } = require('../src/routes/candidate');
  const { CLIENT_IP_HEADER, PROXY_KEY_HEADER } = require('../src/middleware/clientIp');
  const SECRET = 'q'.repeat(40);
  const original = config.proxySharedSecret;
  beforeEach(() => { (config as { proxySharedSecret: string }).proxySharedSecret = SECRET; });
  afterEach(() => { (config as { proxySharedSecret: string }).proxySharedSecret = original; });

  function limitedApp(perTokenPerMin: number, perIpPerMin: number) {
    const a = express();
    a.use(...publicRateLimiters({ perTokenPerMin, perIpPerMin }));
    a.get('/a/:token', (_req, res) => { res.sendStatus(200); });
    a.get('/other', (_req, res) => { res.sendStatus(200); });
    a.post('/a/:token/submit', (_req, res) => { res.sendStatus(201); });
    return a;
  }
  const token = (i: number) => `token-${String(i).padStart(30, '0')}`;
  const from = (r: any, ip: string, key = SECRET) => r.set(CLIENT_IP_HEADER, ip).set(PROXY_KEY_HEADER, key);

  it('the per-address flood guard counts each vouched address separately', async () => {
    const a = limitedApp(1000, 3);
    for (let i = 0; i < 3; i++) await from(request(a).get(`/a/${token(i)}`), '203.0.113.9').expect(200);
    await from(request(a).get(`/a/${token(9)}`), '203.0.113.9').expect(429);
    // Before: req.ip was the web server for everyone, so this other candidate was blocked too.
    await from(request(a).get(`/a/${token(10)}`), '198.51.100.4').expect(200);
  });

  it('requests without a token are keyed by the vouched address too', async () => {
    const a = limitedApp(2, 1000);
    for (let i = 0; i < 2; i++) await from(request(a).get('/other'), '203.0.113.9').expect(200);
    await from(request(a).get('/other'), '203.0.113.9').expect(429);
    await from(request(a).get('/other'), '198.51.100.4').expect(200);
  });

  it('a forwarded address without the secret is ignored', async () => {
    const a = limitedApp(1000, 3);
    for (let i = 0; i < 3; i++) await from(request(a).get(`/a/${token(i)}`), `10.0.0.${i}`, 'wrong-key').expect(200);
    await from(request(a).get(`/a/${token(9)}`), '10.0.0.99', 'wrong-key').expect(429);
  });

  it('submit stays unlimited, however the URL is spelled', async () => {
    const a = limitedApp(1, 1);
    for (const url of [`/a/${token(1)}/submit`, `/a/${token(1)}/SUBMIT`, `/a/${token(1)}/Submit/`, `/a/${token(1)}/SUBMIT`, `/a/${token(1)}/submit/`]) {
      await from(request(a).post(url), '203.0.113.9').expect(201);
    }
  });
});
