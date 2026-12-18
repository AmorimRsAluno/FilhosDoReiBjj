import { useEffect, useState } from 'react';
import { ArrowUpRight, RefreshCw, ShieldCheck, CreditCard } from 'lucide-react';
import { request } from '../lib/api';
import { FinanceTabs, FinancePagination, financeDate } from './FinanceLayout';
import { formatMonthValue } from '../utils/financeMonth';
import { chargeState, paymentLink } from '../utils/asaasStudent';

type Charge = { id: string; reference_month: string; value: string; due_date: string; paid_at: string | null; provider_status: string | null; review_required: boolean; invoice_url: string | null; synced_at: string | null };
const money = (value: number | string) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value));

export default function StudentAsaasFinance({ token }: { token: string }) {
  const [data, setData] = useState<Charge[] | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    request<Charge[]>('/billing/my/payments', token).then(rows => {
      if(active) setData(rows);
    }).catch(() => {
      if(active) setError('Não foi possível atualizar suas cobranças. Tente novamente em instantes.');
    }).finally(() => { if(active) setLoading(false); });
    return () => { active = false; };
  }, [token, refresh]);
  // Refresh on return from the payment page; no background requests while hidden.
  useEffect(() => {
    const onVisible = () => { if(document.visibilityState === 'visible') setRefresh(n => n + 1); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);
  const rows = data ?? [];
  const pending = rows.filter(c => chargeState(c).payable);
  const paid = rows.filter(c => chargeState(c).group === 'paid');
  const next = [...pending].sort((a,b) => a.due_date.localeCompare(b.due_date))[0];
  const filtered = rows.filter(c => filter === 'all' || chargeState(c).group === filter);
  const visiblePage = Math.min(page, Math.max(0, Math.ceil(filtered.length / 8) - 1));
  const openPayment = (c: Charge) => {
    const link = !loading && !error && chargeState(c).payable ? paymentLink(c.invoice_url) : null;
    return link ? <a className="student-asaas-pay" href={link} target="_blank" rel="noopener noreferrer">Pagar no Asaas <ArrowUpRight size={17} /></a> : <p className="finance-muted">{chargeState(c).payable ? 'Pagamento indisponível no momento. Atualize a lista ou fale com a academia.' : 'Nenhuma ação de pagamento necessária nesta cobrança.'}</p>;
  };
  return <div className="finance-workspace">
    <header className="finance-header"><div><p className="finance-eyebrow">Seu financeiro</p><h1>Mensalidades</h1><p>Pagamentos e confirmações integrados ao Asaas.</p></div>
      <button type="button" className="student-asaas-refresh" disabled={loading} onClick={() => setRefresh(n => n+1)}><RefreshCw size={16} />{loading ? 'Atualizando…' : 'Atualizar pagamentos'}</button>
    </header>
    <p className="finance-notice"><ShieldCheck size={18} /> A confirmação é automática após o processamento do pagamento. Você não precisa enviar comprovante nem marcar “Já paguei”.</p>
    {error && <p role="alert" className="finance-notice">{error}</p>}
    {loading && !data && <p role="status" className="finance-empty">Consultando suas cobranças…</p>}
    {data && <>
      <div className="finance-student-hero">
        <section className="finance-next"><p className="finance-eyebrow">{next ? 'Próxima mensalidade' : 'Suas cobranças'}</p>
          {next ? <><h2>{formatMonthValue(next.reference_month)}</h2><p className="finance-amount">{money(next.value)}</p><p className="finance-muted">Vencimento em {financeDate(next.due_date)} · {chargeState(next).label}</p><div className="finance-actions">{openPayment(next)}</div></> : <><h2>{!rows.length ? 'Nenhuma cobrança emitida' : 'Nenhuma cobrança disponível para pagamento'}</h2><p className="finance-muted mt-3">{!rows.length ? 'As mensalidades aparecerão aqui quando a academia emitir sua cobrança ou ativar sua assinatura no Asaas.' : 'Consulte o histórico abaixo para acompanhar confirmações e outras situações.'}</p></>}
        </section>
        <section className="finance-student-summary" aria-label="Resumo Asaas"><p className="finance-eyebrow">Cobranças Asaas</p><div><span>Em aberto</span><strong>{money(pending.reduce((n,c)=>n+Number(c.value),0))}</strong></div><div><span>Pagamentos confirmados</span><strong>{paid.length}</strong></div><p className="finance-muted">Na recorrência por PIX, uma nova cobrança é emitida a cada ciclo. Você realiza o pagamento de cada mensalidade.</p></section>
      </div>
      <section className="finance-panel"><div className="finance-panel-heading"><div><p className="finance-eyebrow">Acompanhamento</p><h2>Histórico de cobranças</h2></div><CreditCard size={22} /></div>
        <FinanceTabs label="Filtrar cobranças Asaas" value={filter} onChange={v=>{setFilter(v);setPage(0);}} items={[{id:'all',label:'Todas'},{id:'open',label:'Em aberto',count:pending.length},{id:'paid',label:'Confirmadas',count:paid.length},{id:'other',label:'Outras situações'}]} />
        <div role="tabpanel" aria-label="Cobranças Asaas filtradas">
          {!filtered.length && <p className="finance-empty">Nenhuma cobrança nesta seleção.</p>}
          {filtered.slice(visiblePage*8,visiblePage*8+8).map(c => <details className="finance-history-item" key={c.id}><summary><div><strong>{formatMonthValue(c.reference_month)}</strong><small>Vencimento {financeDate(c.due_date)}</small></div><div><strong>{money(c.value)}</strong><span className="finance-status">{chargeState(c).label}</span></div></summary><div className="finance-history-detail">
            {chargeState(c).group === 'paid' && c.paid_at && <p className="finance-muted">Pagamento registrado em {financeDate(c.paid_at)}</p>}
            {c.review_required && <p className="finance-notice">A academia está conferindo esta cobrança. Não realize um novo pagamento.</p>}
            {chargeState(c).payable && openPayment(c)}
            <p className="finance-muted mt-3">Última atualização: {c.synced_at ? financeDate(c.synced_at) : 'Aguardando sincronização'}</p>
          </div></details>)}
        </div><FinancePagination page={visiblePage} total={filtered.length} pageSize={8} onChange={setPage} />
      </section>
    </>}
    <p className="finance-muted">Cobranças anteriores à integração não são disponibilizadas para pagamento aqui. Para consultar esses registros, fale com a academia.</p>
  </div>;
}
