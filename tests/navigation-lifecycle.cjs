const {readFileSync}=require('node:fs');
const vm=require('node:vm'), assert=require('node:assert/strict');
const script=readFileSync('index.html','utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
const elements=new Map(), storage=new Map(), events=new Map(), documentEvents=new Map(), watches=new Map(), cleared=[], timers=new Map(), lockRequests=[];
let now=10000, watchId=0, timerId=0, releases=0;
const el=id=>{if(!elements.has(id))elements.set(id,{textContent:'',innerText:'',value:'',checked:false,disabled:false,style:{}});return elements.get(id)};
const document={getElementById:el,hidden:false,addEventListener:(n,f)=>documentEvents.set(n,f)};
const window={addEventListener:(n,f)=>events.set(n,f),removeEventListener:(n,f)=>{if(events.get(n)===f)events.delete(n)}};
const navigator={
 geolocation:{watchPosition(ok,err){const id=watchId++;watches.set(id,{ok,err});return id},clearWatch(id){cleared.push(id);watches.delete(id)}},
 wakeLock:{request:()=>new Promise(resolve=>lockRequests.push(()=>resolve({release:()=>{releases++;return Promise.resolve()}})))}
};
const ctx=vm.createContext({document,window,navigator,Date:class extends Date{static now(){return now}},localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},setInterval:f=>{const id=++timerId;timers.set(id,f);return id},clearInterval:id=>timers.delete(id)});
vm.runInContext(script,ctx);
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const gps=(watch,lat=1,lon=2,speed=0,heading=null)=>watch.ok({coords:{latitude:lat,longitude:lon,speed,heading}});
(async()=>{
  assert.equal(watches.size,0);assert.equal(events.has('deviceorientation'),false);
  for(const value of ['', '1,', '1,NaN','1,2junk','91,2','1,-181','1,2,3','Infinity,0']) assert.equal(vm.runInContext('parseDest('+JSON.stringify(value)+')',ctx),null,value);
  assert.equal(vm.runInContext('parseDest("-90, 180").lon',ctx),180);
  assert.ok(Number.isFinite(vm.runInContext('calcD(0,0,0,180)',ctx)));
  el('userInput').value='1.02, 2.03';
  await el('start-btn').onclick();assert.equal(watches.size,1);assert.equal(watchId,1);assert.equal(timers.size,1);
  const first=watches.get(0);gps(first);
  assert.match(el('status').textContent,/Heading unavailable/);
  now+=150;events.get('deviceorientation')({webkitCompassHeading:359,alpha:90});
  now+=150;events.get('deviceorientation')({webkitCompassHeading:1,alpha:90});
  assert.ok(vm.runInContext('compassHeading>350 || compassHeading<10',ctx),'smooth circular heading');
  now+=150;events.get('deviceorientation')({webkitCompassHeading:0,alpha:90});
  assert.ok(vm.runInContext('compassHeading>350 || compassHeading<10',ctx),'zero is a valid heading');
  const before=vm.runInContext('compassHeading',ctx);
  events.get('deviceorientation')({alpha:null});assert.equal(vm.runInContext('compassHeading',ctx),before);
  gps(first,1,2,3,90);assert.match(el('status').textContent,/Heading: 90°/);
  now+=4001;[...timers.values()][0]();assert.match(el('status').textContent,/fresh GPS/);assert.equal(el('stale-warning').style.display,'block');
  // Stop while wake-lock request is pending. Watch 0 must be cancelled and late lock released.
  await el('start-btn').onclick();assert.deepEqual(cleared,[0]);assert.equal(watches.size,0);assert.equal(timers.size,0);assert.equal(events.has('deviceorientation'),false);
  lockRequests.shift()();await flush();assert.equal(releases,1);gps(first,5,6);assert.match(el('status').textContent,/stopped/);
  // Restart then background; no automatic restart or stale callbacks.
  await el('start-btn').onclick();assert.equal(watches.size,1);lockRequests.shift()();await flush();assert.equal(releases,1);
  document.hidden=true;documentEvents.get('visibilitychange')();await flush();
  assert.equal(watches.size,0);assert.equal(timers.size,0);assert.equal(releases,2);assert.match(el('status').textContent,/background/);
  document.hidden=false;
  // User can cancel a pending compass permission request without starting another watch.
  let permissionResolve;window.DeviceOrientationEvent={requestPermission:()=>new Promise(r=>permissionResolve=r)};
  const pending=el('start-btn').onclick();await el('start-btn').onclick();permissionResolve('granted');await pending;assert.equal(watches.size,0);
  delete window.DeviceOrientationEvent;
  await el('start-btn').onclick();const watch=watches.get(2);watch.err({code:1,message:'Denied'});
  assert.equal(watches.size,0);lockRequests.shift()();await flush();assert.equal(releases,3);
  assert.match(el('status').textContent,/permission denied/);
  console.log('PASS: actual navigation controls: one watch, stop/background cleanup, late wake-lock release, permission cancellation, stale GPS, valid compass/coordinates.');
})().catch(e=>{console.error(e);process.exitCode=1});
