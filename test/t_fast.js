// "Faster turns" and "Strong-move trades" switches; off by default, so nothing changes until they're turned on
const E=require('../public/engine.js'),C=require('../public/core.js');let pass=0,fail=0;const ok=(c,m)=>{c?pass++:fail++;console.log((c?'PASS ':'FAIL ')+m)};
const P=C.poOf(C.DEFAULT_SETTINGS),tzMin=t=>Math.floor(t/6e4)%1440,cutIn=()=>null;
function bars(seed,drift){let s=seed,r=()=>{s=(s*1103515245+12345)%2147483648;return s/2147483648};const g=()=>{let u=0;for(let i=0;i<6;i++)u+=r();return u-3};const out=[];let p=2600;const t0=Date.UTC(2026,8,1);for(let i=0;i<4000;i++){const o=p;p*=1+g()*0.0012+(i>=3900?drift:0);out.push({t:t0+i*9e5,o,h:Math.max(o,p)*(1+Math.abs(g())*.0003),l:Math.min(o,p)*(1-Math.abs(g())*.0003),c:p,complete:true})}return out}
const first=(a)=>{for(let k=3900;k<4000;k++){const x=a.scores[k];if(x&&x.score>=60)return k-3899}return 999};
ok(C.DEFAULT_SETTINGS.fastTurn===false&&C.DEFAULT_SETTINGS.strongMove===false,'both switches are off by default');
let same=true,soon=0,later=0,n=0,strongSeen=0;
for(let sd=1;sd<=12;sd++){const b=bars(sd*7919,0.0012);
 const off=E.analyze(b,{minRank:2,spread:.4,po:{...P,lev:20,tzMin,cutIn}}),off2=E.analyze(b,{minRank:2,spread:.4,fastTurn:false,strongMove:false,po:{...P,lev:20,tzMin,cutIn}});
 if(JSON.stringify(off.scores.slice(-300).map(x=>x&&x.score))!==JSON.stringify(off2.scores.slice(-300).map(x=>x&&x.score)))same=false;
 const on=E.analyze(b,{minRank:2,spread:.4,fastTurn:true,strongMove:true,po:{...P,lev:20,tzMin,cutIn}});
 const a=first(off),c=first(on);n++;if(c<a)soon++;if(c>a)later++;if(on.scores.slice(3900).some(x=>x&&x.strong))strongSeen++;
 if(on.scores.some(x=>x&&x.strong&&x.notes&&!x.notes.some(t=>/Strong move under way/.test(t))))same=false;}
ok(same,'with the switches off, scores are exactly as before');
ok(soon>=n*0.75&&later===0,`with the switches on, strong rises are flagged sooner (sooner in ${soon} of ${n}, later in ${later})`);
ok(strongSeen>=n*0.75,`strong-move signals are marked as such (${strongSeen} of ${n})`);
// Profit-only replay lets a strong-move signal through even when overbought
const b=bars(7919,0.0012),a=E.analyze(b,{minRank:2,spread:.4,strongMove:true,po:{...P,lev:20,tzMin,cutIn}}),k=a.scores.findIndex((x,i)=>i>=3900&&x&&x.strong&&x.score>=60);
ok(k>0,'a strong-move signal appears in the strong rise');
// candle-close timing
const CLOSE_DELAY=5000,next=now=>now+Math.ceil((now-CLOSE_DELAY+1)/9e5)*9e5+CLOSE_DELAY-now;const T=Date.UTC(2026,11,24,0,0,0);
ok(next(T+2000)===T+5000&&next(T+5000)===T+9e5+5000&&next(T+7.5*6e4)===T+9e5+5000,'the market check runs 5 seconds after each 15-minute candle closes');
const src=require('fs').readFileSync(__dirname+'/../server.js','utf8').match(/const atCandleClose = \(\) => \{\n\s*const wait = (.*);/);
ok(src&&src[1]==='Math.ceil((Date.now() - CLOSE_DELAY + 1) / 9e5) * 9e5 + CLOSE_DELAY - Date.now()','the server uses that same timing');
console.log(`fast: ${pass} passed, ${fail} failed`);process.exit(fail?1:0);
