// Demo / Real switch: two accounts side by side behind one address
const {spawn}=require('child_process'),fs=require('fs'),path=require('path'),http=require('http');
let pass=0,fail=0;const check=(c,m,x)=>{if(c){pass++;console.log('PASS',m)}else{fail++;console.log('FAIL',m,x===undefined?'':x)}};
const PORT=8399,D='/tmp/eioh-accts',sleep=ms=>new Promise(r=>setTimeout(r,ms));
function req(method,p,body,cookie){return new Promise((res,rej)=>{const b=body?JSON.stringify(body):null;const r=http.request({host:'127.0.0.1',port:PORT,method,path:p,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{}),...(b?{'Content-Length':Buffer.byteLength(b)}:{})}},x=>{let d='';x.on('data',c=>d+=c);x.on('end',()=>{let j=null;try{j=JSON.parse(d)}catch(e){}res({status:x.statusCode,json:j,set:x.headers['set-cookie']||[]})})});r.on('error',rej);if(b)r.write(b);r.end()})}
let proc;const start=()=>{proc=spawn('node',[path.join(__dirname,'..','server.js')],{env:{...process.env,EIO_SINGLE:'',OANDA_MOCK:'1',MOCK_CLOSED:'1',MOCK_TICK_MS:'1000000000',APP_PASSWORD:'test',DATA_DIR:D,PORT:String(PORT)},stdio:['ignore','pipe','pipe']});let out='';proc.stdout.on('data',d=>out+=d);proc.stderr.on('data',d=>out+=d);proc.out=()=>out};
const up=async()=>{for(let i=0;i<120;i++){try{const r=await req('GET','/api/state');if(r.status===401||r.status===200)return true}catch(e){}await sleep(500)}return false};
const stop=()=>new Promise(r=>{if(!proc||proc.exitCode!=null)return r();proc.once('exit',r);proc.kill('SIGTERM')});
(async()=>{try{
 fs.rmSync(D,{recursive:true,force:true});fs.mkdirSync(D,{recursive:true});
 const sub={endpoint:'https://push.example.invalid/abc',keys:{p256dh:'x',auth:'y'}};
 fs.writeFileSync(path.join(D,'state.json'),JSON.stringify({settings:{risk:.7},secret:'s'.repeat(64),subs:[sub],groups:[{id:'old1',sym:'EUR_USD',dir:1,closed:true,closedAt:Date.now()-864e5,openedAt:Date.now()-2*864e5,pl:12,tradeIds:['1']}]}));
 start();check(await up(),'both accounts start behind one address',proc.out().slice(-400));
 check(!fs.existsSync(path.join(D,'state.json'))&&fs.existsSync(path.join(D,'demo','state.json')),'the existing data moved to Demo');
 const L=await req('POST','/api/login',{password:'test'});const login=(L.set.find(c=>c.startsWith('eio='))||'').split(';')[0];check(!!login,'log in once');
 let a=await req('GET','/api/accounts',null,login);check(a.json&&a.json.current==='demo'&&a.json.demo&&a.json.real,'starts on Demo, both accounts available',JSON.stringify(a.json));
 let s=await req('GET','/api/state',null,login);check(s.json&&s.json.settings.risk===.7&&s.json.history.some(h=>h.id==='old1'),'Demo has the existing settings and history',s.json&&s.json.settings.risk);
 const sw=await req('POST','/api/account',{acct:'real'},login);const ac=(sw.set.find(c=>c.startsWith('eioacct='))||'').split(';')[0];check(ac==='eioacct=real','switching to Real is remembered (cookie)',ac);
 const both=login+'; '+ac;
 s=await req('GET','/api/state',null,both);check(s.status===200,'the same login works on Real',s.status);
 check(s.json&&s.json.settings.risk!==.7&&!s.json.history.some(h=>h.id==='old1'),'Real has its own settings and no Demo history',s.json&&s.json.settings.risk);
 const set=await req('POST','/api/settings',{...s.json.settings,risk:.5},both);check(set.status===200,'change a setting on Real');
 s=await req('GET','/api/state',null,login+'; eioacct=demo');check(s.json&&s.json.settings.risk===.7,'Demo\'s setting is unchanged',s.json&&s.json.settings.risk);
 s=await req('GET','/api/state',null,both);check(s.json&&s.json.settings.risk===.5,'Real keeps its own setting');
 const sub2={endpoint:'https://push.example.invalid/new',keys:{p256dh:'x',auth:'y'}};
 await req('POST','/api/push/subscribe',{sub:sub2},both);await sleep(2500);
 await stop();
 const dS=JSON.parse(fs.readFileSync(path.join(D,'demo','state.json'))),rS=JSON.parse(fs.readFileSync(path.join(D,'real','state.json')));
 check([sub,sub2].every(x=>dS.subs.some(y=>y.endpoint===x.endpoint))&&[sub,sub2].every(x=>rS.subs.some(y=>y.endpoint===x.endpoint)),'phone alerts come from both accounts (old and new phones)',JSON.stringify([dS.subs.length,rS.subs.length]));
 check(rS.settings&&rS.settings.risk===.5&&dS.settings.risk===.7,'both accounts saved their own settings on shutdown');
 start();check(await up(),'restarts cleanly');s=await req('GET','/api/state',null,both);check(s.status===200&&s.json.settings.risk===.5,'after a restart: still logged in, still on Real',s.status);
 const bad=await req('POST','/api/account',{acct:'real'});check(bad.status===401,'switching needs a login');
}catch(e){check(false,'error: '+e.message)}finally{await stop();console.log(`accounts: ${pass} passed, ${fail} failed`);process.exit(fail?1:0)}})();
