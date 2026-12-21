'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const net=require('node:net');
const {policy}=require('../guest.cjs');
const env={NODE_ENV:'production',RENDER:'true',POS_MANAGER_PIN:'386527',XRP_KITCHEN_KEY:'a'.repeat(48),XRP_PREVIEW_PASSWORD:'b'.repeat(48)};
const video='/venues/ideal/match-hojicha-split.mp4';
const photo='/venues/ideal/3.jpg';
const key='soreal_kitchen_orders';
const sync='/sync/ideal/';
const cookie=r=>r.headers.get('set-cookie').split(';')[0];

async function start(t,mode) {
 const s=net.createServer().listen(0,'127.0.0.1');
 await once(s,'listening');
 const PORT=String(s.address().port);
 await new Promise(r=>s.close(r));
 const proc=spawn(process.execPath,['preview.cjs'],{cwd:__dirname+'/..',env:{...env,PORT,XRP_GUEST_ACCESS:mode}});
 const exit=once(proc,'exit');
 t.after(async()=>{proc.kill();await exit;});
 let logs='';
 proc.stderr.on('data',d=>logs+=d);
 const request=(path,headers={},body,options={})=>fetch('http://127.0.0.1:'+PORT+path,{
   redirect:'manual',headers:{...headers,...(body?{'Content-Type':'application/json'}:{})},
   ...(body?{method:'POST',body:JSON.stringify(body)}:{}),...options});
 for(let i=0;i<400 && proc.exitCode===null;i++) {
   try {if((await request('/readyz')).ok) return request;} catch {}
   await new Promise(r=>setTimeout(r,50));
 }
 throw Error('preview unavailable '+logs);
}
test('public access must be explicit',async t=>{
 assert.equal(policy(),'private');
 assert.throws(()=>policy('public'));
 const get=await start(t,'private');
 for(const path of [photo,video,'/kiosk.html','/menu']) assert.equal((await get(path)).status,401);
});
test('media mode serves only Ideal images and video with range support',async t=>{
 const get=await start(t,'media');
 assert.equal((await get(photo,{},null,{method:'HEAD'})).headers.get('content-type'),'image/jpeg');
 const part=await get(video,{Range:'bytes=0-15'});
 assert.equal(part.status,206);assert.equal((await part.arrayBuffer()).byteLength,16);
 for(const path of ['/','/kiosk.html','/venues/ideal.js','/venues/soreal.js','/menu','/pos.html'])
   assert.equal((await get(path)).status,401,path);
 assert.equal((await get(photo,{},{})).status,401);
});
test('demo guests are isolated across writes, snapshots, events and staff updates',async t=>{
 const get=await start(t,'demo');
 assert.equal((await get('/')).headers.get('location'),'/kiosk.html');
 const a={cookie:cookie(await get('/kiosk.html?table=1'))},b={cookie:cookie(await get('/kiosk.html'))};
 assert.notEqual(a.cookie,b.cookie);
 assert.match(await (await get('/venue.js',a)).text(),/window.XRP_GUEST_STORE=/);
 for(const path of ['/pos.html','/staff.html','/kitchen.html','/driver.html','/qr.html','/health','/venues/soreal.js','/pos/menu'])
   assert.equal((await get(path,a)).status,401,path);
 for(const path of ['/pos/login','/menu/items','/kitchen/orders/ord_a/collect','/create-payment-intent'])
   assert.equal((await get(path,a,{})).status,401,path);
 assert.equal((await get(sync+'state')).status,401);
 assert.equal((await get(sync+'state',{...a,'x-sync-key':env.XRP_KITCHEN_KEY})).status,403);
 const menu=await (await get('/menu',a)).json();
 const order={id:'ord_a',orderNum:'#1701',payment:'pay-at-counter',paid:false,placedAt:Date.now(),
  customerName:'Test person',phone:'test',items:[{menuId:menu.items[0].id,qty:1}]};
 const send=(who,o)=>get(sync+'ops',who,{ops:[{key,upsert:[o]}]});
 assert.equal((await send(a,{...order,paid:true})).status,400);
 const wait='soreal_waitlist';
 const join=async (who,status)=> (await (await get(sync+'ops',who,{ops:[{key:wait,upsert:[
   {id:'wl_test',name:'Test',phone:'test',status,joinedAt:Date.now()}]}]})).json()).keys[wait];
 assert.equal((await join(a,'waiting'))[0].position,1);
 assert.deepEqual(await join(b,'cancelled'),[]);
 assert.equal((await (await get(sync+'state',a)).json()).data[wait][0].status,'waiting');
 assert.equal((await join(a,'cancelled'))[0].status,'cancelled');
 const ctrl=new AbortController();
 t.after(()=>ctrl.abort());
 const stream=await get(sync+'events',b,null,{signal:ctrl.signal});
 const reader=stream.body.getReader();
 const reply=await (await send(a,order)).json();
 assert.equal(reply.keys[key][0].id,order.id);
 let data='';
 while(!data.includes('data: ')) data+=new TextDecoder().decode((await reader.read()).value);
 ctrl.abort();
 assert.doesNotMatch(data,/ord_a/);
 assert.deepEqual((await (await send(b,order)).json()).keys[key],[]);
 const state=async who=>(await (await get(sync+'state',who)).json()).data[key];
 assert.deepEqual(await state(b),[]);
 const auth=await get('/_preview',{},null,{method:'POST',body:new URLSearchParams({password:env.XRP_PREVIEW_PASSWORD})});
 const staff={cookie:cookie(auth),'x-sync-key':env.XRP_KITCHEN_KEY};
 const first=(await state(staff))[0];
 assert.equal(first.phone,'');assert.equal(first.customerName,'Demo');
 await send(staff,{...first,status:'ready'});
 assert.equal((await state(a))[0].status,'ready');
 const path=sync+'state?orders=1';
 const status=await (await get(path,a)).json();
 assert.deepEqual(Object.keys(status.data),[key]);
 assert.equal(status.data[key][0].status,'ready');
 assert.deepEqual((await (await get(path,b)).json()).data[key],[]);
 assert.equal((await get(path+'&since='+status.rev,a)).status,204);
 const login=await get('/pos/login',staff,{pin:env.POS_MANAGER_PIN});
 const manager={...staff,Authorization:'Bearer '+(await login.json()).token};
 const collection=await get('/kitchen/orders/ord_a/collect',manager,{method:'cash'});
 assert.equal(collection.status,200);
 const sale=(await collection.json()).sale;
 assert.equal((await state(a))[0].paid,true);
 const tab=await (await get('/pos/tabs/'+sale.tabId,manager)).json();
 const pay=tab.payments.find(p=>p.channel==='kitchen');
 const refund=await get('/pos/payments/'+pay.id+'/refund',manager,{
   idem_key:'test-refund-phone',expected_refunded:0,amount_cents:pay.amount_cents+pay.tip_cents,reason:'return'});
 assert.equal(refund.status,200);
 await send(staff,{...first,status:'ready',refundState:'partial',paid:false});
 const phone=(await state(a))[0];
 assert.equal(phone.refundState,'full');
 assert.equal(phone.paid,true);
 assert.equal(phone.collected,undefined);
 assert.equal((await state(staff))[0].refundState,'full');

 assert.deepEqual(await state(b),[]);
});

test('100D preview headers protect login, menu, staff and readiness responses',async t=>{
 const get=await start(t,'demo');
 const crypto=require('node:crypto');
 for(const path of ['/readyz','/pos.html','/kiosk.html','/menu']) {
   const r=await get(path);
   assert.equal(r.headers.has('x-powered-by'),false);
   assert.equal(r.headers.get('referrer-policy'),path==='/pos.html' ? 'strict-origin' : 'no-referrer');
   assert.equal(r.headers.get('x-content-type-options'),'nosniff');
   const csp=r.headers.get('content-security-policy');
   assert.match(csp,/frame-ancestors 'none'/);
   assert.doesNotMatch(csp,/script-src [^;]*unsafe-inline/);
   if(path==='/kiosk.html') {
     const html=await r.text();
     for(const match of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi))
       if(match[1].trim()) assert.ok(csp.includes(crypto.createHash('sha256').update(match[1]).digest('base64')));
   }
 }
});

test('100D denies cross-origin writes and returns bounded parser errors',async t=>{
 const get=await start(t,'demo');
 const guest={cookie:cookie(await get('/kiosk.html'))};
 const route=sync+'ops';
 assert.equal((await get(route,{...guest,Origin:'https://other.invalid'},{ops:[]})).status,403);
 assert.equal((await get('/_preview',{'Sec-Fetch-Site':'same-site'},null,
   {method:'POST',body:new URLSearchParams({password:env.XRP_PREVIEW_PASSWORD})})).status,403);
 const send=(data,type='application/json')=>get(route,{...guest,'Content-Type':type},null,{method:'POST',body:data});
 assert.equal((await send('{}','text/plain')).status,415);
 assert.equal((await send(JSON.stringify({note:'x'.repeat(103000)}))).status,413);
 const bad=await send('{"note":"sensitive-test-value"');
 assert.equal(bad.status,400);
 assert.deepEqual(await bad.json(),{error:'invalid_body'});
 assert.equal((await send(JSON.stringify({nested:{constructor:'ignored'}}))).status,400);
 assert.equal((await get('/readyz')).status,200);
});

test('100D staff stream requires a header, and login limits leave status reads available',async t=>{
 const get=await start(t,'demo');
 const guest={cookie:cookie(await get('/kiosk.html'))};
 const login=()=>get('/_preview',{},null,{method:'POST',body:new URLSearchParams({password:env.XRP_PREVIEW_PASSWORD})});
 const auth=await login();
 const staff={cookie:cookie(auth),'x-sync-key':env.XRP_KITCHEN_KEY};
 assert.equal((await get(sync+'events?key=unused',staff)).status,400);
 const controller=new AbortController();
 const stream=await get(sync+'events',staff,null,{signal:controller.signal});
 assert.equal(stream.status,200);
 assert.match(stream.headers.get('content-type'),/text\/event-stream/);
 controller.abort();
 for(let i=1;i<30;i++)assert.equal((await login()).status,303);
 const limited=await login();
 assert.equal(limited.status,429);
 assert.ok(Number(limited.headers.get('retry-after'))>0);
 assert.equal((await get(sync+'state?orders=1',guest)).status,200);
 assert.equal((await get('/readyz')).status,200);
});

test('preview login keeps the HTTPS origin through a wrong password and retry',async t=>{
 const get=await start(t,'demo');
 const page=await get('/pos.html');
 const origin='https://'+new URL(page.url).host;
 const submit=(Origin,password)=>get('/_preview',{Origin,'Sec-Fetch-Site':'same-origin'},null,
   {method:'POST',body:new URLSearchParams({password,next:'/pos.html'})});
 for(const value of ['null','https://other.invalid']){
   const denied=await submit(value,env.XRP_PREVIEW_PASSWORD);
   assert.equal(denied.status,403);
   assert.equal((await denied.json()).error,'origin_denied');
 }
 const retry=await submit(origin,'wrong');
 assert.equal(retry.status,401);
 assert.equal(retry.headers.get('referrer-policy'),'strict-origin');
 const ok=await submit(origin,env.XRP_PREVIEW_PASSWORD);
 assert.equal(ok.status,303);
 assert.equal(ok.headers.get('location'),'/pos.html');
 assert.equal((await get('/pos.html',{cookie:cookie(ok)})).status,200);
});
