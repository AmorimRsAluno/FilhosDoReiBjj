import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {Recurring,cycleEnd} from '../server/src/billing/recurring.js';
import type {Pool} from '../server/src/billing/service.js';
import type {Config} from '../server/src/billing/config.js';
import express from 'express';
import {billingRouter} from '../server/src/billing/router.js';
import {signToken} from '../server/src/middleware/auth.js';
import {setup} from './recurring-fixture.js';

test('recorrencia retoma timeout, espelha primeira e proximas cobrancas sem emissao mensal local',async()=>{
 const f=await setup();try{
  f.timeout();await assert.rejects(f.service.createSubscription(f.seed,f.user),/timeout/);
  const s=await f.service.createSubscription(f.seed,f.user);await f.service.createSubscription(f.seed,f.user);
  assert.equal(f.calls.filter(c=>c.method==='POST'&&c.path==='/subscriptions').length,1);
  assert.equal(f.calls.filter(c=>c.method==='POST'&&c.path==='/payments').length,0);
  assert.equal((await f.pool.query('SELECT count(*)::int n FROM payments')).rows[0].n,1);
  assert.equal(f.remote().pixAutomaticAuthorizationMode,'DISABLED');
  await assert.rejects(f.pool.query("INSERT INTO payments(student_id,reference_month,due_date,value,pix_code) VALUES($1,'2027-01','2027-01-10',80,'')",[f.student]),/geracao local bloqueada/);
  const next=f.add('2027-01-10');
  await f.service.mirrorPayment(next.id);await f.service.mirrorPayment(next.id);
  assert.equal((await f.pool.query('SELECT count(*)::int n FROM payments')).rows[0].n,2);
  next.value=85;await f.service.mirrorPayment(next.id);
  assert.equal((await f.pool.query("SELECT value FROM payments WHERE due_date='2027-01-10'")).rows[0].value,'85.00');
  assert.equal((await f.service.sub(f.pool,s.id)).status,'ACTIVE');
 }finally{await f.db.close();}
});
test('eventos brutos duplicados, atraso sem bloqueio, cancelamento preserva periodo pago e nao reabre',async()=>{
 const f=await setup();try{
  const s=await f.service.createSubscription(f.seed,f.user);
  Object.assign(f.payments[0],{status:'RECEIVED',paymentDate:'2026-12-04'});
  const event={id:'evt_1',event:'PAYMENT_RECEIVED',payment:{id:'pay_0',subscription:'sub_test'}};
  await f.service.event(event);await f.service.event(event);await f.service.processEvents();
  assert.equal((await f.pool.query('SELECT count(*)::int n FROM billing.events')).rows[0].n,1);
  assert.equal((await f.pool.query('SELECT raw_event FROM billing.events')).rows[0].raw_event.id,'evt_1');
  assert.equal((await f.pool.query('SELECT count(*)::int n FROM financial_entries')).rows[0].n,1);
  assert.equal(new Date((await f.service.sub(f.pool,s.id)).paid_until).toISOString().slice(0,10),'2027-01-10');
  const next=f.add('2027-01-10');next.status='OVERDUE';await f.service.mirrorPayment(next.id);
  assert.equal((await f.pool.query('SELECT status FROM students WHERE id=$1',[f.student])).rows[0].status,'active');
  f.cancelFail(true);await assert.rejects(f.service.cancelSubscription(s.id));
  assert.equal((await f.service.sub(f.pool,s.id)).cancelled_at,null);
  f.cancelFail(false);await f.service.cancelSubscription(s.id);
  f.remote().deleted=false;f.remote().status='ACTIVE';await f.service.syncSubscription(s.id);
  assert.equal((await f.service.sub(f.pool,s.id)).status,'CANCELLED');
  assert.equal((await f.pool.query('SELECT count(*)::int n FROM financial_entries')).rows[0].n,1);
  assert.equal((await f.pool.query('SELECT count(*)::int n FROM students')).rows[0].n,1);
 }finally{await f.db.close();}
});
test('falha do worker libera claim com retry; coexistencia de mensalidades futuras bloqueia assinatura',async()=>{
 const f=await setup();try{
  await f.pool.query("INSERT INTO payments(student_id,reference_month,due_date,value,pix_code) VALUES($1,'2027-01','2027-01-10',80,'')",[f.student]);
  await assert.rejects(f.service.createSubscription(f.seed,f.user),/mensalidades futuras/);
  assert.equal(f.calls.length,0);
  await f.service.event({id:'evt_unknown',event:'SUBSCRIPTION_UPDATED',subscription:{id:'sub_unknown'}});
  await f.service.processEvents();
  const row=(await f.pool.query('SELECT * FROM billing.events')).rows[0];
  assert.equal(row.processed_at,null);assert.equal(row.locked_until,null);assert.equal(row.attempts,1);assert.equal(row.error_code,'RETRY_REQUIRED');
  await f.service.processEvents();assert.equal((await f.pool.query('SELECT attempts FROM billing.events')).rows[0].attempts,1);
 }finally{await f.db.close();}
});
test('fim de ciclo respeita meses curtos',()=>{assert.equal(cycleEnd('2026-01-31'),'2026-02-28');});

test('HTTP autenticado: assinatura, webhook duplicado, processamento, consulta e cancelamento sem rede externa',async()=>{
 const f=await setup(),saved={...process.env};let server:any;
 try{
  Object.assign(process.env,{ASAAS_ENABLED:'true',ASAAS_ENV:'sandbox',ASAAS_API_KEY:'$aact_hmlg_fake',ASAAS_WEBHOOK_TOKEN:'x'.repeat(32),ASAAS_CREATE_ENABLED:'true',ASAAS_ALLOW_PRODUCTION:'false'});
  const app=express();app.use(express.json({limit:'128kb'}));app.use('/api/billing',billingRouter(f.pool,()=>f.api));
  server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const base=`http://127.0.0.1:${server.address().port}/api/billing`;
  const token=signToken({id:f.user,email:'admin@test.invalid',name:'Admin',role:'admin'});
  const headers={'Content-Type':'application/json',Authorization:'Bearer '+token};
  const post=(path:string,body:any,extra:Record<string,string>=headers)=>fetch(base+path,{method:'POST',headers:extra,body:JSON.stringify(body)});
  assert.equal((await fetch(base+'/subscriptions')).status,401);
  assert.equal((await post('/subscriptions/from-payment/'+f.seed,{})).status,400);
  const created=await post('/subscriptions/from-payment/'+f.seed,{confirm:true});assert.equal(created.status,200);
  const sub=await created.json();
  assert.equal((await post('/subscriptions/from-payment/'+f.seed,{confirm:true})).status,200);
  assert.equal(f.calls.filter(x=>x.method==='POST'&&x.path==='/subscriptions').length,1);
  Object.assign(f.payments[0],{status:'RECEIVED',paymentDate:'2026-12-09'});
  const evt={id:'evt_http',event:'PAYMENT_RECEIVED',payment:{id:'pay_0',subscription:'sub_test',value:9999}};
  assert.equal((await post('/webhook',evt,{'Content-Type':'application/json','asaas-access-token':'wrong'})).status,401);
  const hookHeaders={'Content-Type':'application/json','asaas-access-token':'x'.repeat(32)};
  assert.equal((await post('/webhook',evt,hookHeaders)).status,200);
  assert.equal((await post('/webhook',evt,hookHeaders)).status,200);
  assert.equal((await f.pool.query('SELECT count(*)::int n FROM billing.events')).rows[0].n,1);
  // HTTP ingestion persists first; processing must independently consult the provider.
  assert.equal((await f.pool.query('SELECT count(*)::int n FROM financial_entries')).rows[0].n,0);
  await f.service.processEvents();await f.service.processEvents();
  const ledger=(await f.pool.query('SELECT amount FROM financial_entries')).rows;
  assert.equal(ledger.length,1);assert.equal(Number(ledger[0].amount),80);
  const listed=await (await fetch(base+'/subscriptions',{headers})).json();assert.equal(listed.length,1);assert.ok(listed[0].paid_until);
  const payments=await (await fetch(base+'/payments',{headers})).json();assert.equal(payments[0].status,'paid');
  assert.equal((await post(`/subscriptions/${sub.id}/cancel`,{})).status,400);
  assert.equal((await post(`/subscriptions/${sub.id}/cancel`,{confirm:true})).status,200);
  assert.equal((await f.pool.query('SELECT count(*)::int n FROM financial_entries')).rows[0].n,1);
  assert.equal((await f.pool.query('SELECT status FROM students')).rows[0].status,'active');
 }finally{
  for(const key of Object.keys(process.env))if(!(key in saved))delete process.env[key];Object.assign(process.env,saved);
  if(server)await new Promise<void>(r=>server.close(()=>r()));await f.db.close();
 }
});
