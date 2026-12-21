'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const {limiter}=require('../http-security.cjs');

test('100D rate buckets expire and do not share counters',()=>{
 let time=0;
 const limit=limiter(()=>time);
 assert.equal(limit('guestA',1),0);
 assert.equal(limit('guestA',1),60);
 assert.equal(limit('guestB',1),0);
 time=60000;
 assert.equal(limit('guestA',1),0);
});

test('100D kitchen client sends staff header and processes a fragmented Ready event',async()=>{
 const source=fs.readFileSync(path.join(__dirname,'../../public/ideal-sync.js'),'utf8');
 class Storage extends Map{
   getItem(k){return this.get(k)??null;}
   setItem(k,v){this.set(k,String(v));}
   removeItem(k){this.delete(k);}
 }
 const key='soreal_kitchen_orders';
 const sessionStorage=new Storage(),localStorage=new Storage();
 sessionStorage.setItem('ideal_stage_staff','test-only-staff-key');
 let push;
 const body=new ReadableStream({start(controller){push=controller;}});
 const requests=[];
 const ctx={Storage,localStorage,sessionStorage,ReadableStream,TextDecoder,URLSearchParams,
   location:new URL('https://example.invalid/kitchen.html'),XRP_STAGE:'ideal',
   document:{addEventListener(){}},addEventListener(){},dispatchEvent(){},CustomEvent:class {},
   setTimeout(){},setInterval(){},clearTimeout(){},
   fetch:async(url,opts)=>{
     requests.push({url,opts});
     return url.endsWith('/events') ? {ok:true,body} :
       {ok:true,json:async()=>({rev:1,data:{[key]:[{id:'ord_test',status:'prep'}]}})};
   }};
 ctx.window=ctx;
 vm.runInNewContext(source,ctx);
 const tick=()=>new Promise(resolve=>setImmediate(resolve));
 await tick();
 const stream=requests.find(r=>r.url.endsWith('/events'));
 assert.equal(stream.opts.headers['x-sync-key'],'test-only-staff-key');
 assert.ok(requests.every(r=>!r.url.includes('test-only-staff-key')));
 const data=': ping\n\ndata: '+JSON.stringify({rev:2,keys:{[key]:[{id:'ord_test',status:'ready'}]}})+'\n\n';
 push.enqueue(Buffer.from(data.slice(0,24)));
 push.enqueue(Buffer.from(data.slice(24)));
 await tick();
 assert.equal(JSON.parse(localStorage.getItem(key))[0].status,'ready');
 push.close();
});
