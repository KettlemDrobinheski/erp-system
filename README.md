# ERP System

Fundação da API central para gestão de pequenos comércios. O [planejamento da arquitetura](docs/arquitetura.md) descreve os módulos futuros e o isolamento por empresa.

## Estrutura

```text
apps/
  backend/
    src/
      config/     # Leitura e validação das variáveis de ambiente
      health/     # Módulo de health check
    test/         # Teste HTTP com Vitest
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
- Um **service** fornece comportamento que pode ser chamado pelo controller ou por outros componentes. `HealthService` devolve o estado da aplicação.

O Nest cria o service e o entrega ao controller por meio do construtor. Esse mecanismo é a **injeção de dependências**. O decorator `@Inject(HealthService)` indica explicitamente qual serviço o Nest deve entregar.

A validação global transforma dados recebidos para classes DTO quando aplicável e rejeita campos sem regras de validação nesses DTOs. O filtro padrão do Nest responde a exceções HTTP com o status correspondente. Falhas inesperadas são registradas no servidor e retornam uma mensagem genérica com HTTP 500.

## Executar em desenvolvimento

Use Node.js 22 a partir da versão 22.12, com Corepack disponível. Execute na raiz:

```powershell
node --version
corepack yarn --version
corepack yarn install --immutable
corepack yarn start:dev
```

O comando `start:dev` compila o projeto e inicia o servidor. Para aplicar alterações no código, encerre com `Ctrl+C` e execute o comando novamente.

Para alterar host ou porta, copie `apps/backend/.env.example` para `apps/backend/.env` antes de iniciar. Os padrões são `127.0.0.1` e `3000`. Variáveis já definidas no processo têm precedência sobre o arquivo.

- Swagger UI em <http://127.0.0.1:3000/api/docs>. Abra **Health**, selecione **Try it out** e clique em **Execute**.
- Contrato OpenAPI em JSON em <http://127.0.0.1:3000/api/docs-json>.
- Health check em <http://127.0.0.1:3000/api/v1/health>, com resposta HTTP 200 e corpo `{"status":"ok"}`. Ele verifica se a API HTTP responde.

Para executar a versão compilada:

```powershell
corepack yarn build
corepack yarn start
```

## Testar e diagnosticar

```powershell
Invoke-RestMethod http://127.0.0.1:3000/api/v1/health
corepack yarn test
```

O primeiro comando testa manualmente o servidor em execução. O segundo verifica os tipos e executa o teste automatizado. O Vitest abre a aplicação em uma porta livre, confere o status e o JSON da resposta e encerra o servidor de teste.

| Sintoma | Como diagnosticar |
| --- | --- |
| `EADDRINUSE` | Verifique a porta com `Get-NetTCPConnection -LocalPort 3000 -State Listen` ou escolha outra em `apps/backend/.env`. |
| Erro de configuração de `PORT` | Confira se o valor é um inteiro entre 1 e 65535. Verifique também `$env:PORT`. |
| HTTP 404 | Confira o caminho completo `/api/v1/health` e a porta usada na inicialização. |
| Conexão recusada | Confira se o servidor iniciou e se o endereço e a porta correspondem aos valores configurados. |
| Yarn incorreto | Rode `corepack yarn --version` na raiz. O resultado esperado é `4.19.0`. |
| `EPERM` ao gravar no cache global durante a instalação | Para a sessão atual do PowerShell, use `$env:YARN_ENABLE_GLOBAL_CACHE='false'` e `$env:YARN_ENABLE_MIRROR='false'`, depois repita a instalação. |

Os exercícios de debugging serão acrescentados posteriormente em ambientes isolados.
