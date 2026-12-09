import {randomUUID} from 'node:crypto';
import {Billing,type Db} from './service.js';
const day=(x:any)=>x instanceof Date?x.toISOString().slice(0,10):String(x).slice(0,10);
async function tx<T>(db:Db,fn:()=>Promise<T>){await db.query('BEGIN');try{const r=await fn();await db.query('COMMIT');return r;}catch(e){await db.query('ROLLBACK');throw e;}}
function dateValid(x:any){return typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;}
export function cycleEnd(date:string){const d=new Date(date+'T12:00:00Z'),n=d.getUTCDate();d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+1);const end=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();d.setUTCDate(Math.min(n,end));return day(d);}
export class Recurring extends Billing {
 async sub(db:Db,id:string){return (await db.query('SELECT * FROM billing.subscriptions WHERE id=$1 AND environment=$2',[id,this.cfg.environment])).rows[0];}
 async subRef(db:Db,id:string){return `fdr:${(await db.query('SELECT id FROM billing.installation')).rows[0].id}:sub:${id}`;}
 async createSubscription(paymentId:string,user:string){
  if(!this.cfg.writes)throw Error('Novas assinaturas desativadas.');
  const student=(await this.pool.query('SELECT student_id FROM payments WHERE id=$1',[paymentId])).rows[0];
  if(!student)throw Error('Mensalidade nao encontrada.');
  return this.locked('recurring-student:'+student.student_id,async db=>{
   let sub=await tx(db,async()=>{
    const existing=(await db.query('SELECT * FROM billing.subscriptions WHERE seed_payment_id=$1',[paymentId])).rows[0];
    if(existing){if(existing.environment!==this.cfg.environment||existing.cancelled_at)throw Error('Contratacao anterior encerrada ou de outro ambiente.');return existing;}
    const p=(await db.query(`SELECT p.*,s.full_name,mp.name AS plan_name,sp.payer_id FROM payments p JOIN students s ON s.id=p.student_id
      JOIN membership_plans mp ON mp.id=s.plan_id LEFT JOIN billing.student_payers sp ON sp.student_id=s.id WHERE p.id=$1 FOR UPDATE OF p`,[paymentId])).rows[0];
    if(!p||p.status==='paid'||!p.payer_id||Number(p.value)<=0)throw Error('Revise plano, mensalidade e responsavel financeiro.');
    if((await db.query('SELECT 1 FROM billing.charges WHERE payment_id=$1',[paymentId])).rows.length)throw Error('Mensalidade ja tem cobranca avulsa. Nao converter automaticamente.');
    if((await db.query('SELECT 1 FROM payments WHERE student_id=$1 AND due_date >= $2 AND id<>$3',[p.student_id,p.due_date,paymentId])).rows.length)throw Error('Existem mensalidades futuras. Revise antes de iniciar recorrencia para evitar duplicacao.');
    const inserted=await db.query(`INSERT INTO billing.subscriptions(student_id,payer_id,seed_payment_id,environment,amount,first_due_date,description,created_by)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,[p.student_id,p.payer_id,paymentId,this.cfg.environment,p.value,p.due_date,`Mensalidade | ${p.full_name} | ${p.plan_name}`,user]);
    return inserted.rows[0];
   });
   const customer=await this.customer(sub.payer_id,db);
   if(!sub.provider_id){
    const ref=await this.subRef(db,sub.id);
    const found=await this.api('GET','/subscriptions?includeDeleted=true&externalReference='+encodeURIComponent(ref));
    if(!Array.isArray(found.data)||found.hasMore||found.data.length>1)throw Error('Referencia de assinatura ambigua.');
    let remote=found.data[0];
    if(!remote){
     if(sub.attempted)throw Error('Tentativa de assinatura inconclusiva: consultar antes de reemitir.');
     await db.query('UPDATE billing.subscriptions SET attempted=true WHERE id=$1',[sub.id]);
     remote=await this.api('POST','/subscriptions',{customer,billingType:'PIX',cycle:'MONTHLY',value:Number(sub.amount),nextDueDate:day(sub.first_due_date),description:sub.description,externalReference:ref,pixAutomaticAuthorizationMode:'DISABLED'});
    }
    if(!/^sub_[\w-]+$/.test(remote.id)||remote.externalReference!==ref||remote.customer!==customer||remote.billingType!=='PIX'||remote.cycle!=='MONTHLY'||Number(remote.value)!==Number(sub.amount))throw Error('Assinatura retornada diverge da contratacao.');
    await db.query('UPDATE billing.subscriptions SET provider_id=$2 WHERE id=$1',[sub.id,remote.id]);
   }
   return this.syncSubscriptionOn(db,sub.id);
  });
 }
 async syncSubscription(id:string){return this.locked('subscription:'+id,db=>this.syncSubscriptionOn(db,id));}
 async syncSubscriptionOn(db:Db,id:string){
  const s=await this.sub(db,id);if(!s?.provider_id)throw Error('Assinatura ainda sem ID remoto.');
  const r=await this.api('GET','/subscriptions/'+encodeURIComponent(s.provider_id));
  const customer=(await db.query('SELECT provider_id FROM billing.customers WHERE payer_id=$1 AND environment=$2',[s.payer_id,this.cfg.environment])).rows[0]?.provider_id;
  if(r.id!==s.provider_id||r.customer!==customer||r.externalReference!==await this.subRef(db,id))throw Error('Assinatura divergente.');
  const review=r.billingType!=='PIX'||r.cycle!=='MONTHLY'||Number(r.value)!==Number(s.amount);
  const cancelled=!!r.deleted||!!s.cancelled_at;
  await db.query(`UPDATE billing.subscriptions SET status=$2,next_due_date=$3,review_required=$4,
   cancelled_at=CASE WHEN $5 THEN COALESCE(cancelled_at,now()) ELSE cancelled_at END,synced_at=now() WHERE id=$1`,[id,cancelled?'CANCELLED':r.status, dateValid(r.nextDueDate)?r.nextDueDate:null,review,cancelled]);
  // Consulta paginada de recuperacao. Cada item sera buscado novamente pelo ID.
  for(let offset=0;offset<10000;offset+=100){
   const page=await this.api('GET',`/subscriptions/${encodeURIComponent(s.provider_id)}/payments?limit=100&offset=${offset}`);
   if(!Array.isArray(page.data))throw Error('Lista de cobrancas invalida.');
   for(const p of page.data)await this.mirrorPayment(p.id,db);
   if(!page.hasMore)return this.sub(db,id);
   if(!page.data.length)throw Error('Paginacao inconsistente.');
  }
  throw Error('Limite de conciliacao atingido; revisar assinatura.');
 }
 async mirrorPayment(providerId:string,connection?:Db){
  if(!/^pay_[\w-]+$/.test(providerId))throw Error('ID de pagamento invalido.');
  const run=async(db:Db)=>{
   const p=await this.api('GET','/payments/'+encodeURIComponent(providerId));
   const s=(await db.query('SELECT * FROM billing.subscriptions WHERE provider_id=$1 AND environment=$2',[p.subscription,this.cfg.environment])).rows[0];
   if(!s)throw Error('Assinatura ainda nao vinculada.');
   const customer=(await db.query('SELECT provider_id FROM billing.customers WHERE payer_id=$1 AND environment=$2',[s.payer_id,this.cfg.environment])).rows[0]?.provider_id;
   if(p.id!==providerId||p.customer!==customer||p.billingType!=='PIX'||!dateValid(p.dueDate)||!Number.isFinite(Number(p.value))||Number(p.value)<=0)throw Error('Cobranca recorrente invalida.');
   const paymentId=await tx(db,async()=>{
    await db.query("SELECT set_config('billing.reconciliation','on',true)");
    let linked=(await db.query('SELECT * FROM billing.charges WHERE environment=$1 AND provider_id=$2',[this.cfg.environment,providerId])).rows[0];
    if(!linked){
     // Evita vincular dois pagamentos do provedor a mesma mensalidade local.
     const candidates=(await db.query('SELECT * FROM payments WHERE student_id=$1 AND due_date=$2 FOR UPDATE',[s.student_id,p.dueDate])).rows;
     if(candidates.length>1)throw Error('Mensalidades locais ambiguas.');
     let id=candidates[0]?.id;
     if(id){
      if(id!==s.seed_payment_id||candidates[0].status==='paid'||Number(candidates[0].value)!==Number(p.value)||(await db.query('SELECT 1 FROM billing.charges WHERE payment_id=$1',[id])).rows.length)throw Error('Conflito com mensalidade existente; revisar.');
     }else id=(await db.query(`INSERT INTO payments(student_id,reference_month,due_date,value,status,pix_code) VALUES($1,$2,$3,$4,'pending','') RETURNING id`,[s.student_id,p.dueDate.slice(0,7),p.dueDate,p.value])).rows[0].id;
     await db.query(`INSERT INTO billing.charges(payment_id,payer_id,environment,amount,due_date,description,attempted,provider_id,created_by,subscription_id)
      VALUES($1,$2,$3,$4,$5,$6,true,$7,$8,$9)`,[id,s.payer_id,this.cfg.environment,p.value,p.dueDate,s.description,providerId,s.created_by,s.id]);
     linked=await this.get(db,id);
    }
    const current=(await db.query('SELECT * FROM payments WHERE id=$1 FOR UPDATE',[linked.payment_id])).rows[0];
    const changed=Number(current.value)!==Number(p.value)||day(current.due_date)!==p.dueDate;
    if(changed&&current.status==='paid'){
     await db.query('UPDATE billing.charges SET review_required=true WHERE payment_id=$1',[linked.payment_id]);
     return null;
    }
    if(changed){
     await db.query('UPDATE payments SET value=$2,due_date=$3,reference_month=$4 WHERE id=$1',[linked.payment_id,p.value,p.dueDate,p.dueDate.slice(0,7)]);
     await db.query('UPDATE billing.charges SET amount=$2,due_date=$3 WHERE payment_id=$1',[linked.payment_id,p.value,p.dueDate]);
    }
    return linked.payment_id;
   });
   if(!paymentId)return null;
   await this.reconcileOn(db,paymentId);
   if(['CONFIRMED','RECEIVED'].includes(p.status)&&!p.deleted){
    await db.query('UPDATE billing.subscriptions SET paid_until=GREATEST(paid_until,$2::date) WHERE id=$1',[s.id,cycleEnd(p.dueDate)]);
   }
   // Nunca altera users, students.status, permissoes ou check-in.
   return this.get(db,paymentId);
  };
  if(!connection)return this.locked('provider-payment:'+providerId,run);
  await connection.query('SELECT pg_advisory_lock(hashtext($1))',['provider-payment:'+providerId]);
  try{return await run(connection);}finally{await connection.query('SELECT pg_advisory_unlock(hashtext($1))',['provider-payment:'+providerId]);}
 }
 override async validate(db:Db,c:any,p:any){
  if(!c.subscription_id)return super.validate(db,c,p);
  const s=await this.sub(db,c.subscription_id);
  if(!s||c.environment!==this.cfg.environment||p.subscription!==s.provider_id||p.customer!==c.customer_id||p.billingType!=='PIX'||p.id!==c.provider_id||Number(p.value)!==Number(c.amount)||day(p.dueDate)!==day(c.due_date)||Number(c.value)!==Number(c.amount)||day(c.current_due)!==day(c.due_date))throw Error('Cobranca da assinatura divergente.');
 }
 async cancelSubscription(id:string){
  return this.locked('subscription:'+id,async db=>{
   let s=await this.sub(db,id);if(!s?.provider_id)throw Error('Assinatura sem ID remoto.');
   if(s.cancelled_at)return s;
   await db.query('UPDATE billing.subscriptions SET cancel_requested=true WHERE id=$1',[id]);
   const r=await this.api('DELETE','/subscriptions/'+encodeURIComponent(s.provider_id));
   if(r.deleted!==true)throw Error('Cancelamento nao confirmado; nao foi encerrado localmente.');
   await db.query("UPDATE billing.subscriptions SET status='CANCELLED',cancelled_at=now(),synced_at=now() WHERE id=$1",[id]);
   // Pagamentos quitados e periodo pago permanecem no historico.
   const existing=(await db.query('SELECT provider_id FROM billing.charges WHERE subscription_id=$1',[id])).rows;
   for(const p of existing)await this.mirrorPayment(p.provider_id,db);
   return this.sub(db,id);
  });
 }
 override async processEvents(shouldStop:()=>boolean=()=>false,maxEvents=50){
  for(let i=0;i<Math.min(50,Math.max(0,maxEvents));i++){
   if(shouldStop())return;
   const token=randomUUID();
   const claimed=(await this.pool.query(`WITH candidate AS (
    SELECT environment,id FROM billing.events WHERE environment=$1 AND processed_at IS NULL AND retry_at<=now()
     AND (locked_until IS NULL OR locked_until<now()) ORDER BY received_at FOR UPDATE SKIP LOCKED LIMIT 1)
    UPDATE billing.events e SET claim_token=$2,locked_until=now()+interval '10 minutes',attempts=attempts+1
     FROM candidate c WHERE e.environment=c.environment AND e.id=c.id RETURNING e.*`,[this.cfg.environment,token])).rows[0];
   if(!claimed)return;
   try{
    if(claimed.event_type.startsWith('SUBSCRIPTION_')){
     const s=(await this.pool.query('SELECT id FROM billing.subscriptions WHERE provider_id=$1 AND environment=$2',[claimed.provider_id,this.cfg.environment])).rows[0];
     if(!s)throw Error('Assinatura ainda nao vinculada.');
     await this.syncSubscription(s.id);
    }else{
     const p=await this.api('GET','/payments/'+encodeURIComponent(claimed.provider_id));
     if(p.subscription)await this.mirrorPayment(p.id);
     else{
      const c=(await this.pool.query('SELECT payment_id FROM billing.charges WHERE provider_id=$1 AND environment=$2',[p.id,this.cfg.environment])).rows[0];
      if(!c)throw Error('Pagamento ainda nao vinculado.');await this.reconcile(c.payment_id);
     }
    }
    await this.pool.query('UPDATE billing.events SET processed_at=now(),error_code=NULL,locked_until=NULL WHERE environment=$1 AND id=$2 AND claim_token=$3',[this.cfg.environment,claimed.id,token]);
   }catch{
    await this.pool.query("UPDATE billing.events SET error_code='RETRY_REQUIRED',locked_until=NULL,retry_at=now()+interval '1 minute'*LEAST(attempts,60) WHERE environment=$1 AND id=$2 AND claim_token=$3",[this.cfg.environment,claimed.id,token]);
   }
  }
 }
}
