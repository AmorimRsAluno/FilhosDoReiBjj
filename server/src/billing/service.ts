import type { Api,Config } from './config.js';
export type Db={query:(sql:string,args?:any[])=>Promise<{rows:any[];rowCount?:number|null}>};
export type Pool=Db & {connect:()=>Promise<Db & {release:()=>void}>};
const day=(x:any)=>x instanceof Date?x.toISOString().slice(0,10):String(x).slice(0,10);
const cents=(x:any)=>Math.round(Number(x)*100);
async function transaction<T>(db:Db,fn:()=>Promise<T>) {
 await db.query('BEGIN');
 try {const result=await fn();await db.query('COMMIT');return result;}
 catch(e){await db.query('ROLLBACK');throw e;}
}
async function unique(api:Api,path:string){const r=await api('GET',path);if(!Array.isArray(r.data)||r.hasMore||r.data.length>1)throw Error('Referencia ambigua; revisar antes de emitir.');return r.data[0];}
export class Billing {
 constructor(readonly pool:Pool,readonly cfg:Config,readonly api:Api){}
 async locked<T>(key:string,fn:(db:Db)=>Promise<T>){
  const db=await this.pool.connect();
  try{await db.query('SELECT pg_advisory_lock(hashtext($1))',[key]);return await fn(db);}
  finally{try{await db.query('SELECT pg_advisory_unlock(hashtext($1))',[key]);}finally{db.release();}}
 }
 async get(db:Db,id:string){return (await db.query(`SELECT c.*,p.value,p.due_date AS current_due,p.status::text AS local_status,
 y.provider_id AS customer_id FROM billing.charges c JOIN payments p ON p.id=c.payment_id
 LEFT JOIN billing.customers y ON y.payer_id=c.payer_id AND y.environment=c.environment WHERE c.payment_id=$1`,[id])).rows[0];}
 async prepare(db:Db,id:string,user:string){
  return transaction(db,async()=>{
   const payment=(await db.query(`SELECT p.*,s.full_name,mp.name AS plan_name,sp.payer_id FROM payments p
    JOIN students s ON s.id=p.student_id LEFT JOIN membership_plans mp ON mp.id=s.plan_id
    LEFT JOIN billing.student_payers sp ON sp.student_id=s.id WHERE p.id=$1 FOR UPDATE OF p`,[id])).rows[0];
   if(!payment)throw Error('Mensalidade nao encontrada.');
   const existing=await this.get(db,id);
   if(existing){if(existing.environment!==this.cfg.environment)throw Error('Vinculo pertence a outro ambiente.');return existing;}
   if((await db.query('SELECT 1 FROM billing.subscriptions WHERE student_id=$1 AND cancelled_at IS NULL',[payment.student_id])).rows.length)throw Error('Aluno possui recorrencia; aguarde a cobranca da assinatura.');
   if(payment.status==='paid'||!payment.payer_id||cents(payment.value)<=0)throw Error('Mensalidade paga, sem pagador ou valor invalido.');
   await db.query(`INSERT INTO billing.charges(payment_id,payer_id,environment,amount,due_date,description,created_by)
    VALUES($1,$2,$3,$4,$5,$6,$7)`,[id,payment.payer_id,this.cfg.environment,payment.value,payment.due_date,
    `Mensalidade ${payment.reference_month} | ${payment.full_name} | ${payment.plan_name||'Plano nao informado'}`,user]);
   await db.query("INSERT INTO billing.audit(user_id,action,payment_id) VALUES($1,'PREPARE',$2)",[user,id]);
   return this.get(db,id);
  });
 }
 async customer(payer:string,db:Db){
  await db.query('SELECT pg_advisory_lock(hashtext($1))',['payer:'+payer]);
  try {
   await db.query('INSERT INTO billing.customers(payer_id,environment) VALUES($1,$2) ON CONFLICT DO NOTHING',[payer,this.cfg.environment]);
   const local=(await db.query('SELECT c.*,p.name,p.cpf FROM billing.customers c JOIN billing.payers p ON p.id=c.payer_id WHERE c.payer_id=$1 AND environment=$2',[payer,this.cfg.environment])).rows[0];
   if(local.provider_id)return local.provider_id;
   const installation=(await db.query('SELECT id FROM billing.installation')).rows[0].id;
   const ref=`fdr:${installation}:payer:${payer}`;
   let found=await unique(this.api,'/customers?externalReference='+encodeURIComponent(ref));
   if(!found){
    if(local.attempted)throw Error('Pagador com tentativa inconclusiva; revisar no Asaas.');
    await db.query('UPDATE billing.customers SET attempted=true WHERE payer_id=$1 AND environment=$2',[payer,this.cfg.environment]);
    found=await this.api('POST','/customers',{name:local.name,cpfCnpj:local.cpf,notificationDisabled:true,externalReference:ref});
   }
   if(!/^cus_[\w-]+$/.test(found.id)||found.externalReference!==ref||found.deleted)throw Error('Pagador divergente ou removido.');
   await db.query('UPDATE billing.customers SET provider_id=$3 WHERE payer_id=$1 AND environment=$2',[payer,this.cfg.environment,found.id]);
   return found.id;
  } finally {await db.query('SELECT pg_advisory_unlock(hashtext($1))',['payer:'+payer]);}
 }
 async reference(db:Db,id:string){return `fdr:${(await db.query('SELECT id FROM billing.installation')).rows[0].id}:payment:${id}`;}
 async validate(db:Db,c:any,p:any){
  if(c.environment!==this.cfg.environment||!/^pay_[\w-]+$/.test(p.id)||p.externalReference!==await this.reference(db,c.payment_id)||p.customer!==c.customer_id||p.billingType!=='PIX'||cents(p.value)!==cents(c.amount)||day(p.dueDate)!==day(c.due_date)||cents(c.value)!==cents(c.amount)||day(c.current_due)!==day(c.due_date))throw Error('Cobranca divergente; revisao necessaria.');
 }
 async issue(id:string,user:string){
  if(!this.cfg.writes)throw Error('Emissao desativada.');
  return this.locked('payment:'+id,async db=>{
   let c=await this.prepare(db,id,user);
   const customer=await this.customer(c.payer_id,db);c=await this.get(db,id);
   if(!c.provider_id){
    const ref=await this.reference(db,id);
    let p=await unique(this.api,'/payments?externalReference='+encodeURIComponent(ref));
    if(!p){
     if(c.attempted)throw Error('Tentativa inconclusiva; nova emissao bloqueada.');
     await db.query('UPDATE billing.charges SET attempted=true WHERE payment_id=$1',[id]);
     p=await this.api('POST','/payments',{customer,billingType:'PIX',value:Number(c.amount),dueDate:day(c.due_date),description:c.description,externalReference:ref});
    }
    await this.validate(db,c,p);
    await db.query('UPDATE billing.charges SET provider_id=$2 WHERE payment_id=$1',[id,p.id]);
   }
   await this.reconcileOn(db,id);
   c=await this.get(db,id);
   if(c.review_required||['RECEIVED','CONFIRMED'].includes(c.provider_status))return c;
   const qr=await this.api('GET','/payments/'+encodeURIComponent(c.provider_id)+'/pixQrCode');
   if(typeof qr.payload!=='string'||!qr.payload||typeof qr.encodedImage!=='string'||!qr.encodedImage)throw Error('QR indisponivel; cobranca preservada.');
   await transaction(db,async()=>{
    await db.query("SELECT set_config('billing.reconciliation','on',true)");
    await db.query('UPDATE billing.charges SET pix_payload=$2,qr_image=$3,qr_expiration=$4 WHERE payment_id=$1',[id,qr.payload,qr.encodedImage,qr.expirationDate||null]);
    await db.query('UPDATE payments SET pix_code=$2 WHERE id=$1',[id,qr.payload]);
   });
   return this.get(db,id);
  });
 }
 async reconcile(id:string){return this.locked('payment:'+id,db=>this.reconcileOn(db,id));}
 async reconcileOn(db:Db,id:string){
  const c=await this.get(db,id);if(!c?.provider_id||c.environment!==this.cfg.environment)throw Error('Vinculo nao encontrado neste ambiente.');
  const p=await this.api('GET','/payments/'+encodeURIComponent(c.provider_id));
  await this.validate(db,c,p);if(p.id!==c.provider_id)throw Error('ID divergente.');
  // Estornos/cancelamentos nao sao convertidos em "pendente". Exigem conciliacao contabil revisada.
  const review=!!p.deleted||!['PENDING','OVERDUE','CONFIRMED','RECEIVED'].includes(p.status)||!!p.refunds?.length;
  await transaction(db,async()=>{
   await db.query("SELECT set_config('billing.reconciliation','on',true)");
   await db.query('UPDATE billing.charges SET provider_status=$2,net_value=$3,invoice_url=$4,review_required=$5,synced_at=now() WHERE payment_id=$1',[id,p.deleted?'DELETED':p.status,p.netValue??null,p.invoiceUrl??null,review]);
   if(review)return;
   // Reconhecer receita somente quando RECEIVED. CONFIRMED permanece aguardando disponibilizacao.
   if(p.status==='RECEIVED'){
    const paid=p.paymentDate||p.clientPaymentDate;
    if(!/^\d{4}-\d{2}-\d{2}$/.test(paid||''))throw Error('Data de pagamento ausente.');
    await db.query("UPDATE payments SET status='paid',paid_at=$2 WHERE id=$1",[id,paid]);
    await db.query(`INSERT INTO financial_entries(type,category,description,amount,entry_date,status,payment_method,source_payment_id)
     VALUES('income','Mensalidade',$2,$3,$4,'paid','PIX',$1)
     ON CONFLICT(source_payment_id) WHERE source_payment_id IS NOT NULL DO NOTHING`,[id,c.description,c.amount,paid]);
   }else if(c.local_status!=='paid'&&p.status==='OVERDUE')await db.query("UPDATE payments SET status='overdue' WHERE id=$1",[id]);
  });
  return this.get(db,id);
 }
 async event(event:any){
  const resource=event?.event?.startsWith('SUBSCRIPTION_')?event.subscription:event?.payment;
  if(typeof event?.id!=='string'||event.id.length>250||typeof event.event!=='string'||!/^(PAYMENT|SUBSCRIPTION)_/.test(event.event)||!/^(pay|sub)_[\w-]+$/.test(resource?.id||''))throw Error('Evento invalido.');
  await this.pool.query('INSERT INTO billing.events(environment,id,provider_id,event_type,raw_event) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',[this.cfg.environment,event.id,resource.id,event.event,JSON.stringify(event)]);
 }
 async processEvents(){
  const rows=(await this.pool.query(`SELECT e.* FROM billing.events e JOIN billing.charges c
   ON c.environment=e.environment AND c.provider_id=e.provider_id
   WHERE e.environment=$1 AND e.processed_at IS NULL ORDER BY e.received_at LIMIT 50`,[this.cfg.environment])).rows;
  for(const e of rows){
   const c=(await this.pool.query('SELECT payment_id FROM billing.charges WHERE environment=$1 AND provider_id=$2',[this.cfg.environment,e.provider_id])).rows[0];
   // Evento pode chegar antes da resposta de emissao; manter pendente para proxima tentativa.
   if(!c)continue;
   try{await this.reconcile(c.payment_id);await this.pool.query('UPDATE billing.events SET processed_at=now(),error_code=NULL WHERE environment=$1 AND id=$2',[this.cfg.environment,e.id]);}
   catch{await this.pool.query("UPDATE billing.events SET error_code='RETRY_REQUIRED' WHERE environment=$1 AND id=$2",[this.cfg.environment,e.id]);}
  }
 }
}
