// Real account: trades opened directly in OANDA are taken over and follow Easy Odds' settings
process.env.HARNESS_ENV=process.env.ADOPT_ENV||'live';
const T=require('./lib.js');const {check,ctl,api,state,tick,at}=T;let CLK=0;const setT=async t=>{CLK=t;await ctl({cmd:'time',t})};const adv=async(m=2)=>setT(CLK+m*6e4);
const LIVE=process.env.HARNESS_ENV==='live';
(async()=>{try{
 const t0=at('Australia/Adelaide',2026,12,16,10,0);await T.start('/tmp/eioh-adopt-'+process.env.HARNESS_ENV,t0,true);CLK=t0;
 await T.settings({watch:['EUR_USD','GBP_USD','XAU_USD'],goodSessions:false,autoTrade:false});await api('/api/mode',{mode:'profit'});await adv();await tick();
 const o1=await ctl({cmd:'outside',sym:'EUR_USD',units:10000});await adv();await tick();let s=await state();
 const g=s.groups.find(x=>x.tradeIds.includes(String(o1.id)));
 if(!LIVE){check(!g&&s.others.some(t=>t.id===String(o1.id)),'Demo: your OANDA trade is left alone, as before');return}
 check(g&&g.adopted&&g.mode==='profit','Real: your OANDA trade is taken over as a Profit-only trade',JSON.stringify(s.others));
 check(g&&Math.abs(g.sl-g.entry*(1-.25/30))<1e-6,'it gets the −25% disaster stop at OANDA',g&&[g.sl,g.entry]);
 check(!s.others.some(t=>t.id===String(o1.id)),'it no longer shows as an outside trade');
 check(s.alerts.some(a=>/took over your BUY Euro/.test(a.title)),'you get an alert saying so',s.alerts[0]&&s.alerts[0].title);
 await ctl({cmd:'price',sym:'EUR_USD',p:g.entry*(1+12/100/30)});await adv(1);await tick();s=await state();const g2=s.groups.find(x=>x.id===g.id);
 check(g2&&g2.locked,'your profit lock applies to it',g2&&JSON.stringify({locked:g2.locked,peak:g2.peak,margin:g2.margin}));
 // normal mode: stop and target added when missing; your own stop kept
 await api('/api/mode',{mode:'medium'});
 const o2=await ctl({cmd:'outside',sym:'GBP_USD',units:-5000});await adv();await tick();s=await state();const g3=s.groups.find(x=>x.tradeIds.includes(String(o2.id)));
 check(g3&&g3.adopted&&!g3.mode&&g3.sl>g3.entry&&g3.tp1<g3.entry,'normal mode: a trade with no stop gets Easy Odds\' stop and take-profit',g3&&[g3.entry,g3.sl,g3.tp1]);
 const log=(await ctl({cmd:'broker'})).log||[];check(log.some(x=>x[0]==='setStop'&&x[1]==='GBP_USD')&&log.some(x=>x[0]==='setTP'&&x[1]==='GBP_USD'),'both are set at OANDA',JSON.stringify(log.slice(-4)));
 const px=(await state()).markets.find(m=>m.sym==='XAU_USD');
 const o3=await ctl({cmd:'outside',sym:'XAU_USD',units:2});await adv();await tick();s=await state();const g4=s.groups.find(x=>x.tradeIds.includes(String(o3.id)));
 check(g4&&g4.adopted,'gold trade taken over too');
}catch(e){check(false,'error: '+e.message)}finally{await T.stop();const c=T.counts();console.log(`adopt (${process.env.HARNESS_ENV}): ${c.pass} passed, ${c.fail} failed`);process.exit(c.fail?1:0)}})();
