# ERP System

Fundação da API central para gestão de pequenos comércios. O [planejamento da arquitetura](docs/arquitetura.md) descreve os módulos futuros e o isolamento por empresa.

O [planejamento de implantação](docs/implantacao.md) descreve as modalidades futuras ERP Desktop On-Premise e ERP Cloud Multi-Tenant SaaS.

## Estrutura

```text
apps/
  backend/
    prisma/       # Schema e migrações do banco
    src/
      config/     # Leitura e validação das variáveis de ambiente
      auth/       # Autenticação e gestão de sessões
      organization/ # Empresas, filiais, vínculos, papéis e provisionamento
      products/   # Catálogo, preços por filial e importação
      suppliers/  # Fornecedores, representantes e condições de fornecimento
      health/     # Módulo de health check
      prisma/     # Integração do Prisma Client ao NestJS
    test/         # Testes HTTP e de configuração com Vitest
  frontend/       # Workspace reservado ao ERP administrativo web
  pdv/            # Workspace reservado ao PDV desktop
packages/
  shared/         # Workspace reservado a código compartilhado
docs/             # Arquitetura e módulos planejados
```

O manifesto da raiz identifica os workspaces. Cada workspace declara suas próprias dependências, e o Yarn grava as versões resolvidas no `yarn.lock` da raiz. O Corepack usa o campo `packageManager` para selecionar Yarn 4.19.0, e o Yarn instala os pacotes em `node_modules`.

## Como o NestJS atende uma requisição

`main.ts` lê a configuração e inicia o servidor. `application.ts` cria a aplicação com `AppModule`, registra o prefixo `/api/v1`, o Swagger e a validação global.

- Um **módulo** agrupa componentes. `AppModule` importa `HealthModule`, que registra o controller e o service.
- Um **controller** mapeia uma requisição HTTP para um método. `HealthController` atende `GET /api/v1/health` e delega a consulta ao service.
- Um **service** fornece comportamento que pode ser chamado pelo controller ou por outros componentes. `HealthService` devolve o estado da aplicação e delega a consulta de prontidão ao `PrismaService`.

O Nest cria o service e o entrega ao controller por meio do construtor. Esse mecanismo é a **injeção de dependências**. O decorator `@Inject(HealthService)` indica explicitamente qual serviço o Nest deve entregar.

A validação global transforma dados recebidos para classes DTO quando aplicável e rejeita campos sem regras de validação nesses DTOs. O filtro padrão do Nest responde a exceções HTTP com o status correspondente. Falhas inesperadas são registradas no servidor e retornam uma mensagem genérica com HTTP 500.

## Executar em desenvolvimento

Use Node.js 22 a partir da versão 22.12, Corepack e Docker Desktop com contêineres Linux. O back-end usa NestJS 11, TypeScript 5.9, Prisma ORM 7.10.1 e PostgreSQL 17.12. Execute na raiz do monorepo.

```powershell
node --version
corepack yarn --version
corepack yarn install --immutable
if (-not (Test-Path apps/backend/.env)) {
  Copy-Item apps/backend/.env.example apps/backend/.env
}
```

Na configuração inicial, preencha `POSTGRES_PASSWORD` em `apps/backend/.env` com uma senha exclusiva de desenvolvimento. Se já houver um `.env`, edite-o diretamente. Confira a porta escolhida antes de iniciar o Compose com `Get-NetTCPConnection -LocalPort 5433 -State Listen`. Se já estiver em uso, ajuste `POSTGRES_PORT`. Para ativar os endpoints de autenticação, configure a chave JWT e crie a primeira conta conforme o [guia de autenticação](docs/autenticacao.md).

```powershell
docker compose --env-file apps/backend/.env up -d --wait
corepack yarn workspace @erp-system/backend db:migrate:deploy
corepack yarn start:dev
```

O comando `start:dev` compila o projeto e inicia o servidor. Para aplicar alterações no código, encerre com `Ctrl+C` e execute o comando novamente.

Variáveis já definidas no processo têm precedência sobre o arquivo. Os padrões de `HOST` e `PORT` da API são `127.0.0.1` e `3000`. O arquivo `.env` é ignorado pelo Git.

- Swagger UI em <http://127.0.0.1:3000/api/docs>. Abra **Health**, selecione **Try it out** e clique em **Execute**.
- Contrato OpenAPI em JSON em <http://127.0.0.1:3000/api/docs-json>.
- Health check em <http://127.0.0.1:3000/api/v1/health>, com resposta HTTP 200 e corpo `{"status":"ok"}`. Ele verifica se a API HTTP responde.
- Prontidão em <http://127.0.0.1:3000/api/v1/health/ready>, com HTTP 200 e `{"status":"ok","database":"up"}` quando a consulta ao PostgreSQL funciona, ou HTTP 503 e `{"status":"unavailable","database":"down"}` quando falha.

Para executar a versão compilada:

```powershell
corepack yarn build
corepack yarn start
```

Para pausar o banco, use `docker compose --env-file apps/backend/.env stop`. Para encerrar o ambiente e manter os dados no volume, use `docker compose --env-file apps/backend/.env down`. Consulte o [guia de persistência](docs/persistencia.md) para trabalhar com variáveis, migrações, Prisma Studio e pgAdmin.

## Testar e diagnosticar

```powershell
Invoke-RestMethod http://127.0.0.1:3000/api/v1/health
Invoke-RestMethod http://127.0.0.1:3000/api/v1/health/ready
corepack yarn lint
corepack yarn test
```

Os dois primeiros comandos consultam a API em execução. O lint verifica o código com ESLint. O comando de testes gera o Prisma Client, verifica os tipos em modo estrito e roda o Vitest. O teste HTTP abre a aplicação em uma porta livre, confere o status e o JSON da resposta e encerra o servidor de teste.

| Sintoma | Como diagnosticar |
| --- | --- |
| `EADDRINUSE` | Verifique a porta com `Get-NetTCPConnection -LocalPort 3000 -State Listen` ou escolha outra em `apps/backend/.env`. |
| Erro de configuração de `PORT` | Confira se o valor é um inteiro entre 1 e 65535. Verifique também `$env:PORT`. |
| HTTP 404 | Confira o caminho completo `/api/v1/health` e a porta usada na inicialização. |
| Conexão recusada | Confira se o servidor iniciou e se o endereço e a porta correspondem aos valores configurados. |
| Yarn incorreto | Rode `corepack yarn --version` na raiz. O resultado esperado é `4.19.0`. |
| `EPERM` ao gravar no cache global durante a instalação | Para a sessão atual do PowerShell, use `$env:YARN_ENABLE_GLOBAL_CACHE='false'` e `$env:YARN_ENABLE_MIRROR='false'`, depois repita a instalação. |

## Etapa 04

Consulte [gestão multiempresa](docs/multiempresa.md) para a modelagem, as rotas e os testes, [permissões](docs/permissoes.md) para a matriz e a delegação, e [provisionamento](docs/provisionamento.md) para a primeira empresa e a administração de plataforma. As alterações sensíveis são registradas na [trilha de auditoria](docs/auditoria.md). O [planejamento do PDV](docs/pdv-fechamento.md) descreve os requisitos futuros de fechamento, conferência e relatórios.

## Etapa 05 — Produtos, Categorias e Fornecedores

O [guia de produtos](docs/produtos.md) cobre classificação, categorias, marcas, unidades, preços, promoções e preparação fiscal. O [guia de importação](docs/importacao-produtos.md) detalha o modelo CSV e XLSX, a validação em duas fases e o teste de upgrade. O [guia de fornecedores](docs/fornecedores.md) descreve o cadastro, contatos, condições por filial e a comparação de fornecimento. Aplique a migração de fornecedores ao banco local somente após aprovação.

## Etapa 06 — Controle de Estoque

O [guia de estoque](docs/estoque.md) descreve saldos, movimentos, inventários, transferências, custos, endpoints e os resultados da validação em PostgreSQL 17.12.

## Etapa 07 — Clientes e segurança do crediário próprio

O [guia de clientes](docs/clientes.md) cobre cadastro, privacidade, alçadas de crédito, compradores e PIN, além da importação cadastral. PDV, vendas, reservas de crédito, contas a receber e importação de dívidas permanecem no planejamento.

A Etapa 07 está concluída no ambiente de desenvolvimento. A migração `20261206000600_customers_credit` foi aplicada somente ao `erp_dev` local. A [matriz de revisão](docs/clientes-revisao.md) registra a cobertura e as pendências de homologação.

## Etapa 08 — Vendas e sistema de caixa (PDV)

O backend versionado inclui terminais, sessões de caixa, vendas, pagamentos registrados manualmente, crediário, sangrias, fechamento cego, devoluções e relatórios operacionais. A migração `20261206000700_pos_sales` foi aplicada e validada em `erp_dev`. [Operação e validação do PDV](docs/pdv.md) · [Vendas](docs/vendas.md) · [Pagamentos e crediário](docs/pagamentos.md)
