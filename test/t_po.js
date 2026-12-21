const T=require('./lib.js');const {check,note,ctl,api,state,tick,at}=T;let CLK=0;const setT=async t=>{CLK=t;await ctl({cmd:'time',t})};const adv=async(min=2)=>setT(CLK+min*6e4);
const W=['EUR_USD','GBP_USD','AUD_USD','XAU_USD','WTICO_USD'];
const pct=(g,price)=>{const lev={EUR_USD:30,GBP_USD:30,AUD_USD:30,XAU_USD:20,WTICO_USD:10}[g.sym];return price=>g.entry*(1+g.dir*price/100/lev)}; // price giving +x% of margin
(async()=>{
 const D='/tmp/eioh-data-po';const t0=at('Australia/Adelaide',2026,12,9,10,0);await T.start(D,t0,true);CLK=t0;
 await T.settings({watch:W,goodSessions:false,autoTrade:true});
 let r=await api('/api/mode',{mode:'profit'});check(r.ok,'Profit-only mode on');
 for(const s of W)await ctl({cmd:'force',sym:s,score:s==='AUD_USD'?-90:s==='WTICO_USD'?48:90}); // oil only Medium confidence, so it can't take the bonus 5th position (that's for High confidence) // AUD sell = a stronger-dollar bet, so the same-bet cap (2 per side) isn't hit
 await adv();await tick();let s=await state();
 check(s.groups.length===4&&s.po.permits===0,'opens exactly 4 positions, no permits left',`${s.groups.length} open, permits ${s.po.permits}`);
 const fifth=W.find(x=>!s.groups.some(g=>g.sym===x));const m5=s.markets.find(x=>x.sym===fifth);
 check(/all 4 positions/.test(m5.plan.action),'5th market waits: all positions running',m5.plan.action);
 let b=await ctl({cmd:'broker'});check(b.trades.filter(t=>t.state==='OPEN').every(t=>t.tp==null&&t.sl!=null),'broker: no take-profit, only the far disaster stop');
 await adv();await tick();s=await state();const marg=s.groups.map(g=>g.margin||0);note(`Committed per trade: ${marg.map(x=>x.toFixed(0)).join(', ')} (10% of 100,000 = 10,000)`);
 // P2 lock and trail on EUR
 let ge=s.groups.find(g=>g.sym==='EUR_USD');const P=pct(ge);
 await adv();await ctl({cmd:'price',sym:'EUR_USD',p:P(12)+0.0001});await tick();s=await state();ge=s.groups.find(g=>g.sym==='EUR_USD');
 b=await ctl({cmd:'broker'});let bt=b.trades.find(t=>t.id===ge.tradeIds[0]);
 check(ge.locked&&ge.lockPct===10&&Math.abs(bt.sl-P(10))<2e-5,'at +12% the stop moves to +10% at the broker',`lockPct ${ge.lockPct}, broker stop ${bt.sl.toFixed(5)} vs ${P(10).toFixed(5)}`);
 await adv();await ctl({cmd:'price',sym:'EUR_USD',p:P(30)});await tick();s=await state();ge=s.groups.find(g=>g.sym==='EUR_USD');b=await ctl({cmd:'broker'});bt=b.trades.find(t=>t.id===ge.tradeIds[0]);
 check(ge.lockPct>=24.5&&ge.lockPct<=25,'at +30% the lock trails to about +25%',`lockPct ${ge.lockPct}`);
 // spike up then back down between checks: the stop at the broker protects
 await adv();await ctl({cmd:'price',sym:'EUR_USD',p:P(60)});await ctl({cmd:'price',sym:'EUR_USD',p:P(20)});await tick();s=await state();
 let h=s.history.find(x=>x.id===ge.id);check(h&&h.pl>0,'a spike between checks: the lock already at the broker still banks the profit',h&&`${h.how}, +${h.pl.toFixed(0)} (peak +60% was missed by the 30-second checks)`);
 const ge2=s.groups.find(g=>g.sym==='EUR_USD');check(!!ge2,'after a profit, the market is re-entered straight away while the signal is still good',ge2?'reopened':'not reopened; permits '+s.po.permits);
 // P3 midnight close: GBP winner, AUD loser
 const gg=s.groups.find(g=>g.sym==='GBP_USD'),ga=s.groups.find(g=>g.sym==='AUD_USD');
 await setT(at('Australia/Adelaide',2026,12,9,23,58));await ctl({cmd:'price',sym:'GBP_USD',p:pct(gg)(4)});await ctl({cmd:'price',sym:'AUD_USD',p:pct(ga)(-20)});const ge3=(await state()).groups.find(g=>g.sym==='EUR_USD');await ctl({cmd:'price',sym:'EUR_USD',p:pct(ge3)(14)});await tick();await adv(1);await tick();
 await setT(at('Australia/Adelaide',2026,12,10,0,1));await tick();s=await state();await adv(1);await tick();s=await state();
 h=s.history.find(x=>x.id===gg.id);check(h&&/midnight/.test(h.how),'midnight: the winning trade is closed',h&&`${h.how} +${h.pl.toFixed(0)}`);
 check(s.groups.some(g=>g.id===ga.id),'midnight: the losing trade is kept open');
 { const e=s.groups.find(g=>g.id===ge3.id);check(e&&e.locked,'midnight: a trade already past the profit lock (+14%, lock 10%) keeps running on its trailing lock',e?`locked at +${e.lockPct}%`:'closed: '+(s.history.find(x=>x.id===ge3.id)||{}).how); }
 check(s.groups.some(g=>g.sym==='GBP_USD'&&g.id!==gg.id),'midnight: the winner\'s market is re-entered straight away',`open: ${s.groups.map(g=>g.sym).join(',')}`);
 // P4 8:25 am close and hold until the daily break has passed
 for(const g of s.groups){if(g.sym!=='AUD_USD')await ctl({cmd:'price',sym:g.sym,p:pct(g)(3)})}
 await setT(at('Australia/Adelaide',2026,12,10,8,26));await tick();await adv(1);await tick();s=await state();
 const fxw=s.groups.filter(g=>['EUR_USD','GBP_USD'].includes(g.sym));check(fxw.length===0&&s.po.hold,'8:25 am: winners closed and new trades held',`open ${s.groups.map(g=>g.sym).join(',')}, hold ${s.po.hold}`);
 await setT(at('Australia/Adelaide',2026,12,10,8,31));await tick();await setT(at('Australia/Adelaide',2026,12,10,8,36));await tick();s=await state();
 check(s.groups.some(g=>['EUR_USD','GBP_USD'].includes(g.sym)),'after the 8:29–8:35 currency break, currency trades reopen',`open ${s.groups.map(g=>g.sym).join(',')}`);
 // P6 disaster stop on AUD
 const ga2=s.groups.find(g=>g.sym==='AUD_USD');const permBefore=s.po.permits,openBefore=s.groups.map(g=>g.sym).join(',');
 await adv();await ctl({cmd:'price',sym:'AUD_USD',p:pct(ga2)(-51)});await tick();s=await state();h=s.history.find(x=>x.id===ga2.id);
 check(h&&/disaster/.test(h.how),'disaster stop at −50% of the committed money',h&&`${h.how} ${h.pl.toFixed(0)}`);
 await adv(1);await tick();s=await state();check(!s.groups.some(g=>g.sym==='AUD_USD')&&s.po.permits>=1&&s.markets.find(m=>m.sym==='AUD_USD').plan.action.startsWith('Resting'),'after a loss (disaster stop): that market rests until the next close time, and its slot is free for another market',`permits ${permBefore} -> ${s.po.permits}; open before ${openBefore}, now ${s.groups.map(g=>g.sym).join(',')}`);
 // P5 safety net (the test lowers the net to 4% of the balance; each falls 22%, inside the 50% disaster stop)
 await api('/api/mock-po',{net:4});
 for(const g of s.groups)await ctl({cmd:'price',sym:g.sym,p:pct(g)(-22)});
 await adv();await tick();await adv(1);await tick();s=await state();
 check(s.groups.length===0&&s.po.pausedUntil>0,'safety net: all Profit-only trades closed when together past the net, strategy rests',`open ${s.groups.length}, paused ${s.po.pausedUntil?new Date(s.po.pausedUntil).toISOString():0}`);
 // restart: is the rest remembered?
 await T.sleep(1200);await T.stop();await T.start(D,CLK,false);await tick();s=await state();note(`After restart: settings kept: watch ${s.settings.watch.join(',')}, auto ${s.settings.autoTrade}, mode ${s.settings.strategy}`);
 check(s.po.pausedUntil>0,'the safety-net rest survives a server restart (e.g. a Render redeploy)',`pausedUntil after restart: ${s.po.pausedUntil}, open ${s.groups.length}`);
 // P9 winter: the morning close follows the New York rollover (6:25 am in July) and trades reopen after the 6:29-6:35 break
 await setT(at('Australia/Adelaide',2027,7,14,5,30));await T.relogin();await api('/api/settings',{...(await state()).settings,resume:true});for(const x of W)await ctl({cmd:'force',sym:x,score:x==='AUD_USD'?-90:90});await tick();await adv(1);await tick();s=await state();
 note(`Winter: open before the morning close: ${s.groups.map(g=>g.sym).join(',')||'none'}`);
 for(const g of s.groups)await ctl({cmd:'price',sym:g.sym,p:pct(g)(3)});
 await setT(at('Australia/Adelaide',2027,7,14,6,26));await tick();await adv(1);await tick();s=await state();
 check(s.po.hold&&!s.groups.some(g=>['EUR_USD','GBP_USD','AUD_USD'].includes(g.sym)),'winter: winners closed at 6:25 am (5 min before the New York close)',`hold ${s.po.hold}, open ${s.groups.map(g=>g.sym).join(',')}`);
 await setT(at('Australia/Adelaide',2027,7,14,6,31));await tick();await setT(at('Australia/Adelaide',2027,7,14,6,36));await tick();await adv(1);await tick();s=await state();
 check(s.groups.some(g=>['EUR_USD','GBP_USD','AUD_USD'].includes(g.sym)),'winter: currency trades reopen right after the 6:29-6:35 break',`open ${s.groups.map(g=>g.sym).join(',')}`);
 // lock setting change applies to open trades
 r=await api('/api/po',{lock:60});check(r.status===400,'lock above 50% refused');
 await T.stop();const c=T.counts();console.log(`profit-only: ${c.pass} passed, ${c.fail} failed`);
})().catch(async e=>{console.error(e);console.log(T.out&&T.out().slice(-3000));await T.stop()});
