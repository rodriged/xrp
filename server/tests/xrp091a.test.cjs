'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const net = require('node:net');
const fs = require('node:fs');
const {configure} = require('../preview.cjs');
const env = {NODE_ENV:'production',RENDER:'true',POS_MANAGER_PIN:'782651',XRP_KITCHEN_KEY:'a'.repeat(48),XRP_PREVIEW_PASSWORD:'b'.repeat(48)};
test('preview rejects unsafe settings and creates unique data roots',()=>{
  for (const bad of [{VENUE:'soreal'},{DATA_DIR:'/var/data'},{XRP_MODE:'local'},
      {XRP_KITCHEN_KEY:''},{XRP_PREVIEW_PASSWORD:env.XRP_KITCHEN_KEY}])
    assert.throws(()=>configure({...env,...bad}));
  const a={...env}, b={...env};
  configure(a); configure(b);
  assert.notEqual(a.DATA_DIR,b.DATA_DIR);
  for(const e of [a,b]) fs.rmdirSync(e.DATA_DIR);
});
test('preview protects staff, customer and API routes while allowing readiness',async()=>{
  const s=net.createServer().listen(0,'127.0.0.1');
  await once(s,'listening');
  const PORT=String(s.address().port);
  await new Promise(r=>s.close(r));
  const proc=spawn(process.execPath,['preview.cjs'],{cwd:__dirname+'/..',env:{...env,PORT}});
  const exit=once(proc,'exit');
  let logs='';
  proc.stderr.on('data',d=>logs+=d);
  const get=(path,options)=>fetch('http://127.0.0.1:'+PORT+path,{redirect:'manual',...options});
  try {
    let ready;
    for(let i=0;i<100 && proc.exitCode===null;i++){
      try {ready=await get('/readyz');break;} catch {await new Promise(r=>setTimeout(r,50));}
    }
    assert.equal(ready?.status,200,logs);
    assert.equal((await ready.json()).venue,'ideal');
    for(const path of ['/','/qr.html','/pos.html','/kitchen.html','/pos/menu'])
      assert.equal((await get(path)).status,401);
    const login=password=>get('/_preview',{method:'POST',body:new URLSearchParams({password})});
    assert.equal((await login('wrong')).status,401);
    const res=await login(env.XRP_PREVIEW_PASSWORD);
    assert.equal(res.status,303);
    const header=res.headers.get('set-cookie');
    assert.match(header,/Secure; HttpOnly/);
    const cookie=header.split(';')[0];
    assert.equal((await get('/kiosk.html',{headers:{cookie}})).status,200);
    const pos=await get('/pos/login',{method:'POST',headers:{cookie,'Content-Type':'application/json'},
      body:JSON.stringify({pin:env.POS_MANAGER_PIN})});
    assert.equal(pos.status,200);
    const token=(await pos.json()).token;
    assert.ok(token);
    assert.equal((await get('/pos/menu',{headers:{cookie,Authorization:'Bearer '+token}})).status,200);
  } finally {proc.kill();await exit;}
});
