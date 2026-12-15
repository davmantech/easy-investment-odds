// Test harness (preloaded with node -r). Does NOT change the app: it swaps the broker for a scripted one,
// fakes the clock, lets tests force signals, and exposes a control port. Used only for testing.
'use strict';
const Module=require('module'),http=require('http'),fs=require('fs'),path=require('path');
const SF=process.env.HARNESS_STATE||'/tmp/eioh-broker.json';
// ---- fake clock ----
const RealDate=Date;let NOW=+process.env.FAKE_NOW||RealDate.now();
class FakeDate extends RealDate{constructor(...a){if(a.length===0)super(NOW);else super(...a)}static now(){return NOW}}
global.Date=FakeDate;
// ---- scripted broker ----
const LEV=s=>['EUR_USD','GBP_USD','USD_JPY','AUD_USD','USD_CHF','USD_CAD','NZD_USD'].includes(s)?30:s==='XAU_USD'?20:10;
const BASE={XAU_USD:2650,WTICO_USD:70,BCO_USD:74,EUR_USD:1.08,GBP_USD:1.27,USD_JPY:150,AUD_USD:.66,XAG_USD:31};
const SPR={XAU_USD:.4,WTICO_USD:.03,BCO_USD:.03,EUR_USD:.00014,GBP_USD:.0002,USD_JPY:.016,AUD_USD:.00016,XAG_USD:.03};
const CTL={htf:{},force:{},fail:{},halted:{},untradeable:{},orderN:0,failOrderN:0,log:[]};
let B=null;
class SB{
 constructor(){this.env=process.env.HARNESS_ENV||'practice';this.mock=true;const s=(()=>{try{return JSON.parse(fs.readFileSync(SF,'utf8'))}catch(e){return null}})();
  Object.assign(this,s||{price:{...BASE},trades:{},seq:100,balance:100000,txn:1,xfers:[],hist:{}});B=this}
 persist(){fs.writeFileSync(SF,JSON.stringify({price:this.price,trades:this.trades,seq:this.seq,balance:this.balance,txn:this.txn,xfers:this.xfers,hist:{}}))}
 chk(m){if(CTL.fail[m]>0){CTL.fail[m]--;const e=new Error('OANDA error 504');e.status=504;throw e}}
 aud(){return 1/this.price.AUD_USD}           // AUD per USD
 toAcct(sym,plQuote,px){const q=/_USD$/.test(sym)?1:/^USD_/.test(sym)?1/px:1;return plQuote*q*this.aud()}
 bid(s){return this.price[s]-SPR[s]/2} ask(s){return this.price[s]+SPR[s]/2}
 exitPx(t){return t.units>0?this.bid(t.sym):this.ask(t.sym)}
 history(sym){ // 15-min bars up to NOW, random walk history then flat at the current price
  let h=this.hist[sym];const end=Math.floor(NOW/9e5)*9e5;
  if(!h){h=this.hist[sym]=[];let p=this.price[sym],s=7;const r=()=>{s=(s*1103515245+12345)%2147483648;return s/2147483648};for(let i=2999;i>=0;i--){const o=p;p=p*(1+(r()-.5)*.002);h.unshift({t:end-i*9e5,o:p,h:Math.max(o,p),l:Math.min(o,p),c:o,sym})}}
  let z=h.length;while(h[h.length-1].t<end){const p=this.price[sym],w=p*.0003*(1+(z++%3));h.push({t:h[h.length-1].t+9e5,o:p,h:p+w,l:p-w,c:p,sym})} // small wiggle so indicators stay valid
  const last=h[h.length-1];last.c=this.price[sym];last.h=Math.max(last.h,last.c);last.l=Math.min(last.l,last.c);
  if(h.length>5200)h.splice(0,h.length-5000);return h}
 async instruments(){return {}}
 async candles(sym,count,gran){this.chk('candles');const h=this.history(sym);if(gran==='D'||gran==='W'){const dir=CTL.htf[sym];if(!dir)return [];const ms=gran==='D'?864e5:7*864e5,N=gran==='D'?300:110,p=this.price[sym],out=[];for(let k=N;k>=1;k--){const c=p*(1-(dir==='up'?1:-1)*k*.002*(gran==='D'?1:5));out.push({t:Math.floor(NOW/ms)*ms-k*ms,o:c,h:c*1.003,l:c*.997,c,complete:true})}return out}
  if(gran&&gran!=='M15')return h.slice(-50).map(b=>({...b}));const out=h.slice(-(count||500)).map(b=>({...b,complete:true}));out[out.length-1].complete=false;return out}
 async pricing(list){this.chk('pricing');const o={};for(const s of list)o[s]={bid:this.bid(s),ask:this.ask(s),mid:this.price[s],spread:SPR[s],tradeable:!CTL.untradeable[s]};return o}
 async summary(){this.chk('summary');let u=0,m=0;for(const t of Object.values(this.trades))if(t.state==='OPEN'){u+=this.upl(t);m+=this.margin(t)}return {hedging:CTL.hedging!==false,balance:this.balance,currency:'AUD',nav:this.balance+u,unrealized:u,marginAvailable:this.balance+u-m,marginUsed:m,lastTxn:String(this.txn)}}
 upl(t){return this.toAcct(t.sym,(this.exitPx(t)-t.price)*t.units,this.price[t.sym])}
 margin(t){return Math.abs(this.toAcct(t.sym,this.price[t.sym]*t.units,this.price[t.sym]))/LEV(t.sym)}
 async transfers(since){return this.xfers.filter(x=>+x.id>+since)}
 async openTrades(){this.chk('openTrades');return Object.values(this.trades).filter(t=>t.state==='OPEN').map(t=>({id:t.id,sym:t.sym,units:t.units,price:t.price,upl:this.upl(t),fin:t.financing||0,openTime:t.openTime,sl:t.sl??null,tp:t.tp??null,margin:this.margin(t)}))}
 async trade(id){const t=this.trades[id];if(!t){const e=new Error('No such trade');e.status=404;throw e}return {id,state:t.state,realizedPL:t.realizedPL||0,closePrice:t.closePrice||null,financing:t.financing||0}}
 async marketOrder(sym,units,sl,tp){this.chk('marketOrder');CTL.orderN++;if(CTL.failOrderN&&CTL.orderN===CTL.failOrderN){const e=new Error('OANDA error 504');e.status=504;throw e}if(CTL.halted[sym])throw new Error('Broker refused the order: market halted');
  const px=units>0?this.ask(sym):this.bid(sym);if(sl!=null&&(units>0?sl>=this.bid(sym):sl<=this.ask(sym)))throw new Error('Broker refused the order: stop loss on fill loss');
  const id=String(++this.seq);this.trades[id]={id,sym,units:Math.trunc(units),price:px,sl,tp,state:'OPEN',openTime:NOW};this.persist();CTL.log.push(['order',sym,units,sl,tp]);return {tradeId:id,price:px}}
 async setTP(id,sym,price){const t=this.trades[id];if(!t||t.state!=='OPEN'){const e=new Error('trade not open');e.status=404;throw e}t.tp=price;this.persist();CTL.log.push(['setTP',sym,price]);return {}}
 async setStop(id,sym,price){this.chk('setStop');const t=this.trades[id];if(!t||t.state!=='OPEN'){const e=new Error('trade not open');e.status=404;throw e}
  const ex=this.exitPx(t);if(t.units>0?price>=ex:price<=ex){const e=new Error('STOP_LOSS_ORDER price would be triggered immediately');e.status=400;throw e}
  t.sl=price;this.persist();CTL.log.push(['setStop',sym,price]);return {}}
 async closeTrade(id){this.chk('closeTrade');const t=this.trades[id];if(!t||t.state!=='OPEN'){const e=new Error('not open');e.status=404;throw e}
  if(CTL.halted[t.sym]){const e=new Error('MARKET_HALTED');e.status=400;throw e}this.closeAt(t,this.exitPx(t));return {}}
 closeAt(t,px){t.state='CLOSED';t.closePrice=px;t.realizedPL=this.toAcct(t.sym,(px-t.price)*t.units,px);this.balance+=t.realizedPL+(t.financing||0);this.persist();CTL.log.push(['closed',t.sym,t.id,+t.realizedPL.toFixed(2)])}
 setPrice(sym,p){this.price[sym]=p;this.history(sym);
  for(const t of Object.values(this.trades)){if(t.state!=='OPEN'||t.sym!==sym)continue;const ex=this.exitPx(t),L=t.units>0;
   if(t.sl!=null&&(L?ex<=t.sl:ex>=t.sl))this.closeAt(t,ex);           // gap fill at the market price (worse than the stop if it gapped)
   else if(t.tp!=null&&(L?ex>=t.tp:ex<=t.tp))this.closeAt(t,t.tp)}this.persist()}
 xfer(a){this.txn++;this.balance+=a;this.xfers.push({id:String(this.txn),t:NOW,amount:a,kind:''});this.persist()}
}
// ---- swap the broker module, wrap the engine to allow forced signals ----
const load=Module._load;
Module._load=function(req,parent,isMain){
 if(/lib[\\/]oanda\.js$/.test(req)||/\/oanda\.js$/.test(req))return {Oanda:SB,MockOanda:SB};
 const m=load.apply(this,arguments);
 if(/engine\.js$/.test(req)&&!m.__wrapped){const orig=m.analyze;m.__wrapped=true;m.analyze=function(bars,opt){const a=orig(bars,opt),sym=bars[0]&&bars[0].sym,f=sym&&CTL.force[sym];
  if(f&&a.last){a.last={...a.last,score:f.score,rsi:50,adx:30,stretch:0,res:a.last.res+1e9,sup:a.last.sup-1e9};a.scores[a.n-1]=a.last;a.bt={...a.bt,trades:[],n:0};a.obos=f.obos||{ob:null,os:null};a.rev={last:null};a.reb={...a.reb,last:null};
   const good={n:20,wins:18,win:.9,avg:5,locks:10,disasters:0,stuck:0,medHours:5,overnight:.2,worstDip:-20};a.po=f.po||{...good,buy:good,sell:good,byHour:Array(8).fill(good),byKind:{trend:good,reversal:good,rebound:good},days:49}}
  else if(sym&&a.last){a.last={...a.last,score:0};a.scores[a.n-1]=a.last}
  return a};}
 return m};
// ---- control port ----
http.createServer((req,res)=>{let b='';req.on('data',c=>b+=c).on('end',()=>{let o={};try{o=JSON.parse(b||'{}')}catch(e){}
 let out={ok:true};
 if(o.cmd==='time')NOW=o.t;
 if(o.cmd==='price')B.setPrice(o.sym,o.p);
 if(o.cmd==='force'){if(o.off)delete CTL.force[o.sym];else CTL.force[o.sym]=o}
 if(o.cmd==='fail')CTL.fail[o.method]=o.n;
 if(o.cmd==='halt')CTL.halted[o.sym]=!!o.on;
 if(o.cmd==='htf'){if(o.dir)CTL.htf[o.sym]=o.dir;else delete CTL.htf[o.sym]}
 if(o.cmd==='hedging')CTL.hedging=!!o.on;
 if(o.cmd==='closeOutside'){const t=B.trades[o.id];if(t&&t.state==='OPEN')B.closeAt(t,B.exitPx(t))}
 if(o.cmd==='untradeable')CTL.untradeable[o.sym]=!!o.on;
 if(o.cmd==='financing')for(const t of Object.values(B.trades))if(t.state==='OPEN'&&(!o.sym||t.sym===o.sym))t.financing=(t.financing||0)+o.amount;
 if(o.cmd==='failOrder'){CTL.failOrderN=CTL.orderN+o.nth}
 if(o.cmd==='xfer')B.xfer(o.amount);
 if(o.cmd==='outside'){const id=String(++B.seq);B.trades[id]={id,sym:o.sym,units:o.units,price:o.units>0?B.ask(o.sym):B.bid(o.sym),sl:null,tp:null,state:'OPEN',openTime:NOW};B.persist();out.id=id}
 if(o.cmd==='broker')out={balance:B.balance,trades:Object.values(B.trades),price:B.price,log:CTL.log.slice(-30),now:NOW};
 res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(out))})}).listen(+process.env.CTL_PORT||8199);
