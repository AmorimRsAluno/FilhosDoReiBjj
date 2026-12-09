export type Config={environment:'sandbox'|'production';key:string;webhook:string;writes:boolean;base:string};
export function config(env:NodeJS.ProcessEnv=process.env):Config|null {
 if(env.ASAAS_ENABLED!=='true')return null;
 const environment=env.ASAAS_ENV;
 if(environment!=='sandbox'&&environment!=='production')throw Error('ASAAS_ENV invalido.');
 if(environment==='production'&&(env.ASAAS_ALLOW_PRODUCTION!=='true'||env.NODE_ENV!=='production'))throw Error('Ativacao real bloqueada.');
 const key=env.ASAAS_API_KEY||'',webhook=env.ASAAS_WEBHOOK_TOKEN||'';
 if(!key.startsWith(environment==='sandbox'?'$aact_hmlg_':'$aact_prod_'))throw Error('Chave e ambiente incompatíveis.');
 if(webhook.length<32||key===webhook)throw Error('Configure token exclusivo do webhook com pelo menos 32 caracteres.');
 return {environment,key,webhook,writes:env.ASAAS_CREATE_ENABLED==='true',base:environment==='sandbox'?'https://api-sandbox.asaas.com/v3':'https://api.asaas.com/v3'};
}
export type Api=(method:string,path:string,body?:unknown)=>Promise<any>;
export function provider(c:Config):Api {
 return async(method,path,body)=>{
  if(!/^\/(customers|payments|subscriptions)([/?]|$)/.test(path)||path.includes('..')||!['GET','POST','DELETE'].includes(method))throw Error('Operacao bloqueada.');
  if(method==='DELETE'&&!/^\/subscriptions\/sub_[\w-]+$/.test(path))throw Error('Exclusao bloqueada.');
  if(method!=='GET'&&!c.writes)throw Error('Operacoes de escrita no Asaas estao desativadas.');
  let r:Response;
  try {r=await fetch(c.base+path,{method,redirect:'error',signal:AbortSignal.timeout(15000),headers:{access_token:c.key,'Content-Type':'application/json','User-Agent':'FilhosDoRei-Billing/1.0'},body:body?JSON.stringify(body):undefined});}
  catch {throw Error('Resultado de rede incerto. Consulte a mesma mensalidade; nao recrie o registro.');}
  if(!r.ok)throw Error(`Asaas HTTP ${r.status}; operacao preservada para revisao.`);
  return r.json();
 };
}
