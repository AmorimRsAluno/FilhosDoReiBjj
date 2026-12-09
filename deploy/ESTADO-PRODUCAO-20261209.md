# Estado da publicacao em 09/12/2026

## Backend publicado

- Commit em main: c693965767be90540ab7f0df85128bf8ec6e50b6.
- Render: srv-d954of67r5hc73e177eg.
- Deploy final: dep-dccqjrjl550s739rjq6g, live em 09/12/2026 16:21:02 America/Sao_Paulo.
- ASAAS_ENV=production, ASAAS_ENABLED=true, ASAAS_ALLOW_PRODUCTION=true.
- ASAAS_CREATE_ENABLED=false: emissao, criacao de pagadores/assinaturas e cancelamento externo bloqueados.
- Segredos Asaas configurados no Render; DATABASE_URL, JWT_SECRET e CORS existentes preservados.
- Nenhum plano de infraestrutura contratado ou alterado.

## Banco

- Snapshot preservado: snap-autumn-forest-at0tjto7, pre-asaas-20261209, 15:56:13 America/Sao_Paulo.
- Segunda tentativa de snapshot recusada pelo Neon: snapshots limit exceeded. Backup anterior nao foi removido.
- Migracoes 001 e 002 aplicadas juntas em transacao, lock_timeout=2s, statement_timeout=30s.
- Sem schema.sql, seeds, importacao de alunos ou geracao de cobrancas.
- Apos migracao: zero billing.charges, billing.subscriptions e billing.events.
- Restauracao do snapshot nao foi ensaiada.

## Webhook cadastrado, DESATIVADO

- ID: df68739d-ff46-48c9-bedc-8a304b870e45.
- URL: https://filhosdoreibjj.onrender.com/api/billing/webhook.
- Email de alertas definido pelo usuario durante a configuracao; nao e segredo de autenticacao.
- Token exclusivo confirmado na criacao; nao armazenado neste repositorio.
- enabled=false, sendType=SEQUENTIALLY.
- Nao habilitar entrega antes de hospedar e validar o worker.

## Worker pendente por escolha do usuario

- Blueprint: exs-dccqiss0916s738nbr60, arquivo deploy/render-worker.yaml.
- Plano minimo: 0.5c-512mb, US$ 7/mes na consulta de 09/12/2026.
- Planejamento recusado pelo Render com need_payment_info; nenhum worker criado.
- Usuario escolheu deixar pendente, sem cadastrar forma de pagamento nesta etapa.
- Para retomar: planejar novamente o Blueprint, revisar proposta, aprovar e fornecer segredos pelo mecanismo privado do Render.
- Manter ASAAS_CREATE_ENABLED=false durante toda a validacao.

## Verificacao e limites

- Render confirmou deploy live e inicializacao da API.
- Backend /api/health e pagina inicial do frontend responderam HTTP 200.
- Rota privada sem login: 401. Webhook com token incorreto: 401.
- Webhook com token correto e evento vazio: 503, rejeitado sem persistir dados ficticios.
- Preflight CORS do frontend: 204 com origem correta.
- Nenhum login real, check-in ou pagamento foi realizado para testar.
- Recepcao de evento financeiro valido, processamento hospedado e conciliacao completa ainda pendentes.
- Nao considerar a integracao financeira operacional enquanto o worker e a entrega do webhook estiverem pendentes.

## Recuperacao

Primeiro desabilitar a integracao com ASAAS_ENABLED=false e novo deploy, preservando a emissao bloqueada.
Codigo anterior: e29dfbfd091ddd47d5b15e7277c9ba7cf9374137.
Nao remover automaticamente tabelas/migracoes nem restaurar o snapshot sobre o banco ativo: isso pode perder alteracoes posteriores.
