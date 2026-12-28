// News check as a hard block, for every kind of signal
const APP=require('path').join(__dirname,'..','public')+'/';
const E=require(APP+'engine.js'),EIOCore=require(APP+'core.js'),fs=require('fs'),vm=require('vm');
let pass=0,fail=0;const ok=(c,msg)=>{if(c)pass++;else{fail++;console.log('FAIL',msg)}};
function rng(seed){let s=seed>>>0||1;return()=>{s^=s<<13;s^=s>>>17;s^=s<<5;return(s>>>0)/4294967296}}
function bars(n,base,vol,seed,t0){const r=rng(seed),out=[];let p=base,drift=0;for(let i=0;i<n;i++){if(i%150===0)drift=(r()-.5)*vol*.7;const o=p;let h=o,l=o;for(let q=0;q<3;q++){p*=1+drift/3+(r()-.5)*2*vol/1.7;h=Math.max(h,p);l=Math.min(l,p)}out.push({t:t0+i*9e5,o,h,l,c:p})}return out}
const t0=Date.UTC(2026,8,1),B=bars(3000,1.08,.0004,7,t0),end=B[B.length-1].t;
const set={...EIOCore.DEFAULT_SETTINGS,watch:['EUR_USD','GBP_USD','AUD_USD','USD_JPY','XAU_USD','XAG_USD'],goodSessions:false};
let a=null;for(let k=2999;k>1000;k--){const x=E.analyze(B.slice(0,k+1),{minRank:2,spread:.00014});if(x.last&&Math.abs(x.last.score)>=75){a=x;break}}
const dir=Math.sign(a.last.score),acct={balance:100000,dayStart:100000,cashToday:0,unrealized:0,currency:'AUD'};
function mk(extra,settings){const st={groups:[],account:acct,fxUSD:.66,data:{},openBySym:{},dayKey:'2026-12-09',...extra};const C=EIOCore({S:()=>settings||set,st,now:()=>end});return {st,C}}
const D=(x,sym='EUR_USD')=>({a:x,spread:.00014,liveSpread:.00014,pat:null});
// News check: when the latest news points against a signal, no trade opens, whatever rule found it
const bias=d=>d>0?'bullish':'bearish';
const news=(d,conf=70,ageH=1)=>({EUR_USD:{ts:end-ageH*36e5,bias:bias(d),confidence:conf,summary:'test'}});
{const {st,C}=mk();st.data.EUR_USD=D(a);const p=C.decide('EUR_USD');ok(p.go,'baseline: the strong signal is taken with no news: '+p.action);}
{const {st,C}=mk({ai:news(-dir)});st.data.EUR_USD=D(a);const p=C.decide('EUR_USD');ok(!p.go&&/news points the other way/.test(p.action),'news against the signal (70% confidence): no trade — '+p.action);}
{const {st,C}=mk({ai:news(dir)});st.data.EUR_USD=D(a);const p=C.decide('EUR_USD');ok(p.go,'news with the signal: trade allowed — '+p.action);}
{const {st,C}=mk({ai:news(-dir,50)});st.data.EUR_USD=D(a);const p=C.decide('EUR_USD');ok(p.go&&p.warn.length>=0,'news against but only 50% confidence: not blocked — '+p.action);}
{const {st,C}=mk({ai:news(-dir,80,7)});st.data.EUR_USD=D(a);const p=C.decide('EUR_USD');ok(p.go,'news against but 7 hours old: not blocked — '+p.action);}
{const {st,C}=mk({ai:{EUR_USD:{ts:end-36e5,bias:'neutral',confidence:90}}});st.data.EUR_USD=D(a);const p=C.decide('EUR_USD');ok(p.go,'neutral news: not blocked — '+p.action);}
// Profit-only reversal trade (a sell after an overbought stretch, say) against the news: blocked, and the news warning is shown
{const PO={...set,strategy:'profit',reversal:true,po:{margin:10}};
 const ar={...a,obos:dir>0?{ob:['RSI 80'],os:null}:{ob:null,os:['RSI 20']},rev:{last:{score:-dir*85,why:['Turned back after an overbought stretch'],warn:[]}}};
 const {st,C}=mk({ai:news(dir),po:{permits:4}},PO);st.data.EUR_USD=D(ar);const p=C.decide('EUR_USD');
 ok(p.strategy==='reversal'||/reversal|turn/i.test(JSON.stringify(p.why)),'the reversal rule is used for this signal — '+p.strategy);
 ok(!p.go&&/news points the other way/.test(p.action)&&p.warn.some(w=>/news points the other way/.test(w)),'a reversal trade against the news: no trade, and the news warning is kept — '+p.action+' | '+JSON.stringify(p.warn));
 const {st:s2,C:C2}=mk({ai:news(-dir),po:{permits:4}},PO);s2.data.EUR_USD=D(ar);const p2=C2.decide('EUR_USD');ok(!/news points the other way/.test(p2.action),'a reversal trade with the news is not blocked by it — '+p2.action);}
// "News-backed trend trades" switch (Profit-only): news agrees with a trend signal in a stretched market
{const base={...set,strategy:'profit',reversal:true,po:{margin:10}};
 const ar={...a,obos:dir>0?{ob:['RSI 80'],os:null}:{ob:null,os:['RSI 20']},rev:{last:{score:-dir*85,why:['Turned back after a stretch'],warn:[]}}};
 const run=(settings,ai)=>{const {st,C}=mk({ai,po:{permits:4}},settings);st.data.EUR_USD=D(ar);return C.decide('EUR_USD')};
 const off=run(base,news(dir));
 ok(!off.go,'switch off: stretched market, news with the trend -> no trend trade (reversal against the news is blocked) — '+off.action);
 const on=run({...base,newsTrend:true},news(dir));
 ok(on.go&&Math.sign(on.score)===dir&&on.strategy!=='reversal'&&on.why.some(w=>/news backs this move/.test(w)),'switch on: the trend trade is taken with the news, despite the stretch — '+on.action+' · '+on.strategy);
 const onAgainst=run({...base,newsTrend:true},news(-dir));
 ok(!(onAgainst.go&&Math.sign(onAgainst.score)===dir),'switch on, news against the trend: no trend trade — '+onAgainst.action);
 const onNone=run({...base,newsTrend:true},undefined);
 ok(!(onNone.go&&Math.sign(onNone.score)===dir),'switch on, no news: still waits or trades the reversal as before — '+onNone.action);
 const onLow=run({...base,newsTrend:true},news(dir,50));
 ok(!(onLow.go&&Math.sign(onLow.score)===dir),'switch on, news only 50% confident: no change — '+onLow.action);
 const normal=(()=>{const {st,C}=mk({ai:news(dir)},{...set,newsTrend:true});st.data.EUR_USD=D(ar);return C.decide('EUR_USD')})();
 ok(!normal.why.some(w=>/news backs this move/.test(w)),'switch on, Low/Medium/High modes: not affected');
 ok(EIOCore.DEFAULT_SETTINGS.newsTrend===false,'the switch is off by default');}
console.log(`news: ${pass} passed, ${fail} failed`);process.exit(fail?1:0);
