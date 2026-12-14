// "Close all until next trading period": closes everything, pauses auto-trading until markets reopen after the daily break, then restarts by itself
const T=require('./lib.js');const {check,ctl,api,state,tick,at}=T;let CLK=0;const setT=async t=>{CLK=t;await ctl({cmd:'time',t})};const adv=async(m=2)=>setT(CLK+m*6e4);
(async()=>{try{
 const t0=at('Australia/Adelaide',2026,12,15,6,40);await T.start('/tmp/eioh-halt',t0,true);CLK=t0; // Tuesday 6:40 am (Monday afternoon in New York)
 await T.settings({watch:['EUR_USD','GBP_USD','XAU_USD'],goodSessions:false,autoTrade:true,maxOpen:3,risk:.5});await api('/api/mode',{mode:'medium'});
 await ctl({cmd:'force',sym:'EUR_USD',score:90});await ctl({cmd:'force',sym:'XAU_USD',score:-90});await adv();await tick();await adv();await tick();let s=await state();
 check(s.groups.length===2,'two trades opened',s.groups.map(g=>g.sym).join(','));
 for(const g of s.groups)await ctl({cmd:'price',sym:g.sym,p:g.entry*(1+g.dir*.002)});await adv(1);await tick(); // close in profit, so the losses-in-a-row pause (unchanged) doesn't come into it
 const r=await api('/api/close-pause',{});s=await state();
 check(s.groups.length===0&&s.history.filter(h=>/next trading period/.test(h.how||'')).length===2,'all trades closed',s.history.map(h=>h.how).join(' | '));
 const lt=new Date(r.until).toLocaleString('en-AU',{timeZone:'Australia/Adelaide',weekday:'short',hour:'numeric',minute:'2-digit'});
 check(r.until>t0&&r.until-t0<4*36e5&&/Tue 8:(3|4)\d/.test(lt),'paused until markets reopen after the daily break (this morning)',lt);
 check(s.settings.autoTrade&&s.auto.haltUntil===r.until&&/next trading period/.test(s.auto.block||''),'auto-trading stays switched on but paused',s.auto.block);
 await ctl({cmd:'force',sym:'GBP_USD',score:90});await adv();await tick();await adv();await tick();s=await state();
 check(s.groups.length===0,'no new trades during the pause',s.groups.map(g=>g.sym).join(','));
 await setT(r.until+3*6e4);await tick();s=await state();
 check(!s.auto.haltUntil&&s.alerts.some(a=>/auto-trading restarted/.test(a.title)),'the pause ends by itself at the new trading period',s.alerts[0]&&s.alerts[0].title);
 await ctl({cmd:'force',sym:'GBP_USD',off:1});await adv(16);await tick();await adv(1);await tick();await ctl({cmd:'force',sym:'GBP_USD',score:90});await adv(16);await tick();await adv(1);await tick();s=await state();
 check(s.groups.some(g=>g.sym==='GBP_USD'),'auto-trading places trades again after the pause',s.groups.map(g=>g.sym).join(',')+' | '+(s.markets.find(m=>m.sym==='GBP_USD').plan.action)+' | block: '+s.auto.block+' | today: '+JSON.stringify(s.auto.today)+' | note: '+JSON.stringify(s.markets.find(m=>m.sym==='GBP_USD').autoNote));
 // Restart now (from Settings) ends the pause early
 await api('/api/close-pause',{});s=await state();await api('/api/settings',{...s.settings,resume:true});s=await state();
 check(!s.auto.haltUntil,'"Restart it now" ends the pause early');
}catch(e){check(false,'error: '+e.message)}finally{await T.stop();const c=T.counts();console.log(`halt: ${c.pass} passed, ${c.fail} failed`);process.exit(c.fail?1:0)}})();
