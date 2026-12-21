'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../../public/ideal-sync.js'),'utf8');
const key='soreal_kitchen_orders';
const row=status=>({id:'ord_a',status});
const state=(rev,status)=>({rev,data:{[key]:[row(status)]}});
const response=state=>({ok:true,status:200,json:async()=>state});
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function browser(){
  class Storage extends Map {
    getItem(k){return this.get(k)??null;}
    setItem(k,v){this.set(k,String(v));}
    removeItem(k){this.delete(k);}
  }
  const store=new Storage(),listeners={},intervals={},requests=[],changes=[];
  let stream;
  class EventSource{constructor(){stream=this;this.readyState=1;}}
  function on(name,fn){listeners[name]=fn;}
  const ctx={document:{addEventListener:on},addEventListener:on,dispatchEvent:e=>changes.push(e.type),
    navigator:{onLine:true},location:new URL('https://example.invalid/kiosk.html'),
    XRP_STAGE:'ideal',XRP_GUEST_STORE:'test',Storage,localStorage:store,EventSource,AbortController,
    URLSearchParams,CustomEvent:class {constructor(type){this.type=type;}},
    setTimeout,clearTimeout,setInterval:(fn,ms)=>{intervals[ms]=fn;},
    fetch:async url=>{requests.push(url);return response(state(1,'prep'));}};
  ctx.window=ctx;
  vm.runInNewContext(source,ctx);
  await tick();
  store.setItem('soreal_active_order',JSON.stringify({id:'ord_a'}));
  return {ctx,store,requests,changes,stream,check:intervals[2000],listeners,
    status:()=>JSON.parse(store.getItem(key))[0].status};
}
test('Ready arrives by live event and stale HTTP cannot roll it back',async()=>{
  const b=await browser();
  let complete;
  b.ctx.fetch=()=>new Promise(r=>{complete=r;});
  const pending=b.check();
  b.changes.length=0;
  b.stream.onmessage({data:JSON.stringify({rev:3,keys:{[key]:[row('ready')]}})});
  assert.equal(b.status(),'ready');
  assert.ok(b.changes.includes('idealsync:update'));
  complete(response(state(2,'prep')));
  await pending;
  assert.equal(b.status(),'ready');
});
test('stalled live stream recovers, hidden and completed orders stop fast polling',async()=>{
  const b=await browser();
  let calls=0;
  b.ctx.fetch=async url=>{calls++;assert.match(url,/state\?orders=1/);return response(state(2,'ready'));};
  b.ctx.document.hidden=true;await b.check();assert.equal(calls,0);
  b.ctx.document.hidden=false;await b.listeners.visibilitychange();
  assert.equal(b.status(),'ready');
  assert.equal(calls,1);
  b.stream.onmessage({data:JSON.stringify({rev:3,keys:{[key]:[row('done')]}})});
  await b.check();assert.equal(calls,1);
  b.store.removeItem('soreal_active_order');await b.check();assert.equal(calls,1);
});
