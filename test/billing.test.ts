import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import express from 'express';
import {Billing,type Pool} from '../server/src/billing/service.js';
import {config,type Config} from '../server/src/billing/config.js';
import {billingRouter,validCpf} from '../server/src/billing/router.js';
import {signToken} from '../server/src/middleware/auth.js';
const cfg:Config={environment:'sandbox',key:'$aact_hmlg_test',webhook:'teste-webhook-exclusivo-012345678901234',writes:true,base:'https://api-sandbox.asaas.com/v3'};
async function fixture(){
 const db=new PGlite();
 await db.exec((await readFile(new URL('../database/schema.sql',import.meta.url),'utf8')).replace('CREATE EXTENSION IF NOT EXISTS pgcrypto;',''));
 await db.exec(await readFile(new URL('../database/migrations/001_asaas.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../database/migrations/002_recorrencia_pix.sql',import.meta.url),'utf8'));
 const pool:Pool={query:(s,a)=>db.query(s,a),connect:async()=>({query:(s,a)=>db.query(s,a),release(){}})};
 const user=(await pool.query("INSERT INTO users(name,email,password_hash,role) VALUES('Admin teste','admin@test.invalid','hash','admin') RETURNING id")).rows[0].id;
 const student=(await pool.query("INSERT INTO students(full_name,plan_id) SELECT 'Aluno teste',id FROM membership_plans WHERE name='Kids Mensal' RETURNING id")).rows[0].id;
 const payment=(await pool.query("INSERT INTO payments(student_id,reference_month,due_date,value,status,pix_code) VALUES($1,'dezembro de 2026','2026-12-10',80,'pending','simulado') RETURNING id",[student])).rows[0].id;
 const payer=(await pool.query("INSERT INTO billing.payers(name,cpf) VALUES('Responsavel ficticio','52998224725') RETURNING id")).rows[0].id;
 await pool.query('INSERT INTO billing.student_payers(student_id,payer_id,updated_by) VALUES($1,$2,$3)',[student,payer,user]);
 let customer:any,charge:any,timeout=false;const calls:any[]=[];
 const api=async(method:string,path:string,body?:any)=>{
  calls.push({method,path,body});
  if(method==='GET'&&path.startsWith('/customers?'))return {data:customer?[customer]:[],hasMore:false};
  if(method==='GET'&&path.startsWith('/payments?'))return {data:charge?[charge]:[],hasMore:false};
  if(method==='POST'&&path==='/customers')return customer={...body,id:'cus_test'};
  if(method==='POST'&&path==='/payments'){charge={...body,id:'pay_test',status:'PENDING',invoiceUrl:'https://sandbox.asaas.com/i/test'};if(timeout){timeout=false;throw Error('timeout');}return charge;}
  if(path.endsWith('/pixQrCode'))return {payload:'PIX-TEST',encodedImage:'dGVzdA=='};
  if(path==='/payments/pay_test')return charge;
  throw Error('Chamada inesperada');
 };
 return {db,pool,user,student,payment,payer,calls,api,service:new Billing(pool,cfg,api),timeout(){timeout=true;},state(){return charge;}};
}
test('configuracao desligada por padrao e barreiras de ambiente',()=>{
 assert.equal(config({}),null);
 assert.throws(()=>config({ASAAS_ENABLED:'true',ASAAS_ENV:'production',ASAAS_API_KEY:'$aact_prod_test'}));
 assert.throws(()=>config({ASAAS_ENABLED:'true',ASAAS_ENV:'sandbox',ASAAS_API_KEY:'$aact_prod_test'}));
 assert.ok(validCpf('52998224725'));assert.ok(!validCpf('00000000000'));
});
test('migracao reaplicavel e integracao desativada sem tabelas billing',async()=>{
 const f=await fixture();let server:any;const previous=process.env.ASAAS_ENABLED;
 try{
  await f.db.exec(await readFile(new URL('../database/migrations/001_asaas.sql',import.meta.url),'utf8'));
  assert.equal((await f.pool.query('SELECT count(*)::int n FROM billing.student_payers')).rows[0].n,1);
  await f.db.exec('DROP SCHEMA billing CASCADE');
  process.env.ASAAS_ENABLED='false';
  const app=express();app.use('/billing',billingRouter(f.pool));
  server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const token=signToken({id:f.user,email:'admin@test.invalid',name:'Admin',role:'admin'});
  const url=`http://127.0.0.1:${server.address().port}/billing`;
  const headers={authorization:'Bearer '+token};
  assert.equal((await (await fetch(url+'/status',{headers})).json()).enabled,false);
  assert.equal((await fetch(url+'/payments',{headers})).status,409);
  await f.pool.query("UPDATE payments SET status='paid' WHERE id=$1",[f.payment]);
 }finally{
  if(previous===undefined)delete process.env.ASAAS_ENABLED;else process.env.ASAAS_ENABLED=previous;
  if(server)await new Promise<void>(r=>server.close(()=>r()));await f.db.close();
 }
});
test('emissao retoma timeout; preserva valores e impede alteracoes/baixa manual',async()=>{
 const f=await fixture();
 try{
  f.timeout();await assert.rejects(f.service.issue(f.payment,f.user),/timeout/);
  await f.service.issue(f.payment,f.user);await f.service.issue(f.payment,f.user);
  assert.equal(f.calls.filter(x=>x.method==='POST'&&x.path==='/payments').length,1);
  assert.equal(f.calls.filter(x=>x.method==='POST'&&x.path==='/customers').length,1);
  assert.equal(f.state().value,80);assert.equal(f.state().dueDate,'2026-12-10');
  assert.match(f.state().description,/Kids Mensal/);
  await assert.rejects(f.pool.query('UPDATE payments SET value=100 WHERE id=$1',[f.payment]),/protegidos/);
  await assert.rejects(f.pool.query("UPDATE payments SET status='paid' WHERE id=$1",[f.payment]),/manual bloqueada/);
  assert.equal((await f.pool.query('SELECT count(*)::int n FROM financial_entries')).rows[0].n,0);
 }finally{await f.db.close();}
});
test('evento duplicado consulta provedor; uma receita; estorno sinalizado sem apagar historico',async()=>{
 const f=await fixture();
 try{
  await f.service.issue(f.payment,f.user);
  const event={id:'evt_test',event:'PAYMENT_RECEIVED',payment:{id:'pay_test',value:999}};
  f.state().status='CONFIRMED';await f.service.event(event);await f.service.processEvents();
  assert.equal((await f.pool.query('SELECT status FROM payments WHERE id=$1',[f.payment])).rows[0].status,'pending');
  f.state().status='RECEIVED';f.state().paymentDate='2026-11-30';
  await f.service.event({...event,id:'evt_received'});await f.service.event({...event,id:'evt_received'});
  await f.service.processEvents();await f.service.reconcile(f.payment);
  assert.equal((await f.pool.query('SELECT count(*)::int n FROM financial_entries')).rows[0].n,1);
  await assert.rejects(f.pool.query('DELETE FROM financial_entries WHERE source_payment_id=$1',[f.payment]),/protegido/);
  f.state().status='REFUNDED';await f.service.reconcile(f.payment);
  assert.equal((await f.service.get(f.pool,f.payment)).review_required,true);
  assert.equal((await f.pool.query('SELECT count(*)::int n FROM financial_entries')).rows[0].n,1);
 }finally{await f.db.close();}
});
test('API protege permissoes atuais e webhook; desligada nao exige migracao',async()=>{
 const f=await fixture(),saved={...process.env};let server:any;
 try{
  process.env.ASAAS_ENABLED='false';
  const app=express();app.use(express.json({limit:'128kb'}));app.use('/billing',billingRouter(f.pool));
  server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const url=`http://127.0.0.1:${server.address().port}/billing`;
  assert.equal((await fetch(url+'/payments')).status,401);
  const token=signToken({id:f.user,email:'admin@test.invalid',name:'Admin',role:'admin'});
  const headers={authorization:'Bearer '+token};
  assert.equal((await (await fetch(url+'/status',{headers})).json()).enabled,false);
  assert.equal((await fetch(url+'/payments',{headers})).status,409);
  process.env.ASAAS_ENABLED='true';process.env.ASAAS_ENV='sandbox';process.env.ASAAS_API_KEY=cfg.key;process.env.ASAAS_WEBHOOK_TOKEN=cfg.webhook;
  assert.equal((await fetch(url+'/payments',{headers})).status,200);
  assert.equal((await fetch(url+'/webhook',{method:'POST',headers:{'content-type':'application/json'},body:'{}'})).status,401);
  const result=await fetch(url+'/webhook',{method:'POST',headers:{'content-type':'application/json','asaas-access-token':cfg.webhook},body:JSON.stringify({id:'evt_unknown',event:'PAYMENT_RECEIVED',payment:{id:'pay_unknown'}})});
  assert.equal(result.status,200);
  await f.service.processEvents();assert.equal((await f.pool.query('SELECT processed_at FROM billing.events')).rows[0].processed_at,null);
  await f.pool.query("UPDATE users SET role='student' WHERE id=$1",[f.user]);
  assert.equal((await fetch(url+'/payments',{headers})).status,403);
 }finally{
  for(const k of Object.keys(process.env))if(!(k in saved))delete process.env[k];Object.assign(process.env,saved);
  if(server)await new Promise<void>(r=>server.close(()=>r()));await f.db.close();
 }
});

test('financeiro do aluno isola titular e ambiente sem chamadas ao provedor',async()=>{
 const f=await fixture(),saved={...process.env};let server:any;
 try{
  Object.assign(process.env,{ASAAS_ENABLED:'true',ASAAS_ENV:'sandbox',ASAAS_API_KEY:cfg.key,ASAAS_WEBHOOK_TOKEN:cfg.webhook});
  await f.service.issue(f.payment,f.user);
  await f.pool.query('UPDATE students SET user_id=$1 WHERE id=$2',[f.user,f.student]);
  await f.pool.query("INSERT INTO user_permissions(user_id,permission_key) VALUES($1,'finance') ON CONFLICT DO NOTHING",[f.user]);
  const app=express();app.use('/billing',billingRouter(f.pool,()=>{throw Error('Consulta nao pode acessar provedor');}));
  server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const url=`http://127.0.0.1:${server.address().port}/billing/my/payments`;
  const token=signToken({id:f.user,email:'test@test.invalid',name:'Teste',role:'student'});
  const headers={Authorization:`Bearer ${token}`};
  assert.equal((await fetch(url)).status,401);
  let response=await fetch(url,{headers});assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  const rows=await response.json();assert.equal(rows.length,1);assert.equal(rows[0].id,f.payment);assert.equal(rows[0].cpf,undefined);
  await f.pool.query("UPDATE billing.charges SET environment='production'");
  assert.deepEqual(await (await fetch(url,{headers})).json(),[]);
  await f.pool.query("UPDATE billing.charges SET environment='sandbox'");
  await f.pool.query('UPDATE students SET user_id=NULL WHERE id=$1',[f.student]);
  assert.deepEqual(await (await fetch(url+'?student_id='+f.student,{headers})).json(),[]);
  await f.pool.query('DELETE FROM user_permissions WHERE user_id=$1',[f.user]);
  assert.equal((await fetch(url,{headers})).status,403);
 }finally{
  if(server)await new Promise<void>(r=>server.close(()=>r()));await f.db.close();
  for(const k of Object.keys(process.env))if(!(k in saved))delete process.env[k];Object.assign(process.env,saved);
 }
});
