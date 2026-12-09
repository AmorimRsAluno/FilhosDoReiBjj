import test from 'node:test';
import assert from 'node:assert/strict';
import {provider} from '../server/src/billing/config.js';
test('emissao desligada bloqueia clientes, assinaturas, cobrancas e cancelamentos antes da rede',async()=>{
 const old=globalThis.fetch;let calls=0;
 globalThis.fetch=async()=>{calls++;throw Error('rede nao permitida');};
 try{
  const api=provider({environment:'production',base:'https://api.asaas.com/v3',key:'fake',webhook:'fake',writes:false});
  for(const path of ['/customers','/subscriptions','/payments'])await assert.rejects(api('POST',path,{}),/desativadas/);
  await assert.rejects(api('DELETE','/subscriptions/sub_test'),/desativadas/);
  assert.equal(calls,0);
 }finally{globalThis.fetch=old;}
});
