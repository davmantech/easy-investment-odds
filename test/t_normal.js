const T=require('./lib.js');const {check,note,ctl,api,state,tick,at}=T;let CLK=0;const adv=async(min=2)=>{CLK+=min*6e4;await ctl({cmd:'time',t:CLK})};const setT=async t=>{CLK=t;await ctl({cmd:'time',t})};
(async()=>{
 const t0=at('Australia/Adelaide',2026,12,9,10,0);const D='/tmp/eioh-data';
 await T.start(D,t0,true);CLK=t0;
 await T.settings({watch:['EUR_USD','XAU_USD','GBP_USD','AUD_USD','WTICO_USD'],goodSessions:false,risk:1,dayLimit:3,maxOpen:2,autoTrade:false,lossPause:2});
 // missed daily statement: the app started at 10 am, after the 7 am statement time
 check((await state()).alerts.some(a=>a.title==='Daily statement'),'a daily statement missed while the app was down is sent at the next check');
 // N1 manual trade
 await ctl({cmd:'force',sym:'EUR_USD',score:90});await tick();let s=await state();let m=s.markets.find(x=>x.sym==='EUR_USD');
 check(m.plan&&m.plan.go&&/BUY now/.test(m.plan.action),'forced EUR signal shows BUY now',m.plan&&m.plan.action);
 const plan=m.plan;let r=await api('/api/trade',{sym:'EUR_USD'});check(r.ok,'manual trade placed',r.error);
 let b=await ctl({cmd:'broker'});let legs=b.trades.filter(t=>t.state==='OPEN'&&t.sym==='EUR_USD');
 check(legs.length===2&&legs.every(t=>t.sl!=null&&t.tp!=null),'placed as 2 trades at the broker, each with stop and take-profit',`${legs.length} legs`);
 const g=r.group;
 // N2 TP1 -> stop to entry -> TP2
 await adv();await ctl({cmd:'price',sym:'EUR_USD',p:g.tp1+0.0002});await tick();s=await state();let gg=s.groups.find(x=>x.id===g.id);
 b=await ctl({cmd:'broker'});const leg2=b.trades.find(t=>t.id===g.tradeIds[1]);
 check(gg&&gg.beMoved&&Math.abs(leg2.sl-g.entry)<1e-9,'after target 1, stop on the second half moved to entry',`beMoved=${gg&&gg.beMoved}`);
 await adv();await ctl({cmd:'price',sym:'EUR_USD',p:g.tp2+0.0002});await tick();s=await state();let h=s.history.find(x=>x.id===g.id);
 check(h&&h.pl>0&&/target/.test(h.how),'second half closed at target 2; result recorded',h&&`${h.how}, +${h.pl.toFixed(0)}`);
 // N3 stop loss: loss vs stated
 await adv();r=await api('/api/trade',{sym:'EUR_USD'});const g3=r.group;await adv();const stated=g3.riskAmt;
 await ctl({cmd:'price',sym:'EUR_USD',p:g3.sl+0.00007-0.000001});await tick();s=await state();h=s.history.find(x=>x.id===g3.id);
 check(h&&h.pl<0,'stop loss closes the trade',h&&h.how);
 if(h)check(Math.abs(h.pl)<=stated*1.05,'loss at the stop matches the stated "most you can lose" (within 5%)',`lost ${(-h.pl).toFixed(0)} vs stated ${stated.toFixed(0)}`);
 // gap through the stop
 await adv();r=await api('/api/trade',{sym:'EUR_USD'});const g4=r.group;await adv();
 await ctl({cmd:'price',sym:'EUR_USD',p:g4.sl-0.0030});await tick();s=await state();h=s.history.find(x=>x.id===g4.id);
 note(`Gap through the stop (30 pips past it): lost ${(-h.pl).toFixed(0)} vs stated ${g4.riskAmt.toFixed(0)} — stops can't protect against price gaps (weekend/news)`);
 // N4 loss pause (auto mode)
 await adv();await T.settings({autoTrade:true});await tick();s=await state();
 check(s.auto.pausedUntil>0,'auto-trading pauses after 2 losses in a row',`streak ${s.auto.streak}`);
 // N5 daily room after 2 losses
 const acct=s.account;note(`After the losses: today ${acct.dayPL.toFixed(0)}, room left ${acct.limitLeft.toFixed(0)}, locked=${acct.locked}`);
 m=s.markets.find(x=>x.sym==='EUR_USD');note(`EUR verdict with little room left: "${m.plan.action}" risk ${m.plan.riskAmt&&m.plan.riskAmt.toFixed(0)}`);
 // N6 24h time stop when the market is closed at that moment
 await T.settings({autoTrade:false});await api('/api/settings',{...(await state()).settings,resume:true});
 // use a fresh day so the daily limit doesn't block
 CLK=t0+864e5;await ctl({cmd:'time',t:CLK});await tick();
 await ctl({cmd:'force',sym:'GBP_USD',score:90});await tick();r=await api('/api/trade',{sym:'GBP_USD'});check(r.ok,'GBP trade placed for the 24h test',r.error);const g6=r.group;
 await ctl({cmd:'halt',sym:'GBP_USD',on:true});await setT(t0+864e5+24.2*36e5);await tick();
 await ctl({cmd:'halt',sym:'GBP_USD',on:false});await setT(t0+864e5+25*36e5);await tick();await tick();s=await state();
 const still=s.groups.find(x=>x.id===g6.id);check(!still,'24h time stop retries if the first close attempt fails',still?'still open after the market reopened — not retried':'closed');
 if(still)await api('/api/close',{id:g6.id});
 // N7 flip close (auto trade)
 await T.settings({autoTrade:true});await api('/api/settings',{...(await state()).settings,resume:true});
 await ctl({cmd:'force',sym:'AUD_USD',score:90});await tick();s=await state();let ga=s.groups.find(x=>x.sym==='AUD_USD');
 check(!!ga,'auto-trading opened AUD on a fresh signal',ga?'':JSON.stringify(s.alerts.slice(0,3).map(a=>a.title)));
 if(ga){await ctl({cmd:'force',sym:'AUD_USD',score:-90});await tick();await tick();s=await state();h=s.history.find(x=>x.id===ga.id);check(h&&/turned/.test(h.how||h.flags&&h.flags.closedBy||''),'auto trade closed early when the market turned',h&&h.how)}
 // financing is included in the trade result
 await T.settings({autoTrade:false});await ctl({cmd:'force',sym:'EUR_USD',score:90});await tick();
 r=await api('/api/trade',{sym:'EUR_USD'});const gf=r.group;await ctl({cmd:'financing',sym:'EUR_USD',amount:-12.5});await api('/api/close',{id:gf.id});await tick();s=await state();h=s.history.find(x=>x.id===gf.id);
 check(h&&Math.abs(h.financing+25)<0.01,'overnight financing is recorded with the trade',h&&`financing ${h.financing}`);
 // a half-filled order records only what filled
 await ctl({cmd:'failOrder',nth:2});r=await api('/api/trade',{sym:'EUR_USD'});b=await ctl({cmd:'broker'});const got=b.trades.filter(t=>t.state==='OPEN'&&t.sym==='EUR_USD');
 check(r.ok&&got.length===1&&r.group.units===Math.abs(got[0].units),'a half-filled order records only the units that filled',r.group&&`recorded ${r.group.units}, filled ${got[0]&&got[0].units}`);
 if(r.group)await api('/api/close',{id:r.group.id});await tick();
 // holiday / broker pause: OANDA says the market isn't tradeable
 await ctl({cmd:'untradeable',sym:'EUR_USD',on:true});await tick();s=await state();m=s.markets.find(x=>x.sym==='EUR_USD');
 check(/closed by the broker/.test(m.plan.action)&&!m.open,'a holiday or broker pause shows the market closed and blocks trades',m.plan.action);
 await ctl({cmd:'untradeable',sym:'EUR_USD',on:false});await tick();
 // OANDA outage: alert after 5 minutes, and when it's back
 await ctl({cmd:'fail',method:'summary',n:999});await tick();await adv(6);await tick();s=await state();
 check(s.alerts.some(a=>/Can't reach OANDA/.test(a.title)),'an OANDA outage of more than 5 minutes sends an alert');
 await ctl({cmd:'fail',method:'summary',n:0});await adv();await tick();s=await state();check(s.alerts.some(a=>/Connected to OANDA again/.test(a.title)),'and a notice when the connection is back');
 // N9 outside trade
 await ctl({cmd:'outside',sym:'XAU_USD',units:5});await tick();s=await state();
 check(s.others.length===1&&s.alerts.some(a=>/No stop loss/.test(a.title)),'outside trade without stop: shown and alerted');
 m=s.markets.find(x=>x.sym==='XAU_USD');await ctl({cmd:'force',sym:'XAU_USD',score:90});await tick();s=await state();m=s.markets.find(x=>x.sym==='XAU_USD');
 check(/BUY now/.test(m.plan.action),'a trade you opened yourself no longer blocks the market',m.plan.action);
 r=await api('/api/trade',{sym:'XAU_USD'});check(r.ok,'the app opens its own Gold trade next to yours',r.error);
 // hedging off at OANDA: an opposite trade would close yours, so the app holds back only in that case
 await ctl({cmd:'hedging',on:false});await ctl({cmd:'force',sym:'XAU_USD',score:-90});if(r.group)await api('/api/close',{id:r.group.id});await tick();await tick();s=await state();m=s.markets.find(x=>x.sym==='XAU_USD');
 check(/in the way/.test(m.plan.action),'with hedging off, an opposite trade is not placed against yours',m.plan.action);await ctl({cmd:'hedging',on:true});
 // your own trade's loss is not counted in the app's daily limit
 const lim0=s.account.limitLeft;const xau=s.others[0];await ctl({cmd:'price',sym:'XAU_USD',p:xau.price*0.97});await tick();s=await state();
 check(Math.abs(s.account.limitLeft-lim0)<1&&!s.account.locked,'your own open trade\'s loss is not counted in the daily limit',`room ${lim0.toFixed(0)} -> ${s.account.limitLeft.toFixed(0)}`);
 const before2=s.account.dayPL;await ctl({cmd:'closeOutside',id:xau.id});await tick();await tick();s=await state();
 check(Math.abs(s.account.dayPL-before2)<1,'and when it closes at a loss, today\'s result for the app is unchanged',`${before2.toFixed(0)} -> ${s.account.dayPL.toFixed(0)}`);
 await ctl({cmd:'outside',sym:'XAU_USD',units:5});await tick();
 r=await api('/api/close-all',{});s=await state();b=await ctl({cmd:'broker'});
 check(b.trades.every(t=>t.state!=='OPEN')&&!s.settings.autoTrade,'emergency stop closes everything incl. outside trades and turns auto off');
 // N10 deposit
 const before=(await state()).account.dayPL;await ctl({cmd:'xfer',amount:5000});await tick();s=await state();
 check(Math.abs(s.account.dayPL-before)<1&&s.perf.day.deposits===5000,'deposit recorded and not counted as profit',`dayPL ${before.toFixed(0)} -> ${s.account.dayPL.toFixed(0)}`);
 // N11 CSV
 const csv=await fetch('http://localhost:8299/api/statement.csv?period=all',{headers:{cookie:require('./lib.js').cookie||''}});
 // N13 broker outage during a tick
 await ctl({cmd:'fail',method:'summary',n:2});const lu=(await state()).lastUpdate;await tick();s=await state();
 note('When the account read fails, trade management still runs: '+(s.errors.map(e=>e.msg).join(' | ').slice(0,140)));
 await ctl({cmd:'fail',method:'summary',n:0});
 // N16 login protection
 let codes=[];for(let i=0;i<6;i++){const r2=await fetch('http://localhost:8299/api/login',{method:'POST',headers:{'content-type':'application/json'},body:'{"password":"nope"}'});codes.push(r2.status)}
 check(codes[5]===429,'login locks after 5 wrong passwords',codes.join(','));
 // behind Render, its proxy adds the real address at the end; a faked first entry must not dodge the lock
 const lg=xff=>fetch('http://localhost:8299/api/login',{method:'POST',headers:{'content-type':'application/json','x-forwarded-for':xff},body:'{"password":"nope"}'}).then(r=>r.status);
 const c2=[];for(let i=0;i<6;i++)c2.push(await lg(`1.2.3.${i}, 9.9.9.9`));check(c2[5]===429,'login lock cannot be dodged by faking the X-Forwarded-For header',c2.join(','));
 const c3=[];for(let i=0;i<40;i++)c3.push(await lg(`5.5.${i}.${i}`));check(c3.includes(429),'an overall cap stops guessing even from many addresses',`first 429 at attempt ${c3.indexOf(429)+1}`);
 await T.stop();const c=T.counts();console.log(`normal-mode: ${c.pass} passed, ${c.fail} failed`);
})().catch(async e=>{console.error(e);console.log(T.out&&T.out().slice(-2000));await T.stop()});
