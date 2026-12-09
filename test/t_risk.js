// End-to-end checks of the risk-review rules on the test server: Profit-only 3-day and weekend closes, monthly half-size/stop, strategy pause, same-bet cap
const T=require('./lib.js');const {check,note,ctl,api,state,tick,at}=T;let CLK=0;const setT=async t=>{CLK=t;await ctl({cmd:'time',t})};const adv=async(m=2)=>setT(CLK+m*6e4);
const lev={EUR_USD:30,GBP_USD:30,AUD_USD:30,USD_JPY:30,XAU_USD:20};const pct=g=>x=>g.entry*(1+g.dir*x/100/lev[g.sym]);
const fs=require('fs');
(async()=>{
 const D='/tmp/eioh-risk';
 try{
 // 1) Profit-only: a losing trade is closed after 3 days
 await T.start(D,at('Australia/Adelaide',2026,12,14,10,0),true);CLK=at('Australia/Adelaide',2026,12,14,10,0); // Monday
 await T.settings({watch:['EUR_USD','GBP_USD','AUD_USD','USD_JPY'],goodSessions:false,autoTrade:true});await api('/api/mode',{mode:'profit'});
 await ctl({cmd:'force',sym:'EUR_USD',score:90});await adv();await tick();let s=await state();let g=s.groups.find(x=>x.sym==='EUR_USD');
 check(!!g,'Profit-only trade opened',g?'':s.markets.map(m=>m.sym+': '+(m.plan&&m.plan.action)).join(' | '));if(!g)return;
 await ctl({cmd:'force',sym:'EUR_USD',off:1});await ctl({cmd:'price',sym:'EUR_USD',p:pct(g)(-5)});
 await setT(CLK+2*864e5);await tick();s=await state();check(s.groups.some(x=>x.id===g.id),'a losing Profit-only trade is still held after 2 days');
 await setT(CLK+864e5+3600e3);await tick();await adv();await tick();s=await state();let h=s.history.find(x=>x.id===g.id);
 check(h&&/3 days/.test(h.how||''),'a losing Profit-only trade is closed after 3 days',h?h.how:'still open');
 // 2) Profit-only: a losing trade is closed before the weekend (Friday 16:40 New York = Saturday 8:10 Adelaide in summer)
 await setT(at('Australia/Adelaide',2026,12,18,14,0));await tick();await ctl({cmd:'force',sym:'GBP_USD',score:90});await adv();await tick();s=await state();g=s.groups.find(x=>x.sym==='GBP_USD');
 check(!!g,'Friday: Profit-only GBP trade opened',g?'':s.markets.map(m=>m.sym+': '+(m.plan&&m.plan.action)).join(' | '));
 if(g){await ctl({cmd:'force',sym:'GBP_USD',off:1});await ctl({cmd:'price',sym:'GBP_USD',p:pct(g)(-3)});
  await setT(at('Australia/Adelaide',2026,12,19,7,50));await tick();s=await state();check(s.groups.some(x=>x.id===g.id),'40 minutes before the weekend close, the losing trade is still held');
  await setT(at('Australia/Adelaide',2026,12,19,8,10));await tick();await adv(1);await tick();s=await state();h=s.history.find(x=>x.id===g.id);
  check(h&&/weekend/.test(h.how||''),'a losing Profit-only trade is closed before the weekend',h?h.how:'still open');}
 // 3) same-bet cap: two weaker-dollar bets open, a third is refused (USD_JPY sell is also a weaker-dollar bet)
 await setT(at('Australia/Adelaide',2026,12,21,10,0));await tick();await api('/api/mode',{mode:'medium'});await T.settings({maxOpen:3,risk:.5});
 for(const [x,sc] of [['EUR_USD',90],['AUD_USD',90],['USD_JPY',-90]])await ctl({cmd:'force',sym:x,score:sc});await adv();await tick();await adv();await tick();s=await state();
 const open=s.groups.filter(x=>!x.closed).map(x=>x.sym);const jp=s.markets.find(m=>m.sym==='USD_JPY');
 check(open.length===2&&!open.includes('USD_JPY')||open.length===2&&/similar/i.test(s.markets.find(m=>!open.includes(m.sym)&&['EUR_USD','AUD_USD','USD_JPY'].includes(m.sym)).plan.action),'a third trade on the same US-dollar bet is not opened',`open ${open.join(',')}; USD_JPY: ${jp&&jp.plan.action}`);
 for(const x of ['EUR_USD','AUD_USD','USD_JPY'])await ctl({cmd:'force',sym:x,off:1});await api('/api/close-all',{});await adv();await tick();
 // 4) monthly limits: seed this month's losses, then check half size and the stop
 await T.sleep(2500);await T.stop();const F=D+'/state.json',S=JSON.parse(fs.readFileSync(F,'utf8'));
 const mk=(i,pl,R,strategy='trend')=>({id:'seed'+i,sym:'EUR_USD',dir:1,mode:'normal',strategy,tradeIds:['s'+i],closed:true,openedAt:CLK-864e5*2-i*36e5,closedAt:CLK-864e5-i*36e5,pl,R,riskAmt:500,how:'stop',flags:{},entry:1.08,units:1000});
 S.groups=(S.groups||[]).concat(Array.from({length:32},(_,i)=>mk(i,-200,-.4)));fs.writeFileSync(F,JSON.stringify(S));
 await T.start(D,CLK,false);await adv();await tick();s=await state();
 check(s.month&&s.month.half,'a month down more than 6% switches to half-size trades',JSON.stringify(s.month));
 check(s.stratPaused&&s.stratPaused.trend,'a strategy losing over its last 30+ trades is paused',JSON.stringify(s.stratPaused));
 await ctl({cmd:'force',sym:'GBP_USD',score:90});await adv();await tick();s=await state();const gb=s.markets.find(m=>m.sym==='GBP_USD');
 check(/paused/.test(gb.plan.action),'a paused strategy opens no new trades',gb.plan.action);
 await T.sleep(2500);await T.stop();const S2=JSON.parse(fs.readFileSync(F,'utf8'));S2.groups=S2.groups.concat(Array.from({length:20},(_,i)=>mk(100+i,-200,-.4,'rebound')));fs.writeFileSync(F,JSON.stringify(S2));
 await T.start(D,CLK,false);await adv();await tick();s=await state();
 check(s.month&&s.month.stopped&&!s.settings.autoTrade,'a month down 10% stops auto-trading',JSON.stringify(s.month)+' auto '+s.settings.autoTrade);
 await T.settings({autoTrade:true});await adv();await tick();s=await state();
 check(s.settings.autoTrade&&!s.month.stopped,'switching auto-trading back on overrides the monthly stop (until next month)',JSON.stringify(s.month)+' auto '+s.settings.autoTrade);
 }catch(e){check(false,'error: '+e.message)}
 finally{await T.stop();const c=T.counts();console.log(`risk: ${c.pass} passed, ${c.fail} failed`);process.exit(c.fail?1:0)}
})();
