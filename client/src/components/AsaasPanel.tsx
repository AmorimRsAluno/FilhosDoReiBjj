import { useEffect,useState } from 'react';
import { request } from '../lib/api';
type Payment={id:string;student_id:string;full_name:string;plan_name:string;value:string;due_date:string;status:string;payer_name:string|null;provider_id:string|null;provider_status:string|null;review_required:boolean};
type Pix={provider_status:string;review_required:boolean;pix_payload?:string;qr_image?:string};
type Subscription={id:string;student_id:string;seed_payment_id:string;full_name:string;status:string;amount:string;first_due_date:string;next_due_date:string|null;paid_until:string|null;cancelled_at:string|null;cancel_requested:boolean;review_required:boolean;provider_id:string|null};
const date=(v:string|null)=>v?v.slice(0,10).split('-').reverse().join('/'):'—';
export default function AsaasPanel({token}:{token:string}){
 const [mode,setMode]=useState<{enabled:boolean;environment:string;canCreate:boolean}|null>(null);
 const [rows,setRows]=useState<Payment[]>([]),[selected,setSelected]=useState<Payment|null>(null);
 const [payer,setPayer]=useState({name:'',cpf:''}),[pix,setPix]=useState<Pix|null>(null);
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const [subscriptions,setSubscriptions]=useState<Subscription[]>([]);
 const [confirmation,setConfirmation]=useState<{kind:'create'|'cancel';id:string;text:string}|null>(null);
 async function load(){const [next,subs]=await Promise.all([request<Payment[]>('/billing/payments',token),request<Subscription[]>('/billing/subscriptions',token)]);setRows(next);setSubscriptions(subs);setSelected(previous=>previous?next.find(row=>row.id===previous.id)||null:null);}
 useEffect(()=>{let active=true;request<{enabled:boolean;environment:string;canCreate:boolean}>('/billing/status',token).then(async m=>{
  if(!active)return;setMode(m);if(m.enabled){const [r,s]=await Promise.all([request<Payment[]>('/billing/payments',token),request<Subscription[]>('/billing/subscriptions',token)]);if(active){setRows(r);setSubscriptions(s);}}
 }).catch(()=>{if(active)setMessage('Asaas indisponível ou sem permissão de acesso.');});return()=>{active=false;};},[token]);
 async function subscriptionAction(kind:'create'|'sync'|'cancel',id:string){
  setBusy(true);setMessage('');setPix(null);
  try{
   await request(kind==='create'?`/billing/subscriptions/from-payment/${id}`:`/billing/subscriptions/${id}/${kind}`,token,{method:'POST',body:JSON.stringify({confirm:kind!=='sync'})});
   setConfirmation(null);await load();setMessage(kind==='cancel'?'Cancelamento concluído. Histórico preservado.':kind==='create'?'Assinatura criada. Consulte as mensalidades geradas.':'Assinatura atualizada.');
  }catch(e){setMessage(e instanceof Error?e.message:'Operação não concluída. Consulte antes de repetir.');}
  finally{setBusy(false);}
 }
 const activeSubscription=selected?subscriptions.find(s=>s.student_id===selected.student_id&&!s.cancelled_at):undefined;
 async function action(kind:'pix'|'sync'){
  if(!selected)return;setBusy(true);setMessage('');
  try{setPix(await request<Pix>(`/billing/payments/${selected.id}/${kind}`,token,{method:'POST',body:'{}'}));await load();}
  catch(e){setMessage(e instanceof Error?e.message:'Não foi possível concluir.');}finally{setBusy(false);}
 }
 async function savePayer(e:React.FormEvent){
  e.preventDefault();if(!selected)return;setBusy(true);setMessage('');
  try{await request(`/billing/students/${selected.student_id}/payer`,token,{method:'PUT',body:JSON.stringify(payer)});await load();setSelected({...selected,payer_name:payer.name});setPayer({name:'',cpf:''});setMessage('Pagador vinculado. Confira os dados antes de gerar o PIX.');}
  catch(e){setMessage(e instanceof Error?e.message:'Falha ao vincular pagador.');}finally{setBusy(false);}
 }
 const money=(v:string)=>Number(v).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
 return <section className="rounded-xl border border-royal-line bg-black/20 p-5 space-y-4" aria-label="Cobranças Asaas">
  <h3 className="text-xl font-bold">Mensalidades por PIX · Asaas</h3>
  <p className="text-sm text-royal-muted">{mode?.enabled?(mode.environment==='sandbox'?'Ambiente de testes · sem pagamentos reais':'Conta real · confira pagador, valor e vencimento'):'Integração desativada. O financeiro atual continua disponível.'}</p>
  {message&&<p role="status" className="text-amber-300">{message}</p>}
  {mode?.enabled&&<>
   <button type="button" disabled={busy} className="rounded border px-3 py-2" onClick={()=>{setBusy(true);load().catch(()=>setMessage('Falha ao atualizar.')).finally(()=>setBusy(false));}}>Atualizar lista</button>
   <section aria-label="Assinaturas mensais" className="space-y-3">
    <h4 className="font-bold">Recorrência mensal por PIX</h4>
    <p className="text-sm text-royal-muted">Uma cobrança a cada mês; o aluno paga o PIX de cada mensalidade. Não é débito automático. Atrasos apenas sinalizam a pendência, sem bloquear login ou check-in.</p>
    {!subscriptions.length&&<p>Nenhuma assinatura cadastrada. Selecione uma mensalidade abaixo para começar.</p>}
    <div className="grid gap-3 md:grid-cols-2">{subscriptions.map(s=><article key={s.id} className="rounded border border-royal-line p-3 space-y-2">
     <h5 className="font-bold">{s.full_name} · {money(s.amount)}/mês</h5>
     <p>{s.cancelled_at?'Cancelada':s.cancel_requested?'Cancelamento pendente de confirmação':s.status==='ACTIVE'?'Ativa':s.status==='PREPARED'?'Preparação pendente':s.status}{s.review_required?' · Revisão necessária':''}</p>
     <p className="text-sm">Primeiro vencimento: {date(s.first_due_date)} · Próximo: {s.cancelled_at?'—':date(s.next_due_date)} · Período pago até: {date(s.paid_until)}</p>
     <div className="flex flex-wrap gap-3">
      <button className="underline" disabled={busy||!s.provider_id} onClick={()=>subscriptionAction('sync',s.id)}>Atualizar assinatura</button>
      {!s.provider_id&&!s.cancelled_at&&<button className="underline" disabled={busy||!mode.canCreate} onClick={()=>setConfirmation({kind:'create',id:s.seed_payment_id,text:'Retomar esta mesma assinatura pendente? O sistema consultará a referência existente antes de tentar emitir novamente.'})}>Retomar preparação</button>}
      <button className="underline" disabled={busy||!mode.canCreate||!!s.cancelled_at||!s.provider_id} onClick={()=>setConfirmation({kind:'cancel',id:s.id,text:`Cancelar a assinatura de ${s.full_name}? O Asaas também remove cobranças pendentes e vencidas da assinatura. Pagamentos recebidos e histórico serão preservados.`})}>Cancelar assinatura</button>
     </div>
    </article>)}</div>
   </section>
   {confirmation&&<div role="alertdialog" aria-modal="false" aria-label="Confirmar alteração de assinatura" className="rounded border border-amber-400 p-4 space-y-3">
    <p>{confirmation.text}</p><div className="flex gap-4"><button disabled={busy} className="rounded bg-royal-gold text-black px-3 py-2" onClick={()=>subscriptionAction(confirmation.kind,confirmation.id)}>Confirmar {confirmation.kind==='create'?'assinatura':'cancelamento'}</button><button disabled={busy} className="underline" onClick={()=>setConfirmation(null)}>Voltar</button></div>
   </div>}
   <div className="max-h-80 overflow-auto"><table className="w-full text-sm"><thead><tr><th className="text-left">Aluno / plano</th><th>Valor</th><th>Vencimento</th><th>Asaas</th><th>Ação</th></tr></thead><tbody>
    {rows.map(row=><tr className="border-t border-royal-line" key={row.id}><td className="py-3">{row.full_name}<small className="block text-royal-muted">{row.plan_name}</small></td><td className="text-center">{money(row.value)}</td><td className="text-center">{row.due_date.slice(0,10).split('-').reverse().join('/')}</td><td className="text-center">{row.review_required?'Revisão necessária':row.provider_status||'Não emitida'}</td><td className="text-center"><button className="underline" disabled={busy} onClick={()=>{setSelected(row);setPix(null);setPayer({name:'',cpf:''});setMessage('');}}>Detalhes</button></td></tr>)}
   </tbody></table>{!rows.length&&<p>Nenhuma mensalidade encontrada.</p>}</div>
   {selected&&<div className="rounded border border-royal-gold/40 p-4 space-y-3">
    <h4 className="font-bold">{selected.full_name} · {money(selected.value)} · {selected.due_date.slice(0,10).split('-').reverse().join('/')}</h4>
    <p>Pagador: {selected.payer_name||'Não cadastrado'}</p>
    {!selected.payer_name&&<form onSubmit={savePayer} className="flex flex-wrap gap-3">
     <p className="w-full text-sm">Para menores, informe o responsável financeiro. Em testes, use apenas dados fictícios.</p>
     <label>Nome do pagador<input className="block rounded bg-black/40 p-2" required minLength={3} value={payer.name} onChange={e=>setPayer({...payer,name:e.target.value})}/></label>
     <label>CPF do pagador<input className="block rounded bg-black/40 p-2" required inputMode="numeric" maxLength={11} pattern="[0-9]{11}" autoComplete="off" value={payer.cpf} onChange={e=>setPayer({...payer,cpf:e.target.value.replace(/\D/g,'')})}/></label>
     <button className="rounded border px-3" disabled={busy} type="submit">Vincular pagador</button>
    </form>}
    {activeSubscription&&<p className="text-sm text-amber-300">Este aluno já possui uma recorrência em andamento. Use as cobranças geradas pela assinatura.</p>}
    <button className="rounded border px-3 py-2" disabled={busy||!mode.canCreate||!selected.payer_name||selected.status==='paid'||selected.review_required||!!selected.provider_id||!!activeSubscription} onClick={()=>setConfirmation({kind:'create',id:selected.id,text:`Criar assinatura mensal de ${money(selected.value)} para ${selected.full_name}, pagador ${selected.payer_name}, primeiro vencimento ${date(selected.due_date)}? Serão geradas novas mensalidades por PIX até o cancelamento.`})}>Criar assinatura mensal PIX</button>
    <div className="flex flex-wrap gap-3"><button className="rounded bg-royal-gold text-black px-3 py-2" disabled={busy||(!selected.provider_id&&(!mode.canCreate||!!activeSubscription))||!selected.payer_name||selected.status==='paid'||selected.review_required} onClick={()=>action('pix')}>{busy?'Processando…':selected.provider_id?'Consultar PIX existente':'Gerar PIX desta mensalidade'}</button>
    <button className="rounded border px-3 py-2" disabled={busy||!selected.provider_id} onClick={()=>action('sync')}>Consultar pagamento</button>
    <button className="underline" disabled={busy} onClick={()=>{setSelected(null);setPix(null);}}>Fechar</button></div>
    {pix&&<div><p>Asaas: {pix.provider_status}{pix.review_required?' · Revisão necessária':''}</p>{!pix.review_required&&!['RECEIVED','CONFIRMED'].includes(pix.provider_status)&&pix.pix_payload&&<>
     {pix.qr_image&&<img className="mt-3 bg-white p-2" width={220} height={220} alt="QR Code PIX da mensalidade" src={`data:image/png;base64,${pix.qr_image}`}/>}
     <textarea aria-label="PIX copia e cola" className="w-full bg-black/40 p-2 mt-3" readOnly value={pix.pix_payload}/>
     <button className="underline" onClick={()=>navigator.clipboard.writeText(pix.pix_payload!).then(()=>setMessage('PIX copiado.')).catch(()=>setMessage('Selecione e copie o código manualmente.'))}>Copiar PIX</button>
    </>}</div>}
   </div>}
  </>}
 </section>;
}
