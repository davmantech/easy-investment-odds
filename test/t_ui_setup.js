const T=require(require('path').join(__dirname,'lib.js'));const {ctl,api,tick,at}=T;
(async()=>{const D='/tmp/eioh-ui';const t0=at('Australia/Adelaide',2026,12,15,10,0);await T.start(D,t0,true);
 await T.settings({watch:['EUR_USD','GBP_USD','AUD_USD','XAU_USD'],goodSessions:false,autoTrade:true});await api('/api/mode',{mode:'profit'});
 for(const s of ['EUR_USD','GBP_USD','XAU_USD'])await ctl({cmd:'force',sym:s,score:90});await ctl({cmd:'time',t:t0+6e4});await tick();
 await ctl({cmd:'outside',sym:'AUD_USD',units:-20000});await ctl({cmd:'time',t:t0+12e4});await tick();
 console.log('ready');setInterval(()=>{},1e6);
})();
