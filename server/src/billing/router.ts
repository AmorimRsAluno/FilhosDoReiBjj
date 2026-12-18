import { Router } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { config,provider,type Config,type Api } from './config.js';
import { Billing,type Pool } from './service.js';
import { Recurring } from './recurring.js';
export function validCpf(value:string){
 if(!/^\d{11}$/.test(value)||/^(\d)\1+$/.test(value))return false;
 return [9,10].every(n=>{let sum=0;for(let i=0;i<n;i++)sum+=Number(value[i])*(n+1-i);const check=(sum*10)%11;return Number(value[n])===(check===10?0:check);});
}
export function billingRouter(pool:Pool,apiFactory:(cfg:Config)=>Api=provider){
 const router=Router();
 router.post('/webhook',async(req,res)=>{
  const cfg=config();if(!cfg)return res.sendStatus(404);
  const received=Buffer.from(String(req.headers['asaas-access-token']||'')),expected=Buffer.from(cfg.webhook);
  if(received.length!==expected.length||!timingSafeEqual(received,expected))return res.sendStatus(401);
  try{await new Billing(pool,cfg,apiFactory(cfg)).event(req.body);return res.sendStatus(200);}
  catch{return res.status(503).json({message:'Evento nao persistido.'});}
 });
 router.use(requireAuth);
 // Only issued Asaas charges owned by the authenticated student. No provider writes.
 router.get('/my/payments',async(req,res)=>{
  const cfg=config();
  if(!cfg)return res.status(503).json({message:'Financeiro temporariamente indisponível. Tente novamente mais tarde.'});
  if(!(await pool.query("SELECT 1 FROM user_permissions WHERE user_id=$1 AND permission_key='finance'",[req.user!.id])).rows.length)
   return res.status(403).json({message:'Acesso financeiro não autorizado.'});
  const rows=await pool.query(`SELECT p.id,p.reference_month,c.amount AS value,c.due_date,p.paid_at,
   c.provider_status,c.review_required,c.invoice_url,c.synced_at
   FROM billing.charges c JOIN payments p ON p.id=c.payment_id
   JOIN students s ON s.id=p.student_id
   WHERE s.user_id=$1 AND c.environment=$2 AND c.provider_id IS NOT NULL
   ORDER BY c.due_date DESC,p.id DESC`,[req.user!.id,cfg.environment]);
  res.set('Cache-Control','no-store');
  res.json(rows.rows);
 });
 // Aluno pode consultar/cancelar somente a propria assinatura, sem acessar CPF do pagador.
 router.get('/my/subscriptions',async(req,res)=>{
  if(!config())return res.json([]);
  const rows=await pool.query(`SELECT b.id,b.status,b.amount,b.next_due_date,b.paid_until,b.cancelled_at
   FROM billing.subscriptions b JOIN students s ON s.id=b.student_id WHERE s.user_id=$1 ORDER BY b.created_at DESC`,[req.user!.id]);
  res.json(rows.rows);
 });
 router.post('/my/subscriptions/:id/cancel',async(req,res)=>{
  const cfg=config();if(!cfg)return res.sendStatus(409);
  if(!z.string().uuid().safeParse(req.params.id).success||req.body?.confirm!==true)return res.sendStatus(400);
  const own=(await pool.query('SELECT b.id FROM billing.subscriptions b JOIN students s ON s.id=b.student_id WHERE b.id=$1 AND s.user_id=$2',[req.params.id,req.user!.id])).rows[0];
  if(!own)return res.sendStatus(403);
  try{return res.json(await new Recurring(pool,cfg,apiFactory(cfg)).cancelSubscription(own.id));}
  catch{return res.status(409).json({message:'Cancelamento nao concluido. Consulte novamente; o historico foi preservado.'});}
 });
 router.use(async(req,res,next)=>{
  const user=(await pool.query('SELECT role::text FROM users WHERE id=$1',[req.user!.id])).rows[0];
  if(!user||!['admin','finance'].includes(user.role))return res.status(403).json({message:'Acesso financeiro restrito.'});
  if(user.role!=='admin'&&!(await pool.query("SELECT 1 FROM user_permissions WHERE user_id=$1 AND permission_key='finance'",[req.user!.id])).rows.length)return res.sendStatus(403);
  next();
 });
 router.get('/status',(_req,res)=>{const cfg=config();res.json({enabled:!!cfg,environment:cfg?.environment||'disabled',canCreate:cfg?.writes||false});});
 router.use((_req,res,next)=>{if(!config())return res.status(409).json({message:'Integracao Asaas desativada.'});next();});
 router.get('/payments',async(_req,res)=>{
  const rows=await pool.query(`SELECT p.id,p.student_id,s.full_name,mp.name AS plan_name,p.reference_month,p.value,p.due_date,p.status::text,
   y.name AS payer_name,c.provider_id,c.provider_status,c.review_required,c.invoice_url,c.environment,c.subscription_id
   FROM payments p JOIN students s ON s.id=p.student_id LEFT JOIN membership_plans mp ON mp.id=s.plan_id
   LEFT JOIN billing.student_payers sp ON sp.student_id=s.id LEFT JOIN billing.payers y ON y.id=sp.payer_id
   LEFT JOIN billing.charges c ON c.payment_id=p.id ORDER BY p.due_date DESC,p.id LIMIT 100`);
  res.json(rows.rows);
 });
 router.get('/subscriptions',async(_req,res)=>{
  res.json((await pool.query(`SELECT b.id,b.student_id,b.seed_payment_id,s.full_name,b.status,b.amount,b.next_due_date,b.first_due_date,b.paid_until,
    b.cancelled_at,b.review_required,b.provider_id,b.cancel_requested FROM billing.subscriptions b JOIN students s ON s.id=b.student_id ORDER BY b.created_at DESC LIMIT 100`)).rows);
 });
 router.post('/subscriptions/from-payment/:id',async(req,res)=>{
  if(!z.string().uuid().safeParse(req.params.id).success||req.body?.confirm!==true)return res.sendStatus(400);
  const cfg=config()!;
  try{res.json(await new Recurring(pool,cfg,apiFactory(cfg)).createSubscription(String(req.params.id),req.user!.id));}
  catch(e){res.status(409).json({message:e instanceof Error?e.message:'Assinatura nao criada.'});}
 });
 router.post('/subscriptions/:id/:action',async(req,res)=>{
  if(!z.string().uuid().safeParse(req.params.id).success||!['sync','cancel'].includes(String(req.params.action)))return res.sendStatus(400);
  if(req.params.action==='cancel'&&req.body?.confirm!==true)return res.sendStatus(400);
  const cfg=config()!,billing=new Recurring(pool,cfg,apiFactory(cfg));
  try{res.json(req.params.action==='cancel'?await billing.cancelSubscription(String(req.params.id)):await billing.syncSubscription(String(req.params.id)));}
  catch(e){res.status(409).json({message:e instanceof Error?e.message:'Operacao nao concluida.'});}
 });
 router.put('/students/:id/payer',async(req,res)=>{
  const input=z.object({name:z.string().trim().min(3).max(120),cpf:z.string().regex(/^\d{11}$/).refine(validCpf)}).strict().safeParse(req.body);
  if(!input.success||!z.string().uuid().safeParse(req.params.id).success)return res.status(400).json({message:'Informe nome e CPF valido do pagador.'});
  const db=await pool.connect();
  try{
   await db.query('BEGIN');
   if(!(await db.query('SELECT id FROM students WHERE id=$1 FOR UPDATE',[req.params.id])).rows.length)throw Error('Aluno nao encontrado.');
   await db.query('INSERT INTO billing.payers(name,cpf) VALUES($1,$2) ON CONFLICT(cpf) DO NOTHING',[input.data.name,input.data.cpf]);
   const payer=(await db.query('SELECT id,name FROM billing.payers WHERE cpf=$1',[input.data.cpf])).rows[0];
   if(payer.name!==input.data.name)throw Error('CPF ja cadastrado com outro nome. Revise o pagador existente.');
   await db.query(`INSERT INTO billing.student_payers(student_id,payer_id,updated_by) VALUES($1,$2,$3)
    ON CONFLICT(student_id) DO UPDATE SET payer_id=EXCLUDED.payer_id,updated_by=EXCLUDED.updated_by,updated_at=now()`,[req.params.id,payer.id,req.user!.id]);
   await db.query("INSERT INTO billing.audit(user_id,action) VALUES($1,'BIND_PAYER')",[req.user!.id]);
   await db.query('COMMIT');res.json({name:payer.name});
  }catch{await db.query('ROLLBACK');res.status(409).json({message:'Nao foi possivel vincular: confira aluno, CPF e nome do pagador existente.'});}
  finally{db.release();}
 });
 router.post('/payments/:id/:action',async(req,res)=>{
  if(!z.string().uuid().safeParse(req.params.id).success||!['pix','sync'].includes(String(req.params.action)))return res.sendStatus(400);
  const cfg=config()!,service=new Recurring(pool,cfg,apiFactory(cfg));
  try{
   const c=req.params.action==='pix'?await service.issue(String(req.params.id),req.user!.id):await service.reconcile(String(req.params.id));
   res.json({payment_id:c.payment_id,provider_status:c.provider_status,review_required:c.review_required,pix_payload:c.pix_payload,qr_image:c.qr_image,qr_expiration:c.qr_expiration,invoice_url:c.invoice_url});
  }catch(e){res.status(409).json({message:e instanceof Error?e.message:'Operacao nao concluida.'});}
 });
 return router;
}
