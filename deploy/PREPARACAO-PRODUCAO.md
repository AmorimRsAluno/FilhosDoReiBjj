# Preparacao para publicar — 09/12/2026

## Backup anterior a qualquer migracao

Snapshot Neon criado e consultado com sucesso:
- ID: snap-autumn-forest-at0tjto7
- Nome: pre-asaas-20261209
- Branch de origem: br-cold-snow-atfmzv3s (production)
- Projeto: weathered-silence-99809889
- Criado: 09/12/2026 15:56:13 America/Sao_Paulo
- Tamanho informado: 40124416 bytes. Sem expiracao explicita solicitada.

O snapshot permanece no Neon; nenhum dado de aluno foi salvo em Git ou transferido
ao Asaas. A existencia foi verificada; nao foi executado ensaio de restauracao.
Em recuperacao, primeiro restaurar como preview SEM --finalize e validar. Nunca
substituir production automaticamente, pois pagamentos posteriores podem ser perdidos.
Criar novo snapshot imediatamente antes da migracao se a publicacao ocorrer depois.

## Backend existente

Servico srv-d954of67r5hc73e177eg, repositorio AmorimRsAluno/FilhosDoReiBjj.
Base de recuperacao e29dfbfd091ddd47d5b15e7277c9ba7cf9374137.
Render ainda possui auto-deploy na main: publicar somente apos revisar esta branch.
Build: npm ci --include=dev && npm run build -w server
Start: npm run start -w server
Health: /api/health. Node 22 (22.20 ou superior), conforme .node-version/engines.
Nao substituir DATABASE_URL, JWT_SECRET ou CORS existentes.

Primeira publicacao: ASAAS_ENABLED=false, ASAAS_CREATE_ENABLED=false,
ASAAS_ALLOW_PRODUCTION=false e ASAAS_ENV=production.
Nao executar migracoes em build/start. 001 e 002 sao aplicadas separadamente,
somente apos preflight e novo backup, sem schema.sql ou seeds.

## Worker separado

Preparado, mas ainda NAO provisionado; nenhum plano pago contratado.
- Tipo: Background Worker, Node, uma instancia, mesma regiao oregon e mesmo commit do backend.
- Build: npm ci --include=dev && npm run build -w server
- Start: npm run asaas:worker:production -w server
- Desligamento: configurar janela adequada ao tempo de processamento; SIGTERM interrompe
  novas claims, termina a operacao atual e fecha conexoes. Claims incompletas expiram em 10 min.
- Segredos: DATABASE_URL atual (apenas para validar identidade do banco), ASAAS_DATABASE_URL
  direta, ASAAS_API_KEY, ASAAS_WEBHOOK_TOKEN. Nao precisa JWT_SECRET no worker.
- NODE_ENV=production, ASAAS_ENV=production. Ativar ASAAS_ENABLED/ASAAS_ALLOW_PRODUCTION
  somente quando o schema e os segredos estiverem validados; ASAAS_CREATE_ENABLED=false.
- Emissao bloqueada agora impede TODAS as escritas externas, inclusive cancelamentos.
- Worker consulta eventos pendentes e registra conclusao/falha de ciclos sem dados pessoais.
- Falha transitoria nao encerra o loop; --once termina com falha para diagnostico quando necessario.

## Webhook

Modelo em asaas-webhook.example.json, desativado. Preencher email de alertas monitorado
e token privado no momento da configuracao. Nao postar o modelo sem substituir placeholders.
Token exclusivo ja preparado fora do Git no arquivo privado de configuracao local.
Validar rota HTTPS publicada, token incorreto -> 401 e persistencia antes de habilitar.
O status 200 confirma persistencia; o worker faz a conciliacao consultando o provedor.
Validar logs e fila, sem criar cobranca para testar. Nao cadastrar webhook ativo na rota antiga.

## Dependencias e verificacoes

Overrides: qs 6.17.1, tar 8.1.6, unzipper 0.12.5, uuid 11.1.1 e glob 14.0.9.
Sem downgrade do ExcelJS, sem audit --force. Scripts npm portaveis Windows/Linux.
Audit: zero vulnerabilidades conhecidas no momento da revisao.
Regressoes cobrem exportacao/importacao XLSX em memoria, abertura ZIP, glob e tar.
Leitor streaming ExcelJS apresentou falha tambem na versao anterior; nao e usado
pelas rotas existentes e nao foi alterado como parte desta integracao.

Nenhuma publicacao, migracao produtiva ou cobranca e executada por estes arquivos.
Faltam ativacao controlada no Render, validacao HTTPS e observacao do worker hospedado.
