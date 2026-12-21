'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const express=require('express');
const {mountPos}=require('../pos');
const {sessionsForShift,profiles}=require('../access.cjs');

test('idle timeout, shift limit and revocation use a controlled clock',()=>{
  let time=0;
  const auth=sessionsForShift(()=>time*60000);
  const user={id:1,name:'Test',role:'manager'};
  auth.issue('idle',user);
  time=30; assert.equal(auth.touch('idle'),null);
  auth.issue('poll',user);
  for(time=40;time<750;time+=10) assert.ok(auth.touch('poll'));
  assert.equal(auth.touch('poll'),null);
  auth.issue('a',user); auth.issue('b',user); auth.revoke(1);
  assert.equal(auth.sessions.size,0);
});

async function fixture(t,dbFile=':memory:') {
  const app=express(); app.use(express.json());
  const pos=mountPos(app,{managerPin:'482951',ownerId:'1',dbFile,employees:{enabled:true},delivery:{enabled:true}});
  const server=app.listen(0,'127.0.0.1'); await once(server,'listening');
  let closed=false;
  function close(){ if(!closed){closed=true;server.close();pos.db.close();} }
  t.after(close);
  const base='http://127.0.0.1:'+server.address().port+'/pos';
  async function api(token,path,body,status=200,method=body?'POST':'GET') {
    const r=await fetch(base+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
    const data=await r.json();
    assert.equal(r.status,status,method+' '+path+' '+(data.error||''));
    return data;
  }
  const login=async pin=>(await api('','/login',{pin})).token;
  const owner=await login('482951');
  async function add(role,pin) {
    const r=await api(owner,'/users',{name:role,pin,role},201);
    return r.users.at(-1).id;
  }
  return {api,login,owner,add,close,db:pos.db};
}

test('waiter takes orders and kitchen cannot operate tills',async t=>{
  const {api,login,owner,add}=await fixture(t);
  await add('waiter','321481');await add('kitchen','987643');
  const w=await login('321481'), k=await login('987643');
  assert.equal((await api(w,'/me')).user.role,'waiter');
  assert.equal((await api(k,'/me')).user.role,'kitchen');
  const id=(await api(w,'/tabs',{table:'3'},201)).tab.id;
  await api(w,'/tabs/'+id);
  await api(w,'/tabs/'+id+'/pay/cash',{},403);
  await api(w,'/tabs/'+id+'/items',{force:true},403);
  await api(k,'/tabs',undefined,403);
  await api(k,'/my/status');
  for(const token of [w,k]) {
    await api(token,'/users',undefined,403);
    await api(token,'/reports/summary',undefined,403);
    await api(token,'/logout',{});
    await api(token,'/me',undefined,401);
  }
  const team=(await api(owner,'/emp/team')).team;
  assert.ok(team.some(u=>u.role==='kitchen'));
  await api(owner,'/users',{name:'Unknown',role:'owner',pin:'555555'},400);
});

test('owner protects management accounts and validates configured identity',async t=>{
  const {api,login,owner,add,db}=await fixture(t);
  assert.equal((await api(owner,'/me')).user.owner,true);
  await add('manager','723184');
  const other=await login('723184');
  await api(other,'/users/1',{pin:'466128'},403,'PATCH');
  await api(other,'/users',{role:'manager',name:'Test',pin:'466128'},403);
  await api(owner,'/users/1',{active:false},409,'PATCH');
  await api(other,'/users',{role:'cashier',name:'Cashier',pin:'466128'},201);
  assert.throws(()=>profiles(db,'3'),/active manager/);
});

test('credential resets revoke all sessions and unsafe reactivation fails atomically',async t=>{
  const {api,login,owner,add}=await fixture(t);
  const id=await add('cashier','912734'), path='/users/'+id;
  const a=await login('912734'),b=await login('912734');
  await api(a,'/users',undefined,403);
  await api(owner,path,{active:false,pin:'x'},400,'PATCH');
  await api(a,'/me');
  await api(owner,path,{pin:'726534'},200,'PATCH');
  for (const old of [a,b]) await api(old,'/me',undefined,401);
  const c=await login('726534');
  await api(owner,path,{active:false},200,'PATCH');
  await api(c,'/me',undefined,401);
  await add('waiter','726534');
  await api(owner,path,{active:true},400,'PATCH');
  await api(owner,path,{active:true,pin:'726534'},400,'PATCH');
  await api(owner,path,{active:true,pin:'934267'},200,'PATCH');
  await login('934267');
});

test('driver sessions are restricted and revoked after reset',async t=>{
  const {api,login,owner}=await fixture(t);
  await api(owner,'/drivers',{name:'Test',pin:'583926'},201);
  const d=await login('583926');
  await api(d,'/tabs',undefined,403);
  await api(owner,'/drivers/1',{pin:'385267'},200,'PATCH');
  await api(d,'/me',undefined,401);
  await login('385267');
});

test('repeated failed login attempts trigger cooldown',async t=>{
  const {api}=await fixture(t);
  for(let i=0;i<8;i++) await api('','/login',{pin:'0000'},401);
  await api('','/login',{pin:'482951'},429);
});

test('legacy manager and cashier retain their PINs and restricted roles survive restart',async t=>{
  const fs=require('node:fs'),crypto=require('node:crypto');
  const dir=fs.mkdtempSync('/tmp/xrp100b-');
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=dir+'/pos.db';
  const old=new (require('node:sqlite').DatabaseSync)(file);
  old.exec("CREATE TABLE users(id INTEGER PRIMARY KEY,name TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('cashier','manager')),salt TEXT NOT NULL,pin_hash TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1)");
  for (const [role,pin] of [['manager','482951'],['cashier','872156']]) {
    const salt=crypto.randomBytes(16).toString('hex');
    old.prepare('INSERT INTO users(name,role,salt,pin_hash) VALUES(?,?,?,?)')
      .run(role,role,salt,crypto.scryptSync(pin,salt,32).toString('hex'));
  }
  old.close();
  const a=await fixture(t,file);
  await a.login('872156');
  const id=await a.add('waiter','237894');
  await a.api(a.owner,'/users/'+id,{pin:'382715'},200,'PATCH');
  a.close();
  const b=await fixture(t,file);
  for(const [pin,role] of [['872156','cashier'],['382715','waiter']])
    assert.equal((await b.api(await b.login(pin),'/me')).user.role,role);
  await b.api(a.owner,'/me',undefined,401);
});

test('audit requires manager, limits disclosure and pages by event ID',async t=>{
  const {api,login,owner,add,db}=await fixture(t);
  const id=await add('cashier','578912');
  const cashier=await login('578912');
  const url='/audit?start=100&end=200';
  await api('',url,undefined,401);
  await api(cashier,url,undefined,403);
  await api(owner,url+'&before=-1',undefined,400);
  await api(owner,'/audit?start=1&end=999999999',undefined,400);
  await api(owner,url+'&action=bad%27',undefined,400);
  const insert=db.prepare('INSERT INTO audit(ts,user_id,action,detail) VALUES(?,?,?,?)');
  for(let i=0;i<51;i++) insert.run(100,id,'refund',JSON.stringify({
    amount:i,approved_by:1,reason:'SECRET',payment:'SECRET',error:'SECRET',pin:'SECRET'
  }));
  insert.run(200,id,'refund','{}');
  insert.run(120,null,'login_failed','malformed');
  const path=url+'&actor='+id+'&action=refund';
  const first=await api(owner,path);
  assert.equal(first.events.length,50);
  assert.equal(first.events[0].amount,50);
  assert.match(first.events[0].approver,/#1$/);
  assert.doesNotMatch(JSON.stringify(first),/SECRET/);
  const last=await api(owner,path+'&before='+first.next);
  assert.deepEqual(last.events.map(x=>x.amount),[0]);
  assert.equal(last.next,null);
  assert.equal((await api(owner,url+'&actor=0')).events.length,1);
  await api(cashier,'/logout',{});
  assert.equal(db.prepare("SELECT user_id FROM audit WHERE action='logout'").get().user_id,id);
});
