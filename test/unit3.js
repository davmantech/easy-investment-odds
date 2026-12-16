// Unit tests for the risk-review rules: daily/weekly trend, same-bet caps, wild days, monthly limit, paused strategies, Profit-only limits
const APP=require('path').join(__dirname,'..','public')+'/';
const E=require(APP+'engine.js'),EIOCore=require(APP+'core.js'),fs=require('fs'),vm=require('vm');
let pass=0,fail=0;const ok=(c,msg)=>{if(c)pass++;else{fail++;console.log('FAIL',msg)}};
function rng(seed){let s=seed>>>0||1;return()=>{s^=s<<13;s^=s>>>17;s^=s<<5;return(s>>>0)/4294967296}}
function bars(n,base,vol,seed,t0){const r=rng(seed),out=[];let p=base,drift=0;for(let i=0;i<n;i++){if(i%150===0)drift=(r()-.5)*vol*.7;const o=p;let h=o,l=o;for(let q=0;q<3;q++){p*=1+drift/3+(r()-.5)*2*vol/1.7;h=Math.max(h,p);l=Math.min(l,p)}out.push({t:t0+i*9e5,o,h,l,c:p})}return out}
const t0=Date.UTC(2026,8,1),B=bars(3000,1.08,.0004,7,t0),end=B[B.length-1].t;
const daily=(dir,n=300)=>{const o=[];for(let k=n;k>=1;k--){const c=1.08*(1-dir*k*.002);o.push({t:end-k*864e5-864e5,o:c,h:c*1.003,l:c*.997,c})}return o};
const weekly=(dir,n=110)=>{const o=[];for(let k=n;k>=1;k--){const c=1.08*(1-dir*k*.01);o.push({t:end-k*7*864e5-7*864e5,o:c,h:c*1.01,l:c*.99,c})}return o};
// 1) daily/weekly trend is read and blocks trades against both
const up=E.analyze(B,{minRank:2,spread:.00014,htf:{d:daily(1),w:weekly(1)}}),dn=E.analyze(B,{minRank:2,spread:.00014,htf:{d:daily(-1),w:weekly(-1)}}),none=E.analyze(B,{minRank:2,spread:.00014});
ok(up.htf.d===2&&up.htf.w===2&&dn.htf.d===-2&&dn.htf.w===-2,'daily and weekly trend read from their candles: '+JSON.stringify([up.htf,dn.htf]));
const sells=a=>a.bt.trades.filter(t=>t.dir<0).length,buys=a=>a.bt.trades.filter(t=>t.dir>0).length;
ok(sells(up)===0&&buys(dn)===0,`the track record takes no trades against both daily and weekly trends (sells in an uptrend: ${sells(up)}, buys in a downtrend: ${buys(dn)})`);
ok(sells(none)>0&&buys(none)>0,'without daily/weekly data nothing is blocked');
ok(up.vol&&up.vol.ratio>0,'the wild-day measure is computed: '+(up.vol&&up.vol.ratio.toFixed(2)));
// 2) decisions
const set={...EIOCore.DEFAULT_SETTINGS,watch:['EUR_USD','GBP_USD','AUD_USD','USD_JPY','XAU_USD','XAG_USD'],goodSessions:false};
let a=null;for(let k=2999;k>1000;k--){const x=E.analyze(B.slice(0,k+1),{minRank:2,spread:.00014});if(x.last&&Math.abs(x.last.score)>=75){a=x;break}}
const dir=Math.sign(a.last.score),acct={balance:100000,dayStart:100000,cashToday:0,unrealized:0,currency:'AUD'};
function mk(extra,settings){const st={groups:[],account:acct,fxUSD:.66,data:{},openBySym:{},dayKey:'2026-12-09',...extra};const C=EIOCore({S:()=>settings||set,st,now:()=>end});return {st,C}}
const D=(x,sym='EUR_USD')=>({a:x,spread:.00014,liveSpread:.00014,pat:null});
{const {st,C}=mk();st.data.EUR_USD=D({...a,htf:{d:-2*dir,w:-1*dir,have:true}});ok(/against the daily and weekly/.test(C.decide('EUR_USD').action),'a trade against both the daily and weekly trend is not taken');}
{const {st,C}=mk();st.data.EUR_USD=D({...a,htf:{d:-2*dir,w:0,have:true}});const p=C.decide('EUR_USD');ok(p.go&&p.warn.some(w=>/daily trend points/.test(w)),'against the daily trend only: allowed, with a warning');}
{const {st,C}=mk();st.data.EUR_USD=D({...a,htf:{d:2*dir,w:1*dir,have:true}});ok(C.decide('EUR_USD').why.some(w=>/daily trend is/.test(w)),'daily and weekly trend with the trade are listed as reasons');}
// same bet: two trades already betting the same way on the US dollar
{const usd=dir>0?'down':'up';const g1={id:'1',sym:'GBP_USD',dir:dir,tradeIds:['1']},g2={id:'2',sym:'AUD_USD',dir:dir,tradeIds:['2']};
 const {st,C}=mk({groups:[g1,g2]},{...set,maxOpen:3});st.data.EUR_USD=D(a);ok(/similar trade/i.test(C.decide('EUR_USD').action),`a third trade betting on the US dollar going ${usd} is blocked`);
 const {st:s2,C:C2}=mk({groups:[g1]},{...set,maxOpen:3});s2.data.EUR_USD=D(a);ok(C2.decide('EUR_USD').go,'a second one is allowed');
 ok(C.betKey('USD_JPY',1)==='USD up'&&C.betKey('EUR_USD',1)==='USD down'&&C.betKey('XAG_USD',1)==='metal'&&C.betKey('BCO_USD',-1)==='oil','bet groups: USD_JPY buy = stronger dollar, EUR_USD buy = weaker dollar, silver = metal, Brent = oil');
 const {C:C3}=mk({groups:[{id:'3',sym:'XAU_USD',dir:1,tradeIds:['3']}]});ok(!!C3.sameBet('XAG_USD',-1),'gold open: silver is blocked (one metal at a time)');}
// wild day: half size at 2.5x, skip at 4x
{const {st,C}=mk();st.data.EUR_USD=D(a);const base=C.decide('EUR_USD');st.data.EUR_USD=D({...a,vol:{ratio:3}});const half=C.decide('EUR_USD');
 ok(half.go&&Math.abs(half.sizeMult-base.sizeMult/2)<1e-9&&half.riskAmt<base.riskAmt,`a wild day (3x normal range) halves the size: x${base.sizeMult} -> x${half.sizeMult}`);
 st.data.EUR_USD=D({...a,vol:{ratio:4.5}});ok(/wild/.test(C.decide('EUR_USD').action),'a very wild day (4.5x) is skipped');}
// month down 6%: half size
{const {st,C}=mk();st.data.EUR_USD=D(a);const base=C.decide('EUR_USD');st.monthHalf='2026-12';const half=C.decide('EUR_USD');ok(Math.abs(half.sizeMult-base.sizeMult/2)<1e-9&&half.warn.some(w=>/month/.test(w)),'a month down 6% halves the size');}
// paused strategy
{const {st,C}=mk({stratPaused:{trend:{n:34,avgR:-.2}}});st.data.EUR_USD=D(a);ok(/paused/.test(C.decide('EUR_USD').action),'a strategy losing over 30+ trades is paused');}
// early turn: half size
{const {st,C}=mk();st.data.EUR_USD=D({...a,last:{...a.last,turned:true}});const p=C.decide('EUR_USD');const {st:s0,C:C0}=mk();s0.data.EUR_USD=D(a);const b0=C0.decide('EUR_USD');
 ok(Math.abs(p.sizeMult-b0.sizeMult/2)<1e-9,'an early turn trades at half size');}
// High mode is 1% now
ok(EIOCore.MODES.high.risk===1,'High risk mode uses 1% per trade');
// 3) Profit-only settings and replay limits
const P=EIOCore.poOf({po:{disaster:25}});ok(P.disaster===50&&P.maxDays===3&&P.weekendClose,'Profit-only: disaster stop -50%, 3-day limit, weekend rule');
const src=fs.readFileSync(APP+'engine.js','utf8').replace('G.EIO={','G.EIO={profitSim,');const ctx={module:{},globalThis:{}};vm.createContext(ctx);vm.runInContext(src,ctx);const PS=ctx.module.exports.profitSim;
function sim(path,opt={}){const n=62+path.length+2,o=[],h=[],l=[],c=[],bs=[],sc=[],ob=[];let t=Date.UTC(2026,11,9,1,0);
 for(let i=0;i<n;i++){const p=i<=61?100:(path[i-62]??path[path.length-1]),pv=i<=61?100:(path[i-63]??100);o.push(pv);c.push(p);h.push(Math.max(p,pv));l.push(Math.min(p,pv));if(opt.gapAt===i)t+=2.5*864e5;bs.push({t});t+=9e5;sc.push(null);ob.push({ob:null,os:null})}sc[60]={score:90};
 return PS({s:{o,h,l,c},bars:bs,scores:sc,rscores:Array(n).fill(null),obos:ob,revs:Array(n).fill(null)},{po:{lock:10,trail:5,disaster:25,maxDays:3,weekendClose:opt.wk!==false,lev:10,finDay:0,tzMin:()=>600,cutIn:(t0)=>opt.cutAt!=null&&t0===bs[opt.cutAt].t?(opt.cutKind||'midnight'):null},spread:0,minRank:2})}
let r=sim([99.5,99,98,97.4]);ok(r.disasters===1&&r.avg===-25,'replay: disaster at -25%');
r=sim(Array(320).fill(99.5));ok(r.n===1&&Math.abs(r.avg+5)<1e-9&&r.stuck===1,'replay: a losing trade is closed at the 3-day limit ('+r.avg.toFixed(1)+'%)');
r=sim([99.6,99.5,99.5,101,102],{gapAt:65});ok(r.n===1&&r.avg<0,'replay: a losing trade is closed before a weekend gap ('+r.avg.toFixed(1)+'%)');
r=sim([99.6,99.5,99.5,101,102,101.4],{gapAt:65,wk:false});ok(r.avg>0,'without the weekend rule it would have been held');
r=sim([99.5,99.4,101,102,101.4]);ok(r.early&&r.early.buy&&r.recent&&r.early.n==null&&(r.early.buy.n+r.recent.buy.n)===r.buy.n,'replay splits results into the last 2 weeks and the weeks before (held-back check)');
r=sim([100.1,100.15,100.2,100.15,100.1],{cutAt:64});ok(r.n===1&&r.avg>0&&r.avg<10,'replay: at midnight a small profit (below the lock) is banked ('+r.avg.toFixed(1)+'%)');
r=sim([100.6,101.2,101.1,101.15,101.05,100.5],{cutAt:64});ok(r.n===1&&Math.abs(r.avg-10)<1e-9,'replay: at midnight a trade past the profit lock keeps running and later closes on its lock (+'+r.avg.toFixed(1)+'%)');
r=sim([100.6,101.2,101.1,101.15,101.05,100.5],{cutAt:64,cutKind:'morning'});ok(r.n===1&&r.avg>10,'replay: the morning close still banks it ('+r.avg.toFixed(1)+'%)');
{ const lab=t=>new Date(t).toLocaleString('en-AU',{timeZone:'Australia/Adelaide',weekday:'short',hour:'numeric',minute:'2-digit'});
 for(const [when,t,want] of [['Tue 10:00 am',Date.UTC(2026,11,14,23,30),'Wed 8:35 am'],['Tue 6:40 am',Date.UTC(2026,11,14,20,10),'Tue 8:35 am'],['Sat 9:00 am',Date.UTC(2026,11,18,22,30),'Mon 8:35 am'],['Fri 11:00 pm',Date.UTC(2026,11,18,12,30),'Mon 8:35 am']]){
  const C=EIOCore({S:()=>({...set,tz:'Australia/Adelaide'}),st:{groups:[],data:{},openBySym:{}},now:()=>t});ok(lab(C.nextPeriodStart('EUR_USD'))===want,`next trading period from ${when}: ${lab(C.nextPeriodStart('EUR_USD'))} (want ${want})`)}}
{ // new markets: stock indices, natural gas, Bitcoin
 const C=EIOCore({S:()=>set,st:{groups:[],data:{},openBySym:{},fx:{AUD:.66,EUR:1.1}},now:()=>end});
 ok(C.leverage('NAS100_USD')===20&&C.leverage('AU200_AUD')===20&&C.leverage('NATGAS_USD')===10&&C.leverage('BTC_USD')===2,'leverage: indices 20:1, natural gas 10:1, Bitcoin 2:1');
 ok(C.kindOf('BTC_USD')!=='fx'&&C.kindOf('EUR_USD')==='fx','Bitcoin is not treated as a currency pair');
 ok(C.quoteToUSD('AU200_AUD',8300)===.66&&C.quoteToUSD('DE30_EUR',20000)===1.1&&C.quoteToUSD('NAS100_USD',21000)===1,'Australia 200 and Germany 30 prices convert to US dollars');
 ok(C.betKey('US30_USD',1)==='index'&&C.betKey('AU200_AUD',-1)==='index','stock indices count as one similar bet');
 const C2=EIOCore({S:()=>set,st:{groups:[{id:'a',sym:'NAS100_USD',dir:1,tradeIds:['1']},{id:'b',sym:'US30_USD',dir:1,tradeIds:['2']}],data:{},openBySym:{}},now:()=>end});
 ok(!!C2.sameBet('SPX500_USD',1),'with two index trades open, a third index trade is held back');
 const AB=bars(3000,8300,.0004,11,t0);let ax=null;for(let k=2999;k>1000;k--){const x=E.analyze(AB.slice(0,k+1),{minRank:2,spread:1});if(x.last&&Math.abs(x.last.score)>=75){ax=x;break}}
 const st3={groups:[],account:{...acct},fxUSD:.66,fx:{AUD:.66,EUR:1.1},data:{AU200_AUD:{a:ax,spread:1,liveSpread:1,pat:null}},openBySym:{},dayKey:'2026-12-17',po:{permits:4}};
 const C3=EIOCore({S:()=>({...set,watch:['AU200_AUD'],strategy:'profit',po:{margin:10}}),st:st3,now:()=>end});const p3=C3.decide('AU200_AUD');
 ok(p3&&p3.units>0&&p3.margin<=acct.balance*.10+1e-6&&p3.margin>acct.balance*.09,'a Profit-only Australia 200 trade is sized at about 10% of the balance (whole units, rounded down)',p3&&JSON.stringify({u:p3.units,m:p3.margin,a:p3.action}));
}
console.log(`unit3: ${pass} passed, ${fail} failed`);
