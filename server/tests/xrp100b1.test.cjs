'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const net = require('node:net');
const {once} = require('node:events');
const root=path.resolve(__dirname,'..');
const options = (venue,dir) => ({PATH:process.env.PATH,VENUE:venue,PORT:'3010',XRP_MODE:'staging',
 DATA_DIR:dir,POS_MANAGER_PIN:'836472',SYNC_VENUES:venue+':synthetic-venue-key'});
function temp(t) {
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xrp090-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 return dir;
}
async function start(env,fn) {
 const server=net.createServer().listen(0,'127.0.0.1');
 await once(server,'listening');
 const port=server.address().port;
 await new Promise(resolve=>server.close(resolve));
 const proc=spawn(process.execPath,['server.js'],{cwd:root,env:{...env,PORT:String(port)}});
 const exited=once(proc,'exit');let logs='';
 proc.stderr.on('data',d=>logs+=d);proc.stdout.resume();
 const url='http://127.0.0.1:'+port;
 try {
  let ready=false;
  for(let i=0;i<400;i++){
   if(proc.exitCode!==null)throw Error(logs);
   try{if((await fetch(url+'/health')).ok){ready=true;break}}catch{}
   await new Promise(r=>setTimeout(r,50));
  }
  assert.ok(ready,logs);
  await fn(async (route,body,token,status=200,key)=>{
    const headers={'Content-Type':'application/json'};
    if(token) headers.Authorization='Bearer '+token;
    if(key) headers['x-sync-key']=key;
    const result=await fetch(url+route,{headers,...(body?{method:'POST',body:JSON.stringify(body)}:{})});
    const data=await result.json();
    assert.equal(result.status,status,route+' '+(data.error||''));
    return data;
  });
 } finally {proc.kill();await exited}
}

for(const venue of ['ideal','soreal']) test(venue+' kitchen authorization, settlement and audit',async t=>{
 const dir=temp(t),env=options(venue,dir);
 await start(env,async call=>{
   const login=async(pin,screen='kitchen')=>(await call('/pos/login',{pin,screen})).token;
   const manager=await login(env.POS_MANAGER_PIN,'pos');
   const access={};
   for (const [role,pin] of [['cashier','852174'],['kitchen','592816'],['waiter','271648']]) {
     await call('/pos/users',{role,name:role,pin},manager,201);
     access[role]=await login(pin);
   }
   const m=(await call('/pos/menu',null,manager)).items[0];
   const opts=Object.fromEntries((m.groups||[]).filter(g=>g.required).map(g=>[g.id,g.choices[0].id]));
   const counter={id:'ord_phone',orderNum:'T01',placedAt:Date.now(),payment:'pay-at-counter',
     paid:false,source:'qr',items:[{id:m.id,qty:1,opts}]};
   const key='soreal_kitchen_orders',sync='/sync/'+venue+'/ops';
   const ops=[{key,upsert:[counter]}];
   await call(sync,{ops});
   const collect='/kitchen/orders/ord_phone/collect',undo=collect.replace('/collect','/uncollect');
   const cash={method:'cash'},staff='synthetic-venue-key';
   await call(collect,cash,null,401,staff);
   for (const token of [access.waiter,access.kitchen]) await call(collect,cash,token,403);
   const cashier=access.cashier;
   await call('/pos/tabs',null,cashier,403);
   const first=await call(collect,cash,cashier);
   assert.equal(first.order.paid,true);
   assert.equal(first.sale.already,false);
   assert.equal((await call(collect,cash,cashier)).sale.already,true);
   const stale=await call(sync,{ops},null,200,staff);
   assert.equal(stale.keys[key][0].paid,true);
   await call(undo,{},cashier,403);
   const mgr=await login(env.POS_MANAGER_PIN);
   await call('/pos/users',null,mgr,403);
   assert.equal((await call(undo,{},mgr)).order.paid,false);
   await call(undo,{},mgr,409);
   assert.equal((await call(collect,{method:'card'},mgr)).sale.method,'card');
   await call('/pos/logout',{},mgr);
   await call(undo,{},mgr,401);
   const db=new (require('node:sqlite').DatabaseSync)(path.join(dir,'pos.db'),{readOnly:true});
   try {
     assert.deepEqual(db.prepare("SELECT user_id,action FROM audit WHERE action IN ('kitchen_collect','kitchen_uncollect') ORDER BY rowid").all().map(r=>[r.user_id,r.action]),
      [[2,'kitchen_collect'],[1,'kitchen_uncollect'],[1,'kitchen_collect']]);
   } finally {db.close();}
 });
});

test('kitchen client never changes a ticket on network, login or malformed replies',async()=>{
 const html=fs.readFileSync(path.join(root,'../public/kitchen.html'),'utf8');
 const source=html.slice(html.indexOf('const payBusy ='),html.indexOf('function loadServiceCalls'));
 let logout=0, changes=0;
 const ctx={currentLang:'en',khEl:()=>({}),khSignOut:()=>logout++,showToast:()=>{},loadOrders:()=>[],
  saveOrders:()=>changes++,render:()=>{},t:()=>()=>'',orders:[]};
 vm.runInNewContext(source+"\npaymentSession={url:'',token:'test'};",ctx);
 const ticket={id:'ord_1',paid:false};
 for (const status of [0,401,404,503,200]) {
   ctx.fetch=async()=>{if(!status) throw Error('offline');return {ok:status===200,status,json:async()=>({})};};
   await ctx.collectAtCounter(ticket,'cash',{});
   await ctx.undoCollect({...ticket,paid:true},{});
 }
 assert.equal(changes,0);assert.equal(ticket.paid,false);assert.equal(logout,2);
});
