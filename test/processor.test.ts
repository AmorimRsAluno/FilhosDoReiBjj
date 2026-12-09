import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
import {scheduleProcessor, startEmbeddedProcessor,processingCycle} from '../server/src/billing/processor.js';
import type pg from 'pg';
import {Recurring} from '../server/src/billing/recurring.js';
import {setup} from './recurring-fixture.js';
import bcrypt from 'bcryptjs';

test('processor disabled by default and in Vercel',()=>{
 assert.equal(startEmbeddedProcessor({}),undefined);
 assert.equal(startEmbeddedProcessor({VERCEL:'1',ASAAS_PROCESSOR_ENABLED:'true'}),undefined);
});

test('slow cycle never overlaps, stop drains current work and prevents rescheduling',async()=>{
 let finish!:()=>void,started!:()=>void,calls=0,stopSeen:()=>boolean=()=>false;
 const entered=new Promise<void>(r=>started=r),gate=new Promise<void>(r=>finish=r);
 const loop=scheduleProcessor(async stop=>{calls++;stopSeen=stop;started();await gate;},{intervalMs:5,initialDelayMs:0});
 const keepAlive=setTimeout(()=>{},1000);
 try{await entered;await wait(30);assert.equal(calls,1);
  let drained=false;const stop=loop.stop().then(()=>{drained=true;});await wait(10);
  assert.equal(stopSeen(),true);assert.equal(drained,false);finish();await stop;await wait(20);assert.equal(calls,1);
 }finally{finish();await loop.stop();clearTimeout(keepAlive);}
});

test('cycle failure is contained and retried',async()=>{
 let calls=0,errors=0,recovered!:()=>void;
 const recovery=new Promise<void>(r=>recovered=r),keepAlive=setTimeout(()=>{},1000);
 const loop=scheduleProcessor(async()=>{calls++;if(calls===1)throw Error('provider unavailable');recovered();},{initialDelayMs:0,intervalMs:5,onError:()=>errors++});
 try{await recovery;assert.equal(errors,1);assert.equal(calls,2);}finally{await loop.stop();clearTimeout(keepAlive);}
});

test('small batches recover after restart, preserve access and never emit with writes disabled',async()=>{
 const f=await setup();try{
  await f.service.createSubscription(f.seed,f.user);
  Object.assign(f.payments[0],{status:'RECEIVED',paymentDate:'2026-12-09'});
  for(let i=0;i<3;i++)await f.service.event({id:'evt_batch_'+i,event:'PAYMENT_RECEIVED',payment:{id:'pay_0'}});
  const before=f.calls.length;
  const service=new Recurring(f.pool,{...f.service.cfg,writes:false},async(method,path,body)=>{
   assert.equal(method,'GET');return f.api(method,path,body);
  });
  await service.processEvents(()=>false,2);
  assert.equal((await f.pool.query('SELECT count(*)::int n FROM billing.events WHERE processed_at IS NOT NULL')).rows[0].n,2);
  const restarted=new Recurring(f.pool,service.cfg,service.api);await restarted.processEvents(()=>false,2);
  assert.equal((await f.pool.query('SELECT count(*)::int n FROM billing.events WHERE processed_at IS NOT NULL')).rows[0].n,3);
  assert.equal((await f.pool.query('SELECT count(*)::int n FROM financial_entries')).rows[0].n,1);
  assert.equal((await f.pool.query('SELECT status FROM students')).rows[0].status,'active');
  assert.ok(f.calls.slice(before).every(c=>c.method==='GET'));
 }finally{await f.db.close();}
});

test('actual health, login validation and check-in authentication respond while processing waits',async()=>{
 const previous={...process.env};Object.assign(process.env,{VERCEL:'1',ASAAS_ENABLED:'false',NODE_ENV:'test'});
 const {default:app}=await import('../server/src/index.js');
 const {pool}=await import('../server/src/db.js');
 const f=await setup(),originalQuery=pool.query,originalConnect=pool.connect;
 pool.query=f.pool.query as typeof pool.query;pool.connect=f.pool.connect as typeof pool.connect;
 await f.pool.query('UPDATE users SET password_hash=$1 WHERE id=$2',[await bcrypt.hash('Local-test!1',4),f.user]);
 await f.pool.query("UPDATE membership_plans SET checkin_days=ARRAY[0,1,2,3,4,5,6],checkin_start_time='00:00',checkin_end_time='23:59'");
 let finish!:()=>void,started!:()=>void;
 const entered=new Promise<void>(r=>started=r),gate=new Promise<void>(r=>finish=r);
 const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));
 const loop=scheduleProcessor(async()=>{started();await gate;},{initialDelayMs:0});
 try{
  await entered;const address=server.address() as {port:number};const base=`http://127.0.0.1:${address.port}`;
  assert.equal((await fetch(base+'/api/health',{signal:AbortSignal.timeout(2000)})).status,200);
  assert.equal((await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(2000)})).status,400);
  assert.equal((await fetch(base+'/api/student/checkins',{method:'POST',signal:AbortSignal.timeout(2000)})).status,401);
  const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'admin@test.invalid',password:'Local-test!1'}),signal:AbortSignal.timeout(2000)});
  assert.equal(login.status,200);const {token}=await login.json();
  const checkin=await fetch(base+'/api/student/checkins',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({studentId:f.student}),signal:AbortSignal.timeout(2000)});
  assert.equal(checkin.status,201);
 }finally{finish();await loop.stop();await new Promise<void>(r=>server.close(()=>r()));
  pool.query=originalQuery;pool.connect=originalConnect;await f.db.close();
  for(const key of Object.keys(process.env))if(!(key in previous))delete process.env[key];Object.assign(process.env,previous);
 }
});

test('production cycle uses one connection, consults provider and reconciles persisted events once',async()=>{
 const f=await setup(),originalFetch=globalThis.fetch;let releases=0,acquired=true;
 try{
  await f.service.createSubscription(f.seed,f.user);Object.assign(f.payments[0],{status:'RECEIVED',paymentDate:'2026-12-09'});
  await f.service.event({id:'evt_cycle',event:'PAYMENT_RECEIVED',payment:{id:'pay_0'}});
  const client={query:async(sql:string,args?:any[])=>{
   if(sql.includes('pg_try_advisory_lock'))return {rows:[{acquired}]};
   if(sql.includes('pg_advisory_unlock_all'))return {rows:[]};
   return f.pool.query(sql,args);
  },release(){releases++;}};
  const pool={connect:async()=>client} as unknown as pg.Pool;
  globalThis.fetch=async(url,options)=>{
   assert.equal(options?.method,'GET');const u=new URL(String(url));
   return new Response(JSON.stringify(await f.api('GET',u.pathname.replace('/v3','')+u.search)),{status:200});
  };
  await processingCycle(pool,{...f.service.cfg,writes:true},()=>false);
  await processingCycle(pool,f.service.cfg,()=>false);
  assert.equal((await f.pool.query('SELECT count(*)::int n FROM financial_entries')).rows[0].n,1);
  assert.ok((await f.pool.query('SELECT processed_at FROM billing.events')).rows[0].processed_at);
  const before=f.calls.length;acquired=false;await processingCycle(pool,f.service.cfg,()=>false);
  assert.equal(f.calls.length,before);assert.equal(releases,3);
 }finally{globalThis.fetch=originalFetch;await f.db.close();}
});
