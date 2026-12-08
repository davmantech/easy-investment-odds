const T=require('./lib.js');const {check,note,ctl,api,state,tick,at}=T;let CLK=0;const setT=async t=>{CLK=t;await ctl({cmd:'time',t})};const adv=async(m=2)=>setT(CLK+m*6e4);
(async()=>{
 const D='/tmp/eioh-misc';const t0=at('Australia/Adelaide',2026,12,15,6,50);await T.start(D,t0,true);CLK=t0; // Monday 6:50am
 await T.settings({watch:['EUR_USD','GBP_USD','AUD_USD'],goodSessions:false,autoTrade:true,targetDay:500,afterTarget:'stop',summaryHour:7});
 await ctl({cmd:'force',sym:'EUR_USD',score:90});await adv();await tick();let s=await state();const g=s.groups.find(x=>x.sym==='EUR_USD');
 check(!!g,'auto-trade opened EUR',g?'':s.markets.map(m=>m.sym+': '+(m.plan&&m.plan.action)).join(' | ')+' | alerts: '+s.alerts.slice(0,3).map(a=>a.title).join('; '));if(!g){await T.stop();return}
 await adv();await ctl({cmd:'price',sym:'EUR_USD',p:g.tp2+0.001});await tick();await adv();await tick();s=await state();
 check(s.perf.day.pl>500&&s.alerts.some(a=>/Daily profit target reached/.test(a.title)),'daily target reached is detected and announced',`day P/L ${s.perf.day.pl.toFixed(0)}`);
 await ctl({cmd:'force',sym:'GBP_USD',score:90});await adv();await tick();s=await state();
 check(!s.groups.some(x=>x.sym==='GBP_USD')&&s.alerts.some(a=>/profit target is reached/.test(a.body)),'after the target (stop mode), auto-trading rests',s.alerts[0]&&s.alerts[0].title);
 // statement CSV
 const csv=await (await fetch('http://localhost:8299/api/statement.csv?period=day',{headers:{cookie:(await (async()=>{const r=await fetch('http://localhost:8299/api/login',{method:'POST',headers:{'content-type':'application/json'},body:'{"password":"test"}'});return r.headers.get('set-cookie').split(';')[0]})())}})).text();
 const lines=csv.trim().split(/\r?\n/);check(lines.length>=6&&/How it closed/.test(lines[0])&&/target/.test(lines[1]),'statement CSV has the trade with how it closed',lines[1]&&lines[1].slice(0,120));
 // daily summary at 7am (Monday -> pay yourself check too)
 await setT(at('Australia/Adelaide',2026,12,15,7,1));await tick();await setT(at('Australia/Adelaide',2026,12,21,7,1));await T.relogin();await tick();s=await state();
 check(s.alerts.some(a=>a.title==='Daily statement'),'daily statement sent at 7 am');
 check(s.alerts.some(a=>/Pay yourself|No withdrawal this week/.test(a.title)),'Monday pay-yourself check runs',s.alerts.filter(a=>/withdraw/i.test(a.title)).map(a=>a.title).join('; '));
 // Profit-only + "only trade in good sessions" uses the normal method's session record
 note('Code check: in Profit-only, the "only trade in good sessions" rule still uses the normal method\'s session record (autoBlock), on top of Profit-only\'s own time-of-day check');
 await T.stop();const c=T.counts();console.log(`misc: ${c.pass} passed, ${c.fail} failed`);
})().catch(async e=>{console.error(e);console.log(T.out&&T.out().slice(-2000));await T.stop()});
