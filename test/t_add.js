// Same-direction signal on a market Easy Odds is already trading: add a 2nd trade only when the first is losing and the new signal is stronger
const T=require('./lib.js');const {check,ctl,api,state,tick,at}=T;let CLK=0;const setT=async t=>{CLK=t;await ctl({cmd:'time',t})};const adv=async(m=2)=>setT(CLK+m*6e4);
const lev={EUR_USD:30,XAU_USD:20};const pct=g=>x=>g.entry*(1+g.dir*x/100/lev[g.sym]);
const n=(s,sym)=>s.groups.filter(x=>x.sym===sym).length,act=(s,sym)=>s.markets.find(m=>m.sym===sym).plan.action;
const step=async sc=>{await ctl({cmd:'force',sym:'XAU_USD',score:sc});await adv(16);await tick();await adv(1);await tick();return state()};
(async()=>{try{
 const t0=at('Australia/Adelaide',2026,12,17,10,0);await T.start('/tmp/eioh-add',t0,true);CLK=t0;
 await T.settings({watch:['EUR_USD','XAU_USD'],goodSessions:false,autoTrade:true});await api('/api/mode',{mode:'profit'});
 await ctl({cmd:'force',sym:'XAU_USD',score:-85});await adv();await tick();await adv();await tick();let s=await state();
 const g=s.groups.find(x=>x.sym==='XAU_USD');check(g&&g.dir<0,'Profit-only SELL gold opened',g?'':s.markets.map(m=>m.sym+': '+m.plan.action).join(' | '));if(!g)return;
 // in profit + stronger sell: no 2nd trade
 await ctl({cmd:'price',sym:'XAU_USD',p:pct(g)(3)});s=await step(-95);
 check(n(s,'XAU_USD')===1,'in profit: a stronger SELL does not add a 2nd trade',act(s,'XAU_USD'));
 // losing + weaker sell: no 2nd trade
 await ctl({cmd:'price',sym:'XAU_USD',p:pct(g)(-3)});s=await step(-80);
 check(n(s,'XAU_USD')===1,'losing: a weaker SELL does not add a 2nd trade',act(s,'XAU_USD'));
 // Extra trades off (the default): losing + stronger sell does NOT add a 2nd trade
 s=await step(-95);check(n(s,'XAU_USD')===1,'Extra trades off: losing + stronger SELL does not add a 2nd trade',act(s,'XAU_USD'));
 await T.settings({extraTrades:true});
 // losing + stronger sell: 2nd trade
 const perm=s.po.permits;s=await step(-96);const g2=s.groups.find(x=>x.sym==='XAU_USD'&&x.id!==g.id);
 check(n(s,'XAU_USD')===2&&g2&&g2.dir<0&&g2.mode==='profit','losing + stronger SELL: a 2nd Profit-only SELL is opened',act(s,'XAU_USD')+' | '+s.alerts.slice(0,2).map(a=>a.title).join('; '));
 check(s.groups.some(x=>x.id===g.id),'the first trade stays open');
 check(s.po.permits===perm-1,'the 2nd trade uses up a Profit-only slot',`${perm} -> ${s.po.permits}`);
 check(s.alerts.some(a=>/2nd SELL/.test(a.title)),'the alert says it is a 2nd trade',s.alerts[0]&&s.alerts[0].title);
 // still losing + even stronger: no 3rd trade
 await ctl({cmd:'price',sym:'XAU_USD',p:pct(g)(-4)});s=await step(-99);
 check(n(s,'XAU_USD')===2,'never more than 2 trades on one market',act(s,'XAU_USD'));
 // normal mode
 await ctl({cmd:'price',sym:'XAU_USD',p:pct(g)(6)});await tick();await api('/api/close-all',{});await api('/api/mode',{mode:'medium'});await T.settings({autoTrade:true,maxOpen:3});
 await ctl({cmd:'force',sym:'XAU_USD',off:1});await ctl({cmd:'force',sym:'EUR_USD',off:1});await adv(16);await tick();
 await ctl({cmd:'force',sym:'EUR_USD',score:80});await adv(16);await tick();await adv(1);await tick();s=await state();const ge=s.groups.find(x=>x.sym==='EUR_USD');
 check(ge&&ge.dir>0,'normal mode: BUY euro opened',ge?'':act(s,'EUR_USD')+' | '+s.auto.block);if(!ge)return;
 await ctl({cmd:'price',sym:'EUR_USD',p:ge.entry*(1-.0004)});await ctl({cmd:'force',sym:'EUR_USD',score:92});await adv(16);await tick();await adv(1);await tick();s=await state();
 check(n(s,'EUR_USD')===2&&s.groups.filter(x=>x.sym==='EUR_USD').every(x=>x.dir>0),'normal mode: losing + stronger BUY adds a 2nd BUY',act(s,'EUR_USD'));
}catch(e){check(false,'error: '+e.message)}finally{await T.stop();const c=T.counts();console.log(`add: ${c.pass} passed, ${c.fail} failed`);process.exit(c.fail?1:0)}})();
