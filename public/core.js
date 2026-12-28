/* Easy Investment Odds — shared decision logic (runs on the server and in the browser).
   No DOM access here. Everything takes plain data. */
(function(root){
"use strict";
const E=(typeof module!=='undefined')?require('./engine.js'):root.EIO;
const {grade,RANK,bucketStats}=E;

// OANDA instrument names. unit = what 1 unit means at OANDA.
// spread = rough typical OANDA buy/sell gap in price units (an estimate, used only until the app has seen real open-market spreads)
const KNOWN={
 'XAU_USD':{name:'Gold',unit:'oz',lot:100,base:2650,vol:.0012,spread:.4},
 'XAG_USD':{name:'Silver',unit:'oz',lot:5000,base:31,vol:.002,spread:.03},
 'WTICO_USD':{name:'WTI crude oil',unit:'barrels',lot:1000,base:70,vol:.0018,oil:true,spread:.03},
 'BCO_USD':{name:'Brent crude oil',unit:'barrels',lot:1000,base:74,vol:.0018,oil:true,spread:.03},
 'XCU_USD':{name:'Copper',unit:'lb',lot:25000,base:4.2,vol:.0015,spread:.003},
 'XPT_USD':{name:'Platinum',unit:'oz',lot:50,base:950,vol:.0016,spread:2},
 'EUR_USD':{name:'Euro / US dollar',unit:'euros',lot:100000,base:1.08,vol:.0004,fx:1,spread:.00014},
 'GBP_USD':{name:'Pound / US dollar',unit:'pounds',lot:100000,base:1.27,vol:.00045,fx:1,spread:.0002},
 'USD_JPY':{name:'US dollar / Yen',unit:'US dollars',lot:100000,base:150,vol:.00045,fx:1,spread:.016},
 'AUD_USD':{name:'Aussie dollar / US dollar',unit:'Aussie dollars',lot:100000,base:.65,vol:.0005,fx:1,spread:.00016},
 'USD_CHF':{name:'US dollar / Swiss franc',unit:'US dollars',lot:100000,base:.88,vol:.0004,fx:1,spread:.0002},
 'USD_CAD':{name:'US dollar / Canadian dollar',unit:'US dollars',lot:100000,base:1.37,vol:.00035,fx:1,spread:.0002},
 'NZD_USD':{name:'Kiwi dollar / US dollar',unit:'Kiwi dollars',lot:100000,base:.59,vol:.0005,fx:1,spread:.0002},
 'NATGAS_USD':{name:'Natural gas',unit:'MMBtu',lot:10000,base:3.5,vol:.003,spread:.005,lev:10}};
const ADDED_MARKETS=['NATGAS_USD'];
// taken out of Easy Odds (Dec 2026): stock indices and Bitcoin; they're removed from every watchlist when the server starts
const REMOVED_MARKETS=['NAS100_USD','US30_USD','SPX500_USD','AU200_AUD','DE30_EUR','BTC_USD'];
// One-tap risk modes: each sets this bundle of safety settings. Changing any of them by hand makes the mode "Custom".
const MODES={
 low:{label:'Low risk',risk:.5,dayLimit:1.5,maxOpen:1,alertRank:3,rebound:false,maxMarginPct:10,lossPause:2,maxPerDay:3},
 medium:{label:'Medium risk',risk:1,dayLimit:3,maxOpen:2,alertRank:2,rebound:false,maxMarginPct:20,lossPause:2,maxPerDay:4},
 high:{label:'High risk',risk:1,dayLimit:5,maxOpen:3,alertRank:2,rebound:true,maxMarginPct:30,lossPause:3,maxPerDay:6}};
const MODE_KEYS=['risk','dayLimit','maxOpen','alertRank','rebound','maxMarginPct','lossPause','maxPerDay'];
// Profit-only strategy (practice only): no normal stop loss; take profit at +tp% of the money committed, lock +lock% once reached,
// close winners at midnight, a far-away disaster stop per trade and a safety net on all of them together
// close times: local midnight, and 5 minutes before the New York 5 pm rollover (the markets' daily break), whatever the season
const PO_DEFAULT={minWin:65,horizon:480,maxDays:3,weekendClose:true,margin:10,lock:10,trail:5,slots:4,net:10,disaster:50,closeTimes:['00:00','rollover'],finDay:.012};
// the profit lock is editable (1–50%); the trailing gap always follows it at half the lock
const poOf=s=>{const P={...PO_DEFAULT,...(s.po||{})};if(!Array.isArray(P.closeTimes)||P.closeTimes.includes('08:25'))P.closeTimes=PO_DEFAULT.closeTimes;P.disaster=50; /* disaster stop at −50% of the money committed */P.maxDays=PO_DEFAULT.maxDays;P.weekendClose=true; /* risk review: closer disaster stop, 3-day limit and weekend rule for losing trades */P.lock=Math.min(50,Math.max(1,+P.lock||10));P.margin=Math.min(50,Math.max(5,Math.round(+P.margin||10)));P.trail=P.lock/2;return P};
const hmLabel=hm=>{const [h,mi]=hm.split(':').map(Number);return h===0&&mi===0?'midnight':`${h%12||12}:${String(mi).padStart(2,'0')} ${h<12?'am':'pm'}`};
const poTimes=(P,rollLabel)=>P.closeTimes.map(x=>x==='rollover'?`just before the New York close${rollLabel?` (${rollLabel} now)`:''}`:hmLabel(x)).join(' and ');
// wall-clock time in a time zone -> exact moment (ms)
function wallToUTC(zone,y,mo,d,h,mi){let t=Date.UTC(y,mo-1,d,h,mi);for(let k=0;k<3;k++){const p={};for(const x of new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(t)))p[x.type]=x.value;t+=Date.UTC(y,mo-1,d,h,mi)-Date.UTC(+p.year,+p.month-1,+p.day,+p.hour%24,+p.minute)}return t}
const ymd=(zone,t)=>new Date(t).toLocaleDateString('en-CA',{timeZone:zone}).split('-').map(Number);
// the moments, on the local date of t, when Profit-only closes its winners: [{t, kind:'midnight'|'morning'}]
function poCutsOn(tz,t,P){const [y,mo,d]=ymd(tz,t),out=[],day=`${y}-${mo}-${d}`;
 for(const x of P.closeTimes){if(x==='rollover'){for(const dd of [-1,0]){const [Y,M,D]=ymd('America/New_York',Date.UTC(y,mo-1,d+dd,12)),c=wallToUTC('America/New_York',Y,M,D,16,55),[a,b,e]=ymd(tz,c);if(`${a}-${b}-${e}`===day)out.push({t:c,kind:'morning'})}}
  else{const [h,mi]=x.split(':').map(Number);out.push({t:wallToUTC(tz,y,mo,d,h,mi),kind:h===0&&mi===0?'midnight':'scheduled'})}}return out.sort((a,b)=>a.t-b.t)}
const modeOf=s=>s.strategy==='profit'?'profit':Object.keys(MODES).find(k=>MODE_KEYS.every(f=>MODES[k][f]===s[f]))||'custom';
const DEFAULT_SETTINGS={strategy:'normal',reversal:true,tz:'Australia/Adelaide',risk:1,dayLimit:3,maxOpen:2,alertRank:2,autoTrade:false,confirm:true,
 maxPerDay:4,lossPause:2,goodSessions:true,summaryHour:7,
 targetDay:0,targetWeek:0,targetMonth:0,afterTarget:'continue',smartSize:true,rebound:false,fastTurn:false,strongMove:false,extraTrades:false,newsTrend:false,maxMarginPct:20,sweepOn:true,sweepPct:50,weeklyReport:true,monthlyReport:true,
 watch:['XAU_USD','WTICO_USD','BCO_USD','EUR_USD','GBP_USD','USD_JPY','AUD_USD']};

function EIOCore(env){
 // env: {S:()=>settings, st:state, now:()=>ms}
 const S=()=>env.S(),st=env.st,now=()=>(env.now?env.now():Date.now());
 const tz=()=>S().tz||'Australia/Adelaide';
 function meta(sym){const k=KNOWN[sym]||{name:sym.replace('_','/'),unit:'units',base:100,vol:.0015};return {...k,sym,oil:!!k.oil||/WTI|BCO|OIL/.test(sym),fx:!!k.fx}}
 function quoteToUSD(sym,price){if(/_USD$/.test(sym))return 1;if(/^USD_/.test(sym))return 1/price;const q=sym.split('_')[1];return (st.fx&&st.fx[q])||null} /* e.g. Australia 200 is priced in AUD, Germany 30 in EUR */
 const dpOf=v=>v>=100?2:v>=10?3:4;
 const fp=(v,ref)=>v==null||isNaN(v)?'–':(+v).toLocaleString('en-AU',{minimumFractionDigits:dpOf(ref??v),maximumFractionDigits:dpOf(ref??v)});
 const ccy=()=>(st.account&&st.account.currency)||'AUD';
 const money=v=>v==null||isNaN(v)?'–':(v<0?'−':'')+ccy()+' '+Math.abs(v).toLocaleString('en-AU',{minimumFractionDigits:2,maximumFractionDigits:2});
 const tloc=t=>new Date(t).toLocaleString('en-AU',{timeZone:tz(),weekday:'short',hour:'2-digit',minute:'2-digit'});
 const tdate=t=>{const d=new Date(t),y=o=>d.toLocaleString('en-AU',{timeZone:tz(),...o});return `${y({weekday:'short'})} ${y({day:'numeric',month:'short'})}${y({year:'numeric'})!==new Date(now()).toLocaleString('en-AU',{timeZone:tz(),year:'numeric'})?' '+y({year:'numeric'}):''}, ${y({hour:'numeric',minute:'2-digit'})}`}; /* e.g. Thu 10 Dec, 2:40 pm */

 /* ---------- clocks ---------- */
 function etParts(d){const p={};for(const x of new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',weekday:'short',day:'numeric',hour:'numeric',minute:'numeric',hourCycle:'h23'}).formatToParts(d||new Date(now())))p[x.type]=x.value;return {wd:p.weekday,day:+p.day,h:(+p.hour)%24,m:+p.minute}}
 function zParts(z,d){const p={};for(const x of new Intl.DateTimeFormat('en-US',{timeZone:z,weekday:'short',hour:'numeric',minute:'numeric',hourCycle:'h23'}).formatToParts(d||new Date(now())))p[x.type]=x.value;return {wd:p.weekday,m:((+p.hour)%24)*60+(+p.minute)}}
 // OANDA trading hours per kind of market (New York time unless noted); holidays not included
 function kindOf(sym){return sym==='BCO_USD'?'brent':(KNOWN[sym]?KNOWN[sym].fx:/^[A-Z]{3}_[A-Z]{3}$/.test(sym)&&!/^X|CO_/.test(sym))?'fx':'cme'}
 function symOpen(sym,d){const k=kindOf(sym);
  if(k==='fx'){const {wd,m}=zParts('America/New_York',d);if(wd==='Sat')return false;if(wd==='Sun')return m>=1025;if(wd==='Fri')return m<1019;return !(m>=1019&&m<1025)}
  if(k==='brent'){const {wd,m}=zParts('Europe/London',d);if(wd==='Sat')return false;if(wd==='Sun')return m>=1381;if(wd==='Fri')return m<1319&&!(m<61);
   if(m>=1319&&m<1325)return false;if(wd!=='Mon'&&m<61)return false;if(m>=1379)return false;return true}
  const {wd,m}=zParts('America/New_York',d);if(wd==='Sat')return false;if(wd==='Sun')return m>=1080;if(wd==='Fri')return m<1020;return !(m>=1020&&m<1080)}
 // Retail leverage limits in Australia (ASIC): 30:1 major FX, 20:1 minor FX and gold, 10:1 other commodities
// major indices 20:1, other commodities 10:1, crypto 2:1
 function leverage(sym){if(KNOWN[sym]&&KNOWN[sym].lev)return KNOWN[sym].lev;const majors=['EUR_USD','GBP_USD','USD_JPY','AUD_USD','USD_CHF','USD_CAD','NZD_USD'];return majors.includes(sym)?30:(KNOWN[sym]&&KNOWN[sym].fx)||sym==='XAU_USD'?20:10}
 function marketOpen(d,sym){if(sym)return symOpen(sym,d);return (S().watch||['XAU_USD']).some(x=>symOpen(x,d))}
 // Next time the market opens (15-minute steps cover half-hour zones like Adelaide)
 function nextOpen(t,sym){t=t||now();let c=Math.ceil(t/3e5)*3e5;for(let k=0;k<4*24*12&&!marketOpen(new Date(c),sym);k++)c+=3e5;
  for(let b=c-6e4;b>t&&marketOpen(new Date(b),sym);b-=6e4)c=b;return c} // 5-minute steps, then back to the exact minute
 function isWeekendClose(t){const e=etParts(new Date(t||now())),m=e.h*60+e.m;return e.wd==='Sat'||(e.wd==='Sun'&&m<1080)||(e.wd==='Fri'&&m>=1020)}
 const openLabel=t=>new Date(t).toLocaleString('en-AU',{timeZone:tz(),weekday:'short',hour:'numeric',minute:'2-digit'});
 function calendarRisk(sym){const e=etParts(),m=e.h*60+e.m,near=t=>m>=t-45&&m<=t+30;
  if(meta(sym).oil&&e.wd==='Wed'&&near(630))return 'US crude oil stock report (Wednesdays 10:30 New York time)';
  if(e.wd==='Fri'&&e.day<=7&&near(510))return 'US jobs report (first Friday, 8:30 New York time)';return null}
 const hourAt=(z,t)=>+new Intl.DateTimeFormat('en-US',{timeZone:z,hour:'numeric',hourCycle:'h23'}).format(new Date(t))%24;
 function sessions(){const t=now(),o=[];const T=hourAt('Asia/Tokyo',t),L=hourAt('Europe/London',t),N=hourAt('America/New_York',t);if(T>=9&&T<17)o.push('Tokyo');if(L>=8&&L<17)o.push('London');if(N>=8&&N<17)o.push('New York');return o}
 function sessionOf(t){const N=hourAt('America/New_York',t),L=hourAt('Europe/London',t);return N>=8&&N<17?'New York':L>=8&&L<17?'London':'Asia / overnight'}

 // local time of today's (or the next) morning close, e.g. "8:25 am"; and when a market reopens after its next daily break
 function rollLabel(){const P=poOf(S()),t=now(),c=[...poCutsOn(tz(),t,P),...poCutsOn(tz(),t+864e5,P)].find(x=>x.kind==='morning'&&x.t>t-12*36e5);return c?new Date(c.t).toLocaleTimeString('en-AU',{timeZone:tz(),hour:'numeric',minute:'2-digit'}):null}
 function nextPeriodStart(sym){let t=Math.ceil(now()/6e4)*6e4;for(let k=0;k<4*24*12&&symOpen(sym,new Date(t));k++)t+=3e5;for(let b=t-6e4;b>now()&&!symOpen(sym,new Date(b));b-=6e4)t=b;return nextOpen(t,sym)} /* start of the next trading period: after the next daily close (or the weekend) */
 function reopenAfterBreak(sym){let t=now();for(let k=0;k<12*60&&symOpen(sym,new Date(t));k++)t+=6e4;return nextOpen(t,sym)}
 /* ---------- time of day ---------- */
 let hkFmt=null,hkTz=null;
 function hKey(t){if(hkTz!==tz()){hkTz=tz();hkFmt=new Intl.DateTimeFormat('en-US',{timeZone:hkTz,hour:'numeric',minute:'numeric',hourCycle:'h23'})}const p=hkFmt.formatToParts(new Date(t));let h=0,mi=0;for(const x of p){if(x.type==='hour')h=+x.value%24;if(x.type==='minute')mi=+x.value}return h*60+mi}
 const hLab=k=>String(Math.floor(k/60)).padStart(2,'0')+':'+String(k%60).padStart(2,'0');
 const etWd=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',weekday:'short',year:'numeric',month:'numeric',day:'numeric'});
 const WD=['Mon','Tue','Wed','Thu','Fri'];
 function patterns(a){const hb=a.H1.bars.slice(0,-1);
  const hours=bucketStats(hb,b=>hKey(b.t));
  const days=new Map();for(const b of hb){const p=etWd.formatToParts(new Date(b.t+7*36e5)),wd=p.find(x=>x.type==='weekday').value,key=p.filter(x=>x.type!=='literal').map(x=>x.value).join('-');let x=days.get(key);if(!x)days.set(key,x={t:b.t,wd,o:b.o,h:b.h,l:b.l,c:b.c});else{x.h=Math.max(x.h,b.h);x.l=Math.min(x.l,b.l);x.c=b.c}}
  const db=[...days.values()].slice(0,-1).filter(x=>WD.includes(x.wd));
  const week=bucketStats(db,b=>WD.indexOf(b.wd));
  const ses={};for(const t of a.bt.trades){const s=sessionOf(t.t);(ses[s]=ses[s]||[]).push(t.R)}
  const sess=Object.entries(ses).map(([k,r])=>({k,n:r.length,win:r.filter(x=>x>0).length/r.length,avg:r.reduce((p,v)=>p+v,0)/r.length}));
  const ranges=hours.map(h=>h.range).sort((x,y)=>x-y),med=ranges[Math.floor(ranges.length/2)]||0;
  return {hours,week,sessions:sess,med,days:db.length}}
 const sigH=h=>h&&h.n>=15&&Math.abs(h.t)>=2;
 const activity=(h,med)=>!h||!med?'–':h.range<.7*med?'Quiet':h.range>1.4*med?'Busy':'Normal';
 const hourNow=(off=0)=>hKey(Math.floor(now()/36e5)*36e5+off*36e5);
 function aiTime(s){s=String(s||'');const t=Date.parse(s.replace(' ','T')+(/T|\s/.test(s)&&s.length<=16?':00Z':s.length===10?'T00:00:00Z':''));return isNaN(t)?null:t}

 /* ---------- US dollar cross-check ---------- */
 function pearson(x,y){const n=x.length,mx=x.reduce((a,v)=>a+v,0)/n,my=y.reduce((a,v)=>a+v,0)/n;let sxy=0,sxx=0,syy=0;for(let i=0;i<n;i++){const a=x[i]-mx,b=y[i]-my;sxy+=a*b;sxx+=a*a;syy+=b*b}return sxx&&syy?sxy/Math.sqrt(sxx*syy):0}
 function usdStrength(){const legs=[];for(const sym of S().watch){const m=meta(sym),a=st.data[sym]&&st.data[sym].a;if(!m.fx||!a)continue;const sg=/_USD$/.test(sym)?-1:/^USD_/.test(sym)?1:0;if(sg)legs.push({sg,a})}
  if(legs.length<2){st.usd=null;return}
  let vote=0;for(const {sg,a} of legs){const j=a.H1.bars.length-2;vote+=sg*(a.h1e20[j]>a.h1e50[j]?1:-1)}
  const R=new Map();for(const {sg,a} of legs){const b=a.H1.bars;for(let i=1;i<b.length-1;i++){const x=R.get(b[i].t)||[0,0];x[0]+=sg*(b[i].c/b[i-1].c-1);x[1]++;R.set(b[i].t,x)}}
  const corr={};for(const sym of S().watch){const m=meta(sym),a=st.data[sym]&&st.data[sym].a;if(m.fx||!a)continue;const b=a.H1.bars,xs=[],ys=[];
   for(let i=Math.max(1,b.length-400);i<b.length-1;i++){const u=R.get(b[i].t);if(u&&u[1]>=2){xs.push(u[0]/u[1]);ys.push(b[i].c/b[i-1].c-1)}}if(xs.length>=100)corr[sym]=pearson(xs,ys)}
  st.usd={strength:vote/legs.length,corr,n:legs.length}}

 /* ---------- account state ---------- */
 const groups=()=>(st.groups||[]).filter(g=>!g.closed);
 const todayPL=()=>st.account&&st.account.dayStart!=null?st.account.balance-st.account.dayStart-(st.account.cashToday||0)-manualToday():0; // deposits/withdrawals are not profit or loss
 // losses on trades still open (including ones opened outside the app) count towards the daily limit; open profits don't, because they can vanish
 // the app's rules only count its own trades: open losses from its trades, and today's result without trades you opened yourself
 const openLoss=()=>Math.min(0,groups().reduce((a,g)=>a+(g.live||[]).reduce((b,t)=>b+(t.upl||0),0),0));
 const manualToday=()=>(st.manual||[]).filter(x=>x.day===st.dayKey).reduce((a,x)=>a+x.pl,0);
 const isPO=()=>S().strategy==='profit';
 // trades that are really the same bet: currency pairs on the same side of the US dollar, metals, oil
 function betKey(sym,dir){const k=kindOf(sym),[a,b]=sym.split('_');if(k==='fx'||(KNOWN[sym]&&KNOWN[sym].fx)){const usdLong=a==='USD'?dir>0:b==='USD'?dir<0:null;return usdLong==null?null:usdLong?'USD up':'USD down'}
  if(/^X(AU|AG|PT|PD)_/.test(sym))return 'metal';if(/^(WTICO|BCO)_/.test(sym))return 'oil';if(KNOWN[sym]&&KNOWN[sym].idx)return 'index';return null}
 const BET_MAX={'USD up':2,'USD down':2,metal:1,oil:1,index:2},BET_NAME={'USD up':'betting on a stronger US dollar','USD down':'betting on a weaker US dollar',metal:'in gold or silver',oil:'in oil',index:'in stock indices'};
 const sameBet=(sym,dir)=>{const k=betKey(sym,dir);if(!k)return null;const n=groups().filter(g=>g.sym!==sym&&betKey(g.sym,g.dir)===k).length;return n>=BET_MAX[k]?{k,n}:null};
 const monthKey=()=>(st.dayKey||'').slice(0,7);
 const dayRoom=()=>st.account?st.account.balance*(isPO()?poOf(S()).net:S().dayLimit)/100+todayPL()+openLoss():0;
 const locked=()=>!!st.account&&dayRoom()<=0;

 /* ---------- the decision ---------- */
 function decide(sym){const d=st.data[sym];if(!d||!d.a||!d.a.last){if(d)d.plan=null;return}
  const L=d.a.last,m=meta(sym),bt=d.a.bt,price=d.px||d.a.s.c[d.a.n-1]; /* the current price; the analysis itself uses finished candles */let sc=L.score;const flags=[],why=[],warn=[];const dir0=Math.sign(sc),up=dir0>0;
  const F=Object.fromEntries(L.factors.map(f=>[f.label,f.pts]));
  if(dir0){const tr=['4-hour trend','1-hour trend','15-min trend'].filter(k=>Math.sign(F[k])===dir0).length;
   if(tr===3)why.push(`The price has been ${up?'rising':'falling'} on the short, medium and longer-term charts`);else if(tr===2)why.push(`Most of the charts show the price ${up?'rising':'falling'}`);
   if(Math.sign(F['1-hour momentum'])===dir0&&F['15-min momentum']*dir0>0)why.push(`${up?'Buying':'Selling'} pressure is building`);
   if(Math.sign(F['Breakout'])===dir0)why.push(`It has just broken ${up?'above its recent high':'below its recent low'}`);
   if((up&&L.rsi>72)||(!up&&L.rsi<28))warn.push('The move is already stretched, so a pullback is likely first');
   if(L.adx<18)warn.push('The market is drifting sideways, which makes signals less reliable');
   if(Math.abs(L.stretch)>2.5&&Math.sign(L.stretch)===dir0)warn.push('Price has run a long way quickly: entering now means chasing it');
   if(up&&L.res>price&&L.res-price<2.25*L.atr)warn.push('A recent high just above could stop the rise');
   if(!up&&L.sup<price&&price-L.sup<2.25*L.atr)warn.push('A recent low just below could stop the fall')}
  let newsC=0;const ai=st.ai&&st.ai[sym];
  if(ai&&now()-ai.ts<6*36e5){const ab=ai.bias==='bullish'?1:ai.bias==='bearish'?-1:0,conf=+ai.confidence||0;
   if(ab&&dir0&&conf>=60){if(ab===dir0){sc+=dir0*8;why.push(`The latest news supports a ${up?'rise':'fall'}`)}else{sc-=dir0*15;newsC=1;warn.push(`The latest news points the other way (${ai.bias})`)}}
   else if(dir0&&ab===0)warn.push('The news is mixed, with no clear push either way');
   for(const ev of ai.events||[]){const t=aiTime(ev.when_utc);if(String(ev.impact).toLowerCase()==='high'&&t&&t-now()<2*36e5&&now()-t<30*6e4)flags.push(`${ev.name} at ${tloc(t)}`)}}
  const U=st.usd,c=U&&U.corr[sym];
  if(U&&dir0&&c!=null&&c<-.25&&Math.abs(U.strength)>=.5){const eff=-Math.sign(U.strength),w=U.strength>0?'strengthening':'weakening';
   if(eff===dir0){sc+=dir0*6;why.push(`The US dollar is ${w}, which has usually pushed ${m.name} ${up?'up':'down'}`)}else{sc-=dir0*6;warn.push(`The US dollar is ${w}, which usually works against this trade`)}}
  const P=d.pat,hn=P&&P.hours.find(x=>x.k===hourNow());
  if(hn&&dir0){if(sigH(hn)){const hb=Math.sign(hn.mean);if(hb===dir0){sc+=dir0*5;why.push(`This time of day has usually favoured a ${up?'rise':'fall'}`)}else{sc-=dir0*5;warn.push('This time of day has usually moved the other way')}}
   if(activity(hn,P.med)==='Quiet')warn.push('This is usually a quiet hour, so targets may take longer')}
  const cal=calendarRisk(sym);if(cal)flags.push(cal);
  const symClosed=st.openBySym?st.openBySym[sym]===false:st.marketOpenNow===false;
  if(!symClosed&&d.liveSpread&&L.atr&&d.liveSpread>.35*L.atr)warn.push('The broker\'s buy/sell gap is wide right now, which eats into profit');
  sc=Math.max(-100,Math.min(100,sc));
  // Rebound strategy: only when switched on and the trend strategy has nothing to trade
  let strat='trend',btU=bt,stopATR=1.5,t1=1.5,t2=3;const RB=d.a.reb&&d.a.reb.last;
  if(S().rebound&&RB&&!RANK[grade(sc)]){strat='rebound';sc=RB.score;why.length=0;warn.length=0;why.push(...RB.why);warn.push(...RB.warn);btU=d.a.reb.bt;stopATR=1.2;t1=1;t2=2;
   const aiR=st.ai&&st.ai[sym];if(aiR&&now()-aiR.ts<6*36e5){const ab=aiR.bias==='bullish'?1:aiR.bias==='bearish'?-1:0;if(ab&&ab!==Math.sign(sc)&&(+aiR.confidence||0)>=60){newsC=1;warn.push(`The latest news points the other way (${aiR.bias})`)}}}
  // Reversal (Profit-only): after an overbought/oversold stretch, trade the confirmed turn instead of chasing the move
  const RV=d.a.rev&&d.a.rev.last,OB=d.a.obos||{};
  // "News-backed trend trades" switch: when fresh, confident news agrees with a trend signal, take the trend trade instead of waiting for an overbought/oversold stretch to ease or switching to a reversal
  const NX=st.ai&&st.ai[sym],newsDir=NX&&now()-NX.ts<6*36e5&&(+NX.confidence||0)>=60?(NX.bias==='bullish'?1:NX.bias==='bearish'?-1:0):0;
  const NT=!!(isPO()&&S().newsTrend&&strat==='trend'&&newsDir&&newsDir===Math.sign(sc));
  if(NT&&(sc>0?OB.ob:OB.os))why.push('The latest news backs this move, so Easy Odds trades it instead of waiting for the stretch to ease (News-backed trend trades)');
  if(isPO()&&S().reversal!==false&&RV&&!NT&&(!RANK[grade(sc)]||strat==='rebound'||(sc>0?OB.ob:OB.os))){strat='reversal';sc=RV.score;why.length=0;warn.length=0;why.push(...RV.why);warn.push(...RV.warn)}
  const g=grade(sc),dir=Math.sign(sc);
  // news check: when the latest news (under 6 hours old, 60%+ confidence) points against this direction, no trade opens, whatever rule found the signal
  const AIn=st.ai&&st.ai[sym],NB=!!(dir&&AIn&&now()-AIn.ts<6*36e5&&(+AIn.confidence||0)>=60&&(AIn.bias==='bullish'?1:AIn.bias==='bearish'?-1:0)===-dir);
  if(NB){newsC=1;if(!warn.some(w=>/latest news points the other way/.test(w)))warn.push(`The latest news points the other way (${AIn.bias})`)} // also for reversal trades, whose warnings were reset above
  const HT=d.a.htf,VR=d.a.vol&&d.a.vol.ratio,SK=(isPO()?'Profit-only ':'')+strat,SP=st.stratPaused&&st.stratPaused[SK],SB=RANK[g]?sameBet(sym,dir):null,MH=st.monthHalf===monthKey(),turned=strat==='trend'&&L.turned;
  if(HT&&HT.have&&dir){if(HT.d*dir>=2)why.push(`The daily trend is ${dir>0?'up':'down'} too${HT.w*dir>=1?', and so is the weekly':''}`);else if(HT.d*dir<=-1)warn.push(`The daily trend points ${dir>0?'down':'up'}`);if(HT.w*dir<=-1&&HT.d*dir>-2)warn.push(`The weekly trend points ${dir>0?'down':'up'}`)}
  const sizeNotes=[]; // shown with the warnings, but they only change the size, not the confidence
  if(turned)sizeNotes.push('An early turn against the bigger trend: half size');
  if(VR>=2.5&&VR<4)sizeNotes.push(`An unusually wild day (${VR.toFixed(1)} times the normal range): half size`);
  if(MH)sizeNotes.push('This month is down more than 6%: half size until next month');
  const hist=btU.n>=15;let cr=0,bench=false;
  const POon=isPO(),PH=POon&&d.a.po,PHd=PH?(strat==='reversal'?PH.byKind&&PH.byKind.reversal:dir>0?PH.buy:PH.sell):null,PHx=strat==='reversal'?PHd:PHd&&PHd.n>=8?PHd:PH&&PH.byKind?PH.byKind[strat]:PH,hb=Math.floor(zParts(S().tz).m/180),PHh=PH&&PH.byHour?PH.byHour[hb]:null,EC=PH&&PH.early,PHe=EC?(strat==='reversal'?EC.byKind.reversal:(dir>0?EC.buy:EC.sell).n>=8?(dir>0?EC.buy:EC.sell):EC.byKind[strat]):null,RC=PH&&PH.recent,PHr=RC?(strat==='reversal'?RC.byKind.reversal:(dir>0?RC.buy:RC.sell).n>=4?(dir>0?RC.buy:RC.sell):RC.byKind[strat]):null;
  if(RANK[g]){cr=RANK[g];if(POon){if(PHx&&PHx.n>=10&&PHx.win>=.8&&PHx.avg>0)cr++}else if(hist&&btU.avgR>=.3)cr++;if(newsC)cr--;if(warn.length>=2)cr--;if(!POon&&hist&&btU.avgR<0){bench=true;cr=0}}
  cr=Math.max(0,Math.min(3,cr));const PO=isPO()?poOf(S()):null,poOpen=groups().filter(x=>x.mode==='profit'&&!x.bonus).length,bonusOpen=groups().some(x=>x.mode==='profit'&&x.bonus),poPermits=st.po?st.po.permits:(PO?PO.slots:0);const conf=['','Low','Medium','High'][cr],nOpen=groups().length,mine=groups().find(x=>x.sym===sym);
  /* an opposite signal on a market Easy Odds is already trading: reverse only if the current trade is in profit and the new signal is stronger than the one it was opened on */
  const mineN=groups().filter(x=>x.sym===sym).length,mUpl=mine?(mine.live||[]).reduce((a,t)=>a+(t.upl||0),0):0,rev=!!(mine&&mineN===1&&RANK[g]&&dir===-mine.dir&&mUpl>0&&Math.abs(sc)>Math.abs(mine.score||0));
  /* a same-direction signal on a market Easy Odds is already trading: add one more trade only if the current trade is losing and the new signal is stronger than the one it was opened on (at most 2 trades per market) */
  /* the three extra-exposure rules below (2nd trade, opposite trade, bonus 5th) only run with the "Extra trades" switch on */
  const XT=!!S().extraTrades;
  const add=!!(XT&&mine&&mineN===1&&RANK[g]&&dir===mine.dir&&mUpl<0&&Math.abs(sc)>Math.abs(mine.score||0));
  /* Profit-only: an opposite signal while the current trade is losing: keep that trade and open the opposite one too, if the new signal is stronger (needs hedging on at OANDA; at most 2 trades per market) */
  const hedge=!!(XT&&PO&&mine&&mineN===1&&RANK[g]&&dir===-mine.dir&&mUpl<0&&Math.abs(sc)>Math.abs(mine.score||0)&&!(st.account&&st.account.hedging===false));
  /* Profit-only: one bonus position for a High-confidence signal when the 4 are full or waiting for a profit; it skips that wait */
  const useBonus=!!(XT&&PO&&!rev&&cr===3&&!bonusOpen&&(poOpen>=PO.slots||poPermits<=0));
  let A;
  if(symClosed&&symOpen(sym))A=['Market closed by the broker','OANDA is not taking trades on '+m.name+' right now (often a public holiday or a short pause). Easy Odds checks again every 30 seconds.','mute'];
  else if(symClosed){const wk=isWeekendClose();A=['Market closed',`${wk?"Showing Friday's close":'Daily break'}. ${m.name} reopens ${openLabel(nextOpen(null,sym))} (your time) and Easy Odds starts watching it again then.`,'mute']}
  else if(locked())A=['Stop for today',isPO()?`Losses today (including open trades) have reached the Profit-only safety net of ${poOf(S()).net}% of your balance.`:'You have reached your daily loss limit. Stopping now protects your account.','mute'];
  else if(mine&&!rev&&!add&&!hedge)A=[`You're in a ${mine.dir>0?'BUY':'SELL'} trade`,'Easy Odds is managing it for you. See "Your open trades".','mute'];
  else if(st.account&&st.account.hedging===false&&(st.others||[]).some(t=>t.sym===sym&&Math.sign(t.units)===-dir)){const o=st.others.find(t=>t.sym===sym&&Math.sign(t.units)===-dir);A=[`Your own ${o.units>0?'BUY':'SELL'} trade is in the way`,'Your OANDA account doesn\'t allow opposite trades on the same market (hedging is off), so a '+(dir>0?'BUY':'SELL')+' here would close your own trade instead. Easy Odds won\'t open another trade on this market, in either direction, until that one is closed.','mute']}
  else if(RANK[g]&&HT&&HT.have&&HT.d*dir<=-2&&HT.w*dir<=-1)A=[`Wait: against the daily and weekly trend`,`Both the daily and the weekly trend point ${dir>0?'down':'up'}, so a ${dir>0?'buy':'sell'} here is fighting the bigger picture. Easy Odds doesn't take these.`,'mute'];
  else if(RANK[g]&&NB)A=[`Wait: the news points the other way`,`The latest news check (${tloc(AIn.ts)}) reads ${m.name} as ${AIn.bias} (${AIn.confidence}% confidence), so a ${dir>0?'buy':'sell'} here goes against it. Easy Odds waits.`,'mute'];
  else if(RANK[g]&&SP)A=[`${SK[0].toUpperCase()+SK.slice(1)} trades are paused`,`They lost money over their last ${SP.n} trades (${SP.avgR.toFixed(2)}R on average), so Easy Odds has stopped using them until results improve.`,'mute'];
  else if(SB)A=[`A similar trade is already open`,`You already have ${SB.n} trade${SB.n>1?'s':''} ${BET_NAME[SB.k]}. More of the same would be one bigger bet, so Easy Odds waits.`,'mute'];
  else if(RANK[g]&&VR>=4)A=[`Wait: an unusually wild market`,`${m.name} has moved ${VR.toFixed(1)} times its normal daily range in the last 24 hours. Easy Odds sits out days like this.`,'mute'];
  else if(POon&&st.po&&st.po.rest&&st.po.rest[sym]>now())A=[`Resting ${m.name}`,`Its last Profit-only trade closed at a loss, so Easy Odds leaves it alone until ${tloc(st.po.rest[sym])} and gives the slot to another market instead.`,'mute'];
  else if(POon&&RANK[g]&&!NT&&!(strat==='trend'&&d.a.last&&d.a.last.strong&&Math.sign(d.a.last.score)===dir)&&(dir>0?d.a.obos&&d.a.obos.ob:d.a.obos&&d.a.obos.os))A=[`Wait: ${m.name} looks ${dir>0?'overbought':'oversold'}`,`${(dir>0?d.a.obos.ob:d.a.obos.os).join(', ')}. It has already ${dir>0?'risen':'fallen'} a long way, so ${dir>0?'buying':'selling'} now risks it turning straight back. Easy Odds waits for it to settle.`,'mute'];
  else if(POon&&RANK[g]&&strat==='reversal'&&(!PHx||PHx.n<(sym==='XAU_USD'?8:6)))A=[`Possible turn on ${m.name}, not proven yet`,`${m.name} looks ready to swing back after an ${dir<0?'overbought':'oversold'} move, but the replay found only ${PHx?PHx.n:0} past reversal trades on this market. Not enough to trust it yet.`,'mute'];
  else if(POon&&RANK[g]&&PHx&&PHx.n>=(strat==='reversal'?(sym==='XAU_USD'?8:6):10)&&(PHx.win<poOf(S()).minWin/100||PHx.avg<=0||(PHe&&PHe.n>=(strat==='reversal'?6:10)&&(PHe.win<poOf(S()).minWin/100||PHe.avg<=0))))A=[`Skip ${m.name} for Profit-only`,`Replaying the last ${Math.round(PH.days/7)} weeks: ${PHx.wins} of ${PHx.n} similar ${strat==='reversal'?'reversal trades':PHx===PHd?(dir>0?'buys':'sells'):'trades'} ended in profit, average ${PHx.avg>=0?'+':''}${PHx.avg.toFixed(1)}% of the money committed${PHx.disasters?`, ${PHx.disasters} hit the disaster stop`:''}. Not good enough.`,'mute'];
  else if(POon&&RANK[g]&&PHr&&PHr.n>=4&&PHr.avg<0)A=[`Skip ${m.name} for now`,`It worked over the whole replay, but the last 2 weeks turned negative: ${PHr.wins} of ${PHr.n} similar trades ended in profit, average ${PHr.avg.toFixed(1)}% of the money committed. Easy Odds waits until it recovers.`,'mute'];
  else if(POon&&RANK[g]&&PHh&&PHh.n>=8&&(PHh.avg<0||PHh.win<.55))A=[`Wait: a weak time of day for ${m.name}`,`Profit-only trades opened between ${hmLabel(String(hb*3).padStart(2,'0')+':00')} and ${hmLabel(String((hb*3+3)%24).padStart(2,'0')+':00')} (your time): ${PHh.wins} of ${PHh.n} ended in profit, average ${PHh.avg>=0?'+':''}${PHh.avg.toFixed(1)}%. Easy Odds waits for a better time.`,'warn'];
  else if(bench)A=['Skip this market for now',`The ${strat==='rebound'?'rebound method':'method'} has been losing money on ${m.name} lately, so Easy Odds is leaving it alone until that changes.`,'mute'];
  else if(!RANK[g])A=['Wait','Nothing worth trading here right now. Most hours have no good trade, and waiting is part of the plan.','mute'];
  else if(flags.length)A=['Wait: big news coming','Prices can jump wildly around major news. Easy Odds will look again afterwards.','warn'];
  else if(cr<(S().alertRank||2))A=['Weak signal: better to skip',S().alertRank===3&&cr===2?'Medium confidence only, and your setting is high confidence only.':'The signals only partly agree. Not worth the risk.','mute'];
  else if(PO&&st.po&&st.po.pausedUntil>now())A=['Profit-only paused for today',`The safety net closed all Profit-only trades after they lost ${PO.net}% of the balance together. It starts again ${tloc(st.po.pausedUntil)}.`,'mute'];
  else if(PO&&!useBonus&&poOpen-(rev&&!mine.bonus?1:0)>=PO.slots)A=[`Good ${dir>0?'buy':'sell'}, but all ${PO.slots} positions are running`,'Profit-only mode runs at most '+PO.slots+' positions at a time'+(bonusOpen?', plus the bonus one (already in use).':S().extraTrades?'. Only a High-confidence signal can use the bonus 5th.':'.'),'warn'];
  else if(PO&&st.po&&st.po.hold&&!st.po.hold.ok[sym])A=[`Good ${dir>0?'buy':'sell'}: waiting for the next trading period`,`Profits were closed at the morning close time. New positions open once ${m.name} reopens after its daily break, at about ${openLabel(reopenAfterBreak(sym))} (your time).`,'mute'];
  else if(PO&&!rev&&!useBonus&&poPermits<=0)A=[`Good ${dir>0?'buy':'sell'}: waiting for a profit first`,`In Profit-only mode a new position only opens after another closes in profit, or after the profit-close times (${poTimes(PO,rollLabel())}).`,'warn'];
  else if(!PO&&nOpen-(rev?1:0)>=S().maxOpen)A=[`Good ${dir>0?'buy':'sell'}, but you already have ${nOpen} trades open`,'Easy Odds keeps your total risk small by limiting open trades.','warn'];
  else A=[`${dir>0?'BUY':'SELL'} now${PO?(strat==='reversal'?' (profit-only, reversal)':' (profit-only)'):strat==='rebound'?' (rebound)':''}`,`${conf} confidence${strat==='rebound'?' · a bounce inside a sideways range':''}${rev?` · closes your ${mine.dir>0?'BUY':'SELL'} first (in profit, and this signal is stronger)`:''}${add?` · a 2nd ${dir>0?'BUY':'SELL'} next to your losing one (this signal is stronger)`:''}${hedge?` · your losing ${mine.dir>0?'BUY':'SELL'} stays open (this signal is stronger)`:''}${useBonus?' · bonus 5th position (High confidence)':''}`,dir>0?'up':'down'];
  /* what would make the app enter: one plain line per kind of wait */
  const T0=A[0],thr=[0,45,60,75][S().alertRank||2],asc=Math.abs(Math.round(sc)),lean=sc>=10?', leaning up':sc<=-10?', leaning down':'';
  const need=A[2]==='up'||A[2]==='down'?'':T0==='Market closed by the broker'?'OANDA to start taking trades on it again':T0==='Market closed'?`${m.name} to reopen (${openLabel(nextOpen(null,sym))})`:T0==='Stop for today'?'Tomorrow: the daily limit resets at midnight':T0.startsWith("You're in")?'Nothing new: Easy Odds is managing your trade':T0.startsWith('Your own ')?'Your own opposite trade to close':T0.startsWith('Wait: against the daily')?`The daily trend to turn ${dir>0?'up':'down'}, or a ${dir>0?'sell':'buy'} setup that goes with it`:T0.endsWith('trades are paused')?'Its recent results to turn positive again':T0.startsWith('A similar trade')?'One of those similar trades to close':T0.startsWith('Wait: an unusually wild')?"The market to calm down (under 4 times a normal day's range)":T0.startsWith('Resting ')?`The rest to end (${st.po&&st.po.rest?tloc(st.po.rest[sym]):'soon'})`:/looks (overbought|oversold)/.test(T0)?'The stretch to ease: price settling instead of running further':T0.startsWith('Possible turn')?`More proof: at least ${sym==='XAU_USD'?8:6} similar past turns (found ${PHx?PHx.n:0})`:/^Skip .* for Profit-only/.test(T0)?'Better replay results for this market':/^Skip .* for now/.test(T0)?'The last 2 weeks of replays to turn positive':T0.startsWith('Wait: a weak time of day')?`A better time of day (after ${hmLabel(String((hb*3+3)%24).padStart(2,'0')+':00')})`:T0==='Skip this market for now'?'Recent results on this market to turn positive':T0==='Wait'?`A trend score of ${thr} or more either way (now ${asc}${lean})`:T0.startsWith('Wait: big news')?`${flags[0]||'The news'} to pass`:T0.startsWith('Weak signal')?`Signals to agree more: ${['','low','medium','high'][S().alertRank||2]} confidence or better (now ${String(conf).toLowerCase()||'none'})`:T0.startsWith('Profit-only paused')?`The pause to end (${st.po?tloc(st.po.pausedUntil):''})`:/positions are running/.test(T0)?'One of the running positions to close':/next trading period/.test(T0)?`${m.name} to reopen after its daily break (about ${openLabel(reopenAfterBreak(sym))})`:/a profit first/.test(T0)?'Another position to close in profit, or the next close time':/trades open$/.test(T0)?'One of your open trades to close':'';
  const p={sym,score:sc,grade:g,dir:RANK[g]?dir:0,action:A[0],sub:A[1],cls:A[2],need,conf,cr,bench,why,warn,flags,price,go:A[2]==='up'||A[2]==='down',ts:now(),strategy:strat};if(rev&&p.go)p.reverse=mine.id;if(add&&p.go)p.add=mine.id;if(hedge&&p.go)p.hedge=mine.id;if(useBonus&&p.go)p.bonus=true;if(p.dir)warn.push(...sizeNotes);
  if(hist)p.track=`When Easy Odds gave ${strat==='rebound'?'rebound ':''}signals on ${m.name} over the last ${Math.round(btU.days)} days, about ${Math.round(btU.winRate*10)} in 10 made money, and overall they ${btU.avgR>=0?'made':'lost'} money (${btU.avgR>=0?'+':''}${btU.avgR.toFixed(2)}R per trade).`;
  const R=PO?null:st.reduce;if(p.dir&&R)warn.push(R.size<1?'Profit target reached: aiming for smaller profits with half-size trades':'Profit target reached: aiming for smaller, quicker profits');
  if(p.dir&&PO){const acct=st.account,usdPer=st.fxUSD,q=quoteToUSD(sym,price),lev=leverage(sym),mv=pct=>price*pct/100/lev; // a move of pct% of the committed money
   Object.assign(p,{mode:'profit',entry:price,sl:price-dir*mv(PO.disaster),tp1:null,tp2:null,lockAt:price+dir*mv(PO.lock),risk:mv(PO.disaster),po:PO,poHist:PH&&PHx?{x:PHx,h:PHh,days:PH.days,side:strat==='reversal'?'reversal trades':PHx===PHd?(dir>0?'buys':'sells'):'trades'}:null});
   const sm=(turned?.5:1)*(VR>=2.5?.5:1)*(MH?.5:1);if(sm<1)p.sizeMult=sm;
   if(acct&&usdPer&&q){const marginPerUnit=price*q/usdPer/lev,u=Math.floor(acct.balance*PO.margin*sm/100/marginPerUnit);p.units=u;p.half=0;p.margin=u*marginPerUnit;p.riskAmt=p.margin*PO.disaster/100}
   if(p.go&&!(p.units>=1)){p.go=false;p.action='Too small to trade';p.sub=`${PO.margin}% of your balance is not enough for 1 unit of ${m.name}.`;p.cls='mute'}}
  else if(p.dir){const spr=d.spread||0,atrRisk=stopATR*L.atr,risk=Math.max(atrRisk,10*spr),tf=R?R.tp:1;if(risk>atrRisk)p.stopWidened=1;Object.assign(p,{entry:price,risk,sl:price-dir*risk,tp1:price+dir*t1*risk*tf,tp2:price+dir*t2*risk*tf,reduced:R||null});
   const acct=st.account;p.riskAmt=acct?acct.balance*S().risk/100:null;const usdPer=st.fxUSD;const q=quoteToUSD(sym,price);
   if(p.riskAmt&&S().smartSize&&p.go){ // size by setup quality only, never by distance from a target
    const good=hist&&btU.avgR>=.3,m=cr>=3&&good?1.25:cr>=3?1:cr>=2?.75:.5;p.sizeMult=m;p.riskAmt=Math.min(p.riskAmt*m,acct.balance*.05)}
   if(p.riskAmt&&!S().smartSize&&p.go&&cr<2){p.sizeMult=.5;p.riskAmt*=.5} // low confidence: half size
   {const sm=(turned?.5:1)*(VR>=2.5?.5:1)*(MH?.5:1);if(p.riskAmt&&sm<1){p.riskAmt*=sm;p.sizeMult=(p.sizeMult||1)*sm}} // early turn, wild day, or a bad month: smaller trades
   if(p.riskAmt&&p.go){const room=dayRoom();if(p.riskAmt>room){p.riskAmt=Math.max(0,room);p.roomCapped=1}}
   if(p.riskAmt&&usdPer&&q){if(R&&R.size<1)p.riskAmt*=R.size;let u=Math.floor(p.riskAmt*usdPer/((risk+spr)*q)); // size on stop distance plus the buy/sell gap, so the stated loss is the real loss
    // keep the money committed (margin) under the chosen % of the balance
    const pct=S().maxMarginPct||20,marginPerUnit=price*q/usdPer/leverage(sym),maxU=Math.floor(acct.balance*pct/100/marginPerUnit);
    if(maxU>0&&u>maxU){p.riskAmt*=maxU/u;u=maxU;p.marginCapped=pct}
    p.margin=u*marginPerUnit;p.half=Math.floor(u/2);p.units=p.half>=1?p.half*2:u}
   if(p.go&&p.roomCapped&&p.riskAmt<acct.balance*S().risk/100*.25){p.go=false;p.action='Not enough room left today';p.sub='A new trade would risk going past your daily loss limit, so Easy Odds is sitting this one out.';p.cls='mute'}
   else if(p.go&&!(p.units>=1)){p.go=false;p.action='Too small to trade';p.sub=`Your risk per trade is too small for even 1 unit of ${m.name}.`;p.cls='mute'}}
  d.plan=p;return p}

 /* plain-English description of what one tap will do */
 function tapText(p){const m=meta(p.sym),side=p.dir>0?'BUY':'SELL',L=v=>fp(v,p.entry),u=n=>`${n.toLocaleString('en-AU')} ${m.unit}`;
  const lines=[];
  if(p.mode==='profit'){const P=p.po,amt=x=>money(p.margin*x/100);
   lines.push(`Open one <b>${side}</b> trade on ${m.name} of <b>${u(p.units)}</b> at about ${L(p.entry)}, committing about <b>${money(p.margin)}</b> (${P.margin}% of your balance).`);
   lines.push(`Once it has been up +${P.lock}% (price ${L(p.lockAt)}), <b>lock that profit</b>: if it falls back to +${P.lock}% (about +${amt(P.lock)}), close it. If it keeps rising, the lock <b>trails ${P.trail}% behind the best profit</b>, with no fixed take-profit, so a strong move can keep paying.`);
   lines.push(`At <b>${poTimes(P,rollLabel())}</b> (your time), close it if it's in profit. At midnight that only applies if it hasn't reached the +${P.lock}% lock yet; past the lock it keeps trailing. If it's losing, keep it open; there is <b>no normal stop loss</b>.`);
   const H=p.poHist;if(H&&H.x.n){const x=H.x,pc=v=>(v>=0?'+':'')+v.toFixed(1)+'%';
    lines.push(`<b>Past behaviour:</b> replaying the last ${Math.round(H.days/7)} weeks, <b>${x.wins} of ${x.n}</b> similar ${H.side} ended in profit (average ${pc(x.avg)} of the money committed)${x.medHours!=null?`, usually within ${x.medHours<1.5?'an hour':Math.round(x.medHours)+' hours'}`:''}${x.overnight>.05?`; ${Math.round(x.overnight*100)}% of the winners needed to wait overnight`:''}. Deepest dip on the way: ${pc(x.worstDip)}${x.disasters?`; ${x.disasters} hit the disaster stop`:''}.${H.h&&H.h.n>=3?` Opened at this time of day: ${H.h.wins} of ${H.h.n} in profit.`:''}`)}
   lines.push(`<span class="mute">Disaster stop far away at ${L(p.sl)} (−${P.disaster}% of the money committed, about −${amt(P.disaster)}). If all Profit-only trades together are down ${P.net}% of your balance, they are all closed and the strategy rests until midnight.</span>`);
   return lines}
  if(p.half>=1){lines.push(`Open <b>two ${side}</b> trades on ${m.name} of <b>${u(p.half)}</b> each at the current price (about ${L(p.entry)}).`);
   lines.push(`Put the <b>stop loss</b> on both at <b>${L(p.sl)}</b>. If price gets there, you lose about ${money(p.riskAmt)} in total, and no more.`);
   lines.push(`Take profit on the first at <b>${L(p.tp1)}</b> and on the second at <b>${L(p.tp2)}</b>.`);
   lines.push('When the first one closes in profit, <b>move the second one\'s stop to your entry price</b> automatically, so it can\'t lose.');}
  else{lines.push(`Open one <b>${side}</b> trade on ${m.name} of <b>${u(p.units)}</b> at about ${L(p.entry)}.`);lines.push(`Stop loss <b>${L(p.sl)}</b> (you lose about ${money(p.riskAmt)} if hit), take profit <b>${L(p.tp1)}</b>.`)}
  if(p.margin)lines.push(`<span class="mute">Money committed (margin): about ${money(p.margin)}${p.marginCapped?`, kept under your ${p.marginCapped}% limit by making the trade smaller`:''}.</span>`);
  if(p.sizeMult&&p.sizeMult!==1)lines.push(`<span class="mute">Trade size: ${Math.round(p.sizeMult*100)}% of your normal, because this is a ${p.conf.toLowerCase()}-confidence setup${p.sizeMult>1?' on a market where the method has been working':''}.</span>`);
  if(p.reduced)lines.push(p.reduced.size<1?'<span class="warn">Profit target reached, so this trade is half size with take-profits 50% closer.</span>':'<span class="warn">Profit target reached, so the take-profits are 50% closer (same size).</span>');
  lines.push('Close anything still open after 24 hours, and warn you if the market turns against you.');
  if(p.strategy==='rebound')lines.push('<span class="mute">This is a rebound trade: the price is expected to bounce back inside its range, so the targets are smaller and quicker than a trend trade.</span>');
  if(p.dir<0)lines.push('<span class="mute">A SELL (also called "short") makes money if the price falls.</span>');
  return lines}

 return {nextPeriodStart,tdate,betKey,sameBet,rollLabel,reopenAfterBreak,leverage,symOpen,kindOf,nextOpen,isWeekendClose,openLabel,KNOWN,DEFAULT_SETTINGS,meta,quoteToUSD,fp,money,tloc,etParts,marketOpen,calendarRisk,sessions,sessionOf,hKey,hLab,WD,etWd,patterns,sigH,activity,hourNow,aiTime,usdStrength,groups,todayPL,openLoss,dayRoom,locked,decide,tapText,grade,RANK}
}
EIOCore.KNOWN=KNOWN;EIOCore.ADDED_MARKETS=ADDED_MARKETS;EIOCore.REMOVED_MARKETS=REMOVED_MARKETS;EIOCore.MODES=MODES;EIOCore.MODE_KEYS=MODE_KEYS;EIOCore.modeOf=modeOf;EIOCore.PO_DEFAULT=PO_DEFAULT;EIOCore.poOf=poOf;EIOCore.poTimes=poTimes;EIOCore.wallToUTC=wallToUTC;EIOCore.poCutsOn=poCutsOn;EIOCore.DEFAULT_SETTINGS=DEFAULT_SETTINGS;
if(typeof module!=='undefined')module.exports=EIOCore;else root.EIOCore=EIOCore;
})(typeof window!=='undefined'?window:globalThis);
