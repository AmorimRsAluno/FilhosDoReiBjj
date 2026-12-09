import test from 'node:test';
import assert from 'node:assert/strict';
import {billingDatabaseConfig,createBillingPool} from '../server/src/billing/database.js';
const main='postgresql://test:fake@ep-test-pooler.us-east-1.aws.neon.tech/neondb?sslmode=verify-full';
const direct=main.replace('-pooler','');
test('Asaas desligado nao exige nem abre conexao exclusiva',()=>{
 assert.equal(createBillingPool({DATABASE_URL:main}),null);
});
test('Asaas exige conexao direta do mesmo banco sem fallback para pooler',()=>{
 const env={ASAAS_ENABLED:'true',DATABASE_URL:main,ASAAS_DATABASE_URL:direct};
 assert.equal(billingDatabaseConfig(env)?.max,5);
 assert.throws(()=>billingDatabaseConfig({...env,ASAAS_DATABASE_URL:main}),/pooler/);
 assert.throws(()=>billingDatabaseConfig({...env,ASAAS_DATABASE_URL:''}),/Configure/);
 assert.throws(()=>billingDatabaseConfig({...env,ASAAS_DATABASE_URL:direct.replace('ep-test','ep-other')}),/mesmo banco/);
 assert.throws(()=>billingDatabaseConfig({...env,ASAAS_DATABASE_URL:direct.replace('/neondb','/other')}),/mesmo banco/);
 assert.throws(()=>billingDatabaseConfig({...env,ASAAS_DATABASE_URL:direct.replace('postgresql:','https:')}),/Protocolo/);
});
