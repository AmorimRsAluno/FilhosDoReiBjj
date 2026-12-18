import test from 'node:test';
import assert from 'node:assert/strict';
import {chargeState,paymentLink} from '../client/src/utils/asaasStudent.ts';
test('somente pendentes e vencidas permitem pagamento',()=>{
 for(const status of ['PENDING','OVERDUE'])assert.equal(chargeState({provider_status:status,review_required:false}).payable,true);
 for(const status of ['RECEIVED','CONFIRMED','DELETED','REFUNDED','UNKNOWN',null])assert.equal(chargeState({provider_status:status,review_required:false}).payable,false);
 assert.equal(chargeState({provider_status:'PENDING',review_required:true}).payable,false);
});
test('links de pagamento exigem HTTPS e dominio Asaas',()=>{
 assert.equal(paymentLink('https://www.asaas.com/i/test'),'https://www.asaas.com/i/test');
 for(const url of [null,'javascript:alert(1)','http://asaas.com/i/test','https://asaas.com.evil.test/i/x','https://evilasaas.com','https://user@asaas.com/i/test'])assert.equal(paymentLink(url),null);
});
