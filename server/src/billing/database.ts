import pg from 'pg';

// Session advisory locks require a direct connection, never Neon transaction pooling.
export function billingDatabaseConfig(env:NodeJS.ProcessEnv=process.env):pg.PoolConfig|null {
 if(env.ASAAS_ENABLED!=='true')return null;
 let direct:URL,main:URL;
 try{direct=new URL(env.ASAAS_DATABASE_URL||'');main=new URL(env.DATABASE_URL||'');}
 catch{throw Error('Configure DATABASE_URL e ASAAS_DATABASE_URL direta para o mesmo banco.');}
 if(![direct,main].every(u=>['postgres:','postgresql:'].includes(u.protocol)))throw Error('Protocolo PostgreSQL exigido.');
 if(direct.hostname.includes('-pooler'))throw Error('ASAAS_DATABASE_URL nao aceita pooler: locks exigem conexao direta.');
 const host=(u:URL)=>u.hostname.endsWith('.neon.tech')?u.hostname.replace('-pooler.','.'):u.hostname;
 if(host(direct)!==host(main)||direct.pathname!==main.pathname||(direct.port||'5432')!==(main.port||'5432'))
  throw Error('Asaas e sistema devem apontar para o mesmo banco e endpoint.');
 return {connectionString:direct.toString(),max:5,connectionTimeoutMillis:15000,idleTimeoutMillis:30000,
  application_name:'filhos-do-rei-asaas',
  ssl:env.DATABASE_SSL==='true'||env.PGSSLMODE==='require'?{rejectUnauthorized:env.DATABASE_SSL_REJECT_UNAUTHORIZED!=='false'}:undefined};
}
export function createBillingPool(env:NodeJS.ProcessEnv=process.env):pg.Pool|null {
 const options=billingDatabaseConfig(env);
 return options?new pg.Pool(options):null;
}
