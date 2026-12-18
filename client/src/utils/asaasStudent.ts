export function chargeState(c: {provider_status: string | null; review_required: boolean}) {
  if(c.review_required) return {group:'other',label:'Em conferência',payable:false};
  if(['RECEIVED','CONFIRMED'].includes(c.provider_status ?? '')) return {group:'paid',label:c.provider_status === 'CONFIRMED' ? 'Pagamento confirmado' : 'Pago',payable:false};
  if(['PENDING','OVERDUE'].includes(c.provider_status ?? '')) return {group:'open',label:c.provider_status === 'OVERDUE' ? 'Em atraso' : 'Aguardando pagamento',payable:true};
  const labels: Record<string,string> = {DELETED:'Cancelada',REFUNDED:'Estornada',REFUND_IN_PROGRESS:'Estorno em processamento',REFUND_REQUESTED:'Estorno solicitado'};
  return {group:'other',label:labels[c.provider_status ?? ''] ?? 'Aguardando atualização',payable:false};
}
export function paymentLink(value: string | null): string | null {
  try {
    const url = new URL(value ?? '');
    if(url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    if(url.hostname !== 'asaas.com' && !url.hostname.endsWith('.asaas.com')) return null;
    return url.href;
  } catch { return null; }
}
