// Real account: compare its settings with Demo's and copy Demo's settings across (auto-trading stays as it is)
const {spawn}=require('child_process');const fs=require('fs');const DIR='/tmp/eio-copytest';fs.rmSync(DIR,{recursive:true,force:true});
const proc=spawn('node',[require('path').join(__dirname,'..','server.js')],{env:{...process.env,OANDA_MOCK:'1',APP_PASSWORD:'demo',PORT:'8430',EIO_DEMO_PORT:'8431',EIO_REAL_PORT:'8432',DATA_DIR:DIR,MOCK_TICK_MS:'1000000000'},stdio:'ignore'});
const B='http://localhost:8430';const jar={};
const call=async(p,body)=>{const r=await fetch(B+p,{method:body?'POST':'GET',headers:{'content-type':'application/json',cookie:Object.entries(jar).map(([k,v])=>k+'='+v).join('; ')},body:body?JSON.stringify(body):undefined});for(const c of r.headers.getSetCookie()){const [kv]=c.split(';');const i=kv.indexOf('=');jar[kv.slice(0,i)]=kv.slice(i+1)}const t=await r.text();try{return JSON.parse(t)}catch(e){return t}};
(async()=>{let pass=0,fail=0;for(let i=0;i<80;i++){await new Promise(r=>setTimeout(r,250));try{await fetch(B+'/');break}catch(e){}}await new Promise(r=>setTimeout(r,3000));const ok=(c,m)=>{c?pass++:fail++;console.log((c?'PASS ':'FAIL ')+m)};
 await call('/api/login',{password:'demo'});
 await call('/api/account',{acct:'demo'});
 let s=await call('/api/state');
 // Demo: Profit-only, lock 15, margin 10, Rebound on, fewer markets
 await call('/api/mode',{mode:'profit'});await call('/api/po',{lock:15});await call('/api/po',{margin:30});
 s=await call('/api/state');const dset={...s.settings,rebound:true,watch:['XAU_USD','EUR_USD','GBP_USD','USD_JPY'],autoTrade:true};await call('/api/settings',dset);
 s=await call('/api/state');console.log('Demo now:',JSON.stringify({strategy:s.settings.strategy,rebound:s.settings.rebound,watch:s.settings.watch,po:s.settings.po&&{lock:s.settings.po.lock,margin:s.settings.po.margin},auto:s.settings.autoTrade}));
 await new Promise(r=>setTimeout(r,3500)); // let Demo save to disk
 await call('/api/account',{acct:'real'});
 s=await call('/api/state');const realWatch=JSON.stringify(s.settings.watch);console.log('Real before:',JSON.stringify({strategy:s.settings.strategy,rebound:s.settings.rebound,n:s.settings.watch.length,auto:s.settings.autoTrade}));
 const cmp=await call('/api/compare-demo');console.log('compare:',JSON.stringify(cmp).slice(0,700));
 ok(cmp.ok&&cmp.diffs.length>0,'Real sees differences from Demo');
 const r=await call("/api/copy-demo-settings",{});ok(r.ok,'copy worked '+(r.error||''));
 s=await call('/api/state');const c2=await call('/api/compare-demo');
 console.log('Real after:',JSON.stringify({strategy:s.settings.strategy,rebound:s.settings.rebound,watch:s.settings.watch,po:s.settings.po&&{lock:s.settings.po.lock,margin:s.settings.po.margin},auto:s.settings.autoTrade}));
 ok(c2.diffs.filter(d=>d.key!=='autoTrade'&&d.key!=='watch').length===0,'after copying, only auto-trading and the market list differ: '+JSON.stringify(c2.diffs.map(d=>d.key)));
 ok(JSON.stringify(s.settings.watch)===realWatch&&realWatch!==JSON.stringify(['XAU_USD','EUR_USD','GBP_USD','USD_JPY']),'Real keeps its own market list ('+s.settings.watch.length+' markets)');
 ok(s.settings.autoTrade===false,'auto-trading on Real was left as it was (off)');
 await call('/api/account',{acct:'demo'});const d2=await call('/api/compare-demo');ok(!d2.ok,'on Demo the comparison says it is for Real only');
 console.log(`copy: ${pass} passed, ${fail} failed`);proc.kill();process.exit(fail?1:0)})().catch(e=>{console.log('FAIL error '+e.message);proc.kill();process.exit(1)});
