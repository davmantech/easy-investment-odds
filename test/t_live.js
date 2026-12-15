// A live account trades exactly like the demo: auto-trading and Profit-only both work
process.env.HARNESS_ENV='live';
const T=require('./lib.js');const {check,ctl,api,state,tick,at}=T;let CLK=0;const setT=async t=>{CLK=t;await ctl({cmd:'time',t})};const adv=async(m=2)=>setT(CLK+m*6e4);
(async()=>{try{
 const t0=at('Australia/Adelaide',2026,12,16,10,0);await T.start('/tmp/eioh-live',t0,true);CLK=t0;
 let s=await state();check(s.live===true,'running as a live account');
 await T.settings({watch:['EUR_USD','GBP_USD','XAU_USD'],goodSessions:false,autoTrade:true});s=await state();
 check(s.settings.autoTrade&&s.auto.on,'auto-trading can be switched on for a live account');
 const m=await api('/api/mode',{mode:'profit'});s=await state();check(s.settings.strategy==='profit'&&s.po&&s.po.on,'Profit-only can be chosen on a live account',JSON.stringify(m));
 await ctl({cmd:'force',sym:'EUR_USD',score:90});await adv();await tick();await adv();await tick();s=await state();
 const g=s.groups.find(x=>x.sym==='EUR_USD');check(g&&g.mode==='profit'&&g.auto,'auto-trading opens a Profit-only trade on the live account',g?'':s.markets.map(x=>x.sym+': '+(x.plan&&x.plan.action)).join(' | '));
 await api('/api/close-all',{});await api('/api/mode',{mode:'medium'});await T.settings({autoTrade:true,maxOpen:3});await ctl({cmd:'force',sym:'EUR_USD',off:1});await adv(16);await tick();
 await ctl({cmd:'force',sym:'GBP_USD',score:90});await adv();await tick();await adv();await tick();s=await state();
 check(s.groups.some(x=>x.sym==='GBP_USD'&&x.auto),'auto-trading also places normal-mode trades on the live account',s.groups.map(x=>x.sym).join(',')+' | '+s.markets.find(x=>x.sym==='GBP_USD').plan.action+' | '+s.auto.block);
}catch(e){check(false,'error: '+e.message)}finally{await T.stop();const c=T.counts();console.log(`live: ${c.pass} passed, ${c.fail} failed`);process.exit(c.fail?1:0)}})();
