const {spawn}=require('child_process');
const APP=''+require('path').join(__dirname,'..','server.js')+'';
let proc=null,cookie='';const PORT=8299,CTL=8199;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function at(zone,y,mo,d,h,mi){let t=Date.UTC(y,mo-1,d,h,mi);for(let k=0;k<3;k++){const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(t)).map(x=>[x.type,x.value]));t+=Date.UTC(y,mo-1,d,h,mi)-Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute)}return t}
async function start(dataDir,now,fresh){if(fresh){require('fs').rmSync(dataDir,{recursive:true,force:true});require('fs').rmSync('/tmp/eioh-broker.json',{force:true})}
 proc=spawn('node',['-r',require('path').join(__dirname,'harness.js'),APP],{env:{...process.env,EIO_SINGLE:'1',OANDA_MOCK:'1',MOCK_CLOSED:'1',MOCK_TICK_MS:'1000000000',APP_PASSWORD:'test',DATA_DIR:dataDir,PORT:String(PORT),FAKE_NOW:String(now),CTL_PORT:String(CTL)},stdio:['ignore','pipe','pipe']});
 proc.out='';proc.stdout.on('data',d=>proc.out+=d);proc.stderr.on('data',d=>proc.out+=d);
 for(let i=0;i<60;i++){await sleep(250);try{const r=await fetch(`http://localhost:${PORT}/api/login`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:'test'})});if(r.ok){cookie=r.headers.get('set-cookie').split(';')[0];break}}catch(e){}}
 await sleep(1500)}
async function relogin(){const r=await fetch(`http://localhost:${PORT}/api/login`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:'test'})});cookie=r.headers.get('set-cookie').split(';')[0]}
async function stop(){if(proc){proc.kill();await sleep(500);proc=null}}
async function api(p,body){const r=await fetch(`http://localhost:${PORT}${p}`,{method:body?'POST':'GET',headers:{'content-type':'application/json',cookie},body:body?JSON.stringify(body):undefined});const t=await r.text();try{return {status:r.status,...JSON.parse(t)}}catch(e){return {status:r.status,text:t}}}
async function ctl(o){const r=await fetch(`http://localhost:${CTL}/`,{method:'POST',body:JSON.stringify(o)});return r.json()}
const state=()=>api('/api/state');
async function tick(){return api('/api/refresh',{})}
let pass=0,fail=0;const results=[];
function check(c,msg,detail){(c?pass++:fail++);results.push([c?'PASS':'FAIL',msg,detail||'']);console.log(c?'PASS':'FAIL',msg,detail?'— '+detail:'')}
const note=(msg)=>{results.push(['NOTE',msg,'']);console.log('NOTE',msg)};
async function settings(over){const s=(await state()).settings;return api('/api/settings',{...s,...over})}
module.exports={relogin,start,stop,api,ctl,state,tick,check,note,at,sleep,settings,results:()=>results,counts:()=>({pass,fail}),out:()=>proc&&proc.out};
