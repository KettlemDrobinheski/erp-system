# Persistência do back-end

O NestJS fornece uma instância de `PrismaService` por aplicação. O serviço compartilha um Prisma Client com o adaptador PostgreSQL `@prisma/adapter-pg` e seu pool de conexões. A conexão é aberta sob demanda e o Nest fecha o pool ao encerrar a aplicação. O endpoint de prontidão executa `SELECT 1` pelo mesmo cliente, com limites para obter uma conexão e receber a resposta da consulta. O endpoint de vida consulta apenas a API. Se não houver configuração de banco, a API pode responder ao endpoint de vida e retorna HTTP 503 na prontidão.

## Configuração local

Copie o `apps/backend/.env.example` para `apps/backend/.env` na primeira configuração. Use o mesmo arquivo com `docker compose --env-file apps/backend/.env` na raiz do repositório. Os comandos Yarn executam o back-end e o Prisma CLI em seu workspace, onde ambos carregam o `.env`.

| Variável | Uso |
| --- | --- |
| `HOST`, `PORT` | Endereço e porta da API. Padrões `127.0.0.1` e `3000`. |
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` | Configuração inicial do contêiner e da conexão local. Preencha os três campos. |
| `POSTGRES_PORT` | Porta do Windows publicada em loopback. Padrão `5433`. A porta dentro do contêiner é `5432`. |
| `DATABASE_URL` | URL opcional para substituir a conexão local no NestJS e na CLI. Use o protocolo `postgresql://` com host, usuário e banco. Codifique caracteres especiais nos componentes de uma URL escrita manualmente. |

Com `DATABASE_URL` vazia, o back-end e o Prisma CLI montam a URL usando as variáveis locais e codificam os componentes. O Compose usa as variáveis `POSTGRES_*` mesmo quando há uma URL explícita.

## Docker, migrações e Studio

Execute na raiz do repositório.

```powershell
docker compose --env-file apps/backend/.env config --quiet
docker compose --env-file apps/backend/.env up -d --wait
docker compose --env-file apps/backend/.env ps
corepack yarn workspace @erp-system/backend db:generate
corepack yarn workspace @erp-system/backend db:validate
corepack yarn workspace @erp-system/backend db:migrate:deploy
corepack yarn workspace @erp-system/backend db:migrate:status
corepack yarn workspace @erp-system/backend db:studio
```

`db:migrate:deploy` aplica os arquivos de migração pendentes. O PostgreSQL mantém o registro em `_prisma_migrations`. A migração inicial executa `SELECT 1` e estabelece um histórico versionado com o schema de domínio ainda vazio. Para criar futuras migrações depois de alterar o schema, use `corepack yarn workspace @erp-system/backend db:migrate:dev --name nome_da_alteracao` em um banco de desenvolvimento. Revise o SQL gerado antes de compartilhá-lo. Se houver um aviso de reset, cancele e investigue o desvio no histórico.

O Prisma Studio é uma interface local de inspeção e edição. Abra o endereço exibido no terminal e encerre com `Ctrl+C`. A migração da Etapa 03 adiciona as tabelas `User` e `Session`, índices e a chave estrangeira entre elas. A migração inicial continua no histórico.

A migração da Etapa 04 adiciona o schema multiempresa, o catálogo inicial de permissões e a proteção da trilha de auditoria. Valide-a primeiro com PostgreSQL descartável. O deploy no banco definitivo requer aprovação.

Para pausar ou encerrar o ambiente, use respectivamente `docker compose --env-file apps/backend/.env stop` ou `docker compose --env-file apps/backend/.env down`. O volume nomeado `erp-system_postgres_data` guarda o diretório de dados entre inicializações. Use `up -d --wait` para retomar.

## pgAdmin no Windows

Em **Register → Server**, escolha um nome local na aba **General**. Na aba **Connection**, use `127.0.0.1` como host e a porta de `POSTGRES_PORT`. Preencha **Maintenance database**, **Username** e **Password** com os valores do seu `.env` para banco, usuário e senha. Em **Databases → seu banco → Schemas → public → Tables**, verifique o histórico de migrações após o deploy.

## Verificação

Na raiz, execute `corepack yarn lint`, `corepack yarn test` e `corepack yarn build`. Com a API iniciada, consulte `GET /api/v1/health` e `GET /api/v1/health/ready`. Para simular uma interrupção no ambiente local, pare o serviço `postgres` com o Compose. Espere HTTP 200 no primeiro endpoint e HTTP 503 no segundo. Suba o serviço novamente com `up -d --wait` e confirme que a prontidão volta a HTTP 200 e que `db:migrate:status` indica o schema atualizado.

| Sintoma | Como diagnosticar |
| --- | --- |
| Docker informa que a porta já está em uso | Confira o endereço e a porta com `Get-NetTCPConnection -LocalPort 5433 -State Listen`. Ajuste `POSTGRES_PORT` no arquivo e a URL caso seja explícita. |
| HTTP 503 na prontidão | Confira `docker compose --env-file apps/backend/.env ps`, a configuração da API e a conexão pelo pgAdmin. O healthcheck do contêiner indica que o servidor aceita conexões. A consulta da API também verifica o acesso com suas credenciais. |
| Falha de autenticação após editar o arquivo | As variáveis de inicialização só criam o usuário e o banco em um volume vazio. Use as credenciais atuais ou altere a senha do usuário diretamente no PostgreSQL com autorização. |
| Prisma Client ausente | Execute `db:generate` ou `corepack yarn build`. |
| Falha no download do motor Prisma | Verifique o acesso a `binaries.prisma.sh` pela rede ou pelo proxy autorizado. |
| Migração pendente | Verifique se a conexão aponta para o banco esperado e execute `db:migrate:deploy`. |
