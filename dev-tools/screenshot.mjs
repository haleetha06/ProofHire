// Usage from repo root: node dev-tools/screenshot.mjs http://localhost:3100/ <outDir> name:scrollY[:waitMs] ...  (env W, H, MOBILE for size)
// Drives headless Edge over the DevTools protocol: load the page, collect console errors, scroll, screenshot.
// Usage: node shoot.mjs <url> <outDir> <name:scrollY[:waitMs]> ...
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [url, outDir, ...shots] = process.argv.slice(2);
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const port = 9333;
const profile = path.join(outDir, 'cdp-profile');
const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`, '--window-size=${process.env.W ?? 1440},${process.env.H ?? 900}', '--no-first-run', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let target;
for (let i = 0; i < 40 && !target; i++) {
  await sleep(250);
  try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch {}
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const pending = new Map(); const errors = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) errors.push(`${m.params.type}: ` + m.params.args.map((a) => a.value ?? a.description).join(' '));
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });

await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: Number(process.env.W ?? 1440), height: Number(process.env.H ?? 900), deviceScaleFactor: 1, mobile: !!process.env.MOBILE });
await send('Page.navigate', { url });
await sleep(4000);
for (const spec of shots) {
  const [name, y, wait = '2500'] = spec.split(':');
  // scroll in steps so scroll-linked animations and in-view triggers fire like a real user
  const target = Number(y);
  const now = (await send('Runtime.evaluate', { expression: 'scrollY', returnByValue: true })).result.result.value;
  const steps = 12;
  for (let s = 1; s <= steps; s++) { await send('Runtime.evaluate', { expression: `scrollTo(0, ${now + ((target - now) * s) / steps})` }); await sleep(60); }
  await sleep(Number(wait));
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(outDir, `${name}.png`), Buffer.from(shot.result.data, 'base64'));
}
const h = (await send('Runtime.evaluate', { expression: 'document.documentElement.scrollHeight', returnByValue: true })).result.result.value;
console.log(JSON.stringify({ pageHeight: h, errors }, null, 2));
ws.close(); edge.kill();
process.exit(0);
