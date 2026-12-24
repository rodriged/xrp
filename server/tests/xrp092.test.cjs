'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const net=require('node:net');
const {once}=require('node:events');
const {spawn,spawnSync}=require('node:child_process');
const {parseEnv}=require('node:util');
const cwd=path.join(__dirname,'..');
const args=['persistent.cjs'];

test('092 persistent staging preserves staff, payment, audit and kitchen state across restart',async t=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'xrp092-'));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const env={HOME:home,PATH:process.env.PATH};
  const init=()=>spawnSync(process.execPath,[...args,'init'],{cwd,env,encoding:'utf8'});
  assert.equal(init().status,0);
  const base=path.join(home,'.local/state/xrp/ideal');
  const file=path.join(base,'staging.env');
  assert.equal(fs.statSync(file).mode & 0o777,0o600);
  const raw=fs.readFileSync(file,'utf8');
  assert.notEqual(init().status,0);
  assert.equal(fs.readFileSync(file,'utf8'),raw);
  const socket=net.createServer().listen(0,'127.0.0.1');
  await once(socket,'listening');
  const port=socket.address().port;
  await new Promise(r=>socket.close(r));
  fs.writeFileSync(file,raw.replace('PORT=3100','PORT='+port));
  const config=parseEnv(raw);
  const pin=config.POS_MANAGER_PIN==='593827'?'843719':'593827';
  let tab,ticket,oldCookie;
  for(const first of [true,false]) {
    const proc=spawn(process.execPath,args,{cwd,env});
    const exit=once(proc,'exit');
    let errors='';
    proc.stderr.on('data',d=>errors+=d);
    proc.stdout.resume();
    let cookie='',token='';
    async function call(url,body,status=200,extra={}) {
      const res=await fetch('http://127.0.0.1:'+port+url,{
        redirect:'manual',method:body?'POST':'GET',
        headers:{Cookie:cookie,Authorization:'Bearer '+token,...(body && !(body instanceof URLSearchParams)?{'Content-Type':'application/json'}:{}),...extra},
        body:!body?undefined:body instanceof URLSearchParams?body:JSON.stringify(body)
      });
      assert.equal(res.status,status,url);
      if(status===303) {
        const header=res.headers.get('set-cookie');
        assert.match(header,/^xrp-local-\d+=.*; HttpOnly; Path=\/; SameSite=Lax$/);
        assert.doesNotMatch(header,/Secure/);
        cookie=header.split(';')[0];
        return;
      }
      if(status===401) return;
      return res.json();
    }
    try {
      let ready;
      for(let i=0;i<200 && proc.exitCode===null;i++) {
        try {ready=await call('/readyz');break;} catch(e) {if(e.code==='ERR_ASSERTION')throw e;}
        await new Promise(r=>setTimeout(r,50));
      }
      assert.equal(ready?.storage,'persistent',errors);
      await call('/pos.html',null,401,oldCookie?{Cookie:oldCookie}:{});
      const base='http://127.0.0.1:'+port;
      const bad=await fetch(base+'/_preview',{method:'POST',body:new URLSearchParams({password:'wrong'})});
      assert.equal(bad.status,401);
      assert.match(await bad.text(),/Preview password incorrect/);
      const guest=await fetch(base+'/kiosk.html');
      assert.match(guest.headers.get('set-cookie'),/^xrp-local-guest-/);
      assert.doesNotMatch(guest.headers.get('set-cookie'),/Secure/);
      await call('/_preview',new URLSearchParams({password:config.XRP_PREVIEW_PASSWORD}),303);
      for (const name of ['pos','kitchen']) {
        const page=await fetch(base+'/'+name+'.html',{headers:{cookie}});
        assert.equal(page.status,200);
      }
      oldCookie=cookie;
      token=(await call('/pos/login',{pin:config.POS_MANAGER_PIN})).token;
      if(first) {
        await call('/pos/users',{name:'Test cashier',role:'cashier',pin},201);
        const m=(await call('/pos/menu')).items[0];
        tab='/pos/tabs/'+(await call('/pos/tabs',{table:'11'},201)).tab.id;
        const order=await call(tab+'/items',{menuId:m.id,qty:1,opts:Object.fromEntries((m.groups||[]).filter(g=>g.required).map(g=>[g.id,g.choices[0].id]))},201);
        const paid=await call(tab+'/pay/cash',{amount_cents:order.totals.due,idem_key:'persistent-sale'},201);
        ticket=paid.items[0].ticket;
        assert.ok(ticket);
      }
      const result=await call(tab);
      assert.equal(result.tab.status,'paid');
      assert.equal(result.payments.length,1);
      const state=await call('/sync/ideal/state',null,200,{'x-sync-key':config.XRP_KITCHEN_KEY});
      assert.equal(state.data.soreal_kitchen_orders.filter(x=>x.orderNum===ticket && x.paid).length,1);
      const now=Date.now();
      const audit=await call('/pos/audit?start='+(now-600000)+'&end='+(now+1000)+'&action=pay_cash');
      assert.equal(audit.events.length,1);
      assert.equal((await call('/pos/login',{pin})).user.role,'cashier');
    } finally {
      proc.kill('SIGTERM');
      const [code]=await exit;
      assert.equal(code,0,errors);
    }
  }
  fs.renameSync(path.join(base,'data/pos.db'),path.join(base,'saved.db'));
  const broken=spawnSync(process.execPath,args,{env,cwd,timeout:5000,encoding:'utf8'});
  assert.match(broken.stderr,/Incomplete venue storage/);
  assert.equal(fs.existsSync(path.join(base,'data/pos.db')),false);
});
test('092 rejects production, wrong venue and unmounted Render disk',()=>{
  for(const [extra,why] of [[{XRP_MODE:'production'},/staging only/],[{VENUE:'soreal'},/staging only/],
    [{RENDER:'true',DATA_DIR:'/tmp'},/DATA_DIR/],[{RENDER:'true',DATA_DIR:'/var/data'},/No disk mounted/]]) {
    const r=spawnSync(process.execPath,args,{cwd,env:extra,encoding:'utf8',timeout:5000});
    assert.notEqual(r.status,0);
    assert.match(r.stderr,why);
  }
});
