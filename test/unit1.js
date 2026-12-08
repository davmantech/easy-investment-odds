// Unit tests: market hours, DST, next open, leverage, Profit-only settings, modes
const APP=require('path').join(__dirname,'..','public')+'/';
const EIOCore=require(APP+'core.js');
let pass=0,fail=0;const ok=(c,msg)=>{if(c)pass++;else{fail++;console.log('FAIL',msg)}};
let NOW=Date.now();const st={groups:[],account:null},set={...EIOCore.DEFAULT_SETTINGS};
const C=EIOCore({S:()=>set,st,now:()=>NOW});
// helper: wall time in a zone -> UTC ms (search)
function at(zone,y,mo,d,h,mi){let t=Date.UTC(y,mo-1,d,h,mi);for(let k=0;k<3;k++){const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(t)).map(x=>[x.type,x.value]));const got=Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute);t+=Date.UTC(y,mo-1,d,h,mi)-got}return t}
const open=(sym,t)=>C.symOpen(sym,new Date(t));
// FX: NY time. Week of Tue 8 Dec 2026 (EST), and Tue 7 Jul 2026 (EDT)
for(const [y,mo,d] of [[2026,12,8],[2026,7,7]]){
 ok(open('EUR_USD',at('America/New_York',y,mo,d,16,58)),`fx open 16:58 ${mo}`);
 ok(!open('EUR_USD',at('America/New_York',y,mo,d,16,59)),`fx closed 16:59 ${mo}`);
 ok(!open('EUR_USD',at('America/New_York',y,mo,d,17,4)),`fx closed 17:04 ${mo}`);
 ok(open('EUR_USD',at('America/New_York',y,mo,d,17,5)),`fx open 17:05 ${mo}`);
 ok(!open('XAU_USD',at('America/New_York',y,mo,d,17,30)),`gold closed 17:30 ${mo}`);
 ok(open('XAU_USD',at('America/New_York',y,mo,d,18,0)),`gold open 18:00 ${mo}`);
 ok(open('WTICO_USD',at('America/New_York',y,mo,d,16,59)),`wti open 16:59 ${mo}`);
}
// weekend: Fri close / Sat / Sun open
ok(!open('EUR_USD',at('America/New_York',2026,12,11,17,0)),'fx closed Fri 17:00');
ok(open('EUR_USD',at('America/New_York',2026,12,11,16,58)),'fx open Fri 16:58');
ok(!open('EUR_USD',at('America/New_York',2026,12,12,12,0)),'fx closed Sat');
ok(!open('EUR_USD',at('America/New_York',2026,12,13,17,4)),'fx closed Sun 17:04');
ok(open('EUR_USD',at('America/New_York',2026,12,13,17,5)),'fx open Sun 17:05');
ok(!open('XAU_USD',at('America/New_York',2026,12,13,17,30)),'gold closed Sun 17:30');
ok(open('XAU_USD',at('America/New_York',2026,12,13,18,0)),'gold open Sun 18:00');
// Brent (London): ICE 01:00-23:00 London, Sun 23:00 open
ok(open('BCO_USD',at('Europe/London',2026,12,8,12,0)),'brent open Tue noon');
ok(!open('BCO_USD',at('Europe/London',2026,12,8,23,30)),'brent closed Tue 23:30');
ok(!open('BCO_USD',at('Europe/London',2026,12,9,0,30)),'brent closed Wed 00:30');
ok(open('BCO_USD',at('Europe/London',2026,12,9,1,5)),'brent open Wed 01:05');
ok(!open('BCO_USD',at('Europe/London',2026,12,12,12,0)),'brent closed Sat');
// next open
NOW=at('America/New_York',2026,12,12,12,0);
const no=C.nextOpen(NOW,'EUR_USD');ok(no===at('America/New_York',2026,12,13,17,5),'next fx open = Sun 17:05 NY, got '+new Date(no).toISOString());
const ng=C.nextOpen(NOW,'XAU_USD');ok(ng===at('America/New_York',2026,12,13,18,0),'next gold open = Sun 18:00 NY');
// Where does the 8:30am Adelaide daily break fall through the year?
const brk=[];for(const [y,mo,d] of [[2026,1,13],[2026,3,17],[2026,4,14],[2026,7,14],[2026,10,13],[2026,11,10],[2026,12,8]]){const t=at('America/New_York',y,mo,d,16,59);brk.push(`${y}-${mo}-${d}: FX break starts ${new Date(t).toLocaleTimeString('en-AU',{timeZone:'Australia/Adelaide',hour:'numeric',minute:'2-digit'})} Adelaide`)}
console.log(brk.join('\n'));
// leverage
ok(C.leverage('EUR_USD')===30&&C.leverage('XAU_USD')===20&&C.leverage('WTICO_USD')===10&&C.leverage('BCO_USD')===10&&C.leverage('XAG_USD')===10,'leverage table');
// Profit-only settings
const P=EIOCore.poOf({po:{lock:60}});ok(P.lock===50&&P.trail===25,'lock clamps to 50, trail half');
ok(EIOCore.poOf({po:{lock:0.2}}).lock===1,'lock clamps to 1');ok(EIOCore.poOf({}).lock===10&&EIOCore.poOf({}).trail===5,'default 10/5');
ok(EIOCore.poTimes(EIOCore.poOf({}),'8:25 am')==='midnight and just before the New York close (8:25 am now)','close times label');
ok(EIOCore.poOf({po:{closeTimes:['00:00','08:25']}}).closeTimes.includes('rollover'),'old fixed 8:25 setting is replaced by the rollover time');
// morning close = 5 minutes before the New York 5 pm rollover, in every season
for(const [d,exp] of [['2026-12-10','8:25 am'],['2027-03-20','7:25 am'],['2027-07-14','6:25 am'],['2026-10-15','7:25 am']]){const t=Date.parse(d+'T02:00:00Z');const c=EIOCore.poCutsOn('Australia/Adelaide',t,EIOCore.poOf({})).find(x=>x.kind==='morning');
 ok(c&&new Date(c.t).toLocaleTimeString('en-AU',{timeZone:'Australia/Adelaide',hour:'numeric',minute:'2-digit'})===exp,`morning close on ${d} is ${exp}`);}
// modes
for(const k of ['low','medium','high']){const s={...EIOCore.DEFAULT_SETTINGS};for(const f of EIOCore.MODE_KEYS)s[f]=EIOCore.MODES[k][f];ok(EIOCore.modeOf(s)===k,'modeOf '+k)}
ok(EIOCore.modeOf({...EIOCore.DEFAULT_SETTINGS,strategy:'profit'})==='profit','modeOf profit');
ok(EIOCore.modeOf(EIOCore.DEFAULT_SETTINGS)==='medium','default settings = medium mode');
// sessions (Adelaide summer): 1am Adelaide -> NY session
NOW=at('Australia/Adelaide',2026,12,9,1,0);ok(C.sessionOf(NOW)==='New York','1am Adelaide = New York');
NOW=at('Australia/Adelaide',2026,12,9,20,0);ok(C.sessionOf(NOW)==='London','8pm Adelaide = London');
NOW=at('Australia/Adelaide',2026,12,9,12,0);ok(C.sessionOf(NOW)==='Asia / overnight','noon Adelaide = Asia');
console.log(`unit1: ${pass} passed, ${fail} failed`);
