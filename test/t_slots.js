// Profit-only: after a loss, the free slot goes to another market with a confirmed signal; the losing market waits until the next close time
const T=require('./lib.js');const {check,ctl,api,state,tick,at}=T;let CLK=0;const setT=async t=>{CLK=t;await ctl({cmd:'time',t})};const adv=async(m=2)=>setT(CLK+m*6e4);
const lev={EUR_USD:30,XAU_USD:20,USD_JPY:30};const pct=g=>x=>g.entry*(1+g.dir*x/100/lev[g.sym]);
(async()=>{try{
 const t0=at('Australia/Adelaide',2026,12,17,10,0);await T.start('/tmp/eioh-slots',t0,true);CLK=t0;
 await T.settings({watch:['EUR_USD','XAU_USD','USD_JPY'],goodSessions:false,autoTrade:true});await api('/api/mode',{mode:'profit'});
 await ctl({cmd:'force',sym:'EUR_USD',score:90});await adv();await tick();await adv();await tick();let s=await state();
 const g=s.groups.find(x=>x.sym==='EUR_USD');check(!!g,'Profit-only trade opened on the euro');if(!g)return;
 await ctl({cmd:'price',sym:'EUR_USD',p:pct(g)(-51)});await adv(1);await tick();await adv(1);await tick();s=await state();
 check(s.history.some(h=>h.id===g.id&&h.pl<0),'it closes at a loss (disaster stop)');
 check(s.markets.find(m=>m.sym==='EUR_USD').plan.action.startsWith('Resting')&&!s.groups.some(x=>x.sym==='EUR_USD'),'the euro waits until the next close time, even with its signal still showing');
 await ctl({cmd:'force',sym:'XAU_USD',score:90});await adv();await tick();await adv();await tick();s=await state();
 check(s.groups.some(x=>x.sym==='XAU_USD'),'its slot goes straight to gold, which has a confirmed signal',s.markets.find(m=>m.sym==='XAU_USD').plan.action+' | permits '+s.po.permits);
 await setT(at('Australia/Adelaide',2026,12,18,0,2));await tick();await adv(1);await tick();s=await state();
 check(!s.markets.find(m=>m.sym==='EUR_USD').plan.action.startsWith('Resting'),'after the next close time (midnight) the euro can trade again',s.markets.find(m=>m.sym==='EUR_USD').plan.action);
}catch(e){check(false,'error: '+e.message)}finally{await T.stop();const c=T.counts();console.log(`slots: ${c.pass} passed, ${c.fail} failed`);process.exit(c.fail?1:0)}})();
