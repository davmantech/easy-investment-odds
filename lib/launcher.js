// Easy Investment Odds — Demo / Real launcher.
// Runs two copies of the server side by side, one for the practice (Demo) account and one for the live (Real)
// account, each with its own data folder, trades, history and settings. One public address: a small front door
// sends every request to whichever account the browser has selected (cookie "eioacct"), like a broker's
// Demo / Real switch. Both copies share the login and phone alerts.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { fork } = require('child_process');

const ROOT = path.join(__dirname, '..');
const PORT = +process.env.PORT || 3000;
const DATA = process.env.DATA_DIR || path.join(ROOT, 'data');
const MOCK = process.env.OANDA_MOCK === '1';
const log = (...a) => console.log(new Date().toISOString(), '[Launcher]', ...a);
if (!process.env.APP_PASSWORD && !MOCK) { console.error('Set APP_PASSWORD so nobody else can use your trading account.'); process.exit(1); }

// ---------- which accounts can run ----------
// Demo: OANDA_DEMO_TOKEN + OANDA_DEMO_ACCOUNT_ID, or the original OANDA_TOKEN + OANDA_ACCOUNT_ID when OANDA_ENV isn't "live".
// Real: OANDA_REAL_TOKEN + OANDA_REAL_ACCOUNT_ID, or the original OANDA_TOKEN + OANDA_ACCOUNT_ID when OANDA_ENV is "live".
const clean = v => String(v || '').trim();
const envWas = clean(process.env.OANDA_ENV).toLowerCase();
const pair = (t, a) => clean(t) && clean(a) ? { token: clean(t), account: clean(a) } : null;
const creds = MOCK ? { demo: { token: 'mock', account: 'mock' }, real: { token: 'mock', account: 'mock' } } : {
  demo: pair(process.env.OANDA_DEMO_TOKEN, process.env.OANDA_DEMO_ACCOUNT_ID) || (envWas !== 'live' ? pair(process.env.OANDA_TOKEN, process.env.OANDA_ACCOUNT_ID) : null),
  real: pair(process.env.OANDA_REAL_TOKEN, process.env.OANDA_REAL_ACCOUNT_ID) || (envWas === 'live' ? pair(process.env.OANDA_TOKEN, process.env.OANDA_ACCOUNT_ID) : null),
};
if (!creds.demo && !creds.real) { console.error('No OANDA account is set up. Add OANDA_DEMO_TOKEN and OANDA_DEMO_ACCOUNT_ID (and/or OANDA_REAL_TOKEN and OANDA_REAL_ACCOUNT_ID) in Render.'); process.exit(1); }

// ---------- data folders (one per account) ----------
const dir = { demo: path.join(DATA, 'demo'), real: path.join(DATA, 'real') };
fs.mkdirSync(dir.demo, { recursive: true }); fs.mkdirSync(dir.real, { recursive: true });
const fileOf = k => path.join(dir[k], 'state.json');
const read = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
// first start after the switch was added: everything saved so far was the practice account, so it becomes Demo
const old = path.join(DATA, 'state.json');
if (fs.existsSync(old) && !fs.existsSync(fileOf('demo')) && !fs.existsSync(fileOf('real'))) { fs.renameSync(old, fileOf('demo')); log('moved the existing data to Demo'); }

// one login secret and one set of phone-alert keys for both accounts (so the login and the phone's alert subscription work on both)
const SHARED = path.join(DATA, 'launcher.json');
const shared = read(SHARED) || {};
const d0 = read(fileOf('demo')) || {}, r0 = read(fileOf('real')) || {};
if (!shared.secret) shared.secret = d0.secret || r0.secret || crypto.randomBytes(32).toString('hex');
if (!shared.vapid) { shared.vapid = d0.vapid || r0.vapid || null; if (!shared.vapid) { try { shared.vapid = require('web-push').generateVAPIDKeys(); } catch (e) {} } }
fs.writeFileSync(SHARED, JSON.stringify(shared));
const signOk = c => { const m = (c || '').split(/;\s*/).find(x => x.startsWith('eio=')); if (!m) return false; const [v, s] = m.slice(4).split('.'); if (!v || !s || !(+v > Date.now())) return false; const want = crypto.createHmac('sha256', shared.secret).update(v).digest('hex'); return crypto.timingSafeEqual(Buffer.from(want), Buffer.from(s.padEnd(64, '0').slice(0, 64))); };
// phones that already get alerts get them from both accounts
const subs = []; for (const s of [...(d0.subs || []), ...(r0.subs || [])]) if (s && s.endpoint && !subs.some(x => x.endpoint === s.endpoint)) subs.push(s);
for (const k of ['demo', 'real']) { const f = fileOf(k), o = read(f); if (o) { if ((o.subs || []).length !== subs.length) { o.subs = subs; fs.writeFileSync(f, JSON.stringify(o)); } } else if (subs.length) fs.writeFileSync(f, JSON.stringify({ subs })); }

// ---------- the two copies ----------
const kids = {}; let stopping = false;
const PORTS = { demo: +process.env.EIO_DEMO_PORT || PORT + 1, real: +process.env.EIO_REAL_PORT || PORT + 2 };
function start(k) {
  if (!creds[k] || stopping) return;
  const env = { ...process.env, EIO_CHILD: k, EIO_LABEL: k === 'demo' ? 'Demo' : 'Real', PORT: String(PORTS[k]), DATA_DIR: dir[k], EIO_SECRET: shared.secret, EIO_VAPID: shared.vapid ? JSON.stringify(shared.vapid) : '',
    OANDA_ENV: k === 'real' ? 'live' : 'practice', OANDA_TOKEN: creds[k].token, OANDA_ACCOUNT_ID: creds[k].account };
  for (const v of ['OANDA_DEMO_TOKEN', 'OANDA_DEMO_ACCOUNT_ID', 'OANDA_REAL_TOKEN', 'OANDA_REAL_ACCOUNT_ID']) delete env[v];
  const proc = fork(path.join(ROOT, 'server.js'), [], { env });
  kids[k] = { port: PORTS[k], proc };
  proc.on('exit', code => { if (stopping) return; log(`${k} stopped (code ${code}); restarting in 5 s`); setTimeout(() => start(k), 5000); });
}
start('demo'); start('real');
log(`Demo ${creds.demo ? 'on' : 'not set up'} · Real ${creds.real ? 'on' : 'not set up'}`);

// ---------- the front door ----------
const acctOf = req => { const m = (req.headers.cookie || '').match(/(?:^|;\s*)eioacct=(demo|real)/); const a = m ? m[1] : 'demo'; return kids[a] ? a : kids.demo ? 'demo' : 'real'; };
const json = (res, code, o, h = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...h }); res.end(JSON.stringify(o)); };
const body = req => new Promise(r => { const b = []; req.on('data', c => b.push(c)); req.on('end', () => r(Buffer.concat(b))); });
function pass(req, res, k, buf) {
  const t = kids[k];
  const p = http.request({ host: '127.0.0.1', port: t.port, method: req.method, path: req.url, headers: req.headers }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  p.on('error', () => { if (!res.headersSent) json(res, 503, { error: `The ${k === 'real' ? 'Real' : 'Demo'} account is starting up. Try again in a few seconds.` }); else res.end(); });
  if (buf) p.end(buf); else req.pipe(p);
}
function send(k, method, url, headers, buf) {
  return new Promise(r => { const p = http.request({ host: '127.0.0.1', port: kids[k].port, method, path: url, headers }, x => { x.resume(); x.on('end', () => r(x.statusCode)); }); p.on('error', () => r(0)); p.end(buf); });
}
const server = http.createServer(async (req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/api/accounts') { if (!signOk(req.headers.cookie)) return json(res, 401, { error: 'Please log in' }); return json(res, 200, { current: acctOf(req), demo: !!kids.demo, real: !!kids.real }); }
  if (url === '/api/account' && req.method === 'POST') {
    if (!signOk(req.headers.cookie)) return json(res, 401, { error: 'Please log in' });
    let b = {}; try { b = JSON.parse((await body(req)).toString() || '{}'); } catch (e) {}
    if (!['demo', 'real'].includes(b.acct)) return json(res, 400, { error: 'Unknown account' });
    if (!kids[b.acct]) return json(res, 400, { error: b.acct === 'real' ? 'Real isn\'t set up yet: add OANDA_REAL_TOKEN and OANDA_REAL_ACCOUNT_ID in Render.' : 'Demo isn\'t set up yet: add OANDA_DEMO_TOKEN and OANDA_DEMO_ACCOUNT_ID in Render.' });
    const secure = (req.headers['x-forwarded-proto'] || '') === 'https' ? '; Secure' : '';
    return json(res, 200, { ok: true, current: b.acct }, { 'Set-Cookie': `eioacct=${b.acct}; Path=/; Max-Age=${365 * 86400}; SameSite=Strict; HttpOnly${secure}` });
  }
  // turning on phone alerts: both accounts send them
  if (url === '/api/push/subscribe' && req.method === 'POST') { const buf = await body(req), k = acctOf(req); for (const o of Object.keys(kids)) if (o !== k) await send(o, 'POST', req.url, req.headers, buf); return pass(req, res, k, buf); }
  pass(req, res, acctOf(req));
});
server.listen(PORT, () => log(`front door on port ${PORT}`));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => {
  stopping = true; const ps = Object.values(kids).map(k => new Promise(r => { if (k.proc.exitCode != null) return r(); k.proc.once('exit', r); k.proc.kill(sig); }));
  Promise.race([Promise.all(ps), new Promise(r => setTimeout(r, 8000))]).then(() => process.exit(0));
});
