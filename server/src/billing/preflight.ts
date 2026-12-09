// Diagnostico somente leitura. Nao aplica migracoes nem emite cobrancas.
import 'dotenv/config';
import {createBillingPool} from './database.js';
import {config,provider} from './config.js';
async function main(){
 // Valida configuracoes com emissao bloqueada, sem alterar process.env.
 const env={...process.env,ASAAS_ENABLED:'true',ASAAS_CREATE_ENABLED:'false'};
 const cfg=config(env);
 if(!cfg)throw Error('Configuracao ausente.');
 const pool=createBillingPool(env);if(!pool)throw Error('Conexao ausente.');
 try{
  const db=await pool.connect();
  try{
   await db.query('BEGIN READ ONLY');
   await db.query("SET LOCAL statement_timeout='10s'");
   const result=await db.query("SELECT to_regclass('billing.subscriptions') IS NOT NULL AS subscriptions,to_regclass('billing.events') IS NOT NULL AS events");
   console.log(JSON.stringify({database:'connected',readOnly:true,migrations:result.rows[0]}));
   await db.query('ROLLBACK');
  }finally{db.release();}
  const result=await provider({...cfg,writes:false})('GET','/subscriptions?limit=1');
  if(!Array.isArray(result.data))throw Error('Resposta inesperada.');
  console.log(JSON.stringify({asaas:'authenticated',environment:cfg.environment,chargesCreated:0}));
 }finally{await pool.end();}
}
main().catch(()=>{console.error('Preflight falhou. Confira conexao, ambiente, chave e token; nenhum segredo foi registrado.');process.exitCode=1;});
