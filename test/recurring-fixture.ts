import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {Recurring} from '../server/src/billing/recurring.js';
import type {Pool} from '../server/src/billing/service.js';
import type {Config} from '../server/src/billing/config.js';
export async function setup(){
 const db=new PGlite();
 await db.exec((await readFile(new URL('../database/schema.sql',import.meta.url),'utf8')).replace('CREATE EXTENSION IF NOT EXISTS pgcrypto;',''));
 for(const file of ['001_asaas.sql','002_recorrencia_pix.sql','002_recorrencia_pix.sql'])await db.exec(await readFile(new URL('../database/migrations/'+file,import.meta.url),'utf8'));
 const pool:Pool={query:(s,a)=>db.query(s,a),connect:async()=>({query:(s,a)=>db.query(s,a),release(){}})};
 const user=(await pool.query("INSERT INTO users(name,email,password_hash,role) VALUES('Admin','admin@test.invalid','hash','admin') RETURNING id")).rows[0].id;
 const student=(await pool.query("INSERT INTO students(full_name,plan_id) SELECT 'Aluno ficticio',id FROM membership_plans WHERE name='Kids Mensal' RETURNING id")).rows[0].id;
 const seed=(await pool.query("INSERT INTO payments(student_id,reference_month,due_date,value,status,pix_code) VALUES($1,'2026-12','2026-12-10',80,'pending','') RETURNING id",[student])).rows[0].id;
 const payer=(await pool.query("INSERT INTO billing.payers(name,cpf) VALUES('Pagador ficticio','52998224725') RETURNING id")).rows[0].id;
 await pool.query('INSERT INTO billing.student_payers(student_id,payer_id,updated_by) VALUES($1,$2,$3)',[student,payer,user]);
 let customer:any,subscription:any,timeout=false,cancelFail=false;const payments:any[]=[],calls:any[]=[];
 function add(due:string){const p={id:'pay_'+payments.length,subscription:'sub_test',customer:'cus_test',billingType:'PIX',value:80,dueDate:due,status:'PENDING'};payments.push(p);return p;}
 const api=async(method:string,path:string,body?:any)=>{
  calls.push({method,path,body});
  if(path.startsWith('/customers?'))return {data:customer?[customer]:[],hasMore:false};
  if(method==='POST'&&path==='/customers')return customer={...body,id:'cus_test'};
  if(path.startsWith('/subscriptions?'))return {data:subscription?[subscription]:[],hasMore:false};
  if(method==='POST'&&path==='/subscriptions'){
   subscription={...body,id:'sub_test',status:'ACTIVE',deleted:false};add(body.nextDueDate);
   if(timeout){timeout=false;throw Error('timeout');}return subscription;
  }
  if(path.startsWith('/subscriptions/sub_test/payments'))return {data:payments,hasMore:false};
  if(method==='GET'&&path==='/subscriptions/sub_test')return subscription;
  if(method==='DELETE'&&path==='/subscriptions/sub_test'){
   if(cancelFail)throw Error('timeout cancel');subscription.deleted=true;
   for(const p of payments)if(p.status!=='RECEIVED')p.deleted=true;
   return {deleted:true};
  }
  if(path.endsWith('/pixQrCode'))return {payload:'PIX TESTE',encodedImage:'dGVzdA=='};
  if(method==='GET'&&path.startsWith('/payments/'))return payments.find(p=>path==='/payments/'+p.id);
  throw Error('Operacao inesperada: '+method+' '+path);
 };
 const cfg:Config={environment:'sandbox',key:'$aact_hmlg_test',webhook:'x'.repeat(32),writes:true,base:'https://api-sandbox.asaas.com/v3'};
 return {db,pool,user,student,seed,api,service:new Recurring(pool,cfg,api),payments,calls,add,timeout(){timeout=true;},cancelFail(value:boolean){cancelFail=value;},remote(){return subscription;}};
}
