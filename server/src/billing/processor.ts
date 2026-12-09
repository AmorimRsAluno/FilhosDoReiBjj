import pg from 'pg';
import {billingDatabaseConfig} from './database.js';
import {config, provider, type Config} from './config.js';
import {Recurring} from './recurring.js';
import type {Pool} from './service.js';

// Schedule only after completion: slow providers never create overlapping cycles.
export function scheduleProcessor(cycle:(stopped:()=>boolean)=>Promise<void>, options:{intervalMs?:number;initialDelayMs?:number;onError?:()=>void}={}) {
 let stopped=false, timer:ReturnType<typeof setTimeout>|undefined, active:Promise<void>=Promise.resolve(), failures=0;
 const interval=options.intervalMs??60000;
 const schedule=(delay:number)=>{timer=setTimeout(()=>{
  active=(async()=>{
   try{await cycle(()=>stopped);failures=0;}catch{failures++;options.onError?.();}
   finally{if(!stopped)schedule(Math.min(interval*2**Math.min(failures,4),900000));}
  })();
 },delay);timer.unref();};
 schedule(options.initialDelayMs??5000);
 return {async stop(){stopped=true;clearTimeout(timer);await active;}};
}

export async function processingCycle(pool:pg.Pool,cfg:Config,stopped:()=>boolean) {
 const db=await pool.connect();let acquired=false;
 const deadline=Date.now()+20000;
 const shouldStop=()=>stopped()||Date.now()>=deadline;
 try{
  acquired=(await db.query("SELECT pg_try_advisory_lock(hashtext('fdr:embedded-asaas-processor')) AS acquired")).rows[0].acquired;
  if(!acquired||shouldStop())return;
  // One dedicated connection for the entire sequential batch; never borrow the login/check-in pool.
  const isolated:Pool={query:(sql,args)=>db.query(sql,args),connect:async()=>({query:(sql,args)=>db.query(sql,args),release(){}})};
  const readOnlyProvider=provider({...cfg,writes:false});
  const billing=new Recurring(isolated,{...cfg,writes:false},async(method,path,body)=>{
   if(shouldStop())throw Error('Ciclo interrompido; retomar depois.');
   return readOnlyProvider(method,path,body);
  });
  await billing.processEvents(shouldStop,2);
  if(shouldStop())return;
  const subscriptions=(await db.query(`SELECT id FROM billing.subscriptions WHERE environment=$1 AND provider_id IS NOT NULL
   AND (synced_at IS NULL OR synced_at<now()-interval '6 hours') ORDER BY synced_at NULLS FIRST LIMIT 1`,[cfg.environment])).rows;
  for(const s of subscriptions){if(shouldStop())return;await billing.syncSubscription(s.id);}
  if(shouldStop())return;
  const charges=(await db.query(`SELECT payment_id FROM billing.charges WHERE environment=$1 AND provider_id IS NOT NULL
   AND NOT review_required AND (synced_at IS NULL OR synced_at<now()-interval '15 minutes')
   ORDER BY synced_at NULLS FIRST LIMIT 1`,[cfg.environment])).rows;
  for(const c of charges){if(shouldStop())return;await billing.reconcile(c.payment_id);}
 }finally{
  // Release every session lock, including nested locks if a connection was interrupted.
  try{await db.query('SELECT pg_advisory_unlock_all()');db.release();}catch{db.release(true);}
 }
}

export function startEmbeddedProcessor(env:NodeJS.ProcessEnv=process.env) {
 if(env.ASAAS_PROCESSOR_ENABLED!=='true'||env.VERCEL)return undefined;
 const cfg=config(env),base=billingDatabaseConfig(env);
 if(!cfg||!base)return undefined;
 const pool=new pg.Pool({...base,max:1,connectionTimeoutMillis:2000,idleTimeoutMillis:10000,
  statement_timeout:10000,lock_timeout:1000,application_name:'filhos-do-rei-asaas-processor'});
 pool.on('error',()=>console.error('Asaas backend: conexao interrompida; retomada automatica.'));
 let verified=false;
 const scheduled=scheduleProcessor(async stopped=>{
  await processingCycle(pool,cfg,stopped);
  if(!verified){verified=true;console.log('Asaas backend: processamento validado; emissao bloqueada.');}
 },{onError:()=>console.error('Asaas backend: ciclo adiado; fila preservada e API continua disponivel.')});
 return {async stop(){await scheduled.stop();await pool.end();}};
}
