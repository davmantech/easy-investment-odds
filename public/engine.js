(function(G){
"use strict";
function ema(a,n){const o=new Array(a.length).fill(NaN);const s=a.findIndex(v=>!isNaN(v));if(s<0||a.length-s<n)return o;let p=0;for(let i=s;i<s+n;i++)p+=a[i];p/=n;o[s+n-1]=p;const k=2/(n+1);for(let i=s+n;i<a.length;i++){p=a[i]*k+p*(1-k);o[i]=p}return o}
function rma(a,n){const o=new Array(a.length).fill(NaN);const s=a.findIndex(v=>!isNaN(v));if(s<0||a.length-s<n)return o;let p=0;for(let i=s;i<s+n;i++)p+=a[i];p/=n;o[s+n-1]=p;for(let i=s+n;i<a.length;i++){p=(p*(n-1)+a[i])/n;o[i]=p}return o}
function sma(a,n){const o=new Array(a.length).fill(NaN);let s=0;for(let i=0;i<a.length;i++){s+=a[i];if(i>=n)s-=a[i-n];if(i>=n-1)o[i]=s/n}return o}
function stdev(a,n,m){const o=new Array(a.length).fill(NaN);for(let i=n-1;i<a.length;i++){let v=0;for(let q=i-n+1;q<=i;q++)v+=(a[q]-m[i])**2;o[i]=Math.sqrt(v/n)}return o}
function rsi(c,n=14){const up=[NaN],dn=[NaN];for(let i=1;i<c.length;i++){const d=c[i]-c[i-1];up.push(Math.max(d,0));dn.push(Math.max(-d,0))}const u=rma(up,n),d=rma(dn,n);return u.map((x,i)=>isNaN(x)?NaN:d[i]===0?100:100-100/(1+x/d[i]))}
function atr(h,l,c,n=14){const tr=h.map((x,i)=>i?Math.max(x-l[i],Math.abs(x-c[i-1]),Math.abs(l[i]-c[i-1])):x-l[i]);return rma(tr,n)}
function macd(c){const a=ema(c,12),b=ema(c,26),line=a.map((x,i)=>x-b[i]);const sig=ema(line,9);return line.map((x,i)=>x-sig[i])}
function adx(h,l,c,n=14){const L=c.length,pd=[NaN],md=[NaN],tr=[NaN];for(let i=1;i<L;i++){const up=h[i]-h[i-1],dn=l[i-1]-l[i];pd.push(up>dn&&up>0?up:0);md.push(dn>up&&dn>0?dn:0);tr.push(Math.max(h[i]-l[i],Math.abs(h[i]-c[i-1]),Math.abs(l[i]-c[i-1])))}
 const P=rma(pd,n),M=rma(md,n),T=rma(tr,n);const dx=P.map((p,i)=>{if(isNaN(p)||!T[i])return NaN;const a=100*p/T[i],b=100*M[i]/T[i];return a+b?100*Math.abs(a-b)/(a+b):0});return rma(dx,n)}
function resample(b,min){const ms=min*60000,out=[],map=new Array(b.length);let key=null;for(let i=0;i<b.length;i++){const k=Math.floor(b[i].t/ms);if(k!==key){out.push({t:k*ms,o:b[i].o,h:b[i].h,l:b[i].l,c:b[i].c});key=k}else{const x=out[out.length-1];x.h=Math.max(x.h,b[i].h);x.l=Math.min(x.l,b[i].l);x.c=b[i].c}map[i]=out.length-1}return {bars:out,map}}
function series(b){return {o:b.map(x=>x.o),h:b.map(x=>x.h),l:b.map(x=>x.l),c:b.map(x=>x.c)}}
const RANK={'A':3,'B':2,'C':1,'—':0};
function grade(sc){const a=Math.abs(sc);return a>=75?'A':a>=60?'B':a>=45?'C':'—'}
const bad=v=>v==null||isNaN(v);

function analyze(bars,opt){opt=opt||{};
 const s=series(bars),n=bars.length;
 const e20=ema(s.c,20),e50=ema(s.c,50),R=rsi(s.c),MH=macd(s.c),A=atr(s.h,s.l,s.c),D=adx(s.h,s.l,s.c);
 const m20=sma(s.c,20),sd=stdev(s.c,20,m20),bbw=m20.map((m,i)=>4*sd[i]/m);
 const H1=resample(bars,60),h1=series(H1.bars),h1e20=ema(h1.c,20),h1e50=ema(h1.c,50),h1e200=ema(h1.c,200),h1m=macd(h1.c);
 const H4=resample(bars,240),h4=series(H4.bars),h4e20=ema(h4.c,20),h4e50=ema(h4.c,50);
 // ---- Daily and weekly trend (from OANDA's daily and weekly candles, when given) ----
 // daily: price vs its 50-day average + 50-day vs 200-day average (-2..+2); weekly: price vs 20-week + 10-week vs 30-week average
 function htfScores(hb,f,sl,len){const out=[];if(!hb||hb.length<f+2)return out;const c=hb.map(x=>x.c),F=sma(c,f),S=sma(c,Math.min(sl,c.length-1));
  for(let q=0;q<hb.length;q++){let v=0;if(!bad(F[q]))v+=c[q]>F[q]?1:-1;if(!bad(S[q])&&!bad(F[q]))v+=F[q]>S[q]?1:-1;out.push({t:hb[q].t+len,v})}return out} // t = when that candle finished
 const HD=(opt.htf&&opt.htf.d)||[],HW=(opt.htf&&opt.htf.w)||[],dS0=htfScores(HD,50,200,864e5),wS0=htfScores(HW,20,30,7*864e5);
 if(HW.length>=31){const c=HW.map(x=>x.c),M=sma(c,20),F=sma(c,10),S=sma(c,30);for(let q=0;q<wS0.length;q++){let v=bad(M[q])?0:c[q]>M[q]?1:-1;if(!bad(F[q])&&!bad(S[q]))v+=F[q]>S[q]?1:-1;wS0[q].v=v}}
 const mapHtf=arr=>{const o=new Array(n).fill(0);let q=-1;for(let i=0;i<n;i++){while(q+1<arr.length&&arr[q+1].t<=bars[i].t)q++;o[i]=q>=0?arr[q].v:0}return o};
 const dS=mapHtf(dS0),wS=mapHtf(wS0);
 const htfOpp=(i,dir)=>dS[i]*dir<=-2&&wS[i]*dir<=-1;          // against both the daily and the weekly trend
 const htfOK=(i,dir)=>dS[i]*dir>=-1&&!htfOpp(i,dir);           // daily trend flat, turning or with the trade
 function scoreAt(i){
  const j=H1.map[i]-1,k=H4.map[i]-1;
  if(i<60||j<0||k<0||[e20[i],e50[i],R[i],MH[i],MH[i-1],A[i],D[i],h1e50[j],h1e200[j],h1m[j],h4e20[k],h4e50[k]].some(bad))return null;
  const c=s.c[i],f=[],add=(label,pts,max,why)=>f.push({label,pts,max,why});
  const t4=(h4.c[k]>h4e50[k]?1:-1)+(h4e20[k]>h4e50[k]?1:-1);
  add('4-hour trend',t4*7.5,15,t4>0?'Price and EMA20 above EMA50':t4<0?'Price and EMA20 below EMA50':'Mixed signals');
  const t1=(h1.c[j]>h1e200[j]?1:-1)+(h1e50[j]>h1e200[j]?1:-1);
  add('1-hour trend',t1*10,20,t1>0?'Above the 200 EMA, 50 EMA rising over it':t1<0?'Below the 200 EMA, 50 EMA under it':'Mixed around the 200 EMA');
  add('1-hour momentum',Math.sign(h1m[j])*10,10,h1m[j]>0?'MACD histogram positive':'MACD histogram negative');
  add('15-min trend',e20[i]>e50[i]?15:-15,15,e20[i]>e50[i]?'EMA20 above EMA50':'EMA20 below EMA50');
  const mh=MH[i],mp=MH[i-1];
  add('15-min momentum',(mh>0?5:-5)+(mh>mp?5:-5),10,`MACD ${mh>0?'positive':'negative'} and ${mh>mp?'rising':'falling'}`);
  const r=R[i];let rp=0,rw;
  if(r>=50&&r<=70){rp=10;rw=`RSI ${r.toFixed(0)}: buyers in control, not overbought`}
  else if(r>=30&&r<50){rp=-10;rw=`RSI ${r.toFixed(0)}: sellers in control, not oversold`}
  else rw=r>70?`RSI ${r.toFixed(0)}: overbought — chasing a buy here is risky`:`RSI ${r.toFixed(0)}: oversold — chasing a sell here is risky`;
  add('RSI (14)',rp,10,rw);
  let hh=-Infinity,ll=Infinity;for(let q=i-20;q<i;q++){hh=Math.max(hh,s.h[q]);ll=Math.min(ll,s.l[q])}
  const bo=c>hh?10:c<ll?-10:0;
  add('Breakout',bo,10,bo>0?'Broke above the 20-bar high':bo<0?'Broke below the 20-bar low':'Still inside the recent range');
  // when short-term momentum has clearly turned against the bigger trend (15-min trend, 15-min and 1-hour momentum all the other way),
  // the 4-hour and 1-hour trends count for a quarter, so a turn can be traded before the slower trends catch up
  const big=Math.sign(f[0].pts+f[1].pts);
  // "Faster turns" switch (opt.fastTurn): the 15-min trend and the breakout plus either momentum reading (15-min MACD on that side, rising or not) are enough, instead of all three
  const turned=big!==0&&Math.sign(bo)===-big&&htfOK(i,-big)&&(opt.fastTurn?Math.sign(f[3].pts)===-big&&(Math.sign(f[2].pts)===-big||Math.sign(mh)===-big):[f[2].pts,f[3].pts,f[4].pts].every(p=>Math.sign(p)===-big));
  // "Strong-move trades" switch (opt.strongMove): in a strong trend (ADX over 25) with the 15-min trend, both momentum readings and a breakout all the same way,
  // slower trends against it count a quarter, an overbought/oversold RSI counts for the move, and it isn't marked down for being stretched
  const bd=Math.sign(bo),strong=!!(opt.strongMove&&bd!==0&&D[i]>25&&[f[2].pts,f[3].pts,mh].every(p=>Math.sign(p)===bd)&&htfOK(i,bd)); // momentum just needs to be on the move's side, not still rising
  let maxPts=90;
  if(strong){if(!turned)for(const x of [f[0],f[1]])if(Math.sign(x.pts)===-bd){x.pts*=.25;maxPts-=x.max*.75;x.why+=' (counts less: a strong move is under way)'}
   if(bd>0?r>70:r<30){f[5].pts=bd*10;f[5].why+=' (a strong move: counts for it)'}}
  if(turned){for(const x of [f[0],f[1]]){x.pts*=.25;maxPts-=x.max*.75;x.why+=' (counts less: short-term momentum has turned and broken the recent range)'}}
  let sc=f.reduce((a,x)=>a+x.pts,0)/maxPts*100,mult=1;const notes=[];if(turned)notes.push(`Short-term momentum has turned ${big>0?'down':'up'} against the bigger trend`);if(strong)notes.push(`Strong move under way ${bd>0?'up':'down'}: momentum, trend and a breakout all agree`);
  const ad=D[i];
  if(ad<18){mult*=.6;notes.push(`Choppy market (ADX ${ad.toFixed(0)}): signals are less reliable`)}else if(ad>25){mult*=1.1;notes.push(`Strong trend in place (ADX ${ad.toFixed(0)})`)}
  const st=(c-e20[i])/A[i];
  if(!strong&&((sc>0&&st>2.5)||(sc<0&&st<-2.5))){mult*=.7;notes.push('Price is stretched far from its 20 EMA: better to wait for a pullback')}
  let res=-Infinity,sup=Infinity;for(let q=Math.max(0,j-47);q<=j;q++){res=Math.max(res,h1.h[q]);sup=Math.min(sup,h1.l[q])}
  const risk=1.5*A[i];
  if(sc>0&&res>c&&res-c<1.5*risk){mult*=.85;notes.push('2-day high (resistance) is close above: limited room to run')}
  if(sc<0&&sup<c&&c-sup<1.5*risk){mult*=.85;notes.push('2-day low (support) is close below: limited room to fall')}
  let above=0,cnt=0;for(let q=Math.max(20,i-100);q<i;q++){if(!isNaN(bbw[q])){cnt++;if(bbw[q]>bbw[i])above++}}
  if(cnt>50&&above/cnt>.85)notes.push('Bollinger squeeze: volatility is unusually low, a sharp move may be building');
  sc=Math.max(-100,Math.min(100,sc*mult));
  return {score:sc,factors:f,notes,adx:ad,rsi:r,atr:A[i],stretch:st,res,sup,e20:e20[i],turned,strong,dT:dS[i],wT:wS[i]};
 }
 const scores=new Array(n);for(let i=0;i<n;i++)scores[i]=scoreAt(i);
 const bt=backtest(s,scores,bars,{...opt,block:htfOpp}); // trades against both the daily and weekly trend are not taken
 // ---- Rebound strategy: bounces inside a sideways range (used only when there is no trend signal) ----
 function rebAt(i){
  const j=H1.map[i]-1,tr=scores[i];
  if(!tr||j<0||[m20[i],sd[i],R[i],A[i],D[i]].some(bad))return null;
  if(RANK[grade(tr.score)]||D[i]>=25)return null;               // a trend signal or a trending market: not a rebound setting
  const c=s.c[i],o=s.o[i],lo=m20[i]-2*sd[i],up=m20[i]+2*sd[i],r=R[i],why=[],warn=[];
  let lo3=Infinity,hi3=-Infinity;for(let q=i-2;q<=i;q++){lo3=Math.min(lo3,s.l[q]);hi3=Math.max(hi3,s.h[q])}
  let dir=0,sc=0;
  const pc=s.c[i-1];
  if(lo3<=lo&&r<42&&c>o&&c>pc){dir=1;sc=60;why.push('The price has dropped to the bottom of its recent range','Selling is running out of steam (RSI '+r.toFixed(0)+')','The last candle closed back up: buyers are stepping in')}
  else if(hi3>=up&&r>58&&c<o&&c<pc){dir=-1;sc=60;why.push('The price has pushed to the top of its recent range','Buying is running out of steam (RSI '+r.toFixed(0)+')','The last candle closed back down: sellers are stepping in')}
  if(!dir)return null;
  if(dir>0&&tr.sup<c&&c-tr.sup<.6*A[i]){sc+=15;why.push('It is sitting on a recent low that has held before')}
  if(dir<0&&tr.res>c&&tr.res-c<.6*A[i]){sc+=15;why.push('It is pressing on a recent high that has held before')}
  if(D[i]<15)sc+=10;else warn.push('The range is loosening; a breakout could follow');
  if(dir>0&&r<20||dir<0&&r>80)warn.push('The move was very sharp; it may keep going before it turns');
  return {score:dir*Math.min(100,sc),atr:A[i],why,warn,mid:m20[i]};
 }
 const rscores=new Array(n);for(let i=0;i<n;i++)rscores[i]=rebAt(i);
 const rbt=backtest(s,rscores,bars,{...opt,stopATR:1.2,tp1R:1,tp2R:2,maxBars:48,block:htfOpp});
 const reb={last:rscores[n-1],scores:rscores,bt:rbt};
 // ---- Overbought / oversold: a move that has already gone a long way can turn at any time ----
 const h1R=rsi(h1.c),h1m20=sma(h1.c,20),h1sd=stdev(h1.c,20,h1m20);
 function obosAt(i){
  const j=H1.map[i]-1;if(i<60||j<20||[R[i],A[i],e20[i],h1R[j],h1m20[j],h1sd[j]].some(bad))return {ob:null,os:null};
  const st=(s.c[i]-e20[i])/A[i],up=h1m20[j]+2*h1sd[j],lo=h1m20[j]-2*h1sd[j],ob=[],os=[];let pb=0,ps=0;
  if(h1R[j]>70){pb+=2;ob.push(`1-hour RSI ${h1R[j].toFixed(0)}`)}if(h1R[j]<30){ps+=2;os.push(`1-hour RSI ${h1R[j].toFixed(0)}`)}
  if(R[i]>70){pb++;ob.push(`15-min RSI ${R[i].toFixed(0)}`)}if(R[i]<30){ps++;os.push(`15-min RSI ${R[i].toFixed(0)}`)}
  if(st>2.5){pb++;ob.push(`price ${st.toFixed(1)} ATRs above its 20 EMA`)}if(st<-2.5){ps++;os.push(`price ${(-st).toFixed(1)} ATRs below its 20 EMA`)}
  if(h1.c[j]>up){pb++;ob.push('above the 1-hour upper Bollinger band')}if(h1.c[j]<lo){ps++;os.push('below the 1-hour lower Bollinger band')}
  return {ob:pb>=2?ob:null,os:ps>=2?os:null};
 }
 const obos=new Array(n);for(let i=0;i<n;i++)obos[i]=obosAt(i);
 // ---- Reversal: after an overbought/oversold stretch, trade the swing back once the turn is confirmed ----
 const RX=opt.revRelax; // relaxed reversal rules (used for Gold): a longer look-back, an easier turn signal, and a wider entry window
 function revAt(i){
  if(i<60||[R[i],R[i-1],MH[i],MH[i-1],MH[i-2],A[i],D[i],D[i-3]].some(bad))return null;
  const W=RX?16:8;let obK=-1,osK=-1;for(let k=i-W;k<i;k++){if(obos[k].ob)obK=k;if(obos[k].os)osK=k}
  if(obK<0&&osK<0)return null;
  const dir=obK>=osK?-1:1,c=s.c[i],o=s.o[i],hiS=dir<0,why=[],warn=[];
  let ext=hiS?-Infinity:Infinity,rx=hiS?-Infinity:Infinity;for(let k=i-W;k<=i;k++){ext=hiS?Math.max(ext,s.h[k]):Math.min(ext,s.l[k]);rx=hiS?Math.max(rx,R[k]):Math.min(rx,R[k])}
  let prior=hiS?-Infinity:Infinity,pk=-1;for(let k=i-48;k<i-W;k++){const v=hiS?s.h[k]:s.l[k];if(hiS?v>prior:v<prior){prior=v;pk=k}}
  if(hiS?ext<prior:ext>prior)return null;                                     // not a fresh 12-hour extreme
  const cool=hiS?rx>=70&&R[i]<=(RX?67:65):rx<=30&&R[i]>=(RX?33:35),             // RSI has come off the extreme
   candle=RX?(hiS?c<o:c>o):(hiS?c<o&&c<s.l[i-1]:c>o&&c>s.h[i-1]),              // a candle the other way (strong one unless relaxed)
   mom=RX?(hiS?MH[i]<MH[i-1]:MH[i]>MH[i-1]):(hiS?MH[i]<MH[i-1]&&MH[i-1]<MH[i-2]:MH[i]>MH[i-1]&&MH[i-1]>MH[i-2]), // momentum turning
   off=Math.abs(c-ext)>=(RX?.3:.5)*A[i],late=Math.abs(c-ext)>(RX?3.5:2.5)*A[i]; // moved off the extreme, but not too late
  if(!(cool&&candle&&mom&&off)||late)return null;
  let sc=60;
  why.push(`It was ${hiS?'overbought':'oversold'} and has started to turn`,`RSI has eased back to ${R[i].toFixed(0)} and momentum is turning ${hiS?'down':'up'}`,`The last candle closed firmly ${hiS?'lower':'higher'}`);
  if(pk>=0&&!bad(R[pk])&&(hiS?rx<R[pk]-3:rx>R[pk]+3)){sc+=15;why.push(`Divergence: a new ${hiS?'high':'low'} in price but weaker ${hiS?'buying':'selling'} than the last one`)}
  if(D[i]<D[i-3]){sc+=5;why.push('The move\'s strength is fading')}
  const tr=scores[i];
  if(tr&&(hiS?tr.res&&ext>=tr.res-.3*A[i]:tr.sup&&ext<=tr.sup+.3*A[i])){sc+=10;why.push(`It turned at the 2-day ${hiS?'high':'low'}`)}
  if(tr&&tr.factors&&tr.factors[0].pts*dir<0){sc-=10;warn.push(`The bigger 4-hour trend still points ${hiS?'up':'down'}, so the swing may be short`)}
  if(!htfOK(i,dir))return null; // never against the daily trend (and never against daily + weekly together)
  if(dS[i]*dir>0)why.push('The daily trend is with this turn');
  return {score:dir*Math.min(100,sc),atr:A[i],why,warn};
 }
 const revs=new Array(n);for(let i=0;i<n;i++)revs[i]=revAt(i);
 const rev={last:revs[n-1]};
 // ---- Profit-only history: replay the strategy's rules over past signals ----
 const po=opt.po?profitSim({s,bars,scores,rscores,obos,revs,htfOpp},opt):null;
 // ---- How wild is today? the last 24 hours' range vs the average daily range of the last 20 days ----
 let vol=null;{const dd=HD.slice(-20);if(dd.length>=10&&n>=96){let hi=-Infinity,lo=Infinity;for(let q=n-96;q<n;q++){hi=Math.max(hi,s.h[q]);lo=Math.min(lo,s.l[q])}const avg=dd.reduce((a,x)=>a+(x.h-x.l),0)/dd.length;vol={range:hi-lo,avg,ratio:avg?(hi-lo)/avg:null}}}
 return {n,s,bars,e20,e50,H1,H4,h1e20,h1e50,h4e20,h4e50,last:scores[n-1],scores,bt,reb,obos:obos[n-1],rev,po,vol,htf:{d:dS[n-1],w:wS[n-1],have:HD.length>0}};
}
// Profit-only replay. A signal = a fresh trend signal (or rebound, if on) that is not overbought/oversold in its direction.
// One position at a time per market. Exits: disaster stop, trailing profit lock, or in profit at a profit-close time.
// Trades still losing after `horizon` bars (or at the end of the data) are counted at their open loss.
function profitSim(a,opt){
 const P=opt.po,{s,bars,scores,rscores,obos,revs,htfOpp}=a,n=s.c.length,spread=opt.spread||0,minR=opt.minRank||2,H=P.maxDays?P.maxDays*96:(P.horizon||480),lev=P.lev,trades=[];
 const sig=i=>{const t=scores[i],p=scores[i-1],rk=t?RANK[grade(t.score)]:0,dir=t?Math.sign(t.score):0;
  let d=rk>=minR&&dir&&(!p||RANK[grade(p.score)]<minR||Math.sign(p.score)!==dir)?dir:0,kind='trend';
  if((d>0&&obos[i].ob||d<0&&obos[i].os)&&!(t.strong&&Math.sign(t.score)===d))d=0;
  if(d&&htfOpp&&htfOpp(i,d))d=0;
  if(!d&&P.reversal&&revs[i]&&!revs[i-1]){d=Math.sign(revs[i].score);kind='reversal'}
  if(!d&&P.rebound&&rscores[i]&&!rscores[i-1]&&!(htfOpp&&htfOpp(i,Math.sign(rscores[i].score)))){d=Math.sign(rscores[i].score);kind='rebound'}
  return d?{d,kind}:null};
 for(let i=60;i<n-1;i++){
  const sg=sig(i);if(!sg)continue;const dir=sg.d;
  const e=s.o[i+1]+dir*spread/2,pct=px=>dir*((px-dir*spread/2)-e)/e*lev*100;
  let peak=-Infinity,lock=null,r=null,how=null,mae=0,b,crossedMid=false;
  for(b=i+1;b<n&&b<=i+H;b++){
   const aP=pct(dir>0?s.l[b]:s.h[b]),fP=pct(dir>0?s.h[b]:s.l[b]);mae=Math.min(mae,aP);
   if(aP<=-P.disaster){r=-P.disaster;how='disaster';break}
   if(lock!=null&&aP<=lock){r=lock;how='lock';break}
   peak=Math.max(peak,fP);
   if(peak>=P.lock){const w=Math.max(P.lock,Math.floor((peak-P.trail)*2)/2);if(lock==null||w>lock)lock=w}
   const k=P.cutIn(bars[b].t,bars[b].t+9e5);let cut=!!k;if(k==='midnight')crossedMid=true;
   if(cut&&!(k==='midnight'&&lock!=null)){const cp=pct(s.c[b]);if(cp>0){r=cp;how='closetime';break}} /* midnight: trades past the profit lock keep trailing */
   if(P.weekendClose&&b+1<n&&bars[b+1].t-bars[b].t>864e5){const cp=pct(s.c[b]);if(cp<0){r=cp;how='weekend';break}} // losing trades are closed before the weekend
  }
  if(r==null){b=Math.min(b,n-1);r=pct(s.c[b]);how=b>=n-1?'open':'timeout'} // timeout = closed at the time limit
  r-=(bars[b].t-bars[i].t)/864e5*lev*(P.finDay??.012); // overnight financing: about 0.012% of the full position value per day, as % of the money committed
  trades.push({t:bars[i].t,dir,kind:sg.kind,r,how,hours:(bars[b].t-bars[i].t)/36e5,mae,overnight:crossedMid,hour:Math.floor(P.tzMin(bars[i].t)/60)});
  if(how==='open')break;i=b;
 }
 const sum=list=>{const N=list.length,w=list.filter(t=>t.r>0).length,hs=list.filter(t=>t.r>0).map(t=>t.hours).sort((x,y)=>x-y);
  return {n:N,wins:w,win:N?w/N:0,avg:N?list.reduce((x,t)=>x+t.r,0)/N:0,locks:list.filter(t=>t.how==='lock').length,disasters:list.filter(t=>t.how==='disaster').length,
   stuck:list.filter(t=>t.how==='timeout'||t.how==='open'&&t.r<0).length,medHours:hs.length?hs[hs.length>>1]:null,
   overnight:N?list.filter(t=>t.r>0&&t.overnight).length/Math.max(1,w):0,worstDip:N?Math.min(...list.map(t=>t.mae)):0}};
 const byHour=[];for(let k=0;k<8;k++)byHour.push(sum(trades.filter(t=>(t.hour/3|0)===k)));
 const byKind={};for(const k of ['trend','reversal','rebound'])byKind[k]=sum(trades.filter(t=>t.kind===k));
 const tr=trades.filter(t=>t.kind!=='reversal'); // buy/sell lines describe following the market (trend and rebound); reversal trades have their own line
 // the last 2 weeks on their own: a check that what worked earlier still works now
 const t14=bars[n-1].t-14*864e5,rc=trades.filter(t=>t.t>=t14),rtr=rc.filter(t=>t.kind!=='reversal'),recent={buy:sum(rtr.filter(t=>t.dir>0)),sell:sum(rtr.filter(t=>t.dir<0)),byKind:{}};
 for(const k of ['trend','reversal','rebound'])recent.byKind[k]=sum(rc.filter(t=>t.kind===k));
 const ec=trades.filter(t=>t.t<t14),etr=ec.filter(t=>t.kind!=='reversal'),early={buy:sum(etr.filter(t=>t.dir>0)),sell:sum(etr.filter(t=>t.dir<0)),byKind:{}}; /* held-back check: the weeks before the last two must work on their own too */
 for(const k of ['trend','reversal','rebound'])early.byKind[k]=sum(ec.filter(t=>t.kind===k));
 return {...sum(trades),early,buy:sum(tr.filter(t=>t.dir>0)),sell:sum(tr.filter(t=>t.dir<0)),byHour,byKind,recent,days:(bars[n-1].t-bars[0].t)/864e5};
}

// a stop must be at least this many broker spreads away, so the buy/sell gap can't eat most of the risk
const MIN_STOP_SPREADS=10;
function backtest(s,scores,bars,opt){
 const minR=opt.minRank||2,spread=opt.spread||0,maxBars=opt.maxBars||96,stopATR=opt.stopATR||1.5,t1=opt.tp1R||1.5,t2=opt.tp2R||3,trades=[],n=s.c.length;let prev=null,first=-1;
 const half1=t1/2,full=t1/2+t2/2;
 for(let i=1;i<n-1;i++){
  const sc=scores[i];if(!sc){prev=null;continue}if(first<0)first=i;
  const rk=RANK[grade(sc.score)],dir=Math.sign(sc.score);
  const fresh=rk>=minR&&dir!==0&&(!prev||RANK[grade(prev.score)]<minR||Math.sign(prev.score)!==dir);
  prev=sc;if(!fresh)continue;
  if(opt.block&&opt.block(i,dir))continue;
  const entry=s.o[i+1]+dir*spread/2,risk=Math.max(stopATR*sc.atr,MIN_STOP_SPREADS*spread);if(!(risk>0))continue;
  let sl=entry-dir*risk,half=false,R=null,b;const tp1=entry+dir*t1*risk,tp2=entry+dir*t2*risk;
  const hit=(lvl,b)=>dir>0?s.h[b]>=lvl:s.l[b]<=lvl,stop=(lvl,b)=>dir>0?s.l[b]<=lvl:s.h[b]>=lvl;
  for(b=i+1;b<n&&b<=i+maxBars;b++){
   if(!half){if(stop(sl,b)){R=-1;break}if(hit(tp1,b)){half=true;sl=entry;if(hit(tp2,b)){R=full;break}}}
   else{if(stop(sl,b)){R=half1;break}if(hit(tp2,b)){R=full;break}}
  }
  if(R===null){if(b>=n)break;const rem=dir*(s.c[b-1]-entry)/risk;R=half?.75+.5*rem:rem;b=b-1}
  trades.push({t:bars[i].t,dir,R});
  i=b;prev=scores[b]||null;
 }
 const N=trades.length,wins=trades.filter(t=>t.R>0).length,pos=trades.reduce((a,t)=>a+(t.R>0?t.R:0),0),neg=-trades.reduce((a,t)=>a+(t.R<0?t.R:0),0);
 let eq=0,peak=0,dd=0;for(const t of trades){eq+=t.R;peak=Math.max(peak,eq);dd=Math.max(dd,peak-eq)}
 const days=first>=0?(bars[n-1].t-bars[first].t)/864e5:0;
 return {trades,n:N,winRate:N?wins/N:0,avgR:N?(pos-neg)/N:0,pf:neg?pos/neg:(pos?Infinity:0),total:pos-neg,maxDD:dd,days};
}
function bucketStats(bars,keyFn){const m=new Map();for(const b of bars){if(!(b.o>0))continue;const k=keyFn(b);let x=m.get(k);if(!x)m.set(k,x={k,r:[],g:[]});x.r.push((b.c/b.o-1)*100);x.g.push((b.h-b.l)/b.o*100)}
 return [...m.values()].map(x=>{const n=x.r.length,mean=x.r.reduce((a,v)=>a+v,0)/n,sd=Math.sqrt(x.r.reduce((a,v)=>a+(v-mean)**2,0)/Math.max(1,n-1)),t=sd&&n>1?mean/(sd/Math.sqrt(n)):0;return {k:x.k,n,mean,up:x.r.filter(v=>v>0).length/n,t,range:x.g.reduce((a,v)=>a+v,0)/n}}).sort((a,b)=>a.k-b.k)}
G.EIO={bucketStats,ema,rma,sma,rsi,atr,macd,adx,resample,analyze,backtest,grade,RANK};
if(typeof module!=='undefined')module.exports=G.EIO;
})(typeof window!=='undefined'?window:globalThis);
