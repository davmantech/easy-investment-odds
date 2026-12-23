// Unit tests: indicators causality (no look-ahead), sizing, limits, Profit-only plan, profit replay rules
const APP=require('path').join(__dirname,'..','public')+'/';
const E=require(APP+'engine.js'),EIOCore=require(APP+'core.js'),fs=require('fs'),vm=require('vm');
let pass=0,fail=0;const ok=(c,msg)=>{if(c)pass++;else{fail++;console.log('FAIL',msg)}};
function rng(seed){let s=seed>>>0||1;return()=>{s^=s<<13;s^=s>>>17;s^=s<<5;return(s>>>0)/4294967296}}
function bars(n,base,vol,seed,t0){const r=rng(seed),out=[];let p=base,drift=0;for(let i=0;i<n;i++){if(i%150===0)drift=(r()-.5)*vol*.7;const o=p;let h=o,l=o;for(let q=0;q<3;q++){p*=1+drift/3+(r()-.5)*2*vol/1.7;h=Math.max(h,p);l=Math.min(l,p)}out.push({t:t0+i*9e5,o,h,l,c:p})}return out}
const t0=Date.UTC(2026,9,1);const B=bars(3000,1.08,.0004,7,t0);
// 1) causality: scores/obos/reversal at bar k must not change when later bars are added
const full=E.analyze(B,{minRank:2,spread:.00014});let diff=0,checked=0;
for(const k of [900,1400,2000,2600]){const part=E.analyze(B.slice(0,k+1),{minRank:2,spread:.00014});for(let i=k-50;i<k;i++){checked++;const a=full.scores[i],b=part.scores[i];if((a&&Math.round(a.score))!==(b&&Math.round(b.score)))diff++}}
ok(diff===0,`scores change when future bars are added (${diff}/${checked})`);
// 2) normal-mode sizing
const D=(sym,a,spread)=>({a,spread,liveSpread:spread,pat:null});
function mk(settings,acct,extra){const st={groups:[],account:acct,fxUSD:.66,data:{},openBySym:{},po:null,...extra};const C=EIOCore({S:()=>settings,st,now:()=>B[B.length-1].t});return {st,C}}
// find a bar with a go signal by trimming
let a=null,k;for(k=2999;k>1000;k--){const x=E.analyze(B.slice(0,k+1),{minRank:2,spread:.00014});if(x.last&&Math.abs(x.last.score)>=75){a=x;break}}
ok(!!a,'found an A-grade setup for sizing tests');
if(a){
 const set={...EIOCore.DEFAULT_SETTINGS,watch:['EUR_USD'],goodSessions:false};
 const {st,C}=mk(set,{balance:100000,dayStart:100000,cashToday:0,unrealized:0,currency:'AUD'});
 st.data.EUR_USD=D('EUR_USD',a,.00014);const p=C.decide('EUR_USD');
 console.log('sample plan:',p.action,'|',p.conf,'| risk',p.riskAmt&&p.riskAmt.toFixed(0),'| units',p.units,'| stop dist',p.risk&&p.risk.toFixed(5),'| margin',p.margin&&p.margin.toFixed(0));
 if(p.dir){
  ok(p.risk>=10*.00014-1e-12,'stop is at least 10 spreads');
  // money lost at the stop, including the spread, should be ~ riskAmt (if not capped)
  const loss=p.units*(p.risk+.00014)/.66; ok(Math.abs(loss-p.riskAmt)/p.riskAmt<.02||p.marginCapped,`loss at stop incl. spread ${loss.toFixed(0)} vs stated ${p.riskAmt.toFixed(0)}`);
  ok(p.margin<=100000*set.maxMarginPct/100+1,'margin within cap');
  // daily room: with 2.9% already lost, risk must be capped to the remaining 0.1% -> sits out
  const {st:st2,C:C2}=mk(set,{balance:97100,dayStart:100000,cashToday:0,unrealized:0,currency:'AUD'});st2.data.EUR_USD=D('EUR_USD',a,.00014);const p2=C2.decide('EUR_USD');
  ok(!p2.go||p2.riskAmt<=97100*.03-2900+1,'risk capped to the room left today: '+p2.action);
  // open losses count
  const {st:st3,C:C3}=mk(set,{balance:100000,dayStart:100000,cashToday:0,unrealized:-3100,currency:'AUD'},{groups:[{id:'x',sym:'GBP_USD',dir:1,tradeIds:['1'],live:[{upl:-3100}]}]});st3.data.EUR_USD=D('EUR_USD',a,.00014);const p3=C3.decide('EUR_USD');
  ok(p3.action==='Stop for today','open losses beyond the limit lock the day: '+p3.action);
  // deposit today is not profit
  const {st:st4,C:C4}=mk(set,{balance:150000,dayStart:100000,cashToday:50000,unrealized:0,currency:'AUD'});ok(Math.abs(C4.todayPL())<1e-6,'deposit not counted as profit');
  // Profit-only plan
  const setP={...set,strategy:'profit',reversal:false};
  const {st:st5,C:C5}=mk(setP,{balance:100000,dayStart:100000,cashToday:0,unrealized:0,currency:'AUD'},{po:{permits:4,cut:'x'}});
  const aP={...a,po:{n:20,wins:18,win:.9,avg:5,buy:{n:20,wins:18,win:.9,avg:5},sell:{n:20,wins:18,win:.9,avg:5},byHour:Array(8).fill({n:0,wins:0,win:0,avg:0}),byKind:{trend:{n:20,wins:18,win:.9,avg:5}},days:49},obos:{ob:null,os:null},rev:{last:null}};
  st5.data.EUR_USD=D('EUR_USD',aP,.00014);const p5=C5.decide('EUR_USD');
  console.log('profit-only plan:',p5.action,'| units',p5.units,'| margin',p5.margin&&p5.margin.toFixed(0),'| sl',p5.sl&&p5.sl.toFixed(5),'| lockAt',p5.lockAt&&p5.lockAt.toFixed(5));
  if(p5.mode==='profit'){const price=p5.entry;ok(Math.abs(p5.margin-10000)<p5.margin/p5.units*2,'PO margin = 10% of balance');
   ok(Math.abs(Math.abs(price-p5.sl)/price-0.5/30)<1e-9,'PO disaster stop = 50% of margin (1.67% move at 30:1)');
   ok(Math.abs(Math.abs(p5.lockAt-price)/price-0.1/30)<1e-9,'PO lock at 10% of margin');
   ok(p5.tp1==null,'PO has no take profit');}
  // PO uses the 10% net as its daily room
  const {st:st6,C:C6}=mk(setP,{balance:100000,dayStart:100000,cashToday:0,unrealized:-5000,currency:'AUD'},{po:{permits:4,cut:'x'}});ok(!C6.locked(),'PO not locked at -5% open (net is 10%)');
  st6.groups=[{id:'y',sym:'GBP_USD',dir:1,mode:'profit',tradeIds:['2'],live:[{upl:-10001}]}];ok(C6.locked(),'PO locked at -10% open (app trades)');
  // permits = 0 blocks
  const {st:st7,C:C7}=mk(setP,{balance:100000,dayStart:100000,cashToday:0,unrealized:0,currency:'AUD'},{po:{permits:0,cut:'x'}});st7.data.EUR_USD=D('EUR_USD',aP,.00014);st7.groups=[{id:'b',sym:'GBP_USD',dir:1,mode:'profit',bonus:true,tradeIds:['9'],live:[{upl:0}]}];const p7=C7.decide('EUR_USD');
  ok(/waiting for a profit first/.test(p7.action)||!p7.go,'PO no permits (bonus in use) -> waits: '+p7.action);
  st7.groups=[];const p7c=C7.decide('EUR_USD');ok(!p7c.bonus&&!p7c.go,'PO no permits, Extra trades off -> no bonus position, waits: '+p7c.action);
  setP.extraTrades=true;const p7b=C7.decide('EUR_USD');ok(p7b.conf!=='High'||(p7b.go&&p7b.bonus),'PO no permits, Extra trades on -> a High-confidence signal uses the bonus: '+p7b.conf+' · '+p7b.action);setP.extraTrades=false;
  // overbought blocks a buy
  const aOB={...aP,obos:{ob:['1-hour RSI 75'],os:['1-hour RSI 25']}};const {st:st8,C:C8}=mk(setP,{balance:100000,dayStart:100000,cashToday:0,unrealized:0,currency:'AUD'},{po:{permits:4,cut:'x'}});st8.data.EUR_USD=D('EUR_USD',aOB,.00014);const p8=C8.decide('EUR_USD');
  ok(/overbought|oversold/.test(p8.action),'PO overbought/oversold blocks: '+p8.action);
  // poor history skips
  const aBad={...aP,po:{...aP.po,buy:{n:20,wins:10,win:.5,avg:-2},sell:{n:20,wins:10,win:.5,avg:-2}}};const {st:st9,C:C9}=mk(setP,{balance:100000,dayStart:100000,cashToday:0,unrealized:0,currency:'AUD'},{po:{permits:4,cut:'x'}});st9.data.EUR_USD=D('EUR_USD',aBad,.00014);const p9=C9.decide('EUR_USD');
  ok(/Skip/.test(p9.action),'PO poor replay skips: '+p9.action);
  // outside trade on the same market blocks
  const pd=C.decide('EUR_USD').dir;
  const {st:s10,C:C10}=mk(set,{balance:100000,dayStart:100000,cashToday:0,unrealized:-5000,currency:'AUD',hedging:true},{others:[{sym:'EUR_USD',units:-pd*1000}]});s10.data.EUR_USD=D('EUR_USD',a,.00014);const p10=C10.decide('EUR_USD');
  ok(p10.go,'a trade you opened yourself no longer blocks the market, and its loss is not counted: '+p10.action);
  const {st:s11,C:C11}=mk(set,{balance:100000,dayStart:100000,cashToday:0,unrealized:0,currency:'AUD',hedging:false},{others:[{sym:'EUR_USD',units:-pd*1000}]});s11.data.EUR_USD=D('EUR_USD',a,.00014);
  ok(/in the way/.test(C11.decide('EUR_USD').action),'with hedging off at OANDA, an opposite own trade still blocks (it would be closed instead)');
  const {st:s12,C:C12}=mk(set,{balance:99000,dayStart:100000,cashToday:0,unrealized:0,currency:'AUD'},{manual:[{day:'d1',pl:-1000}],dayKey:'d1'});ok(Math.abs(C12.todayPL())<1e-6,'a closed hand-opened trade is left out of today\'s result');
 }
}
// 3) Profit-only replay mechanics, on hand-made prices
const src=fs.readFileSync(APP+'engine.js','utf8').replace('G.EIO={','G.EIO={profitSim,');const ctx={module:{},globalThis:{}};vm.createContext(ctx);vm.runInContext(src,ctx);const PS=ctx.module.exports.profitSim;
function sim(path,opt={}){ // path: closes after entry; signal at i=60, entry at bar 61 open=100
 const n=62+path.length+2,o=[],h=[],l=[],c=[],bs=[],scores=[],obos=[];
 for(let i=0;i<n;i++){const p=i<=61?100:(path[i-62]??path[path.length-1]);const prev=i<=61?100:(path[i-63]??100);o.push(prev);c.push(p);h.push(Math.max(p,prev));l.push(Math.min(p,prev));bs.push({t:Date.UTC(2026,11,9,1,0)+i*9e5});scores.push(null);obos.push({ob:null,os:null})}
 scores[60]={score:90};
 const cm=opt.closeMins||[],tzMin=t=>Math.floor(t/6e4)%1440;
 const P={lock:10,trail:5,disaster:50,horizon:480,lev:10,finDay:0,tzMin,cutIn:(a,b)=>{const m0=tzMin(a);return cm.some(ct=>m0<=ct&&ct<m0+15)?(cm.includes(0)&&m0===0?'midnight':'morning'):null},reversal:false,rebound:false};
 return PS({s:{o,h,l,c},bars:bs,scores,rscores:Array(n).fill(null),obos,revs:Array(n).fill(null)},{po:P,spread:0,minRank:2})}
// lev 10: 1% price move = 10% of margin
let r=sim([100.5,101.2,101.8,102,101.6,101.4,101]);ok(r.n===1&&Math.abs(r.avg-15)<1e-9,`trail: peak +20% then falls -> exits at +15% (got ${r.avg})`);
r=sim([100.5,99,97,95.5,94.9]);ok(r.disasters===1&&r.avg===-50,'disaster at -50% (5% move at 10:1)');
r=sim([100.3,100.2,100.4,100.6]);ok(r.n===1&&r.stuck===0,'small profit, no exit before data ends counted as open: '+JSON.stringify({how:r.n,avg:r.avg}));
console.log(`unit2: ${pass} passed, ${fail} failed`);
// close-time exit: in small profit when a close time passes
{const t0m=Math.floor(Date.UTC(2026,11,9,1,0)/6e4)%1440;const ct=(t0m+15*66)%1440;r=sim([100.2,100.3,100.25,100.3,100.2,100.1],{closeMins:[ct]});ok(r.n===1&&r.avg>0&&r.avg<10,'close-time banks a small profit: '+r.avg.toFixed(2)+'%');}
// losing trade at close time is kept
{const t0m=Math.floor(Date.UTC(2026,11,9,1,0)/6e4)%1440;const ct=(t0m+15*64)%1440;r=sim([99.8,99.7,99.6,99.7,100.5,101.2,101.8,102,101.4],{closeMins:[ct]});ok(r.n===1&&r.avg>0,'loser kept through close time, later profit: '+r.avg.toFixed(2));}
// financing: a trade held 2 days at 10:1 costs about 2 x 10 x 0.012% = 0.24% of the committed money
{const src2=fs.readFileSync(APP+'engine.js','utf8').replace('G.EIO={','G.EIO={profitSim,');const c2={module:{},globalThis:{}};vm.createContext(c2);vm.runInContext(src2,c2);
 const path=[];for(let k=0;k<192;k++)path.push(100);path.push(101.2,101.8,102,101.4);const n=62+path.length+2,o=[],h=[],l=[],c=[],bs=[],sc=[],ob=[];
 for(let i=0;i<n;i++){const p=i<=61?100:(path[i-62]??path[path.length-1]),pv=i<=61?100:(path[i-63]??100);o.push(pv);c.push(p);h.push(Math.max(p,pv));l.push(Math.min(p,pv));bs.push({t:Date.UTC(2026,11,9,1,0)+i*9e5});sc.push(null);ob.push({ob:null,os:null})}sc[60]={score:90};
 const r2=c2.module.exports.profitSim({s:{o,h,l,c},bars:bs,scores:sc,rscores:Array(n).fill(null),obos:ob,revs:Array(n).fill(null)},{po:{lock:10,trail:5,disaster:50,horizon:480,lev:10,finDay:.012,tzMin:()=>600,cutIn:()=>null},spread:0,minRank:2});
 ok(r2.n===1&&r2.avg<15&&r2.avg>14.5,'replay charges overnight financing: '+r2.avg.toFixed(3)+'% (15% before costs)');
 ok(r2.recent&&r2.recent.buy&&r2.recent.buy.n===1,'replay reports the last 2 weeks separately');}
// recent weeks negative -> skip
if(a){const set={...EIOCore.DEFAULT_SETTINGS,watch:['EUR_USD'],goodSessions:false,strategy:'profit',reversal:false};const {st,C}=mk(set,{balance:100000,dayStart:100000,cashToday:0,unrealized:0,currency:'AUD'},{po:{permits:4,cut:'x'}});
 const good={n:20,wins:18,win:.9,avg:5},bad={n:5,wins:2,win:.4,avg:-8};st.data.EUR_USD=D('EUR_USD',{...a,po:{...good,buy:good,sell:good,byHour:Array(8).fill({n:0,wins:0,win:0,avg:0}),byKind:{trend:good},recent:{buy:bad,sell:bad,byKind:{trend:bad}},days:49},obos:{ob:null,os:null},rev:{last:null}},.00014);
 const p=C.decide('EUR_USD');ok(/last 2 weeks|Skip/.test(p.action+p.sub),'skips when the last 2 weeks turned negative: '+p.action);
 // rest after a disaster stop
 const {st:s2,C:C2}=mk(set,{balance:100000,dayStart:100000,cashToday:0,unrealized:0,currency:'AUD'},{po:{permits:4,cut:'x',rest:{EUR_USD:B[B.length-1].t+36e5}}});s2.data.EUR_USD=D('EUR_USD',{...a,po:{...good,buy:good,sell:good,byHour:Array(8).fill({n:0,wins:0,win:0,avg:0}),byKind:{trend:good},days:49},obos:{ob:null,os:null},rev:{last:null}},.00014);
 ok(/Resting/.test(C2.decide('EUR_USD').action),'a market rests after a disaster stop');
 // decisions use the current price, not the last finished candle
 const {st:s3,C:C3}=mk({...EIOCore.DEFAULT_SETTINGS,watch:['EUR_USD'],goodSessions:false},{balance:100000,dayStart:100000,cashToday:0,unrealized:0,currency:'AUD'});s3.data.EUR_USD={...D('EUR_USD',a,.00014),px:a.s.c[a.n-1]*1.001};
 ok(Math.abs(C3.decide('EUR_USD').entry-a.s.c[a.n-1]*1.001)<1e-12,'entry uses the current price');}
console.log(`unit2 (with close-time tests): ${pass} passed, ${fail} failed`);
