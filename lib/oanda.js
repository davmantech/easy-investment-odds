// OANDA v20 REST client, plus a simulator with the same interface for testing (OANDA_MOCK=1).
'use strict';

class Oanda {
  constructor({ token, accountId, env }) {
    if (!token || !accountId) throw new Error('OANDA_TOKEN and OANDA_ACCOUNT_ID must be set');
    this.token = token; this.id = accountId; this.env = env === 'live' ? 'live' : 'practice';
    this.base = this.env === 'live' ? 'https://api-fxtrade.oanda.com' : 'https://api-fxpractice.oanda.com';
    this.inst = null;
  }
  async req(method, path, body) {
    const r = await fetch(this.base + path, {
      method,
      headers: { Authorization: 'Bearer ' + this.token, 'Content-Type': 'application/json', 'Accept-Datetime-Format': 'UNIX' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.errorMessage || `OANDA error ${r.status}`); e.status = r.status; e.body = j; throw e; }
    return j;
  }
  async instruments() {
    if (this.inst) return this.inst;
    const j = await this.req('GET', `/v3/accounts/${this.id}/instruments`);
    this.inst = {};
    for (const i of j.instruments || []) this.inst[i.name] = { dp: i.displayPrecision, minUnits: +i.minimumTradeSize || 1, unitsDp: i.tradeUnitsPrecision || 0, type: i.type };
    return this.inst;
  }
  // more than 5000 candles: fetch the latest 5000, then the 5000 before them
  async candlesLong(inst, total = 10000) {
    const a = await this.candles(inst, 5000); if (total <= 5000 || !a.length) return a;
    const j = await this.req('GET', `/v3/instruments/${inst}/candles?granularity=M15&count=${Math.min(5000, total - 5000)}&to=${new Date(a[0].t).toISOString()}&price=M`);
    const b = (j.candles || []).map(c => ({ t: Math.round(+c.time * 1000), o: +c.mid.o, h: +c.mid.h, l: +c.mid.l, c: +c.mid.c, complete: true }));
    return [...b.filter(x => x.t < a[0].t), ...a];
  }
  async candles(inst, count = 5000, gran = 'M15') {
    const j = await this.req('GET', `/v3/instruments/${inst}/candles?granularity=${gran}&count=${count}&price=M`);
    return (j.candles || []).map(c => ({ t: Math.round(+c.time * 1000), o: +c.mid.o, h: +c.mid.h, l: +c.mid.l, c: +c.mid.c, complete: c.complete !== false }));
  }
  async pricing(list) {
    const j = await this.req('GET', `/v3/accounts/${this.id}/pricing?instruments=${encodeURIComponent(list.join(','))}`);
    const out = {};
    for (const p of j.prices || []) { const b = +p.bids?.[0]?.price, a = +p.asks?.[0]?.price; out[p.instrument] = { bid: b, ask: a, mid: (a + b) / 2, spread: a - b, tradeable: p.tradeable !== false }; }
    return out;
  }
  async summary() {
    const a = (await this.req('GET', `/v3/accounts/${this.id}/summary`)).account;
    return { balance: +a.balance, currency: a.currency, nav: +a.NAV, unrealized: +a.unrealizedPL, marginAvailable: +a.marginAvailable, marginUsed: +a.marginUsed || 0, lastTxn: a.lastTransactionID, hedging: a.hedgingEnabled === true };
  }
  // Deposits and withdrawals (TRANSFER_FUNDS) since a transaction id. Read-only: the app never moves money.
  async transfers(sinceId) {
    const j = await this.req('GET', `/v3/accounts/${this.id}/transactions/sinceid?id=${encodeURIComponent(sinceId)}`);
    return (j.transactions || []).filter(t => t.type === 'TRANSFER_FUNDS').map(t => ({ id: t.id, t: Math.round(+t.time * 1000), amount: +t.amount, kind: t.fundingReason || '' }));
  }
  async openTrades() {
    const j = await this.req('GET', `/v3/accounts/${this.id}/openTrades`);
    return (j.trades || []).map(t => ({ id: t.id, sym: t.instrument, units: +t.currentUnits, price: +t.price, upl: +t.unrealizedPL, fin: +(t.financing || 0) + +(t.dividendAdjustment || 0), openTime: Math.round(+t.openTime * 1000), sl: t.stopLossOrder ? +t.stopLossOrder.price : null, tp: t.takeProfitOrder ? +t.takeProfitOrder.price : null, margin: t.marginUsed != null ? +t.marginUsed : null }));
  }
  async trade(tid) {
    const t = (await this.req('GET', `/v3/accounts/${this.id}/trades/${tid}`)).trade;
    return { id: t.id, state: t.state, realizedPL: +t.realizedPL || 0, financing: +(t.financing || 0) + +(t.dividendAdjustment || 0), closePrice: t.averageClosePrice ? +t.averageClosePrice : null };
  }
  fmt(inst, price) { const dp = this.inst?.[inst]?.dp ?? 5; return (+price).toFixed(dp); }
  async marketOrder(inst, units, sl, tp, comment) {
    await this.instruments();
    const body = { order: { type: 'MARKET', instrument: inst, units: String(Math.trunc(units)), timeInForce: 'FOK', positionFill: 'DEFAULT',
      ...(sl != null ? { stopLossOnFill: { price: this.fmt(inst, sl), timeInForce: 'GTC' } } : {}), ...(tp != null ? { takeProfitOnFill: { price: this.fmt(inst, tp), timeInForce: 'GTC' } } : {}),
      clientExtensions: { tag: 'easy-investment-odds', comment: String(comment || '').slice(0, 120) } } };
    const j = await this.req('POST', `/v3/accounts/${this.id}/orders`, body);
    if (j.orderFillTransaction?.tradeOpened) return { tradeId: j.orderFillTransaction.tradeOpened.tradeID, price: +j.orderFillTransaction.price };
    const why = j.orderCancelTransaction?.reason || 'Order was not filled';
    throw new Error('Broker refused the order: ' + why.replace(/_/g, ' ').toLowerCase());
  }
  async setStop(tid, inst, price) {
    await this.instruments();
    return this.req('PUT', `/v3/accounts/${this.id}/trades/${tid}/orders`, { stopLoss: { price: this.fmt(inst, price), timeInForce: 'GTC' } });
  }
  async setTP(tid, inst, price) {
    await this.instruments();
    return this.req('PUT', `/v3/accounts/${this.id}/trades/${tid}/orders`, { takeProfit: { price: this.fmt(inst, price), timeInForce: 'GTC' } });
  }
  async closeTrade(tid) { return this.req('PUT', `/v3/accounts/${this.id}/trades/${tid}/close`, { units: 'ALL' }); }
}

// ---------- Simulator: same methods, fake market, fake broker ----------
class MockOanda {
  constructor({ known }) {
    this.env = 'practice'; this.mock = true; this.known = known; this.g = {}; this.trades = {}; this.seq = 100;
    this.acct = { balance: 10000, currency: 'AUD' }; this.inst = {}; this.txn = 1; this.xfers = [];
  }
  rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; }; }
  gauss(r) { let u = 0; while (!u) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); }
  step(g, m, t) { if (g.k++ % 150 === 0) g.drift = (g.r() - .5) * m.vol * .7; const o = g.p; let h = o, l = o; for (let q = 0; q < 3; q++) { g.p *= 1 + g.drift / 3 + this.gauss(g.r) * m.vol / 1.7; h = Math.max(h, g.p); l = Math.min(l, g.p); } return { t, o, h, l, c: g.p }; }
  series(inst) {
    let g = this.g[inst]; const m = this.known[inst] || { base: 100, vol: .0015 };
    if (!g) { g = this.g[inst] = { r: this.rng([...inst].reduce((a, c) => a * 31 + c.charCodeAt(0), 7)), p: m.base, drift: 0, k: 0, bars: [] }; const t0 = Math.floor(Date.now() / 9e5) * 9e5; for (let i = 0; i < 3000; i++) g.bars.push(this.step(g, m, t0 - (2999 - i) * 9e5)); }
    return g;
  }
  advance() { // one new 15-min bar per call, then settle stops/targets
    for (const inst of Object.keys(this.g)) { const g = this.g[inst], m = this.known[inst] || { vol: .0015 }; const b = this.step(g, m, g.bars[g.bars.length - 1].t + 9e5); g.bars.push(b); g.bars.shift(); this.settle(inst, b); }
  }
  usdToAcct(inst, plQuote, price) { const aud = this.mid('AUD_USD'); const toUSD = /_USD$/.test(inst) ? 1 : /^USD_/.test(inst) ? 1 / price : 1; return plQuote * toUSD / aud; }
  mid(inst) { const g = this.series(inst); return g.bars[g.bars.length - 1].c; }
  settle(inst, b) {
    for (const t of Object.values(this.trades)) {
      if (t.state !== 'OPEN' || t.sym !== inst) continue; const dir = Math.sign(t.units);
      const hitSL = t.sl != null && (dir > 0 ? b.l <= t.sl : b.h >= t.sl), hitTP = t.tp != null && (dir > 0 ? b.h >= t.tp : b.l <= t.tp);
      if (hitSL) this.closeAt(t, t.sl); else if (hitTP) this.closeAt(t, t.tp);
    }
  }
  closeAt(t, price) { t.state = 'CLOSED'; t.closePrice = price; t.realizedPL = this.usdToAcct(t.sym, (price - t.price) * t.units, price); this.acct.balance += t.realizedPL; }
  async instruments() { for (const k of Object.keys(this.known)) this.inst[k] = { dp: this.known[k].base >= 100 ? 3 : 5, minUnits: 1 }; return this.inst; }
  async candles(inst, count, gran) {
    if (process.env.MOCK_FAIL && Math.random() < +process.env.MOCK_FAIL) { const e = new Error('OANDA error 504'); e.status = 504; throw e; } // testing only
    const bars = this.series(inst).bars;
    if (gran === 'D' || gran === 'W') { const ms = gran === 'D' ? 864e5 : 7 * 864e5, out = []; for (const b of bars) { const k = Math.floor(b.t / ms) * ms, l = out[out.length - 1]; if (!l || l.t !== k) out.push({ t: k, o: b.o, h: b.h, l: b.l, c: b.c, complete: true }); else { l.h = Math.max(l.h, b.h); l.l = Math.min(l.l, b.l); l.c = b.c; } } if (out.length) out[out.length - 1].complete = false; return out.slice(-(count || 400)); }
    const mins = { S5: 5 / 60, S15: .25, S30: .5, M1: 1, M2: 2, M5: 5, M10: 10 }[gran]; if (!mins) return bars.map(b => ({ ...b }));
    // simulator: split recent 15-minute candles into smaller pieces
    const out = [], r = this.rng(bars.length + inst.length), per = Math.max(1, Math.round(15 / mins));
    for (const b of bars.slice(-Math.ceil((count || 150) / per))) { let p = b.o; for (let k = 0; k < per; k++) { const tgt = k === per - 1 ? b.c : b.l + (b.h - b.l) * r(); const o = p, c = tgt; out.push({ t: b.t + k * mins * 6e4, o, h: Math.min(b.h, Math.max(o, c) + (b.h - b.l) * .05 * r()), l: Math.max(b.l, Math.min(o, c) - (b.h - b.l) * .05 * r()), c }); p = c; } }
    return out.slice(-(count || 150));
  }
  async pricing(list) { const o = {}; for (const i of list) { const k = this.known[i] || { vol: .0015 }, m = this.mid(i) * (1 + this.gauss(Math.random) * k.vol * .15), sp = m * .00008; o[i] = { bid: m - sp / 2, ask: m + sp / 2, mid: m, spread: sp, tradeable: true }; } return o; }
  async summary() { let u = 0; for (const t of Object.values(this.trades)) if (t.state === 'OPEN') u += this.usdToAcct(t.sym, (this.mid(t.sym) - t.price) * t.units, this.mid(t.sym)); return { balance: this.acct.balance, currency: 'AUD', nav: this.acct.balance + u, unrealized: u, marginAvailable: this.acct.balance, marginUsed: Object.values(this.trades).filter(t => t.state === 'OPEN').reduce((a, t) => a + this.marginOf(t), 0), lastTxn: String(this.txn) }; }
  async transfers(sinceId) { return this.xfers.filter(x => +x.id > +sinceId); }
  mockTransfer(amount) { this.txn++; this.acct.balance += amount; this.xfers.push({ id: String(this.txn), t: Date.now(), amount, kind: '' }); }
  exitPx(t) { const m = this.mid(t.sym); return m - Math.sign(t.units) * m * .00004; } // simulator: trades close at the bid (buys) or ask (sells), like a real broker
  async openTrades() { return Object.values(this.trades).filter(t => t.state === 'OPEN').map(t => ({ id: t.id, sym: t.sym, units: t.units, price: t.price, upl: this.usdToAcct(t.sym, (this.exitPx(t) - t.price) * t.units, this.mid(t.sym)), fin: 0, openTime: t.openTime, sl: t.sl, tp: t.tp, margin: this.marginOf(t) })); }
  marginOf(t) { const lev = (this.known[t.sym] || {}).fx ? 30 : t.sym === 'XAU_USD' ? 20 : 10, p = this.mid(t.sym); return Math.abs(this.usdToAcct(t.sym, p * t.units, p)) / lev; }
  async trade(tid) { const t = this.trades[tid]; if (!t) throw new Error('No such trade'); return { id: t.id, state: t.state, realizedPL: t.realizedPL || 0, financing: 0, closePrice: t.closePrice || null }; }
  fmt(inst, p) { return (+p).toFixed(5); }
  async marketOrder(inst, units, sl, tp) { const id = String(++this.seq), m = this.mid(inst), price = m + Math.sign(units) * m * .00004; /* fills at the ask (buys) or bid (sells) */ this.trades[id] = { id, sym: inst, units: Math.trunc(units), price, sl, tp, state: 'OPEN', openTime: Date.now() }; return { tradeId: id, price }; }
  async setStop(tid, inst, price) { this.trades[tid].sl = price; return {}; }
  async setTP(tid, inst, price) { this.trades[tid].tp = price; return {}; }
  async closeTrade(tid) { const t = this.trades[tid]; if (t && t.state === 'OPEN') this.closeAt(t, this.exitPx(t)); return {}; }
}

module.exports = { Oanda, MockOanda };
