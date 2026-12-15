// Profit-only: the amount committed per trade can be set from 5% to 50% of the balance
const T=require('./lib.js');const {check,ctl,api,state,tick,at}=T;let CLK=0;const setT=async t=>{CLK=t;await ctl({cmd:'time',t})};const adv=async(m=2)=>setT(CLK+m*6e4);
(async()=>{try{
 const t0=at('Australia/Adelaide',2026,12,16,10,0);await T.start('/tmp/eioh-pomarg',t0,true);CLK=t0;
 await T.settings({watch:['EUR_USD','GBP_USD'],goodSessions:false,autoTrade:true});await api('/api/mode',{mode:'profit'});
 let bad=null;try{const x=await api('/api/po',{margin:60});bad=x&&x.error}catch(e){bad=e.message}check(/between 5% and 50%/.test(bad||''),'60% is refused',bad);
 try{bad=null;const x=await api('/api/po',{margin:3});bad=x&&x.error}catch(e){bad=e.message}check(/between 5% and 50%/.test(bad||''),'3% is refused',bad);
 const r=await api('/api/po',{margin:20});check(r.settings.po.margin===20,'set to 20%');
 let s=await state();check(s.settings.po.lock===10,'the profit lock is unchanged',s.settings.po.lock);
 await ctl({cmd:'force',sym:'EUR_USD',score:90});await adv();await tick();await adv();await tick();s=await state();
 const g=s.groups.find(x=>x.sym==='EUR_USD');const pct=g?g.margin/s.account.balance*100:0;
 check(g&&Math.abs(pct-20)<1,'a new Profit-only trade commits 20% of the balance',g?pct.toFixed(1)+'%':s.markets.map(x=>x.sym+': '+x.plan.action).join(' | '));
 check(g&&Math.abs(g.riskAmt-g.margin*.25)<1,'its disaster stop is 25% of the larger amount',g&&(g.riskAmt+' vs '+g.margin));
 await api('/api/po',{margin:10});s=await state();const g2=s.groups.find(x=>x.id===g.id);check(g2&&Math.abs(g2.margin-g.margin)<1,'changing it again leaves the open trade\'s size alone');
}catch(e){check(false,'error: '+e.message)}finally{await T.stop();const c=T.counts();console.log(`po-margin: ${c.pass} passed, ${c.fail} failed`);process.exit(c.fail?1:0)}})();
