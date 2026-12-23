// Profit-only: losing trade + stronger opposite signal keeps the trade and opens the opposite one too; one bonus 5th position for High confidence
const T=require('./lib.js');const {check,ctl,api,state,tick,at}=T;let CLK=0;const setT=async t=>{CLK=t;await ctl({cmd:'time',t})};const adv=async(m=2)=>setT(CLK+m*6e4);
const lev={EUR_USD:30,XAU_USD:20};const pct=g=>x=>g.entry*(1+g.dir*x/100/lev[g.sym]);
const on=(s,sym)=>s.groups.filter(x=>x.sym===sym),plan=(s,sym)=>s.markets.find(m=>m.sym===sym).plan;
const go=async(sym,score)=>{await ctl({cmd:'force',sym,score});await adv(16);await tick();await adv(1);await tick();return state()};
(async()=>{try{
 const t0=at('Australia/Adelaide',2026,12,17,10,0);await T.start('/tmp/eioh-hedge',t0,true);CLK=t0;
 const W=['XAU_USD','EUR_USD','USD_JPY','WTICO_USD','GBP_USD','AUD_USD'];
 await T.settings({watch:W,goodSessions:false,autoTrade:true});await api('/api/mode',{mode:'profit'});
 for(const m of W)await ctl({cmd:'force',sym:m,off:1});
 let s=await go('XAU_USD',-85);const g=on(s,'XAU_USD')[0];check(g&&g.dir<0,'Profit-only SELL gold opened',plan(s,'XAU_USD').action);if(!g)return;
 // losing + weaker BUY: nothing
 await ctl({cmd:'price',sym:'XAU_USD',p:pct(g)(-3)});s=await go('XAU_USD',80);
 check(on(s,'XAU_USD').length===1,'losing + weaker BUY: nothing new',plan(s,'XAU_USD').action);
 // Extra trades off (the default): losing + stronger BUY opens nothing
 s=await go('XAU_USD',95);check(on(s,'XAU_USD').length===1,'Extra trades off: losing + stronger BUY opens nothing',plan(s,'XAU_USD').action);
 await ctl({cmd:'hedging',on:false});await T.settings({extraTrades:true});
 // losing + stronger BUY, hedging off: nothing
s=await go('XAU_USD',95);
 check(on(s,'XAU_USD').length===1,'losing + stronger BUY with hedging off: nothing new',plan(s,'XAU_USD').action);await ctl({cmd:'hedging',on:true});
 // losing + stronger BUY, hedging on: keep the SELL, open a BUY
 const perm=s.po.permits;s=await go('XAU_USD',95);const gs=on(s,'XAU_USD');
 check(gs.length===2&&gs.some(x=>x.id===g.id)&&gs.some(x=>x.dir>0&&x.mode==='profit'),'losing + stronger BUY: the losing SELL stays open and a BUY opens next to it',plan(s,'XAU_USD').action+' | '+s.alerts.slice(0,2).map(a=>a.title).join('; '));
 check(s.po.permits===perm-1,'the BUY uses a Profit-only slot',`${perm} -> ${s.po.permits}`);
 // fill to 4 normal positions (permits run out too)
 s=await go('EUR_USD',85);s=await go('USD_JPY',85);
 check(s.groups.filter(x=>x.mode==='profit'&&!x.bonus).length===4&&s.po.permits===0,'4 normal positions running, no permits left',s.groups.map(x=>x.sym).join(',')+' | permits '+s.po.permits);
 // not High confidence: no bonus
 s=await go('WTICO_USD',48);let pw=plan(s,'WTICO_USD');
 check(!on(s,'WTICO_USD').length&&pw.conf!=='High','a non-High signal waits when the 4 are full',pw.conf+' · '+pw.action);
 // High confidence: bonus 5th
 s=await go('WTICO_USD',98);const b=on(s,'WTICO_USD')[0];pw=plan(s,'WTICO_USD');
 check(b&&b.bonus===true,'a High-confidence signal opens as the bonus 5th position',pw.conf+' · '+pw.action+' | '+pw.sub);if(!b)return;
 check(s.po.bonus===true&&s.po.open===4&&s.po.permits===0,'the app shows 4 of 4 + bonus, and the bonus used no permit',JSON.stringify({open:s.po.open,bonus:s.po.bonus,permits:s.po.permits}));
 check(s.alerts.some(a=>/bonus 5th/.test(a.title)),'the alert says it is the bonus position',s.alerts[0]&&s.alerts[0].title);
 // only one bonus at a time
 s=await go('AUD_USD',-98);check(!on(s,'AUD_USD').length,'only one bonus position at a time',plan(s,'AUD_USD').conf+' · '+plan(s,'AUD_USD').action);
 // after the bonus trade closes, the waiting High-confidence AUD signal takes the bonus straight away (still skipping the wait for a profit)
 await api('/api/close',{id:b.id});await adv(1);await tick();await adv(1);await tick();s=await state();const b2=on(s,'AUD_USD')[0];
 check(!on(s,'WTICO_USD').length&&b2&&b2.bonus&&s.po.permits===0,'when the bonus trade closes, the waiting High-confidence signal takes the bonus',plan(s,'AUD_USD').action+' | permits '+s.po.permits);
}catch(e){check(false,'error: '+e.message)}finally{await T.stop();const c=T.counts();console.log(`hedge: ${c.pass} passed, ${c.fail} failed`);process.exit(c.fail?1:0)}})();
