# Implantacao gradual da recorrencia PIX

Base confirmada no Render em 09/12/2026: AmorimRsAluno/FilhosDoReiBjj, main,
commit e29dfbfd091ddd47d5b15e7277c9ba7cf9374137, deploy dep-dccpvkrl550s739pe5fg.
Auto-deploy continua habilitado; merge na main pode publicar automaticamente.

## Fase inicial (sem cobrancas)

- Publicar primeiro com ASAAS_ENABLED=false. Nao exige tabelas billing nem conexao exclusiva.
- Preservar DATABASE_URL, JWT_SECRET, CORS e demais configuracoes existentes.
- Conferir saude, login, check-in e financeiro apos deploy. Nao executar db:setup/schema.sql.
- Verificar backup recuperavel e conflitos reais antes de executar as migracoes
  database/migrations/001_asaas.sql e 002_recorrencia_pix.sql, nessa ordem.
  Esses scripts nao sao executados pelo build nem ao iniciar a API.
- Guardar os segredos apenas no servidor: ASAAS_DATABASE_URL direta do mesmo banco,
  ASAAS_API_KEY de producao e ASAAS_WEBHOOK_TOKEN aleatorio exclusivo de 32+ caracteres.
- NODE_ENV=production, ASAAS_ENV=production, ASAAS_ALLOW_PRODUCTION=true apos revisao.
  Manter ASAAS_CREATE_ENABLED=false ate autorizacao de primeira assinatura identificada.
- Preflight: npm run asaas:preflight -w server, apos build. Somente consulta;
  nao mostra registros da conta nem aplica migracoes. Requer segredos configurados.

## Webhook e processamento

Depois de migracoes/preflight, ativar ASAAS_ENABLED e executar worker supervisionado
com mesmo codigo, banco, chave e ambiente: npm run asaas:worker:production -w server.
Nao depende de tsx/devDependencies em runtime. Dimensionar o recurso antes de contrata-lo.

URL da rota apos publicacao: https://filhosdoreibjj.onrender.com/api/billing/webhook.
Usar o token exclusivo no Asaas (nao a chave API). Eventos de pagamento e assinatura
devem ser persistidos antes de retornar 200; worker consulta o Asaas antes de dar baixa.
Testar entrega HTTPS, autenticacao, fila e recuperacao antes de liberar emissoes.
Modo canCreate=false bloqueia todas as escritas externas no Asaas, inclusive cancelamento.

## Validacao e recuperacao

npm run test:billing; npm run build -w server; npm run build -w client.
Testes usam dados ficticios em memoria e API injetada; nao usam banco real ou chave real.
As demos de navegador e scripts de criacao de banco laboratorial nao foram incluidos.
Em falha, bloquear novas emissoes e preservar billing/referencias Asaas. Nao apagar
registros para tentar cobrar novamente. Rollback de codigo nao desfaz pagamentos nem
triggers; revisar compatibilidade antes de retornar a um commit anterior.

Mensalidade recorrente PIX nao e debito automatico. Atraso nao bloqueia login/check-in.
Para menores, cadastrar o responsavel financeiro antes de emitir.

## Auditoria e backup atualizados

Dependencias revisadas: zero vulnerabilidades conhecidas no npm audit; 15 testes passaram
e build de frontend/backend passou. Snapshot de producao criado e consultado. Consulte
deploy/PREPARACAO-PRODUCAO.md para evidencias, limites e configuracao de publicacao.
