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
const {prepare} = require('../cloud');
const {run}=require('../recovery.cjs');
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
  for(let i=0;i<100;i++){
   if(proc.exitCode!==null)throw Error(logs);
   try{if((await fetch(url+'/health')).ok){ready=true;break}}catch{}
   await new Promise(r=>setTimeout(r,50));
  }
  assert.ok(ready,logs);
  let token;
  await fn(async (route,body,expected=200,staff=false)=>{
   const res=await fetch(url+route,{headers:{'Content-Type':'application/json',...(staff?{'x-sync-key':'synthetic-venue-key'}:{}),...(token?{Authorization:'Bearer '+token}:{})},
    ...(body?{method:'POST',body:JSON.stringify(body)}:{})});
   assert.equal(res.status,expected,route);
   if(!res.headers.get('content-type')?.includes('application/json'))return res.text();
   const data=await res.json();if(data.token)token=data.token;return data;
  });
 } finally {proc.kill();await exited}
}
test('configuration and storage guards',t=>{
 const dir=temp(t),env=options('ideal',dir);
 for(const invalid of [{PORT:'0'},{DATA_DIR:'data'},{VENUE:'unknown'},{POS_MANAGER_PIN:'abc'},
  {SYNC_VENUES:'soreal:synthetic-venue-key'},{POS_DB_FILE:'/tmp/other.db'},{STRIPE_SECRET_KEY:'blocked'}])
  assert.throws(()=>prepare({...env,...invalid}));
 prepare(env);
 assert.throws(()=>prepare(options('soreal',dir)),/wrong venue disk/);
});
for (const venue of ['ideal','soreal']) test(venue+' staging and restart',async t=>{
 const dir=temp(t),env=options(venue,dir);let id;
 const parent=temp(t),snap=path.join(parent,'backup'),restore=path.join(parent,'restored');
 await start(env,async call=>{
  assert.equal((await call('/readyz')).venue,venue);
  assert.throws(()=>run('backup',venue,dir,snap),/busy/);
  for(const name of ['home','pos','kiosk','qr','driver','staff','kitchen']){
   const html=await call('/'+name+'.html');assert.match(html,/venue\.js/);
   for(const m of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi))new vm.Script(m[1]);
  }
  const ctx={addEventListener:()=>{},location:{search:'?venue=ideal',hostname:'ideal.test'},document:{write:()=>{}},URLSearchParams};
  ctx.window=ctx;vm.runInNewContext(await call('/venue.js'),ctx);assert.equal(ctx.VENUE_ID,venue);
  const sync='/sync/'+venue;
  const op={key:'soreal_kitchen_orders',upsert:[{id:'ord_test',payment:'demo-card',paid:true}]};
  await call(sync+'/ops',{ops:[op]},400);
  await call('/pos/login',{pin:env.POS_MANAGER_PIN});
  const m=(await call('/pos/menu')).items[0];
  id=(await call('/pos/tabs',{table:'3'},201)).tab.id;
  const tab='/pos/tabs/'+id;
  await call(tab+'/items',{menuId:m.id,qty:2,opts:Object.fromEntries((m.groups||[]).filter(g=>g.required).map(g=>[g.id,g.choices[0].id]))},201);
  await call(tab+'/send',{});
  assert.equal((await call(sync+'/state')).data.soreal_kitchen_orders.length,1);
  const due=(await call(tab)).totals.payable;
  const half={amount_cents:Math.floor(due/2),idem_key:'payment-first'};
  await call(tab+'/pay/cash',half,201);
  assert.equal((await call(tab+'/pay/cash',half)).payments.length,1);
  const done=await call(tab+'/pay/cash',{amount_cents:due-half.amount_cents,idem_key:'payment-last'},201);
  assert.equal(done.totals.payable,0);
  const board=async()=> (await call(sync+'/state',null,200,true)).data.soreal_kitchen_orders;
  assert.equal((await board()).length,1);
  assert.equal((await board())[0].paid,true);
  const direct='/pos/tabs/'+(await call('/pos/tabs',{table:'7'},201)).tab.id;
  const line={menuId:m.id,qty:1,opts:Object.fromEntries((m.groups||[]).filter(g=>g.required).map(g=>[g.id,g.choices[0].id]))};
  const inserted=await call(direct+'/items',line,201);
  const sale={amount_cents:inserted.totals.due,idem_key:'direct-payment'};
  const paid=await call(direct+'/pay/cash',sale,201);
  assert.ok(paid.items[0].sent_at);
  await call(direct+'/pay/cash',sale);
  const tickets=await board();
  assert.equal(tickets.length,2);
  const sent=tickets.find(row=>row.orderNum===paid.items[0].ticket);
  assert.equal(sent.table,'7');
  assert.equal(sent.paid,true);
  assert.equal(sent.status,'placed');
  assert.equal(sent.items.length,1);
  await call(sync+'/ops',{ops:[{key:op.key,upsert:[{...sent,status:'ready',paid:false}]}]},200,true);
  const ready=(await board()).find(row=>row.id===sent.id);
  assert.equal(ready.status,'ready');
  assert.equal(ready.paid,true);
  const counter={id:'ord_phone',orderNum:'T01',placedAt:Date.now(),payment:'pay-at-counter',paid:false,
   source:'qr',items:[{id:m.id,name:m.name.en,qty:1}]};
  const reply=await call(sync+'/ops',{ops:[{key:op.key,upsert:[counter]}]});
  assert.deepEqual(reply.rejected,[]);
  assert.ok(reply.keys[op.key].some(row=>row.id==='ord_phone' && row.status==='placed'));
  const mark=path.join(dir,'.xrp-venue');
  fs.renameSync(mark,mark+'.bak');await call('/readyz',null,503);fs.renameSync(mark+'.bak',mark);
 });
 const extra=path.join(dir,'unexpected.txt');
 fs.writeFileSync(extra,'example');
 assert.throws(()=>run('backup',venue,dir,snap),/Unexpected/);
 fs.unlinkSync(extra);
 const menu=path.join(dir,'menu.json');
 fs.symlinkSync(path.join(dir,'sync-store.json'),menu);
 assert.throws(()=>run('backup',venue,dir,snap),/regular/);
 fs.unlinkSync(menu);
 fs.writeFileSync(menu,'{');
 assert.throws(()=>run('backup',venue,dir,snap),/Invalid JSON/);
 fs.unlinkSync(menu);
 const savedFiles=run('backup',venue,dir,snap).files;
 assert.ok(savedFiles['sync-store.json']);
 assert.throws(()=>run('backup',venue,dir,snap),/new/);
 assert.throws(()=>run('verify',venue==='ideal'?'soreal':'ideal',snap),/wrong venue/);
 run('restore',venue,snap,restore);
 assert.throws(()=>run('restore',venue,snap,restore),/new/);
 assert.ok(JSON.parse(fs.readFileSync(path.join(restore,'sync-store.json')))[venue].data.soreal_kitchen_orders.some(x=>x.id==='ord_phone'));
 fs.appendFileSync(path.join(snap,'sync-store.json'),' ');
 assert.throws(()=>run('verify',venue,snap),/Checksum/);
 assert.throws(()=>run('restore',venue,snap,path.join(parent,'bad')),/Checksum/);
 assert.equal(fs.existsSync(path.join(parent,'bad')),false);
 await start({...env,DATA_DIR:restore},async call=>{
  await call('/pos/login',{pin:env.POS_MANAGER_PIN});
  const saved=await call('/pos/tabs/'+id);
  assert.equal(saved.tab.status,'paid');assert.equal(saved.payments.length,2);
 });
});
test('local ENV_FILE remains supported',async t=>{
 const dir=temp(t),file=path.join(dir,'local.env');
 fs.writeFileSync(file,'VENUE=soreal\nDATA_DIR='+dir+'\nSTATIC_DIR=../public\n');
 await start({PATH:process.env.PATH,ENV_FILE:file},async call=>{
  assert.ok((await call('/health')).ok);
  assert.doesNotMatch(await call('/venue.js'),/^window.XRP_STAGE=/);
  await call('/readyz',null,404);
 });
});
