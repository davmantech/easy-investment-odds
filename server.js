// Easy Investment Odds — hosted server.
// Watches markets 24/7 using OANDA prices, decides with the shared core, places and manages trades,
// and sends push notifications. Single user, protected by APP_PASSWORD.
'use strict';
// Demo / Real: unless this is one of the two account copies (or a single-account test run), start the launcher instead
if (!process.env.EIO_CHILD && !process.env.EIO_SINGLE) { require('./lib/launcher.js'); return; }
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const E = require('./public/engine.js');
const EIOCore = require('./public/core.js');
const { Oanda, MockOanda } = require('./lib/oanda.js');
let webpush = null; try { webpush = require('web-push'); } catch (e) { console.warn('web-push not installed: phone notifications disabled'); }

const PORT = +process.env.PORT || 3000;
const MOCK = process.env.OANDA_MOCK === '1';
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const PASSWORD = process.env.APP_PASSWORD || (MOCK ? 'demo' : '');
const REFRESH_MIN = Math.max(1, +process.env.REFRESH_MINUTES || 1);
const CLOSE_DELAY = 5000; // ms after a 15-minute candle closes
const TICK_MS = MOCK ? (+process.env.MOCK_TICK_MS || 15000) : 30000;
if (!PASSWORD) { console.error('Set APP_PASSWORD so nobody else can use your trading account.'); process.exit(1); }
fs.mkdirSync(DATA, { recursive: true });

// ---------- persistence ----------
const FILE = path.join(DATA, 'state.json');
const saved = (() => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { return {}; } })();
const settings = Object.assign({}, EIOCore.DEFAULT_SETTINGS, saved.settings || {});
// one-time: add Brent crude oil to the watchlist (requested 7 Dec 2026)
if (!settings.addedIndices) { for (const s of EIOCore.ADDED_MARKETS) if (!settings.watch.includes(s) && settings.watch.length < 20) settings.watch.push(s); settings.addedIndices = true; } // stock indices, natural gas and Bitcoin
if (settings.watch.some(x => EIOCore.REMOVED_MARKETS.includes(x))) settings.watch = settings.watch.filter(x => !EIOCore.REMOVED_MARKETS.includes(x)); // stock indices and Bitcoin were taken out of Easy Odds
if (!settings.addedBrent) { if (!settings.watch.includes('BCO_USD') && settings.watch.length < 10) settings.watch.push('BCO_USD'); settings.addedBrent = true; }
if ('stopAtTarget' in settings) { if (!saved.settings || saved.settings.afterTarget === undefined) settings.afterTarget = settings.stopAtTarget ? 'stop' : 'continue'; delete settings.stopAtTarget; }
const st = { data: {}, ai: saved.ai || {}, groups: saved.groups || [], alerts: saved.alerts || [], last: saved.last || {}, lastAlert: saved.lastAlert || {},
  cash: saved.cash || [], lastTxn: saved.lastTxn ?? null, dayStartAt: saved.dayStartAt || 0,
  sweep: saved.sweep || null,
  spreadSeen: saved.spreadSeen || {},
  po: saved.po || null, month: saved.month || {}, manual: saved.manual || [], others: saved.others || [], subs: saved.subs || [], targetsHit: saved.targetsHit || {}, pausedUntil: saved.pausedUntil || 0, haltUntil: saved.haltUntil || 0, summaryDay: saved.summaryDay || null, dayKey: saved.dayKey || null, dayStart: saved.dayStart ?? null, account: null, fxUSD: null, lastUpdate: 0, lastBars: 0, errors: [] };
const secret = process.env.EIO_SECRET || saved.secret || crypto.randomBytes(32).toString('hex');
let vapid = (process.env.EIO_VAPID ? JSON.parse(process.env.EIO_VAPID) : null) || saved.vapid || null;
if (webpush) { if (!vapid) vapid = webpush.generateVAPIDKeys(); webpush.setVapidDetails('mailto:' + (process.env.CONTACT_EMAIL || 'owner@example.com'), vapid.publicKey, vapid.privateKey); }
let saveT = null, saveDue = 0;
function snapshot() { const o = { haltUntil: st.haltUntil, po: st.po, month: st.month, manual: st.manual, others: st.others, spreadSeen: st.spreadSeen, sweep: st.sweep, acctKey: ACCT_KEY, cash: st.cash.slice(-500), lastTxn: st.lastTxn, dayStartAt: st.dayStartAt, targetsHit: st.targetsHit, settings, pausedUntil: st.pausedUntil, summaryDay: st.summaryDay, ai: st.ai, groups: st.groups.slice(-200), alerts: st.alerts.slice(0, 100), last: st.last, lastAlert: st.lastAlert, subs: st.subs, dayKey: st.dayKey, dayStart: st.dayStart, secret, vapid }; return o; }
function writeNow() { clearTimeout(saveT); saveT = null; saveDue = 0; const o = snapshot(); fs.writeFile(FILE + '.tmp', JSON.stringify(o), e => { if (!e) fs.rename(FILE + '.tmp', FILE, () => {}); }); }
// batch saves for 0.3 s, but never hold one back longer than 2 s while the app is busy
function save() { const now = Date.now(); if (!saveDue) saveDue = now + 2000; clearTimeout(saveT); if (now >= saveDue) return writeNow(); saveT = setTimeout(writeNow, Math.min(300, saveDue - now)); }
// on shutdown (e.g. a Render redeploy) write everything straight away
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { try { fs.writeFileSync(FILE, JSON.stringify(snapshot())); } catch (e) {} process.exit(0); });
save();

const core = EIOCore({ S: () => settings, st });
// Start fresh when the broker account changes (e.g. practice -> live): old trades, daily P/L and pauses belong to the old account.
const ACCT_KEY = MOCK ? 'mock' : `${process.env.OANDA_ENV === 'live' ? 'live' : 'practice'}:${process.env.OANDA_ACCOUNT_ID || ''}`;
if (saved.acctKey && saved.acctKey !== ACCT_KEY) {
  for (const g of st.groups) if (!g.closed) { g.closed = true; g.closedAt = Date.now(); g.flags = { ...(g.flags || {}), closedBy: 'belonged to the previous account' }; }
  st.po = null; st.dayKey = null; st.dayStart = null; st.pausedUntil = 0; st.cash = []; st.lastTxn = null; st.targetsHit = {}; st.last = {}; st.lastAlert = {};
}
const broker = MOCK ? new MockOanda({ known: EIOCore.KNOWN }) : new Oanda({ token: process.env.OANDA_TOKEN, accountId: process.env.OANDA_ACCOUNT_ID, env: process.env.OANDA_ENV });
const LIVE = broker.env === 'live';
const log = (...a) => console.log(new Date().toISOString(), ...(process.env.EIO_LABEL ? ['[' + process.env.EIO_LABEL + ']'] : []), ...a);
function noteErr(msg) { log('ERROR', msg); st.errors.unshift({ t: Date.now(), msg: String(msg) }); st.errors = st.errors.slice(0, 10); }

// ---------- notifications ----------
async function notify(title, body, opt = {}) {
  st.alerts.unshift({ t: Date.now(), title, body, sym: opt.sym || null, kind: opt.kind || 'info', dir: opt.dir || 0 });
  st.alerts = st.alerts.slice(0, 100); save(); log('ALERT', title, '|', body);
  if (!webpush || opt.silent) return;
  const payload = JSON.stringify({ title: (MOCK ? '[SIMULATED] ' : '') + (process.env.EIO_LABEL ? process.env.EIO_LABEL + ': ' : '') + title, body, tag: (opt.sym || '') + (opt.kind || ''), url: opt.url || (opt.kind === 'closed' ? '/?p=results' : opt.sym ? '/?p=markets#' + opt.sym : '/?p=alerts') });
  for (const s of [...st.subs]) {
    try { await webpush.sendNotification(s, payload, { TTL: 3600 }); }
    catch (e) { if (e.statusCode === 404 || e.statusCode === 410) { st.subs = st.subs.filter(x => x.endpoint !== s.endpoint); save(); } else log('push failed', e.statusCode || e.message); }
  }
}

// ---------- account ----------
function localDay() { return new Date().toLocaleDateString('en-CA', { timeZone: settings.tz }); }
async function refreshAccount() {
  const a = await broker.summary();
  if (st.dayKey !== localDay() || st.dayStart == null) { st.dayKey = localDay(); st.dayStart = a.balance; st.dayStartAt = Date.now(); save(); }
  if (a.lastTxn != null) {
    if (st.lastTxn == null) { st.lastTxn = a.lastTxn; save(); }
    else if (a.lastTxn !== st.lastTxn) {
      try {
        const xs = await broker.transfers(st.lastTxn);
        for (const x of xs) if (!st.cash.some(c => c.id === x.id)) {
          st.cash.push(x);
          await notify(x.amount >= 0 ? `Deposit received: +${core.money(x.amount)}` : `Withdrawal: ${core.money(x.amount)}`, 'Recorded on your statements. Money moved in or out is not counted as profit or loss.', { kind: 'cash' });
        }
        st.lastTxn = a.lastTxn; save();
      } catch (e) { noteErr('Reading deposits/withdrawals: ' + e.message); }
    }
  }
  const cashToday = st.cash.filter(c => c.t >= st.dayStartAt).reduce((s, c) => s + c.amount, 0);
  st.account = { ...a, dayStart: st.dayStart, cashToday };
  const c = a.currency;
  if (c === 'USD') st.fxUSD = 1;
  else {
    const pair = EIOCore.KNOWN[c + '_USD'] || c === 'AUD' || c === 'NZD' || c === 'EUR' || c === 'GBP' ? c + '_USD' : 'USD_' + c;
    const p = await broker.pricing([pair]); const m = p[pair]?.mid;
    if (m) st.fxUSD = pair.startsWith('USD_') ? 1 / m : m;
  }
  // markets priced in AUD or EUR (Australia 200, Germany 30): their currency's value in US dollars, for sizing
  if (settings.watch.some(s => /_(AUD|EUR)$/.test(s))) { try { const p = await broker.pricing(['AUD_USD', 'EUR_USD']); st.fx = { AUD: p.AUD_USD && p.AUD_USD.mid, EUR: p.EUR_USD && p.EUR_USD.mid }; } catch (e) {} }
}

// ---------- market refresh ----------
// Retry broker calls that fail for temporary reasons (timeouts, 5xx, network blips)
async function withRetry(fn, tries = 3) {
  for (let k = 1; ; k++) {
    try { return await fn(); }
    catch (e) { const temp = !e.status || e.status >= 500 || e.status === 429; if (!temp || k >= tries) throw e; await new Promise(r => setTimeout(r, 1500 * k)); }
  }
}
// After one full download, fetch only the latest candles and merge them in (much lighter on OANDA)
function mergeBars(old, recent) {
  const m = new Map(old.map(b => [b.t, b])); for (const b of recent) m.set(b.t, b);
  return [...m.values()].sort((a, b) => a.t - b.t).slice(-10000);
}
// After the analysis, keep only what decisions, the screens and the charts use: the summaries, the hourly and 4-hour
// candles, and the last KEEP_BARS 15-minute candles with their scores. The full per-candle working arrays for ~3 months
// (about 15 MB per market) are let go, so the server stays well inside its memory.
const KEEP_BARS = 300; // the chart shows 200; the 24-hour change looks back 96
function slim(a) {
  const n = a.n, s0 = Math.max(0, n - KEEP_BARS), cut = x => Array.isArray(x) ? x.slice(s0) : x;
  const s = {}; for (const k of Object.keys(a.s)) s[k] = cut(a.s[k]);
  const H1 = { bars: a.H1.bars }, H4 = { bars: a.H4.bars }; // hourly candles are still used for patterns and the US dollar check
  return { ...a, n: n - s0, s, bars: cut(a.bars), e20: cut(a.e20), e50: cut(a.e50), scores: cut(a.scores), H1, H4,
    reb: a.reb ? { last: a.reb.last, bt: a.reb.bt } : a.reb };
}
// how many markets download at once (OANDA allows far more; this keeps the server's load gentle)
const FETCH_AT_ONCE = 4;
async function refreshMarkets() {
  // skip markets this OANDA account doesn't offer (one unknown market would make OANDA refuse the whole price request)
  if (!st.instNames) { try { const inst = await broker.instruments(); const names = Object.keys(inst || {}); if (names.length) { st.instNames = names; const gone = settings.watch.filter(s => !names.includes(s)); if (gone.length) { settings.watch = settings.watch.filter(s => names.includes(s)); save(); log('not offered on this account, removed from the watchlist:', gone.join(', ')); } } } catch (e) {} }
  const list = settings.watch;
  let prices = {}; try { prices = await broker.pricing(list); } catch (e) { noteErr('Prices: ' + e.message); }
  // several markets download at the same time; each one's analysis still runs on its own (it doesn't wait on the network)
  const one = async sym => {
    const d = st.data[sym] || (st.data[sym] = {});
    try {
      let bars;
      if (d.raw && d.raw.length >= 900 && Date.now() - (d.rawFull || 0) < 6 * 36e5) bars = mergeBars(d.raw, await withRetry(() => broker.candles(sym, 60)));
      else {
        // full history; if OANDA keeps timing out on the big request, fall back to smaller ones (still enough for the analysis)
        let err; for (const n of [10000, 5000, 3000, 1500]) { try { bars = await withRetry(() => n > 5000 && broker.candlesLong ? broker.candlesLong(sym, n) : broker.candles(sym, n), 2); break; } catch (e) { err = e; } }
        if (!bars) throw err; d.rawFull = Date.now();
      }
      d.raw = bars;
      // decisions use finished candles only (OANDA also sends the one still forming); the forming one is kept for the chart
      const last = bars[bars.length - 1]; d.forming = last && last.complete === false ? last : null;
      if (d.forming) bars = bars.slice(0, -1);
      if (bars.length < 900) throw new Error('Not enough price history from the broker');
      // daily and weekly candles for the bigger trend, refreshed every 2 hours (finished candles only)
      if (!d.htf || Date.now() - (d.htfAt || 0) > 2 * 36e5) { try { const [dd, ww] = await Promise.all([withRetry(() => broker.candles(sym, 400, 'D')), withRetry(() => broker.candles(sym, 120, 'W'))]); d.htf = { d: dd.filter(b => b.complete !== false), w: ww.filter(b => b.complete !== false) }; d.htfAt = Date.now(); } catch (e) { if (!d.htf) d.htf = null; } }
      // Use the real gap only while the market is open (weekend quotes are very wide); otherwise the usual gap seen when open.
      const pr = prices[sym], openNow = st.openBySym ? st.openBySym[sym] !== false : st.marketOpenNow !== false; st.spreadSeen = st.spreadSeen || {};
      if (openNow && pr && pr.spread > 0) st.spreadSeen[sym] = st.spreadSeen[sym] ? st.spreadSeen[sym] * .9 + pr.spread * .1 : pr.spread;
      d.liveSpread = openNow && pr ? pr.spread : null; if (pr && pr.mid) { d.px = pr.mid; d.pxAt = Date.now(); }
      d.spread = st.spreadSeen[sym] || (EIOCore.KNOWN[sym] && EIOCore.KNOWN[sym].spread) || (pr ? pr.spread : 0);
      const P = EIOCore.poOf(settings);
      const full = E.analyze(bars, { minRank: 2, spread: d.spread || 0, fastTurn: !!settings.fastTurn, strongMove: !!settings.strongMove, revRelax: sym === 'XAU_USD', htf: d.htf, po: { ...P, lev: core.leverage(sym), rebound: !!settings.rebound, reversal: settings.reversal !== false, tzMin, cutIn } });
      d.pat = core.patterns(full); d.a = slim(full); d.err = null; d.ts = Date.now();
      d.failSince = null;
    } catch (e) {
      // keep showing the last good prices; only raise the alarm if it keeps failing
      d.failSince = d.failSince || Date.now();
      const name = core.meta(sym).name, why = e.status === 504 || e.status === 503 ? 'OANDA was slow to respond' : e.message;
      if (!d.a) { d.err = `${name}: ${why}. Retrying…`; }
      if (!d.a || Date.now() - d.failSince > 10 * 6e4) noteErr(`${name}: ${why} (still retrying)`); else log('temporary', sym, e.message);
    }
  };
  const queue = [...list];
  await Promise.all(Array.from({ length: Math.min(FETCH_AT_ONCE, queue.length) }, async () => { while (queue.length) await one(queue.shift()); }));
  for (const k of Object.keys(st.data)) if (!list.includes(k)) delete st.data[k];
  core.usdStrength();
  st.lastBars = Date.now();
}

// ---------- news research (Claude) ----------
const researching = {}, researchTried = {};
async function research(sym) {
  const key = process.env.ANTHROPIC_API_KEY; if (!key || researching[sym]) return;
  researching[sym] = true;
  const d = st.data[sym], m = core.meta(sym), L = d && d.a && d.a.last;
  const snap = L ? `Last price ${core.fp(d.a.s.c[d.a.n - 1])}. Technical score ${Math.round(L.score)} on a -100 (strong sell) to +100 (strong buy) scale. RSI ${L.rsi.toFixed(0)}, ADX ${L.adx.toFixed(0)}. 2-day support ${core.fp(L.sup)}, resistance ${core.fp(L.res)}.` : 'No technical snapshot yet.';
  const prompt = `You are a commodities and currency market analyst preparing an intraday-to-3-day outlook for ${m.name} (${sym.replace('_', '/')}). The current time is ${new Date().toISOString()}.
Use web search to find the LATEST news (last 48 hours) and the scheduled economic calendar for the next 3 days. Consider whichever apply: US dollar and Treasury real yields, interest-rate differentials and central-bank policy for both currencies of a forex pair, inflation and jobs data, geopolitical risk, central-bank gold buying and ETF flows, OPEC+ decisions, oil inventories, supply disruptions, company earnings and risk sentiment for stock indices, natural gas storage and weather, bitcoin ETF flows and crypto regulation, China demand, speculative positioning and seasonal factors.
Technical snapshot from Easy Odds: ${snap}
Reply with ONLY a JSON object, no other text:
{"bias":"bullish"|"bearish"|"neutral","confidence":0-100,"summary":"max 50 words, plain English for a beginner","drivers":["up to 5 short points"],"risks":["up to 3 things that would prove the bias wrong"],"events":[{"name":"","when_utc":"YYYY-MM-DD HH:MM","impact":"high"|"medium"|"low"}]}
Be honest: use "neutral" and low confidence when the evidence is mixed.`;
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5', max_tokens: 3000, tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 6 }], messages: [{ role: 'user', content: prompt }] }) });
    const j = await r.json(); if (!r.ok) throw new Error(j.error?.message || 'HTTP ' + r.status);
    let text = ''; const src = [];
    for (const b of j.content || []) { if (b.type === 'text') text += b.text; if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) for (const x of b.content) if (x && /^https:\/\//.test(x.url || '') && !src.some(s => s.url === x.url)) src.push({ url: x.url, title: x.title || x.url }); }
    const a = text.indexOf('{'), z = text.lastIndexOf('}'); if (a < 0) throw new Error('No usable answer');
    const o = JSON.parse(text.slice(a, z + 1));
    st.ai[sym] = { ts: Date.now(), bias: o.bias, confidence: o.confidence, summary: o.summary, drivers: o.drivers || [], risks: o.risks || [], events: o.events || [], sources: src.slice(0, 6) }; save();
  } catch (e) { noteErr('News check ' + sym + ': ' + e.message); }
  finally { researching[sym] = false; }
}

// ---------- placing & managing trades ----------
let tradeLock = false;
async function placeTrade(sym, seenEntry, auto) {
  if (tradeLock) throw new Error('Another trade is being placed. Try again in a moment.');
  tradeLock = true;
  try {
    await refreshAccount();
    try { const pr = (await broker.pricing([sym]))[sym]; if (pr && pr.mid && st.data[sym]) { st.data[sym].px = pr.mid; st.data[sym].tradeable = pr.tradeable !== false; } } catch (e) {}
    const p = core.decide(sym);
    if (!p || !p.go) throw new Error(p ? `Not placing: ${p.action}. ${p.sub}` : 'No current plan for this market');
    if (seenEntry && Math.abs(p.entry - seenEntry) > .3 * p.risk) throw new Error('The price has moved since you looked. Please review the new plan and tap again.');
    const rv = p.reverse ? core.groups().find(g => g.id === p.reverse && g.sym === sym && g.dir === -p.dir) : null; // reversing: the current trade is in profit and this opposite signal is stronger
    const ad = p.add ? core.groups().find(g => g.id === p.add && g.sym === sym && g.dir === p.dir) : null; // adding: the current trade is losing and this same-direction signal is stronger
    const hd = p.hedge ? core.groups().find(g => g.id === p.hedge && g.sym === sym && g.dir === -p.dir) : null; // Profit-only: the current trade is losing and this opposite signal is stronger: it stays open
    if (hd && st.account && st.account.hedging === false) throw new Error('Your OANDA account has hedging off, so an opposite trade would close the losing one instead of opening next to it.');
    if (core.groups().some(g => g.sym === sym && g !== rv && g !== ad && g !== hd)) throw new Error(ad ? 'Easy Odds already has 2 trades on this market, the most it holds.' : 'Easy Odds already has a trade on this market. It only holds a second one when the first is losing and a stronger signal appears.');
    if (st.account && st.account.hedging === false && (st.others || []).some(t => t.sym === sym && Math.sign(t.units) === -p.dir)) throw new Error('Your OANDA account has hedging off, so this trade would close your own opposite trade on this market instead of opening a new one.');
    { const sb = core.sameBet(sym, p.dir); if (sb) throw new Error('A similar trade is already open, so this would double the same bet.'); }
    const PO = p.mode === 'profit' ? p.po : null; let bonus = false;
    if (PO) {
      const norm = core.groups().filter(x => x.mode === 'profit' && !x.bonus && x !== rv).length;
      const normalOK = norm < PO.slots && (rv || (st.po && st.po.permits > 0));
      // the bonus position: one at a time, only for a High-confidence signal, when the 4 are full or waiting for a profit
      bonus = rv ? !!rv.bonus : !normalOK && !!p.bonus && p.cr === 3 && !core.groups().some(x => x.mode === 'profit' && x.bonus);
      if (!normalOK && !bonus) {
        if (norm >= PO.slots) throw new Error(`All ${PO.slots} Profit-only positions are already running.`);
        throw new Error('Waiting for a Profit-only trade to close in profit before opening another.');
      }
      if (st.po.rest && st.po.rest[sym] > Date.now()) throw new Error(`Resting this market after a loss until ${core.tloc(st.po.rest[sym])}. Its slot can go to another market.`);
      if (st.po.hold && !st.po.hold.ok[sym]) throw new Error('Profits were closed at the morning close time. New positions open once this market reopens after its daily break.');
    } else if (core.groups().filter(x => x !== rv).length >= settings.maxOpen) throw new Error('You already have the maximum number of open trades.');
    if (core.locked()) throw new Error('Daily loss limit reached. No new trades today.');
    if (rv) { rv.flags.reversed = true; await closeGroup(rv, `closed in profit to reverse: a stronger ${p.dir > 0 ? 'buy' : 'sell'} signal`); for (const id of rv.tradeIds) { try { const t = await broker.trade(id); if (t && t.state === 'OPEN') throw new Error('The current trade could not be closed, so the opposite trade was not placed.'); } catch (e) { if (/could not be closed/.test(e.message)) throw e; } } }
    const m = core.meta(sym), ids = [];
    const legs = p.half >= 1 ? [[p.half, p.tp1], [p.half, p.tp2]] : [[p.units, p.tp1]];
    let fill = null; const filled = [];
    for (const [u, tp] of legs) {
      try { const r = await broker.marketOrder(sym, p.dir * u, p.sl, tp, `EIO ${p.conf} ${p.dir > 0 ? 'buy' : 'sell'}`); ids.push(r.tradeId); filled.push(u); fill = fill ?? r.price; }
      catch (e) { if (!ids.length) throw e; noteErr('Second half not placed: ' + e.message); }
    }
    if (PO && !rv && !bonus) st.po.permits--; // a reversal swaps one position for another, so it doesn't use up a new slot
    const g = { id: crypto.randomBytes(6).toString('hex'), sym, dir: p.dir, ...(PO ? { mode: 'profit', bonus, margin: p.margin, po: PO, lockAt: p.lockAt, locked: false, peak: 0 } : {}), units: filled.reduce((a, u) => a + u, 0), entry: fill ?? p.entry, sl: p.sl, tp1: p.tp1, tp2: filled.length > 1 ? p.tp2 : p.tp1,
      riskAmt: p.riskAmt, conf: p.conf, strategy: p.strategy || 'trend', score: Math.round(p.score), plannedEntry: p.entry, spread: st.data[sym]?.liveSpread ?? null, riskPct: PO ? PO.margin * PO.disaster / 100 : settings.risk, why: p.why.slice(0, 3), warn: p.warn.slice(0, 3), tradeIds: ids, openedAt: Date.now(), beMoved: false, closed: false, flags: {}, auto: !!auto, pl: 0 };
    st.groups.push(g); save();
    if (PO) await notify(`${auto ? 'Auto-trade' : 'Trade'} placed (profit-only${bonus ? ', bonus 5th' : ''}): ${ad ? '2nd ' : ''}${p.dir > 0 ? 'BUY' : 'SELL'} ${m.name}`, `${g.units.toLocaleString('en-AU')} ${m.unit} at ${core.fp(g.entry)}, committing about ${core.money(p.margin)}. Profit lock at +${PO.lock}%, then trailing ${PO.trail}% behind the best profit (no fixed take-profit). No normal stop; disaster stop ${core.fp(g.sl, g.entry)}.`, { sym, kind: 'placed', dir: p.dir });
    else await notify(`${auto ? 'Auto-trade' : 'Trade'} placed: ${ad ? '2nd ' : ''}${p.dir > 0 ? 'BUY' : 'SELL'} ${m.name}`, `${g.units.toLocaleString('en-AU')} ${m.unit} at ${core.fp(g.entry)}. Stop ${core.fp(g.sl, g.entry)}, take profit ${core.fp(g.tp1, g.entry)}${legs.length > 1 ? ' / ' + core.fp(g.tp2, g.entry) : ''}. Most you can lose: about ${core.money(p.riskAmt)}.`, { sym, kind: 'placed', dir: p.dir });
    return g;
  } finally { tradeLock = false; }
}
async function adopt(t) { // take over a trade opened in OANDA, as if Easy Odds had placed it with the current settings
  const dir = Math.sign(t.units), units = Math.abs(t.units), m = core.meta(t.sym), lev = core.leverage(t.sym), q = core.quoteToUSD(t.sym, t.price), usdPer = st.fxUSD;
  const PO = settings.strategy === 'profit' ? EIOCore.poOf(settings) : null;
  const g = { id: crypto.randomBytes(6).toString('hex'), sym: t.sym, dir, units, entry: t.price, plannedEntry: t.price, tradeIds: [t.id], openedAt: t.openTime || Date.now(), beMoved: false, closed: false, flags: {}, auto: false, adopted: true, pl: 0, conf: 'Your trade', strategy: 'trend', score: 0, spread: null, why: ['You opened this in OANDA. Easy Odds now manages it with your current settings.'], warn: [] };
  if (PO) {
    const margin = t.margin || (q && usdPer ? units * t.price * q / usdPer / lev : 0); if (!margin) throw new Error('its committed amount is not known yet');
    const dis = t.price * (1 - dir * PO.disaster / 100 / lev), sl = t.sl != null && (dir > 0 ? t.sl > dis : t.sl < dis) ? t.sl : dis; // your own stop stays if it's closer than the disaster stop
    if (sl !== t.sl) await broker.setStop(t.id, t.sym, sl);
    Object.assign(g, { mode: 'profit', margin, po: PO, lockAt: t.price + dir * t.price * PO.lock / 100 / lev, locked: false, peak: 0, sl, tp1: null, tp2: null, riskAmt: margin * PO.disaster / 100, riskPct: PO.margin * PO.disaster / 100 });
  } else {
    const d = st.data[t.sym], atr = d && d.a && d.a.last && d.a.last.atr, spr = (d && (d.liveSpread || d.spread)) || 0;
    let sl = t.sl, tp = t.tp;
    if (sl == null) { if (!atr) throw new Error(`add ${m.name} to your watchlist so Easy Odds can set its stop`); sl = t.price - dir * Math.max(1.5 * atr, 10 * spr); await broker.setStop(t.id, t.sym, sl); } // the same stop distance Easy Odds uses for its own trades
    if (tp == null) { tp = t.price + dir * 1.5 * Math.abs(t.price - sl); await broker.setTP(t.id, t.sym, tp); }
    Object.assign(g, { sl, tp1: tp, tp2: tp, margin: t.margin, riskAmt: q && usdPer ? units * Math.abs(t.price - sl) * q / usdPer : null, riskPct: settings.risk });
  }
  st.groups.push(g); save();
  await notify(`Easy Odds took over your ${dir > 0 ? 'BUY' : 'SELL'} ${m.name}`, PO ? `Opened by you in OANDA. It now follows your Profit-only settings: profit lock at +${PO.lock}%, trailing ${PO.trail}% behind the best profit, and the close-time rules. Disaster stop ${core.fp(g.sl, g.entry)}.` : `Opened by you in OANDA. It now follows Easy Odds' rules. Stop ${core.fp(g.sl, g.entry)}, take profit ${core.fp(g.tp1, g.entry)}${t.sl != null || t.tp != null ? ' (your own stop/target kept)' : ''}.`, { sym: t.sym, kind: 'placed', dir });
}
async function closeGroup(g, why) {
  for (const id of g.tradeIds) { try { await broker.closeTrade(id); } catch (e) { if (e.status !== 404) noteErr('Close ' + id + ': ' + e.message); } }
  g.flags.closedBy = why; save();
}
async function manageTrades() {
  const open = await withRetry(() => broker.openTrades()); const openIds = new Set(open.map(t => t.id));
  // trades in the OANDA account that the app did not open (e.g. placed in the OANDA app): shown, never managed
  const mine = new Set(st.groups.flatMap(g => g.tradeIds)), prevOthers = st.others || []; st.others = open.filter(t => !mine.has(t.id));
  if (LIVE && st.others.length) { // Real account: trades you opened in OANDA follow Easy Odds' settings too
    for (const t of st.others) { try { await adopt(t); } catch (e) { if (!st.lastAlert['adopt:' + t.id]) { st.lastAlert['adopt:' + t.id] = Date.now(); noteErr(`Can't take over your ${core.meta(t.sym).name} trade yet: ${e.message}`); } } }
    const now = new Set(st.groups.flatMap(g => g.tradeIds)); st.others = st.others.filter(t => !now.has(t.id)); }
  for (const t of prevOthers) if (!openIds.has(t.id)) { // a trade you opened yourself has closed: note its result (kept out of the app's daily limit)
    try { const x = await broker.trade(t.id); st.manual = (st.manual || []).filter(m => Date.now() - m.t < 40 * 864e5); st.manual.push({ t: Date.now(), day: localDay(), id: t.id, sym: t.sym, pl: (x.realizedPL || 0) + (x.financing || 0) }); save(); } catch (e) {} }
  for (const t of st.others) if (t.sl == null && !st.lastAlert['nostop:' + t.id]) {
    st.lastAlert['nostop:' + t.id] = Date.now(); save();
    const m = core.meta(t.sym);
    await notify(`No stop loss: ${t.units > 0 ? 'BUY' : 'SELL'} ${m.name}`, `A trade of ${Math.abs(t.units).toLocaleString('en-AU')} ${m.unit} was opened outside Easy Odds with no stop loss, so nothing limits how much it can lose. Its losses now count towards your daily limit. Close it in Easy Odds, or add a stop in OANDA.`, { sym: t.sym, kind: 'nostop', dir: -1 });
  }
  for (const g of core.groups()) {
    const m = core.meta(g.sym), alive = g.tradeIds.filter(id => openIds.has(id));
    g.live = open.filter(t => g.tradeIds.includes(t.id)).map(t => ({ id: t.id, units: t.units, upl: t.upl + (t.fin || 0), fin: t.fin || 0, sl: t.sl, tp: t.tp, margin: t.margin })); // profit/loss includes overnight financing
    if (g.mode === 'profit' && alive.length) {
      const NP = EIOCore.poOf(settings); // current settings apply to open trades too (a lock already set is never loosened)
      if (!g.locked && g.po && g.po.disaster !== NP.disaster) { const lev = core.leverage(g.sym), ns = g.entry * (1 - g.dir * NP.disaster / 100 / lev); try { await broker.setStop(alive[0], g.sym, ns); g.sl = ns; g.po = { ...g.po, disaster: NP.disaster }; g.riskAmt = g.margin * NP.disaster / 100; save(); } catch (e) { noteErr(`Moving the ${m.name} disaster stop: ${e.message}`); } } // open trades move to the new disaster stop
      const upl = g.live.reduce((a, t) => a + (t.upl || 0), 0), lockAmt = g.margin * NP.lock / 100;
      g.peak = Math.max(g.peak || 0, upl);
      // profit lock: at +lock% the stop moves to +lock%; after that it trails `trail`% behind the best profit (in 0.5% steps)
      const trail = NP.trail, peakPct = g.peak / g.margin * 100;
      let want = g.peak >= lockAmt ? Math.max(NP.lock, Math.floor((peakPct - trail) * 2) / 2) : null;
      // not locked yet but already past its best (e.g. the lock was just lowered): lock at the highest level the price still supports
      if (want != null && !g.locked) { const now = Math.floor(upl / g.margin * 100 * 2) / 2; want = now >= NP.lock ? Math.min(want, now) : null; }
      if (want != null && (!g.locked || want >= (g.lockPct || 0) + .5)) {
        const lev = core.leverage(g.sym), lockPx = g.entry + g.dir * g.entry * want / 100 / lev, first = !g.locked;
        if (upl < g.margin * want / 100) { // already back below that level: a locked trade closes now; an unlocked one (e.g. after lowering the lock) waits to get back there
          if (g.locked && upl > 0) await closeGroup(g, `profit lock: fell back to +${want}%`);
        } else try { for (const id of alive) await broker.setStop(id, g.sym, lockPx); g.locked = true; g.lockPct = want; g.lockAt = lockPx; save();
          if (first) await notify(`Profit locked: ${m.name}`, `It reached +${NP.lock}% of the money committed. If it falls back there (${core.fp(lockPx, g.entry)}), it closes with about +${core.money(lockAmt)}. If it keeps rising, the lock follows ${trail}% behind the best profit, with no fixed take-profit. It stays open through the midnight close.`, { sym: g.sym, kind: 'tp1', dir: g.dir }); }
        catch (e) { // the price may already be back below the new lock level: close now while still in profit; otherwise try again next check
          if (upl > 0 && upl <= g.margin * want / 100) await closeGroup(g, `profit lock: fell back to +${want}%`); else noteErr('Profit lock: ' + e.message); }
      }
    }
    // first half finished while the second is still running
    if (g.tradeIds.length === 2 && alive.length === 1 && alive[0] === g.tradeIds[1] && !g.beMoved) {
      const first = await broker.trade(g.tradeIds[0]);
      if (first.realizedPL > 0) {
        try { await broker.setStop(g.tradeIds[1], g.sym, g.entry); g.beMoved = true; save();
          await notify(`Target 1 hit: ${m.name}`, `Banked ${core.money(first.realizedPL)} on the first half. Easy Odds moved the stop on the rest to your entry price, so it can no longer lose.`, { sym: g.sym, kind: 'tp1', dir: g.dir }); }
        catch (e) { noteErr('Move stop: ' + e.message); }
      }
    }
    if (!alive.length) {
      let pl = 0; g.exits = [];
      let fin = 0; for (const id of g.tradeIds) { try { const t = await broker.trade(id); const f = t.financing || 0; pl += t.realizedPL + f; fin += f; g.exits.push({ id, price: t.closePrice, pl: t.realizedPL + f }); } catch (e) {} }
      g.financing = fin; // overnight holding costs (or credits), included in the result
      // how it closed: compare each exit with the stop / targets (within a quarter of the stop distance)
      const near = (a, b) => a != null && b != null && Math.abs(a - b) <= Math.abs(g.entry - g.sl) * .25;
      if (g.mode === 'profit') { const tol = Math.abs(g.entry * (g.lockPct || EIOCore.poOf(settings).lock) / 100 / core.leverage(g.sym)) * .25;
        g.how = g.flags.closedBy || g.exits.map(x => g.locked && Math.abs(x.price - g.lockAt) <= tol ? `profit lock (+${g.lockPct ?? EIOCore.poOf(settings).lock}%)` : Math.abs(x.price - g.sl) <= tol ? `disaster stop (−${g.po.disaster}%)` : 'other').join(' + '); }
      else g.how = g.flags.closedBy || g.exits.map(x => near(x.price, g.tp2) || near(x.price, g.tp1) ? 'target' : g.beMoved && near(x.price, g.entry) ? 'stop at entry' : near(x.price, g.sl) ? 'stop loss' : 'other').join(' + ');
      g.R = g.riskAmt ? pl / g.riskAmt : null;
      g.closed = true; g.closedAt = Date.now(); g.pl = pl;
      if (g.mode === 'profit' && st.po && !g.flags.reversed) {
        st.po.permits = Math.min(st.po.permits + 1, g.po.slots - core.groups().filter(x => x.mode === 'profit' && !x.bonus).length); // the slot is free again
        if (pl <= 0) { st.po.rest = st.po.rest || {}; st.po.rest[g.sym] = nextCutAfter(Date.now()); } // after a loss the slot goes to another market with a confirmed signal; this market waits until the next close time
      }
      save();
      const how = g.mode === 'profit' ? ` (${g.how})` : g.flags.closedBy ? ` (${g.flags.closedBy})` : pl > 0 ? '' : ' — the stop loss did its job and kept the loss small';
      await notify(`Trade finished: ${m.name} ${pl >= 0 ? '+' : ''}${core.money(pl)}`, `Your ${g.dir > 0 ? 'BUY' : 'SELL'} is fully closed${how}.`, { sym: g.sym, kind: 'closed', dir: pl >= 0 ? 1 : -1 });
      continue;
    }
    if (g.mode === 'profit') { // no early close on a turn; but losing trades are closed after 3 days, and before the weekend
      const NP = EIOCore.poOf(settings), upl = (g.live || []).reduce((a, t) => a + (t.upl || 0), 0);
      if (upl < 0 && st.openBySym?.[g.sym] !== false) {
        if (Date.now() - g.openedAt > NP.maxDays * 864e5) await closeGroup(g, `time limit: still losing after ${NP.maxDays} days`);
        else if (NP.weekendClose && weekendSoon(g.sym)) await closeGroup(g, 'weekend rule: losing trade closed before the weekend');
      }
      continue;
    }
    if (Date.now() - g.openedAt > 24 * 36e5 && st.openBySym?.[g.sym] !== false) { // keeps trying each check until it is closed (e.g. if the first try hit a closed market)
      await closeGroup(g, 'closed after 24 hours as planned');
      if (!g.flags.time) { g.flags.time = 1; save(); await notify(`Closing ${m.name} after 24 hours`, 'It didn\'t reach the stop or the target in time, so Easy Odds closed it as planned.', { sym: g.sym, kind: 'time' }); }
    }
    const p = st.data[g.sym]?.plan;
    if (p && p.dir === -g.dir && p.cr >= 2 && !g.flags.flip) {
      g.flags.flip = 1; save();
      if (settings.autoTrade && g.auto) { await closeGroup(g, 'closed early because the market turned'); await notify(`Closed ${m.name} early`, 'The market turned against the trade, so auto-trading closed it.', { sym: g.sym, kind: 'flip' }); }
      else await notify(`${m.name} has turned against your ${g.dir > 0 ? 'BUY' : 'SELL'}`, 'Easy Odds now sees a setup in the other direction. Open Easy Odds to close the trade early if you want to.', { sym: g.sym, kind: 'flip', dir: -g.dir });
    }
  }
}
// ---------- Profit-only strategy: midnight close of winners, new-day refill, safety net ----------
const poGroups = () => core.groups().filter(g => g.mode === 'profit');
const poUpl = g => (g.live || []).reduce((a, t) => a + (t.upl || 0), 0);
// local minute of the day for a timestamp, with the time-zone offset cached per hour (fast enough for thousands of bars)
const tzCache = new Map();
function tzMin(t) {
  const key = settings.tz + Math.floor(t / 36e5); let off = tzCache.get(key);
  if (off == null) { const { date, hm } = localHM(t), [Y, M, D] = date.split('-').map(Number), [h, m] = hm.split(':').map(Number);
    off = Math.round((Date.UTC(Y, M - 1, D, h, m) - Math.floor(t / 6e4) * 6e4) / 6e4); if (tzCache.size > 50000) tzCache.clear(); tzCache.set(key, off); }
  const mins = Math.floor(t / 6e4) + off; return ((mins % 1440) + 1440) % 1440;
}
// profit-close times (local): winners are closed at each, then empty slots can be refilled until the next one
function localHM(t) { const f = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: settings.tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t)).map(x => [x.type, x.value])); return { date: `${f.year}-${f.month}-${f.day}`, hm: `${f.hour}:${f.minute}` }; }
// the latest profit-close moment at or before t (midnight, or just before the New York close): its key and kind
function poCutAt(t = Date.now()) { const P = EIOCore.poOf(settings), c = [...EIOCore.poCutsOn(settings.tz, t - 864e5, P), ...EIOCore.poCutsOn(settings.tz, t, P)].filter(x => x.t <= t).pop();
  return c ? { key: String(c.t), kind: c.kind } : { key: 'none', kind: null }; }
const poCut = t => poCutAt(t).key;
function nextCutAfter(t) { const P = EIOCore.poOf(settings); const c = [...EIOCore.poCutsOn(settings.tz, t, P), ...EIOCore.poCutsOn(settings.tz, t + 864e5, P)].find(x => x.t > t); return c ? c.t : t + 864e5; }
// for the replay: which profit-close moment (if any) falls inside [t0, t1)
const cutCache = new Map();
function cutIn(t0, t1) { const day = Math.floor(t0 / 864e5); let list = cutCache.get(settings.tz + day);
  if (!list) { const P = EIOCore.poOf(settings); list = [...EIOCore.poCutsOn(settings.tz, t0 - 864e5, P), ...EIOCore.poCutsOn(settings.tz, t0, P), ...EIOCore.poCutsOn(settings.tz, t0 + 864e5, P)]; if (cutCache.size > 5000) cutCache.clear(); cutCache.set(settings.tz + day, list); }
  const c = list.find(x => x.t >= t0 && x.t < t1); return c ? c.kind : null; }
function poReset() { const P = EIOCore.poOf(settings); st.po = { cut: poCut(), permits: Math.max(0, P.slots - poGroups().filter(g => !g.bonus).length), pausedUntil: st.po?.pausedUntil || 0 }; }
async function poCheck() {
  const list = poGroups(); if (settings.strategy !== 'profit' && !list.length) return;
  const P = EIOCore.poOf(settings); if (!st.po) poReset();
  if (st.po.cut !== poCut()) { // a profit-close time (midnight, 8:25 am): close trades in profit, then refill the empty slots
    let closed = 0, closedN = 0, sum = 0, kept = 0; const mid = poCutAt().kind === 'midnight' && st.po.cut !== 'old';
    for (const g of list) { const u = poUpl(g), open = st.openBySym ? st.openBySym[g.sym] !== false : true;
      if (mid && u > 0 && (g.locked || u >= g.margin * P.lock / 100)) { kept++; continue; } // midnight: a trade already past the profit lock keeps running on its trailing lock
      if (u > 0 && open) { await closeGroup(g, `${poCutAt().kind === 'midnight' ? 'midnight' : 'morning'} close: closed in profit`); closed++; sum += u; if (!g.bonus) closedN++; } }
    const kind = st.po.cut === 'old' ? null : poCutAt().kind;
    st.po.hold = kind === 'morning' ? { at: +poCutAt().key || Date.now(), closed: {}, ok: {} } : null; // after the morning close: wait for the next trading period (timed from the close itself, in case the server was asleep)
    st.po.cut = poCut(); st.po.permits = Math.max(0, P.slots - (list.filter(g => !g.bonus).length - closedN)); save();
    if (closed) await notify('Profit-only: profits closed', `Closed ${closed} trade${closed > 1 ? 's' : ''} in profit (about +${core.money(sum)}).${kept ? ` ${kept} past the +${P.lock}% profit lock kept running on its trailing lock.` : ''} ${list.length - closed - kept} losing trade${list.length - closed - kept === 1 ? '' : 's'} kept open. Up to ${st.po.permits} new position${st.po.permits === 1 ? '' : 's'} can open ${st.po.hold ? 'once markets reopen after the daily break' : 'now'}.`, { kind: 'info' });
  }
  const H = st.po.hold;
  if (H) { // a market counts as reopened once the app has seen it closed for its daily break and open again
    for (const sym of settings.watch) { const o = st.openBySym ? st.openBySym[sym] !== false : true; if (!o) H.closed[sym] = 1; else if (H.closed[sym]) H.ok[sym] = 1; }
    if (Date.now() - H.at > 90 * 6e4) st.po.hold = null; // every market's daily break is over within 90 minutes of the morning close
  }
  const total = list.reduce((a, g) => a + poUpl(g), 0);
  if (list.length && st.account && total <= -st.account.balance * P.net / 100) { // safety net
    for (const g of list) await closeGroup(g, `safety net: Profit-only trades down ${P.net}% together`);
    st.po.pausedUntil = localMidnightAfter(Date.now()); save();
    await notify('Profit-only safety net', `The Profit-only trades together lost ${core.money(-total)} (${P.net}% of your balance), so Easy Odds closed them all. The strategy rests until ${core.tloc(st.po.pausedUntil)}.`, { kind: 'kill' });
  }
}
// ---------- monthly loss limit: -6% halves trade sizes, -10% stops auto-trading until you switch it back on ----------
async function checkHalt() { if (st.haltUntil && Date.now() >= st.haltUntil) { st.haltUntil = 0; save(); if (settings.autoTrade) await notify('New trading period: auto-trading restarted', 'The pause after you closed all trades has ended. Easy Odds is looking for trades again.', { kind: 'info', silent: true }); } }
async function checkMonthly() {
  if (!st.account) return; const mk = localDay().slice(0, 7), M = st.month = st.month || {};
  if (M.key !== mk) { st.month = { key: mk, start: st.account.balance }; save(); return; }
  const pl = performance().month.pl + core.openLoss(), pct = pl / (M.start || st.account.balance) * 100; M.pct = pct;
  if (pct <= -6 && !M.half) { M.half = true; save(); await notify('This month is down 6%', `Easy Odds' trades are down ${core.money(-pl)} this month, so every new trade is half size until next month.`, { kind: 'pause' }); }
  if (pct <= -10 && !M.stopped && !M.ack) { M.stopped = true; if (settings.autoTrade) settings.autoTrade = false; save();
    await notify('Auto-trading stopped for the month', `Easy Odds' trades are down ${pct.toFixed(1)}% this month. Auto-trading is off until you switch it back on. Successful traders avoid double-digit losing months.`, { kind: 'kill' }); }
  st.monthHalf = M.half ? mk : null;
}
// ---------- results per strategy; a strategy that loses over its last 30+ trades is paused ----------
function strategyStats() {
  const by = {}; for (const g of st.groups.filter(g => g.closed && g.closedAt).sort((a, b) => a.closedAt - b.closedAt)) { const k = (g.mode === 'profit' ? 'Profit-only ' : '') + (g.strategy || 'trend'); (by[k] = by[k] || []).push(g); }
  const out = {}, paused = {};
  for (const [k, list] of Object.entries(by)) { const L = list.slice(-50), Rs = L.map(g => g.R).filter(r => r != null && isFinite(r)), weeks = {};
    for (const g of L) { const w = keyOf.week(g.closedAt); weeks[w] = (weeks[w] || 0) + (g.pl || 0); }
    const o = { n: L.length, win: L.filter(g => g.pl > 0).length / L.length, avgR: Rs.length ? Rs.reduce((a, r) => a + r, 0) / Rs.length : 0, pl: L.reduce((a, g) => a + (g.pl || 0), 0), worst: Math.min(...L.map(g => g.pl || 0)), worstWeek: Math.min(0, ...Object.values(weeks)) };
    out[k] = o; if (o.n >= 30 && o.avgR < 0) paused[k] = { n: o.n, avgR: o.avgR }; }
  st.stratStats = out; st.stratPaused = paused;
}
function weekendSoon(sym) { const t = Date.now(); return core.symOpen(sym, new Date(t)) && !core.symOpen(sym, new Date(t + 30 * 6e4)) && core.nextOpen(t + 30 * 6e4, sym) - t > 24 * 36e5; }
// ---------- overnight safeguards for auto-trading ----------
function localMidnightAfter(t) { // next midnight in the user's time zone (15-minute steps cover half-hour zones like Adelaide)
  const day = new Date(t).toLocaleDateString('en-CA', { timeZone: settings.tz }); let c = Math.ceil(t / 9e5) * 9e5;
  while (new Date(c).toLocaleDateString('en-CA', { timeZone: settings.tz }) === day) c += 9e5; return c;
}
const isToday = t => t && new Date(t).toLocaleDateString('en-CA', { timeZone: settings.tz }) === localDay();
const autoToday = () => st.groups.filter(g => g.auto && isToday(g.openedAt)).length;
function lossStreak() { let n = 0; for (const g of st.groups.filter(g => g.closed && isToday(g.closedAt)).sort((a, b) => b.closedAt - a.closedAt)) { if (g.pl < 0) n++; else break; } return n; }
function autoNote(sym, kind, msg) { (st.autoNote = st.autoNote || {})[sym] = { t: Date.now(), kind, msg, dir: st.data[sym]?.plan?.dir || 0 }; }
function nextPeriod() { return core.nextPeriodStart('EUR_USD'); } // when markets reopen after the next daily close (or the weekend)
function autoBlock(sym) {
  if (Date.now() < (st.haltUntil || 0)) return `Paused until the next trading period (${core.tloc(st.haltUntil)}): you closed all trades. It restarts by itself then.`;
  const tp = targetPause(); if (tp) return `The ${tp === 'day' ? 'daily' : tp === 'week' ? 'weekly' : 'monthly'} profit target is reached, so auto-trading is resting for the rest of ${PERIOD[tp]} to keep the profit.`;
  if (settings.strategy === 'profit') { if (st.po && st.po.pausedUntil > Date.now()) return `Profit-only is resting until ${core.tloc(st.po.pausedUntil)} after the safety net closed its trades.`; }
  else if (Date.now() < st.pausedUntil) return `Auto-trading is paused until ${core.tloc(st.pausedUntil)} after ${settings.lossPause} losses in a row.`;
  if (settings.strategy !== 'profit' && settings.maxPerDay && autoToday() >= settings.maxPerDay) return `Already placed ${settings.maxPerDay} automatic trades today (your daily maximum).`;
  if (settings.goodSessions && settings.strategy !== 'profit') { // Profit-only uses its own time-of-day check from its replay
    const s = core.sessionOf(Date.now()), r = (st.data[sym]?.pat?.sessions || []).find(x => x.k === s);
    if (r && r.n >= 5 && r.avg < 0) return `Signals on ${core.meta(sym).name} have lost money during the ${s} session lately, so Easy Odds waits for a better session.`;
  }
  return null;
}
async function checkLossPause() {
  if (!settings.lossPause || settings.strategy === 'profit' || Date.now() < st.pausedUntil) return; // Profit-only uses its slots and safety net instead
  if (lossStreak() >= settings.lossPause) {
    st.pausedUntil = localMidnightAfter(Date.now()); save();
    await notify('Auto-trading paused for today', `${settings.lossPause} losing trades in a row. Losing streaks happen; pausing stops a bad day turning into a very bad one. It restarts automatically at midnight.`, { kind: 'pause' });
  }
}
// ---------- profit & loss statements and targets ----------
const dayOf = t => new Date(t).toLocaleDateString('en-CA', { timeZone: settings.tz });           // YYYY-MM-DD in the user's zone
const monthOf = t => dayOf(t).slice(0, 7);                                                       // YYYY-MM
function weekOf(t) { // date (YYYY-MM-DD) of the Monday that starts t's week, in the user's zone
  const d = new Date(dayOf(t) + 'T00:00:00Z'), wd = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - wd); return d.toISOString().slice(0, 10);
}
const keyOf = { day: dayOf, week: weekOf, month: monthOf };
function stats(list) {
  const pls = list.map(g => g.pl || 0), wins = pls.filter(x => x > 0), losses = pls.filter(x => x < 0), sum = a => a.reduce((x, y) => x + y, 0);
  return { n: list.length, wins: wins.length, losses: losses.length, winRate: list.length ? wins.length / list.length : 0, pl: sum(pls),
    avgWin: wins.length ? sum(wins) / wins.length : 0, avgLoss: losses.length ? sum(losses) / losses.length : 0, best: pls.length ? Math.max(...pls) : 0, worst: pls.length ? Math.min(...pls) : 0 };
}
const closedIn = (kind, key) => st.groups.filter(g => g.closed && g.closedAt && !(g.flags && g.flags.closedBy === 'belonged to the previous account') && (kind === 'all' || keyOf[kind](g.closedAt) === key));
const cashIn = (kind, key) => st.cash.filter(c => kind === 'all' || keyOf[kind](c.t) === key);
function board() { // leaderboard: finished trades' profit/loss per market, best first
  const now = Date.now(), out = {};
  for (const k of ['week', 'month', 'all']) { const by = {};
    for (const g of closedIn(k, k === 'all' ? null : keyOf[k](now))) { const b = by[g.sym] = by[g.sym] || { sym: g.sym, name: core.meta(g.sym).name, n: 0, won: 0, pl: 0, best: null, worst: null }; const pl = g.pl || 0; b.n++; if (pl > 0) b.won++; b.pl += pl; b.best = b.best == null ? pl : Math.max(b.best, pl); b.worst = b.worst == null ? pl : Math.min(b.worst, pl); }
    out[k] = Object.values(by).sort((a, b) => b.pl - a.pl); }
  return out;
}
function performance() {
  const now = Date.now(), tgt = { day: settings.targetDay, week: settings.targetWeek, month: settings.targetMonth }, out = {};
  for (const k of ['day', 'week', 'month', 'all']) { const s = stats(closedIn(k, k === 'all' ? null : keyOf[k](now))); s.target = tgt[k] || 0; s.hit = !!(s.target && s.pl >= s.target);
    const c = cashIn(k, k === 'all' ? null : keyOf[k](now)); s.deposits = c.filter(x => x.amount > 0).reduce((a, x) => a + x.amount, 0); s.withdrawals = c.filter(x => x.amount < 0).reduce((a, x) => a + x.amount, 0); out[k] = s; }
  return out;
}
function targetPlan() { // what is realistic, from the app's own recent signal history and the current settings
  let n = 0, R = 0, days = 0;
  for (const sym of settings.watch) { const bt = st.data[sym]?.a?.bt; if (!bt || !bt.n) continue; n += bt.n; R += bt.avgR * bt.n; days = Math.max(days, bt.days); }
  if (!n || !days || !st.account) return null;
  const avgR = R / n, perTradingDay = n / days * 7 / 5, trades = Math.min(perTradingDay, settings.maxPerDay), riskAmt = st.account.balance * settings.risk / 100;
  const day = trades * avgR * riskAmt;
  return { avgR, tradesPerDay: trades, riskAmt, day, week: day * 5, month: day * 21, basisDays: Math.round(days), basisTrades: n };
}
function targetReached() { // 'day' | 'week' | 'month' once a target has been reached this period (stays reached even if later trades lose)
  const now = Date.now(); st.targetsHit = st.targetsHit || {};
  for (const k of ['day', 'week', 'month']) if (st.targetsHit[k + ':' + keyOf[k](now)]) return k; return null;
}
function targetPause() { return null; } // the app never rests after a profit target any more; it keeps trading (optionally more carefully)
if (settings.afterTarget === 'stop') settings.afterTarget = 'continue';
function applyTargetMode() { // smaller take-profits (and optionally half size) after a target, if chosen
  const k = targetReached(); st.reduce = k && settings.afterTarget === 'halfTP' ? { tp: .5, size: 1 } : k && settings.afterTarget === 'halfBoth' ? { tp: .5, size: .5 } : null;
}
const PERIOD = { day: 'today', week: 'this week', month: 'this month' };
async function checkTargets() {
  const p = performance(), now = Date.now(); st.targetsHit = st.targetsHit || {};
  for (const k of ['day', 'week', 'month']) {
    const key = k + ':' + keyOf[k](now);
    if (p[k].hit && !st.targetsHit[key]) {
      st.targetsHit[key] = 1; save();
      await notify(`${k === 'day' ? 'Daily' : k === 'week' ? 'Weekly' : 'Monthly'} profit target reached`, `+${core.money(p[k].pl)} ${PERIOD[k]} (target ${core.money(p[k].target)}).${settings.afterTarget === 'stop' && settings.autoTrade ? ` Auto-trading is resting for the rest of ${PERIOD[k]} to keep the profit.` : settings.afterTarget === 'halfTP' ? ' From now on take-profits are 50% closer.' : settings.afterTarget === 'halfBoth' ? ' From now on trades are half size with take-profits 50% closer.' : ''}`, { kind: 'target', dir: 1 });
    }
  }
}
function cashText(kind, key) { const c = cashIn(kind, key), d = c.filter(x => x.amount > 0).reduce((a, x) => a + x.amount, 0), w = c.filter(x => x.amount < 0).reduce((a, x) => a + x.amount, 0); return (d ? ` Deposits +${core.money(d)}.` : '') + (w ? ` Withdrawals ${core.money(w)}.` : ''); }
function statementText(title, s, target) {
  if (!s.n) return `${title}: no trades finished.`;
  return `${title}: ${s.n} trade${s.n > 1 ? 's' : ''}, ${s.wins} won (${Math.round(s.winRate * 100)}%), total ${s.pl >= 0 ? '+' : ''}${core.money(s.pl)}. Best ${s.best >= 0 ? '+' : ''}${core.money(s.best)}, worst ${core.money(s.worst)}.${target ? ` Target ${core.money(target)}: ${s.pl >= target ? 'reached' : `${Math.max(0, Math.round(s.pl / target * 100))}% of the way`}.` : ''}`;
}
// Weekly "pay yourself" reminder: the app never moves money; it tells you how much your rule says to withdraw.
async function payYourself(now) {
  if (!settings.sweepOn) return; const wk = weekOf(now - 7 * 864e5);
  if (st.sweep && st.sweep.week === wk) return;
  const s = stats(closedIn('week', wk)), amt = s.pl > 0 ? Math.floor(s.pl * settings.sweepPct / 100) : 0;
  st.sweep = { week: wk, pl: s.pl, amount: amt, at: now }; save();
  if (amt > 0) await notify(`Pay yourself: withdraw ${core.money(amt)}`, `Last week's trading profit was +${core.money(s.pl)}. Your rule is to withdraw ${settings.sweepPct}%, which is ${core.money(amt)}. Tap to open OANDA and request the withdrawal; Easy Odds records it automatically.`, { kind: 'sweep', url: 'https://hub.oanda.com/', dir: 1 });
  else await notify('No withdrawal this week', `Last week's trading result was ${s.pl >= 0 ? '+' : ''}${core.money(s.pl)}, so there is no profit to withdraw. Your rule will check again next Monday.`, { kind: 'sweep', silent: true });
}
async function dailySummary() {
  const now = Date.now(), h = +new Date(now).toLocaleString('en-US', { timeZone: settings.tz, hour: 'numeric', hourCycle: 'h23' }) % 24;
  const hour = settings.summaryHour < 0 ? 7 : settings.summaryHour;
  if (h < hour || st.summaryDay === localDay()) return; // also sent later in the day if the app was down at that hour
  st.summaryDay = localDay(); save();
  if (settings.summaryHour < 0) { const wd0 = new Date(now).toLocaleDateString('en-US', { timeZone: settings.tz, weekday: 'short' }); if (wd0 === 'Mon') await payYourself(now); return; }
  const y = now - 24 * 36e5, a = st.account, open = core.groups().length;
  await notify('Daily statement', `${statementText('Yesterday', stats(closedIn('day', dayOf(y))), settings.targetDay)}${cashText('day', dayOf(y))} ${open ? `${open} trade${open > 1 ? 's' : ''} still open.` : 'Nothing open.'} Balance ${core.money(a ? a.balance : null)}.`, { kind: 'summary' });
  const wd = new Date(now).toLocaleDateString('en-US', { timeZone: settings.tz, weekday: 'short' });
  if (wd === 'Mon') await payYourself(now);
  if (settings.weeklyReport && wd === 'Mon') await notify('Weekly statement', statementText('Last week', stats(closedIn('week', weekOf(now - 7 * 864e5))), settings.targetWeek) + cashText('week', weekOf(now - 7 * 864e5)), { kind: 'summary' });
  if (settings.monthlyReport && dayOf(now).endsWith('-01')) { const lm = now - 2 * 864e5; await notify('Monthly statement', statementText(`Last month (${monthOf(lm)})`, stats(closedIn('month', monthOf(lm))), settings.targetMonth) + cashText('month', monthOf(lm)), { kind: 'summary' }); }
}
function statementCSV(kind) {
  const now = Date.now(), list = closedIn(kind, kind === 'all' ? null : keyOf[kind](now)).sort((a, b) => a.closedAt - b.closedAt);
  const ccy = st.account ? st.account.currency : 'AUD', q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Opened', 'Closed', 'Market', 'Side', 'Strategy', 'Confidence', 'Score', 'Units', 'Planned entry', 'Filled at', 'Stop', 'Target 1', 'Target 2', 'Exit price(s)', 'How it closed', 'Risk %', 'Amount risked', 'Result in R', 'Opened by', 'Reasons', 'Warnings', `Financing (${ccy})`, `Result (${ccy})`].map(q).join(',')];
  const px = v => v == null ? '' : (+v).toFixed(v >= 100 ? 2 : v >= 10 ? 3 : 5);
  const fmtT = t => new Date(t).toLocaleString('en-AU', { timeZone: settings.tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  for (const g of list) rows.push([fmtT(g.openedAt), fmtT(g.closedAt), core.meta(g.sym).name, g.dir > 0 ? 'Buy' : 'Sell', g.strategy || '', g.conf || '', g.score ?? '', g.units, px(g.plannedEntry), px(g.entry), px(g.sl), px(g.tp1), px(g.tp2), (g.exits || []).map(x => px(x.price)).join(' / '), g.how || '', g.riskPct ?? '', g.riskAmt != null ? g.riskAmt.toFixed(2) : '', g.R != null ? g.R.toFixed(2) : (g.riskAmt ? (g.pl / g.riskAmt).toFixed(2) : ''), g.auto ? 'Auto-trading' : 'You', (g.why || []).join('; '), (g.warn || []).join('; '), (g.financing || 0).toFixed(2), (g.pl || 0).toFixed(2)].map(q).join(','));
  const cash = cashIn(kind, kind === 'all' ? null : keyOf[kind](now));
  if (cash.length) { rows.push('', [q('Deposits and withdrawals (not profit or loss)')].join(',')); for (const c of cash) rows.push([q(fmtT(c.t)), '', q(c.amount >= 0 ? 'Deposit' : 'Withdrawal'), '', '', '', '', '', '', '', c.amount.toFixed(2)].join(',')); }
  const s = stats(list);
  rows.push('', [q('Trades'), s.n].join(','), [q('Won'), s.wins].join(','), [q('Win rate'), (s.winRate * 100).toFixed(1) + '%'].join(','), [q(`Total (${ccy})`), s.pl.toFixed(2)].join(','));
  return '﻿' + rows.join('\r\n');
}
function isFresh(sym) { const p = st.data[sym]?.plan, prev = st.last[sym]; if (!p) return false; return p.go && p.cr >= settings.alertRank && (!prev || (prev.cr ?? 0) < settings.alertRank || prev.dir !== p.dir); }
function markSeen(sym) { const p = st.data[sym]?.plan; if (p) st.last[sym] = { cr: p.go ? p.cr : 0, dir: p.dir }; }

// ---------- main loop ----------
let busy = false;
// a phase that fails (e.g. OANDA slow to answer) is reported and the rest of the check still runs
async function phase(name, fn) { try { await fn(); return true; } catch (e) { noteErr(`${name}: ${e.message}`); return false; } }
async function tick(force) {
  if (busy) return; busy = true;
  try {
    const forceOpen = MOCK && !process.env.MOCK_CLOSED;
    if (MOCK) broker.advance && broker.advance();
    const acctOk = await phase('Account', () => withRetry(refreshAccount));
    // market hours, then the broker's own "tradeable" flag (catches holidays and unscheduled pauses)
    await phase('Prices', async () => { const pr = await withRetry(() => broker.pricing(settings.watch)); st.tradeable = Object.fromEntries(Object.entries(pr).map(([k, v]) => [k, v.tradeable !== false])); });
    st.openBySym = Object.fromEntries(settings.watch.map(s => [s, forceOpen || (core.marketOpen(null, s) && !(st.tradeable && st.tradeable[s] === false))]));
    const open = forceOpen || Object.values(st.openBySym).some(Boolean); st.marketOpenNow = open;
    // also due as soon as a 15-minute candle has closed (a few seconds after, so OANDA has marked it finished)
    const due = force || MOCK || Date.now() - st.lastBars >= REFRESH_MIN * 6e4 || Math.floor((Date.now() - CLOSE_DELAY) / 9e5) > Math.floor((st.lastBars - CLOSE_DELAY) / 9e5);
    const noData = settings.watch.some(sym => !st.data[sym] || !st.data[sym].a);
    if ((open && due) || force || (noData && Date.now() - st.lastBars >= 6e4)) await phase('Markets', refreshMarkets); // weekends: still load Friday's prices once
    applyTargetMode(); for (const sym of settings.watch) core.decide(sym);
    const tradesOk = await phase('Open trades', manageTrades);
    if (tradesOk) await phase('Profit-only', poCheck);
    for (const sym of settings.watch) core.decide(sym); // groups may have changed
    if (open && acctOk && tradesOk) await phase('Auto-trading', async () => {
        const prio = sym => { const p = st.data[sym]?.plan, bt = st.data[sym]?.a?.bt, h = p?.poHist?.x; if (p?.mode === 'profit') return (p.cr * 10) + (h && h.n >= 10 ? Math.max(-5, Math.min(5, h.avg / 2)) : 0); return (p ? p.cr * 10 : 0) + (bt && bt.n >= 15 ? Math.max(-5, Math.min(5, bt.avgR * 5)) : 0); };
        // Profit-only with auto-trading: any market that still passes every check can fill a free position, not just brand-new signals,
        // so after profits are banked (close times, profit lock) a still-good opportunity is reopened straight away
        const poAuto = settings.strategy === 'profit' && settings.autoTrade;
        const ready = sym => { const p = st.data[sym]?.plan; return !!(poAuto && p && p.go && p.mode === 'profit' && p.cr >= settings.alertRank); };
        const fresh = settings.watch.filter(sym => isFresh(sym) || ready(sym)).sort((a, b) => prio(b) - prio(a)); // best expected payoff first
        for (const sym of settings.watch) if (!fresh.includes(sym)) markSeen(sym);
        for (const sym of fresh) {
          // news check runs in the background so open trades keep being managed meanwhile; this market waits for it
          // (a check that failed isn't retried for 10 minutes, so a broken news check never blocks trading)
          const ai = st.ai[sym]; if (researching[sym]) continue;
          if (process.env.ANTHROPIC_API_KEY && (!ai || Date.now() - ai.ts > 36e5) && !(researchTried[sym] > Date.now() - 10 * 6e4)) {
            researchTried[sym] = Date.now(); research(sym).then(() => { if (st.ai[sym] && st.ai[sym].ts >= researchTried[sym]) delete researchTried[sym]; tick(); }); continue; }
          core.decide(sym); const isNew = isFresh(sym), again = !isNew && ready(sym); markSeen(sym); if (!isNew && !again) continue;
          const la = st.lastAlert[sym], p = st.data[sym].plan, m = core.meta(sym);
          if (again) { // reopening a still-good opportunity: quietly, no repeat alerts
            if (autoBlock(sym)) continue;
            try { await placeTrade(sym, null, true); autoNote(sym, 'placed', 'Reopened after profits were banked'); } catch (e) { log('reopen skipped', sym, e.message); autoNote(sym, 'skip', e.message); }
            core.decide(sym); continue;
          }
          if (la && la.dir === p.dir && Date.now() - la.t < 2 * 36e5 && !MOCK) continue;
          st.lastAlert[sym] = { dir: p.dir, t: Date.now() };
          const blocked = settings.autoTrade ? autoBlock(sym) : null;
          if (settings.autoTrade && !blocked) { try { await placeTrade(sym, null, true); autoNote(sym, 'placed', 'Placed by auto-trading'); } catch (e) { autoNote(sym, 'skip', e.message); await notify(`Auto-trade skipped: ${m.name}`, e.message, { sym, kind: 'skip', silent: true }); } }
          else if (blocked) { autoNote(sym, 'skip', blocked); await notify(`Skipped: ${p.dir > 0 ? 'BUY' : 'SELL'} ${m.name}`, `${blocked} No trade placed.`, { sym, kind: 'skip', silent: true }); }
          else { autoNote(sym, 'alert', 'Auto-trading is off, so Easy Odds sent you an alert instead'); await notify(`${p.dir > 0 ? 'BUY' : 'SELL'} ${m.name} now · ${p.conf} confidence`, `${p.why.slice(0, 2).join('. ')}. Open Easy Odds and tap "Place this trade" — it sets the stop and targets for you.`, { sym, kind: 'signal', dir: p.dir }); }
        }
    });
    await phase('Daily checks', async () => { strategyStats(); await checkHalt(); await checkMonthly(); await checkLossPause(); await checkTargets(); applyTargetMode(); for (const sym of settings.watch) core.decide(sym); await dailySummary(); });
    await watchOutage(acctOk && tradesOk);
    if (acctOk && tradesOk) st.lastUpdate = Date.now(); save();
  } catch (e) { noteErr(e.message); }
  finally { busy = false; }
}
// tell the phone when OANDA can't be reached for more than 5 minutes, and when it's back
async function watchOutage(ok) {
  if (ok) { if (st.outAlerted) await notify('Connected to OANDA again', 'Easy Odds is managing your trades again.', { kind: 'info' }); st.outSince = 0; st.outAlerted = false; return; }
  st.outSince = st.outSince || Date.now();
  if (!st.outAlerted && Date.now() - st.outSince > 5 * 6e4) { st.outAlerted = true; await notify("Can't reach OANDA", 'For more than 5 minutes Easy Odds could not read your account or trades. Stops and profit locks already set at OANDA still protect your trades. Easy Odds keeps retrying.', { kind: 'pause' }); }
}

// ---------- state for the app ----------
function chartFor(sym) {
  const d = st.data[sym]; if (!d || !d.a) return null; const a = d.a, out = {}; let N = 200; // 15m: ~2 days, 1h: ~8 days, 4h: ~33 days of history to slide back through
  const pack = (bars, e20, e50, extra) => { const s0 = Math.max(0, bars.length - N); return { b: bars.slice(s0).map(x => [x.t, x.o, x.h, x.l, x.c]), e20: e20.slice(s0), e50: e50.slice(s0), ...(extra ? extra(s0) : {}) }; };
  out['15m'] = pack(a.bars, a.e20, a.e50, s0 => ({ sc: a.scores.slice(s0).map(x => x ? [Math.round(x.score), +x.rsi.toFixed(0), +x.adx.toFixed(0), x.atr] : null) }));
  if (d.forming) { const f = d.forming, o = out['15m']; o.b.push([f.t, f.o, f.h, f.l, f.c]); o.e20.push(NaN); o.e50.push(NaN); o.sc.push(null); } // the candle still forming: shown, not used for decisions
  out['1h'] = pack(a.H1.bars, a.h1e20, a.h1e50); out['4h'] = pack(a.H4.bars, a.h4e20, a.h4e50);
  const t0 = out['15m'].b[0][0]; out.marks = a.bt.trades.filter(t => t.t >= t0).map(t => [t.t, t.dir, +t.R.toFixed(2), 'trend']);
  if (settings.rebound && a.reb) out.marks.push(...a.reb.bt.trades.filter(t => t.t >= t0).map(t => [t.t, t.dir, +t.R.toFixed(2), 'rebound']));
  return out;
}
// What each open trade commits: volume, margin held by the broker, full market value, money still at risk
function tradeView(g) {
  const m = core.meta(g.sym), live = g.live && g.live.length ? g.live : null, units = live ? live.reduce((a, t) => a + Math.abs(t.units), 0) : g.units;
  const d = st.data[g.sym], price = (st.live && st.live[g.sym] && st.live[g.sym].mid) || (d && d.a ? d.a.s.c[d.a.n - 1] : g.entry);
  const q = core.quoteToUSD(g.sym, price), usdPer = st.fxUSD || null;
  const value = q && usdPer ? units * price * q / usdPer : null;
  const margin = live && live.some(t => t.margin != null) ? live.reduce((a, t) => a + (t.margin || 0), 0) : null;
  let atRisk = 0; if (q && usdPer) for (const t of (live || [{ units: g.dir * units, sl: g.beMoved ? g.entry : g.sl }])) { const sl = t.sl ?? g.sl; atRisk += Math.max(0, g.dir * (g.entry - sl)) * Math.abs(t.units) * (core.quoteToUSD(g.sym, sl) || q) / usdPer; }
  return { ...g, volume: { units, lots: m.lot ? units / m.lot : null, unit: m.unit }, value, margin, atRisk, price };
}
// the version shown at the top right of the app: the GitHub commit Render deployed (Render sets RENDER_GIT_COMMIT), else package.json's version
const VERSION = (process.env.RENDER_GIT_COMMIT || '').slice(0, 7) || require('./package.json').version;
// Settings: compare this account's settings with the Demo account's saved settings (read-only; nothing is changed).
// Demo and Real each keep their own settings, so changes made on Demo don't reach Real by themselves.
const SET_LABELS = { strategy: 'Risk mode', risk: 'Risk per trade (%)', dayLimit: 'Daily loss limit (%)', maxOpen: 'Most open trades', alertRank: 'Lowest confidence to trade',
  autoTrade: 'Auto-trading (not copied)', confirm: 'Confirm before placing', maxPerDay: 'Most trades per day', lossPause: 'Pause after losses in a row', goodSessions: 'Only trade in good hours',
  summaryHour: 'Daily summary hour', targetDay: 'Daily profit target', targetWeek: 'Weekly profit target', targetMonth: 'Monthly profit target', afterTarget: 'After a target is hit',
  smartSize: 'Smart trade size', rebound: 'Rebound trades', reversal: 'Reversal trades', fastTurn: 'Faster turns', strongMove: 'Strong-move trades', extraTrades: 'Extra trades', newsTrend: 'News-backed trend trades',
  maxMarginPct: 'Most margin per trade (%)', sweepOn: 'Pay yourself reminder', sweepPct: 'Pay yourself (% of profit)', weeklyReport: 'Weekly report', monthlyReport: 'Monthly report',
  tz: 'Time zone', watch: 'Markets watched (not copied)', 'po.margin': 'Profit-only: committed per trade (%)', 'po.lock': 'Profit-only: profit lock (%)', 'po.trail': 'Profit-only: trail (%)',
  'po.slots': 'Profit-only: positions at once', 'po.net': 'Profit-only: safety net (%)', 'po.minWin': 'Profit-only: lowest past win rate (%)' };
const SET_SKIP = new Set(['addedIndices', 'addedBrent', 'po']);
function compareDemo() {
  const label = process.env.EIO_LABEL || '';
  if (label !== 'Real') return { ok: false, why: 'This comparison is only shown on the Real account.' };
  const f = path.join(DATA, '..', 'demo', 'state.json');
  let saved, when;
  try { saved = JSON.parse(fs.readFileSync(f, 'utf8')); when = fs.statSync(f).mtimeMs; } catch (e) { return { ok: false, why: 'No saved Demo settings were found on the server.' }; }
  const demo = Object.assign({}, EIOCore.DEFAULT_SETTINGS, saved.settings || {}), real = settings;
  const flat = o => { const out = {}; for (const [k, v] of Object.entries(o)) if (!SET_SKIP.has(k)) out[k] = v; const P = EIOCore.poOf(o); for (const k of ['margin', 'lock', 'trail', 'slots', 'net', 'minWin']) out['po.' + k] = P[k]; return out; };
  const d = flat(demo), r = flat(real), name = s => (EIOCore.KNOWN[s] && EIOCore.KNOWN[s].name) || s;
  const show = (k, v) => v === undefined ? '—' : typeof v === 'boolean' ? (v ? 'On' : 'Off') : Array.isArray(v) ? (k === 'watch' ? v.map(name).join(', ') : v.join(', '))
    : k === 'strategy' ? (v === 'profit' ? 'Profit-only' : 'Low / Medium / High') : String(v);
  const diffs = [];
  for (const k of [...new Set([...Object.keys(d), ...Object.keys(r)])]) {
    const a = d[k], b = r[k];
    if (k === 'watch') { const A = new Set(a || []), B = new Set(b || []); const onlyDemo = [...A].filter(x => !B.has(x)), onlyReal = [...B].filter(x => !A.has(x));
      if (onlyDemo.length || onlyReal.length) diffs.push({ key: k, label: SET_LABELS[k], demo: onlyDemo.length ? 'Also: ' + onlyDemo.map(name).join(', ') : '—', real: onlyReal.length ? 'Also: ' + onlyReal.map(name).join(', ') : '—' });
      continue; }
    if (JSON.stringify(a) !== JSON.stringify(b)) diffs.push({ key: k, label: SET_LABELS[k] || k, demo: show(k, a), real: show(k, b) });
  }
  return { ok: true, demoSavedAt: when, diffs };
}
function stateJSON() {
  const markets = settings.watch.map(sym => {
    const d = st.data[sym] || {}, m = core.meta(sym), a = d.a, p = d.plan;
    let price = null, chg = null; if (a) { const c = a.s.c, n = a.n; price = d.px || c[n - 1]; chg = (price / c[Math.max(0, n - 96)] - 1) * 100; }
    const sOpen = (MOCK && !process.env.MOCK_CLOSED) || (core.marketOpen(null, sym) && !(st.tradeable && st.tradeable[sym] === false));
    return { open: sOpen, opensLabel: sOpen ? null : core.openLabel(core.nextOpen(null, sym)), sym, name: m.name, unit: m.unit, fx: m.fx, price, chg, err: d.err || null, ts: d.ts || null, spread: d.spread,
      reopenAt: p && p.action === 'Market closed' ? core.nextOpen(null, sym) : null, plan: p || null, tap: p && p.go ? core.tapText(p) : null, autoNote: (st.autoNote || {})[sym] || null,
      bt: a ? { n: a.bt.n, winRate: a.bt.winRate, avgR: a.bt.avgR, pf: isFinite(a.bt.pf) ? a.bt.pf : 99, maxDD: a.bt.maxDD, days: a.bt.days } : null,
      pot: a && a.po ? { n: a.po.n, wins: a.po.wins, avg: a.po.avg, locks: a.po.locks, disasters: a.po.disasters, stuck: a.po.stuck, medHours: a.po.medHours, overnight: a.po.overnight, worstDip: a.po.worstDip, days: a.po.days, byHour: a.po.byHour.map(h => ({ n: h.n, wins: h.wins, avg: h.avg })), rev: a.po.byKind.reversal } : null, obos: a ? a.obos : null, htf: a ? a.htf : null, vol: a && a.vol ? { ratio: a.vol.ratio } : null,
      rbt: a && a.reb ? { n: a.reb.bt.n, winRate: a.reb.bt.winRate, avgR: a.reb.bt.avgR, pf: isFinite(a.reb.bt.pf) ? a.reb.bt.pf : 99, maxDD: a.reb.bt.maxDD, days: a.reb.bt.days } : null,
      factors: a && a.last ? a.last.factors : null, pat: d.pat || null, ai: st.ai[sym] || null, chart: chartFor(sym) };
  });
  const acct = st.account ? { ...st.account, dayPL: core.todayPL(), locked: core.locked(), limitLeft: core.dayRoom(), openLoss: core.openLoss() } : null;
  const auto = { haltUntil: st.haltUntil > Date.now() ? st.haltUntil : 0, nextPeriod: nextPeriod(), block: settings.autoTrade ? autoBlock('') : null, maxOpen: settings.maxOpen, on: settings.autoTrade, today: autoToday(), pausedUntil: st.pausedUntil > Date.now() ? st.pausedUntil : 0, streak: lossStreak(), targetRest: targetPause(), reduced: settings.afterTarget !== 'stop' && settings.afterTarget !== 'continue' ? targetReached() : null };
  const wkNow = weekOf(Date.now()), lastWk = weekOf(Date.now() - 7 * 864e5), sw = stats(closedIn('week', wkNow));
  const sweep = { on: settings.sweepOn, pct: settings.sweepPct, last: st.sweep, thisWeekPL: sw.pl, projected: sw.pl > 0 ? Math.floor(sw.pl * settings.sweepPct / 100) : 0,
    withdrawnSince: st.sweep ? st.cash.filter(c => c.amount < 0 && c.t >= st.sweep.at).reduce((a, c) => a - c.amount, 0) : 0, lastWeekKey: lastWk };
  const mOpen = (MOCK && !process.env.MOCK_CLOSED) || core.marketOpen(), nOpen = mOpen ? null : Math.min(...settings.watch.map(s => core.nextOpen(null, s)));
  const marketInfo = { open: mOpen, nextOpen: nOpen, nextOpenLabel: nOpen ? core.openLabel(nOpen) : null, weekend: !mOpen && core.isWeekendClose() };
  const P = EIOCore.poOf(settings), pol = poGroups();
  const po = { on: settings.strategy === 'profit', ...P, open: pol.filter(g => !g.bonus).length, bonus: pol.some(g => g.bonus), permits: st.po ? st.po.permits : P.slots, pausedUntil: st.po && st.po.pausedUntil > Date.now() ? st.po.pausedUntil : 0, hold: !!(st.po && st.po.hold), rollLabel: core.rollLabel(), openPL: pol.reduce((a, g) => a + poUpl(g), 0) };
  return { po, month: st.month ? { pct: st.month.pct || 0, half: !!st.month.half, stopped: !!st.month.stopped } : null, board: board(), stratStats: st.stratStats || {}, stratPaused: st.stratPaused || {}, marketInfo, sweep, plan: targetPlan(), perf: performance(), auto, mock: MOCK, live: LIVE, version: VERSION, news: !!process.env.ANTHROPIC_API_KEY, push: !!webpush, settings, account: acct, marketOpen: (MOCK && !process.env.MOCK_CLOSED) || core.marketOpen(), sessions: core.sessions(), lastUpdate: st.lastUpdate,
    others: (st.others || []).map(t => ({ ...t, name: core.meta(t.sym).name, unit: core.meta(t.sym).unit })), brokerOpen: (st.others || []).length + core.groups().reduce((a, g) => a + (g.live ? g.live.length : g.tradeIds.length), 0),
    markets, groups: core.groups().map(tradeView), history: st.groups.filter(g => g.closed).sort((a, b) => (b.closedAt || 0) - (a.closedAt || 0)).slice(0, 100), alerts: st.alerts.slice(0, 50), errors: st.errors.slice(0, 5), known: Object.keys(EIOCore.KNOWN).filter(k => !st.instNames || st.instNames.includes(k)).map(k => ({ sym: k, name: EIOCore.KNOWN[k].name })) };
}

// ---------- http ----------
const sign = v => crypto.createHmac('sha256', secret).update(v).digest('hex');
const cookieOk = req => { const c = (req.headers.cookie || '').split(/;\s*/).find(x => x.startsWith('eio=')); if (!c) return false; const [v, s] = c.slice(4).split('.'); return v && s && +v > Date.now() && crypto.timingSafeEqual(Buffer.from(sign(v)), Buffer.from(s.padEnd(64, '0').slice(0, 64))); };
const fails = new Map();
function send(res, code, obj, headers) { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers }); res.end(JSON.stringify(obj)); }
function body(req) { return new Promise((ok, no) => { let b = ''; req.on('data', c => { b += c; if (b.length > 1e5) req.destroy(); }); req.on('end', () => { try { ok(b ? JSON.parse(b) : {}); } catch (e) { no(new Error('Bad request')); } }); }); }
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.css': 'text/css' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'); const p = url.pathname;
  res.setHeader('X-Frame-Options', 'DENY'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'no-referrer');
  try {
    if (p === '/api/login' && req.method === 'POST') {
      // the last address in X-Forwarded-For is the one added by Render's own proxy (earlier entries can be faked by the sender)
      const xff = (req.headers['x-forwarded-for'] || '').split(',').map(x => x.trim()).filter(Boolean), ip = xff[xff.length - 1] || req.socket.remoteAddress, f = fails.get(ip) || { n: 0, t: 0 };
      const recent = [...fails.values()].filter(x => Date.now() - x.t < 15 * 6e4).reduce((a, x) => a + x.n, 0); // an overall cap as well, whatever the address
      if ((f.n >= 5 && Date.now() - f.t < 15 * 6e4) || recent >= 30) return send(res, 429, { error: 'Too many attempts. Try again in 15 minutes.' });
      const b = await body(req);
      const a = Buffer.from(sign(String(b.password || ''))), c = Buffer.from(sign(PASSWORD));
      if (!crypto.timingSafeEqual(a, c)) { fails.set(ip, { n: f.n + 1, t: Date.now() }); return send(res, 401, { error: 'Wrong password' }); }
      fails.delete(ip); const exp = String(Date.now() + 30 * 864e5);
      const secure = (req.headers['x-forwarded-proto'] || '').includes('https') ? '; Secure' : '';
      return send(res, 200, { ok: true }, { 'Set-Cookie': `eio=${exp}.${sign(exp)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${30 * 86400}${secure}` });
    }
    if (p.startsWith('/api/')) {
      if (!cookieOk(req)) return send(res, 401, { error: 'Please log in' });
      if (p === '/api/state') return send(res, 200, stateJSON());
      if (p === '/api/compare-demo') return send(res, 200, compareDemo());
      if (p === '/api/statement.csv') { const k = ['day', 'week', 'month', 'all'].includes(url.searchParams.get('period')) ? url.searchParams.get('period') : 'all';
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="Easy-Investment-Odds-statement-${k}-${localDay()}.csv"` }); return res.end(statementCSV(k)); }
      if (p === '/api/logout') return send(res, 200, { ok: true }, { 'Set-Cookie': 'eio=; Path=/; Max-Age=0' });
      if (p === '/api/live') return send(res, 200, { t: st.liveAt || 0, prices: st.live || {} });
      if (p === '/api/candles') {
        const sym = String(url.searchParams.get('sym') || ''); if (!settings.watch.includes(sym)) return send(res, 404, { error: 'Unknown market' });
        const tf = String(url.searchParams.get('tf') || '2m'), gran = { '5s': 'S5', '15s': 'S15', '30s': 'S30', '1m': 'M1', '2m': 'M2', '5m': 'M5', '10m': 'M10' }[tf]; if (!gran) return send(res, 400, { error: 'Unknown timeframe' });
        st.small = st.small || {}; const key = sym + ':' + tf, c = st.small[key];
        if (!c || Date.now() - c.t > 20000) { try { st.small[key] = { t: Date.now(), b: (await broker.candles(sym, { S5: 720, S15: 480, S30: 480, M1: 600, M2: 760, M5: 320, M10: 170 }[gran], gran)).map(x => [x.t, x.o, x.h, x.l, x.c]) }; } catch (e) { return send(res, 502, { error: `Could not load ${tf} prices: ` + e.message }); } }
        return send(res, 200, { b: st.small[key].b });
      }
      if (p === '/api/push/key') return send(res, 200, { key: vapid ? vapid.publicKey : null });
      if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
      const b = await body(req);
      if (p === '/api/trade') { const g = await placeTrade(String(b.sym), +b.entry || null, false); for (const x of settings.watch) core.decide(x); await tick(); return send(res, 200, { ok: true, group: g }); }
      if (p === '/api/close') { const g = st.groups.find(x => x.id === b.id && !x.closed); if (!g) return send(res, 404, { error: 'Trade not found' }); await closeGroup(g, 'you closed it'); await tick(); return send(res, 200, { ok: true }); }
      if (p === '/api/close-outside') { const t = (st.others || []).find(x => x.id === String(b.id)); if (!t) return send(res, 404, { error: 'Trade not found' }); await broker.closeTrade(t.id); await tick(); return send(res, 200, { ok: true }); }
      if (p === '/api/close-pause') { const until = nextPeriod(); for (const g of core.groups()) await closeGroup(g, 'closed until the next trading period'); for (const t of st.others || []) { try { await broker.closeTrade(t.id); } catch (e) { if (e.status !== 404) noteErr('Close ' + t.id + ': ' + e.message); } } st.haltUntil = until; save(); await notify('All trades closed until the next trading period', `All open trades were closed (including any opened outside Easy Odds). Auto-trading is paused until ${core.tloc(until)}, when the next trading period starts, and then restarts by itself.`, { kind: 'kill' }); await tick(); return send(res, 200, { ok: true, until }); }
      if (p === '/api/close-all') { for (const g of core.groups()) await closeGroup(g, 'emergency stop'); for (const t of st.others || []) { try { await broker.closeTrade(t.id); } catch (e) { if (e.status !== 404) noteErr('Close ' + t.id + ': ' + e.message); } } settings.autoTrade = false; save(); await notify('Emergency stop', 'All open trades were closed (including any opened outside Easy Odds) and auto-trading was switched off.', { kind: 'kill' }); await tick(); return send(res, 200, { ok: true }); }
      if (p === '/api/refresh') { await tick(true); return send(res, 200, { ok: true }); }
      if (p === '/api/research') { await research(String(b.sym)); core.decide(String(b.sym)); return send(res, 200, { ok: true }); }
      if (p === '/api/po') {
        if (b.margin != null) { const mg = Math.round(+b.margin); if (!(mg >= 5 && mg <= 50)) return send(res, 400, { error: 'The amount committed per trade must be between 5% and 50%.' }); settings.po = { ...EIOCore.poOf(settings), margin: mg }; save(); tick(true); return send(res, 200, { ok: true, settings }); }
        const v = Math.round(+b.lock * 2) / 2; if (!(v >= 1 && v <= 50)) return send(res, 400, { error: 'The profit lock must be between 1% and 50%.' });
        settings.po = { ...EIOCore.poOf(settings), lock: v }; settings.po.trail = v / 2; save();
        tick(true); return send(res, 200, { ok: true, settings });
      }
      if (p === '/api/copy-demo-settings') { // Real only: copy the Demo account's saved settings into Real (auto-trading and the market list stay as they are on Real)
        if ((process.env.EIO_LABEL || '') !== 'Real') return send(res, 400, { error: 'Copying Demo settings is only possible on the Real account.' });
        let saved; try { saved = JSON.parse(fs.readFileSync(path.join(DATA, '..', 'demo', 'state.json'), 'utf8')); } catch (e) { return send(res, 400, { error: 'No saved Demo settings were found on the server.' }); }
        const from = Object.assign({}, EIOCore.DEFAULT_SETTINGS, JSON.parse(JSON.stringify(saved.settings || {})));
        const wasProfit = settings.strategy === 'profit', keep = { autoTrade: settings.autoTrade, watch: settings.watch, addedIndices: settings.addedIndices, addedBrent: settings.addedBrent };
        for (const k of Object.keys(settings)) if (!(k in from) && !(k in keep)) delete settings[k];
        Object.assign(settings, from, keep);
        if (settings.strategy === 'profit') { settings.po = EIOCore.poOf(settings); if (!wasProfit) poReset(); }
        log('settings copied from Demo'); save(); tick(true); return send(res, 200, { ok: true, settings });
      }
      if (p === '/api/mode') {
        if (b.mode === 'profit') {
          settings.strategy = 'profit'; settings.po = EIOCore.poOf(settings); poReset();
        } else {
          const M = EIOCore.MODES[b.mode]; if (!M) return send(res, 400, { error: 'Unknown mode' });
          for (const k of EIOCore.MODE_KEYS) settings[k] = M[k]; settings.strategy = 'normal';
        }
        save(); tick(true); return send(res, 200, { ok: true, settings });
      }
      if (p === '/api/settings') {
        const wasAuto = settings.autoTrade;
        const num = (v, lo, hi, d) => { v = +v; return isNaN(v) ? d : Math.min(hi, Math.max(lo, v)); };
        settings.risk = num(b.risk, .1, 5, settings.risk); settings.dayLimit = num(b.dayLimit, .5, 10, settings.dayLimit); settings.maxOpen = Math.round(num(b.maxOpen, 1, 5, settings.maxOpen));
        settings.alertRank = b.alertRank == 3 ? 3 : b.alertRank == 1 ? 1 : 2; settings.maxMarginPct = Math.round(num(b.maxMarginPct, 5, 100, settings.maxMarginPct || 20)); settings.autoTrade = !!b.autoTrade; if (!wasAuto && settings.autoTrade && st.month && st.month.stopped) { st.month.ack = true; st.month.stopped = false; } /* you switched it back on after the monthly stop */
        settings.maxPerDay = Math.round(num(b.maxPerDay, 1, 20, settings.maxPerDay)); settings.lossPause = Math.round(num(b.lossPause, 0, 10, settings.lossPause));
        settings.targetDay = num(b.targetDay, 0, 1e7, settings.targetDay); settings.targetWeek = num(b.targetWeek, 0, 1e7, settings.targetWeek); settings.targetMonth = num(b.targetMonth, 0, 1e7, settings.targetMonth);
        if (b.smartSize !== undefined) settings.smartSize = !!b.smartSize;
        if (b.rebound !== undefined) settings.rebound = !!b.rebound;
        if (b.reversal !== undefined) settings.reversal = !!b.reversal;
        if (b.fastTurn !== undefined) settings.fastTurn = !!b.fastTurn;
        if (b.strongMove !== undefined) settings.strongMove = !!b.strongMove;
        if (b.extraTrades !== undefined) settings.extraTrades = !!b.extraTrades;
        if (b.newsTrend !== undefined) settings.newsTrend = !!b.newsTrend;
        if (b.sweepOn !== undefined) settings.sweepOn = !!b.sweepOn; settings.sweepPct = Math.round(num(b.sweepPct, 5, 100, settings.sweepPct));
        if (['continue', 'halfTP', 'halfBoth'].includes(b.afterTarget)) settings.afterTarget = b.afterTarget; if (b.weeklyReport !== undefined) settings.weeklyReport = !!b.weeklyReport; if (b.monthlyReport !== undefined) settings.monthlyReport = !!b.monthlyReport;
        settings.goodSessions = b.goodSessions !== undefined ? !!b.goodSessions : settings.goodSessions; settings.summaryHour = Math.round(num(b.summaryHour, -1, 23, settings.summaryHour));
        if (b.resume) { st.pausedUntil = 0; st.haltUntil = 0; }
        if (Array.isArray(b.watch)) { const w = [...new Set(b.watch.map(String).filter(s => EIOCore.KNOWN[s] && (!st.instNames || st.instNames.includes(s))))].slice(0, 20); if (w.length) settings.watch = w; }
        if (typeof b.tz === 'string' && b.tz.length < 60) { try { new Intl.DateTimeFormat('en', { timeZone: b.tz }); settings.tz = b.tz; } catch (e) {} }
        save(); tick(true); return send(res, 200, { ok: true, settings });
      }
      if (p === '/api/mock-sweep' && MOCK) { st.sweep = null; if (b.fakePL) st.groups.push({ id: 'fake', sym: 'XAU_USD', dir: 1, closed: true, closedAt: Date.now(), openedAt: Date.now(), pl: +b.fakePL, flags: {}, tradeIds: [] }); const g = st.groups.filter(x => x.closed); for (const x of g) x.closedAt -= 7 * 864e5; await payYourself(Date.now()); return send(res, 200, { ok: true, sweep: st.sweep }); }
      if (p === '/api/mock-po' && MOCK) { if (b.net != null) settings.po.net = +b.net; else if (b.closeTimes) settings.po.closeTimes = b.closeTimes; else if (st.po) st.po.cut = 'old'; await tick(); return send(res, 200, { ok: true, po: st.po }); }
      if (p === '/api/mock-outside' && MOCK) { await broker.marketOrder('XAU_USD', 3, null, null); await tick(); return send(res, 200, { ok: true }); }
      if (p === '/api/mock-transfer' && MOCK) { broker.mockTransfer(+b.amount || 0); await tick(); return send(res, 200, { ok: true }); }
      if (p === '/api/push/subscribe') { if (b.sub && b.sub.endpoint && !st.subs.some(s => s.endpoint === b.sub.endpoint)) { st.subs.push(b.sub); save(); } await notify('Alerts are on', 'You will get a notification here for strong setups and for anything that happens to your trades.', { kind: 'info' }); return send(res, 200, { ok: true }); }
      return send(res, 404, { error: 'Not found' });
    }
    // static files
    let f = p === '/' ? '/index.html' : p; f = path.normalize(f).replace(/^(\.\.[/\\])+/, '');
    const fp = path.join(__dirname, 'public', f);
    if (!fp.startsWith(path.join(__dirname, 'public'))) { res.writeHead(403); return res.end(); }
    fs.readFile(fp, (e, data) => {
      if (e) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(fp)] || 'application/octet-stream', 'Cache-Control': f === '/sw.js' || f === '/index.html' ? 'no-cache' : 'public, max-age=300' });
      res.end(data);
    });
  } catch (e) { send(res, 400, { error: e.message }); }
});

server.listen(PORT, () => {
  log(`Easy Investment Odds on port ${PORT} — ${MOCK ? 'SIMULATOR' : broker.env.toUpperCase() + ' account'}`);
  tick(true); setInterval(tick, TICK_MS);
  // check right after each 15-minute candle closes, so a new signal is acted on within seconds instead of up to 1½ minutes later
  const atCandleClose = () => {
    const wait = Math.ceil((Date.now() - CLOSE_DELAY + 1) / 9e5) * 9e5 + CLOSE_DELAY - Date.now();
    setTimeout(async () => { for (let k = 0; k < 10 && busy; k++) await new Promise(r => setTimeout(r, 1500)); tick(); atCandleClose(); }, wait);
  };
  if (!MOCK) atCandleClose();
  // live prices every 4 seconds while any market is open (one light request for all markets)
  setInterval(async () => {
    if (!((MOCK && !process.env.MOCK_CLOSED) || core.marketOpen())) return;
    try { const pr = await broker.pricing(settings.watch); st.live = {}; for (const [k, v] of Object.entries(pr)) st.live[k] = { mid: v.mid, bid: v.bid, ask: v.ask }; st.liveAt = Date.now(); }
    catch (e) { /* the 2-minute refresh still runs */ }
  }, 4000);
});
