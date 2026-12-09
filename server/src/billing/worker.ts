import 'dotenv/config';
import {setTimeout as wait} from 'node:timers/promises';
import { createBillingPool } from './database.js';
import { config,provider } from './config.js';
import {type Pool } from './service.js';
import {Recurring} from './recurring.js';
const cfg=config();if(!cfg)throw Error('Integracao desativada.');
const pool=createBillingPool();if(!pool)throw Error('Conexao Asaas desativada.');
const billing=new Recurring(pool as unknown as Pool,cfg,provider(cfg));
let stopping=false;const shutdown=new AbortController();
const stop=()=>{stopping=true;shutdown.abort();};
process.on('SIGINT',stop);process.on('SIGTERM',stop);
console.log('Asaas worker iniciado; emissao '+(cfg.writes?'habilitada':'bloqueada')+'.');
try{
 do{
  try{
  await billing.processEvents(()=>stopping);
  if(stopping)break;
  const subscriptions=(await pool.query(`SELECT id FROM billing.subscriptions WHERE environment=$1 AND provider_id IS NOT NULL
   AND (synced_at IS NULL OR synced_at<now()-interval '6 hours') ORDER BY synced_at NULLS FIRST LIMIT 10`,[cfg.environment])).rows;
  for(const s of subscriptions){if(stopping)break;try{await billing.syncSubscription(s.id);}catch{console.error('Assinatura pendente de conciliacao.');}}
  const rows=(await pool.query(`SELECT payment_id FROM billing.charges WHERE environment=$1 AND provider_id IS NOT NULL
   AND NOT review_required ORDER BY synced_at NULLS FIRST LIMIT 50`,[cfg.environment])).rows;
  for(const row of rows){if(stopping)break;try{await billing.reconcile(row.payment_id);}catch{console.error('Conciliacao pendente; sera retomada.');}}
  console.log('Ciclo Asaas concluido.');
  }catch{
   console.error('Ciclo Asaas interrompido; fila preservada para nova tentativa.');
   if(process.argv.includes('--once'))process.exitCode=1;
  }
  if(process.argv.includes('--once'))break;
  await wait(15000,undefined,{signal:shutdown.signal}).catch(()=>{});
 }while(!stopping);
}finally{await pool.end();}
