import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clientIpFrom, upstreamHeaders, CLIENT_IP_HEADER, PROXY_KEY_HEADER } from './clientIp.ts';

test('takes the entry added by the trusted proxy, not what the browser wrote', () => {
  // A browser sent "X-Forwarded-For: 1.2.3.4"; the platform edge appended the real address.
  assert.equal(clientIpFrom('1.2.3.4, 198.51.100.7', 1), '198.51.100.7');
  assert.equal(clientIpFrom('198.51.100.7', 1), '198.51.100.7');
  assert.equal(clientIpFrom('1.2.3.4, 198.51.100.7, 10.0.0.2', 2), '198.51.100.7');
  assert.equal(clientIpFrom('2001:db8::1', 1), '2001:db8::1');
});

test('refuses to guess: no trusted proxy, too few entries, or garbage', () => {
  assert.equal(clientIpFrom('198.51.100.7', 0), null); // nothing in front: any entry could be the browser's
  assert.equal(clientIpFrom('198.51.100.7', NaN), null);
  assert.equal(clientIpFrom(null, 1), null);
  assert.equal(clientIpFrom('198.51.100.7', 2), null);
  assert.equal(clientIpFrom('1.2.3.4, not-an-ip', 1), null);
  assert.equal(clientIpFrom(' , ', 1), null);
});

test('upstream headers: browser copies are dropped, the vouched address is added only with a secret', () => {
  const incoming = new Headers({
    'x-forwarded-for': '6.6.6.6, 198.51.100.7',
    [CLIENT_IP_HEADER]: '6.6.6.6',
    [PROXY_KEY_HEADER]: 'guess',
    cookie: 'ph_session=abc',
  });
  const out = upstreamHeaders(incoming, { secret: 's'.repeat(40), hops: '1' });
  assert.equal(out.get(CLIENT_IP_HEADER), '198.51.100.7');
  assert.equal(out.get(PROXY_KEY_HEADER), 's'.repeat(40));
  assert.equal(out.get('cookie'), 'ph_session=abc');

  const noSecret = upstreamHeaders(incoming, { hops: '1' });
  assert.equal(noSecret.get(CLIENT_IP_HEADER), null);
  assert.equal(noSecret.get(PROXY_KEY_HEADER), null);

  const noHops = upstreamHeaders(incoming, { secret: 's'.repeat(40) });
  assert.equal(noHops.get(CLIENT_IP_HEADER), null);
  assert.equal(noHops.get(PROXY_KEY_HEADER), null);
});

test('warns when only one of the secret and the hop count is set', async () => {
  const { proxyConfigWarning } = await import('./clientIp.ts');
  const secret = 's'.repeat(40);
  assert.equal(proxyConfigWarning({ secret, hops: '1' }), null);
  assert.equal(proxyConfigWarning({}), null); // neither: the API warns about the missing secret itself
  assert.match(proxyConfigWarning({ secret }), /TRUSTED_PROXY_HOPS is not set/);
  assert.match(proxyConfigWarning({ secret, hops: '0' }), /TRUSTED_PROXY_HOPS is invalid \("0"\)/);
  assert.match(proxyConfigWarning({ secret, hops: 'one' }), /invalid/);
  assert.match(proxyConfigWarning({ hops: '1' }), /PROXY_SHARED_SECRET is not set/);
  assert.match(proxyConfigWarning({ hops: '1' }), /10 sign-ups an hour/);
});

test('address check accepts real IPv4/IPv6 and rejects everything else (no node:net needed)', async () => {
  const { isIpAddress } = await import('./clientIp.ts');
  for (const ok of ['198.51.100.7', '0.0.0.0', '255.255.255.255', '2001:db8::1', '::1', '::ffff:192.0.2.1', 'fe80::1']) {
    assert.equal(isIpAddress(ok), true, ok);
  }
  for (const bad of ['256.1.1.1', '1.2.3', '01.2.3.4x', '1.2.3.4:80', '[::1]', 'example.com', '', ' ', '2001:db8::1::2', 'gggg::1', '1.2.3.4 ']) {
    assert.equal(isIpAddress(bad), false, JSON.stringify(bad));
  }
});
