// Opposite signal on a market Easy Odds is already trading: reverse only when the trade is in profit and the new signal is stronger
const T=require('./lib.js');const {check,ctl,api,state,tick,at}=T;let CLK=0;const setT=async t=>{CLK=t;await ctl({cmd:'time',t})};const adv=async(m=2)=>setT(CLK+m*6e4);
const lev={EUR_USD:30,XAU_USD:20};const pct=g=>x=>g.entry*(1+g.dir*x/100/lev[g.sym]);
(async()=>{try{
 const t0=at('Australia/Adelaide',2026,12,17,10,0);await T.start('/tmp/eioh-rev',t0,true);CLK=t0;
 await T.settings({watch:['EUR_USD','XAU_USD'],goodSessions:false,autoTrade:true});await api('/api/mode',{mode:'profit'});
 await ctl({cmd:'force',sym:'XAU_USD',score:-85});await adv();await tick();await adv();await tick();let s=await state();
 const g=s.groups.find(x=>x.sym==='XAU_USD');check(g&&g.dir<0,'Profit-only SELL gold opened',g?'':s.markets.map(m=>m.sym+': '+m.plan.action).join(' | '));if(!g)return;
 const perm=s.po.permits;
 // losing + stronger buy: keep the sell
 await ctl({cmd:'hedging',on:false});await ctl({cmd:'price',sym:'XAU_USD',p:pct(g)(-4)});await ctl({cmd:'force',sym:'XAU_USD',score:95});await adv(16);await tick();await adv(1);await tick();s=await state();
 check(s.groups.some(x=>x.id===g.id)&&!s.groups.some(x=>x.sym==='XAU_USD'&&x.dir>0),'losing (hedging off): a stronger BUY does not reverse the SELL or open next to it',s.markets.find(m=>m.sym==='XAU_USD').plan.action);await ctl({cmd:'hedging',on:true});
 // in profit + weaker buy: keep the sell
 await ctl({cmd:'price',sym:'XAU_USD',p:pct(g)(4)});await ctl({cmd:'force',sym:'XAU_USD',score:80});await adv(16);await tick();await adv(1);await tick();s=await state();
 check(s.groups.some(x=>x.id===g.id)&&!s.groups.some(x=>x.sym==='XAU_USD'&&x.dir>0),'in profit: a weaker BUY does not reverse the SELL',s.markets.find(m=>m.sym==='XAU_USD').plan.action);
 // in profit + stronger buy: reverse
 await ctl({cmd:'force',sym:'XAU_USD',score:95});await adv(16);await tick();await adv(1);await tick();await adv(1);await tick();s=await state();
 const h=s.history.find(x=>x.id===g.id),nb=s.groups.find(x=>x.sym==='XAU_USD'&&x.dir>0);
 check(h&&h.pl>0&&/reverse/.test(h.how||''),'in profit + stronger BUY: the SELL is closed in profit',h?h.how+' '+h.pl:'still open: '+s.markets.find(m=>m.sym==='XAU_USD').plan.action);
 check(nb&&nb.mode==='profit','and a Profit-only BUY is opened in its place',s.groups.map(x=>x.sym+(x.dir>0?' buy':' sell')).join(','));
 check(s.po.permits===perm,'the swap doesn\'t use up a Profit-only slot',`${perm} -> ${s.po.permits}`);
 // normal mode
 await api('/api/close-all',{});await api('/api/mode',{mode:'medium'});await T.settings({autoTrade:true,maxOpen:3});
 await ctl({cmd:'force',sym:'XAU_USD',off:1});await ctl({cmd:'force',sym:'EUR_USD',off:1});await adv(16);await tick();
 await ctl({cmd:'force',sym:'EUR_USD',score:80});await adv(16);await tick();await adv(1);await tick();s=await state();const ge=s.groups.find(x=>x.sym==='EUR_USD');
 check(ge&&ge.dir>0,'normal mode: BUY euro opened',ge?'':s.markets.find(m=>m.sym==='EUR_USD').plan.action+' | '+s.auto.block);if(!ge)return;
 await ctl({cmd:'price',sym:'EUR_USD',p:ge.entry*(1+ge.dir*.0008)});await ctl({cmd:'force',sym:'EUR_USD',score:-92});await adv(16);await tick();await adv(1);await tick();await adv(1);await tick();s=await state();
 const he=s.history.find(x=>x.id===ge.id),ns=s.groups.find(x=>x.sym==='EUR_USD'&&x.dir<0);
 check(he&&he.pl>0&&ns,'normal mode: in profit + stronger SELL reverses the trade',(he?he.how+' '+he.pl:'still open')+' | '+s.markets.find(m=>m.sym==='EUR_USD').plan.action);
}catch(e){check(false,'error: '+e.message)}finally{await T.stop();const c=T.counts();console.log(`reverse: ${c.pass} passed, ${c.fail} failed`);process.exit(c.fail?1:0)}})();
