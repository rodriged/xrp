'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const express=require('express');
const {mountPos}=require('../pos');

async function setup(t,stripe) {
  const app=express(); app.use(express.json());
  const tickets=[{id:'ord_1',payment:'pay-at-counter',paid:false}];
  const kitchen={list:()=>tickets,upsert:([v])=>{tickets[0]=v;return true;}};
  const pos=mountPos(app,{managerPin:'482951',dbFile:':memory:',stripe,kitchen});
  const server=app.listen(0,'127.0.0.1'); await once(server,'listening');
  t.after(()=>{server.close();pos.db.close();});
  let token='';
  async function api(path,body,status=200) {
    const r=await fetch('http://127.0.0.1:'+server.address().port+'/pos'+path,{
      method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
    const data=await r.json();
    assert.equal(r.status,status,path+' '+data.error+' '+data.message);
    return data;
  }
  token=(await api('/login',{pin:'482951'})).token;
  const db=pos.db;
  db.exec("INSERT INTO tabs(id,ext_ref,created_at) VALUES(1,'kitchen:ord_1',1),(2,NULL,1); INSERT INTO tab_items(tab_id,menu_id,name,unit_cents,qty,created_at) VALUES(1,1,'Test',1000,1,1)");
  // A counter order already has its original KDS ticket, as in writeTab.
  db.exec("UPDATE tab_items SET sent_at=1,ticket='original' WHERE tab_id=1");
  return {api,db,tickets,kitchen,due:(await api('/tabs/1')).totals.due};
}

test('cash retries, conflicting amounts, stale refunds, kitchen reconciliation',async t=>{
  const {api,db,tickets,due}=await setup(t);
  const sale={amount_cents:due,idem_key:'unique-cash-sale'};
  const path='/tabs/1/pay/cash';
  await api(path,sale,201);
  await api(path,sale);
  await api(path,{...sale,amount_cents:1},409);
  await api('/tabs/2/pay/cash',sale,409);
  assert.equal(tickets[0].paid,true);
  const refund={idem_key:'refund-001',reason:'test',amount_cents:100,expected_refunded:0};
  const route='/payments/1/refund';
  await api(route,refund);
  assert.equal((await api(route,refund)).refunds.length,1);
  await api(route,{...refund,amount_cents:200},409);
  await api(route,{...refund,idem_key:'refund-002'},409);
  assert.equal(tickets[0].refundState,'partial');
  await api(route,{...refund,expected_refunded:100,amount_cents:due-100,idem_key:'refund-003'});
  assert.equal(tickets[0].refundState,'full');
  assert.equal(db.prepare('SELECT SUM(amount_cents) n FROM refunds').get().n,due);
  tickets[0]={id:'ord_1',paid:false};
  await api('/tabs/1/reconcile',{});
  assert.equal(tickets[0].refundState,'full');
});

test('reader timeout, uncertain cancellation, mismatched amounts and processor refund recovery',async t=>{
  const timeout=async()=>{throw Error('timeout');};
  const pi={id:'pi_test',currency:'usd',status:'processing'};
  let calls=0;
  const refund={id:'re_test',payment_intent:pi.id,currency:'usd',amount:100,status:'pending'};
  const stripe={paymentIntents:{create:async()=>pi,retrieve:async()=>pi,cancel:timeout},
    terminal:{readers:{processPaymentIntent:timeout,retrieve:timeout}},
    refunds:{create:async()=>{calls++;return refund;},retrieve:async()=>refund}};
  const {api,db,due}=await setup(t,stripe);
  const body={amount_cents:due,reader_id:'r',idem_key:'unique-card-sale'};
  await api('/tabs/1/pay/card',body,202);
  await api('/payments/1/cancel',{},409);
  await api('/tabs/1/pay/cash',{...body,idem_key:'second-attempt'},409);
  pi.status='succeeded'; pi.amount_received=1;
  assert.equal((await api('/payments/1')).payment.status,'pending');
  pi.amount_received=due;
  await Promise.all([api('/tabs/1/reconcile',{}),api('/payments/1')]);
  assert.equal(db.prepare("SELECT count(*) n FROM audit WHERE action='pay_card_succeeded'").get().n,1);
  const r={idem_key:'refund-001',reason:'test',amount_cents:100,expected_refunded:0};
  const route='/payments/1/refund';
  await api(route,r,409);
  await api(route,{...r,idem_key:'refund-002'},409);
  assert.equal((await api('/tabs/1')).refunds.length,0);
  refund.status='succeeded';
  await api(route,r);
  assert.equal((await api(route,r)).refunds.length,1);
  assert.equal(calls,1);
});

test('a second terminal cannot repeat a partial payment against an old balance',async t=>{
  const {api,due}=await setup(t);
  const path='/tabs/1/pay/cash';
  const first={expected_payable:due,amount_cents:100,idem_key:'split-first'};
  await api(path,first,201);
  await api(path,first);
  await api(path,{...first,idem_key:'split-other'},409);
  await api(path,{...first,expected_payable:due-100,idem_key:'split-other'},201);
  assert.equal((await api('/tabs/1')).payments.length,2);
});

test('lost refund response retains the provider key and blocks conflicting retries',async t=>{
  let keys=[];
  const stripe={refunds:{create:async (data,opts)=>{
    keys.push(opts.idempotencyKey);
    if (keys.length===1) throw Error('response lost');
    return {...data,currency:'usd',id:'re_test',status:'succeeded'};
  }}};
  const {api,db,due}=await setup(t,stripe);
  await api('/tabs/1/pay/cash',{amount_cents:due,idem_key:'sale-001'},201);
  db.exec("UPDATE payments SET method='card',stripe_pi='pi_test' WHERE id=1");
  const path='/payments/1/refund';
  const body={amount_cents:100,idem_key:'refund-001',reason:'test',expected_refunded:0};
  await api(path,body,409);
  await api(path,{...body,idem_key:'refund-002'},409);
  assert.equal((await api(path,body)).refunds.length,1);
  assert.equal(keys.length,2);
  assert.equal(keys[0],keys[1]);
});

async function register(t,stripe) {
  const env=await setup(t,stripe);
  env.db.exec("UPDATE tabs SET ext_ref=NULL WHERE id=1; UPDATE tab_items SET sent_at=NULL,ticket=NULL WHERE tab_id=1");
  env.tickets.length=0;
  env.kitchen.upsert=rows=>{
    for (const row of rows) {
      const index=env.tickets.findIndex(t=>t.id===row.id);
      if (index<0) env.tickets.push(row);
      else env.tickets[index]=row;
    }
    return true;
  };
  return env;
}

test('split payment sends once and later items go on a separate ticket',async t=>{
  const {api,db,tickets}=await register(t);
  const path='/tabs/1/pay/cash';
  const first={amount_cents:100,idem_key:'pos-first'};
  await api(path,{...first,tendered_cents:1},400);
  assert.equal(tickets.length,0);
  await api(path,first,201);
  await api(path,first);
  assert.equal(tickets.length,1);
  assert.equal(tickets[0].paid,false);
  tickets[0].status='ready';
  db.exec("INSERT INTO tab_items(tab_id,menu_id,name,unit_cents,qty,created_at) VALUES(1,2,'Extra',200,1,2)");
  const due=(await api('/tabs/1')).totals.due;
  await api(path,{amount_cents:due,idem_key:'pos-final'},201);
  assert.equal(tickets.length,2);
  assert.equal(tickets[0].status,'ready');
  assert.ok(tickets.every(x=>x.paid));
  assert.deepEqual(tickets[1].items.map(x=>x.name),['Extra']);
});

test('board failure leaves a paid tab retryable without charging again',async t=>{
  const {api,db,tickets,kitchen,due}=await register(t);
  const upsert=kitchen.upsert;
  kitchen.upsert=()=>false;
  const paid=await api('/tabs/1/pay/cash',{amount_cents:due,idem_key:'board-down'},201);
  assert.equal(paid.tab.status,'paid');
  assert.equal(paid.items[0].sent_at,null);
  assert.equal(db.prepare("SELECT count(*) n FROM audit WHERE action='kitchen_send_failed'").get().n,1);
  kitchen.upsert=upsert;
  const retry=await api('/tabs/1/send',{});
  assert.equal(retry.payments.length,1);
  assert.equal(tickets.length,1);
  await api('/tabs/1/send',{},409);
  assert.equal(tickets.length,1);
});

test('card ticket waits for confirmation even when two checks race',async t=>{
  const pi={id:'pi_pos',currency:'usd',status:'processing'};
  const {api,db,tickets,due}=await register(t,{
    paymentIntents:{create:async()=>pi,retrieve:async()=>pi},
    terminal:{readers:{processPaymentIntent:async()=>{}}}
  });
  await api('/tabs/1/pay/card',{reader_id:'reader',amount_cents:due,idem_key:'reader-pay'},201);
  await api('/payments/1');
  assert.equal(tickets.length,0);
  pi.status='succeeded'; pi.amount_received=due;
  await Promise.all([api('/payments/1'),api('/payments/1')]);
  assert.equal(tickets.length,1);
  assert.equal(tickets[0].paid,true);
  assert.equal(db.prepare("SELECT count(*) n FROM audit WHERE action='send_kitchen'").get().n,1);
});
