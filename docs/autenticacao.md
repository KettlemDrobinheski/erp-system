# Autenticação e segurança

A Etapa 03 adiciona autenticação à API `/api/v1`. O contrato Swagger está em `/api/docs` e o JSON OpenAPI, em `/api/docs-json`.

| Método e caminho | Entrada e resultado |
| --- | --- |
| `POST /api/v1/auth/login` | Recebe `email` e `password` no corpo JSON. Retorna HTTP 200 com os tokens. |
| `POST /api/v1/auth/refresh` | Recebe `refreshToken` no corpo JSON. Retorna HTTP 200 com o novo par. |
| `POST /api/v1/auth/logout` | Recebe `Authorization: Bearer <accessToken>`. Revoga a sessão atual e retorna HTTP 204. |
| `GET /api/v1/auth/me` | Recebe o mesmo cabeçalho Bearer. Retorna HTTP 200 com `id` e `email`. |

A resposta com tokens inclui `accessToken`, `refreshToken`, `expiresIn` em segundos e `sessionExpiresAt` em UTC. Substitua o par armazenado imediatamente após renovar e serialize as chamadas de renovação. Se a resposta da troca se perder, refaça o login quando o token anterior for rejeitado. Para encerrar uma sessão cujo JWT já expirou, renove primeiro e use o novo JWT no logout.

DTOs inválidos recebem HTTP 400. E-mail bem formado inexistente, usuário desativado e senha incorreta recebem a mesma resposta HTTP 401. Uma sessão inválida também recebe HTTP 401. Os endpoints de autenticação retornam HTTP 429 quando o IP excede o limite da rota. O login permite 5 requisições por minuto, e as demais rotas permitem 30 por minuto cada. A contagem está na memória de cada processo. O Express usa o IP da conexão na configuração atual. Em múltiplas réplicas ou atrás de um proxy, aplique limites compartilhados na borda e configure a confiança no proxy somente para a topologia controlada. Use HTTPS em ambientes expostos e omita senhas, tokens e cabeçalhos de autorização dos logs.

## Configuração

| Variável | Forma e duração |
| --- | --- |
| `AUTH_JWT_SECRET` | 32 bytes aleatórios representados por 64 dígitos hexadecimais. Obrigatória com `NODE_ENV=production`. Em desenvolvimento, se omitida, o health continua disponível e fluxos que precisam da chave respondem com HTTP 503. |
| `AUTH_ACCESS_TTL_SECONDS` | 300 por padrão, entre 30 e 900 segundos. |
| `AUTH_SESSION_TTL_SECONDS` | 604800 por padrão, entre 900 e 2592000 segundos. |

Na primeira configuração local, com o `.env` já criado e a variável ainda ausente, gere a chave diretamente para o arquivo ignorado pelo Git. Em produção, injete a chave pelo gerenciador de segredos. Cada ambiente deve ter uma chave própria.

```powershell
node -e "console.log('AUTH_JWT_SECRET=' + require('node:crypto').randomBytes(32).toString('hex'))" |
  Add-Content apps/backend/.env
```

## Criar o primeiro usuário

A partir da raiz, com o PostgreSQL configurado, aplique as migrações e compile o back-end. Escolha o e-mail e uma senha exclusiva com 15 a 128 caracteres. O comando lê a senha via entrada padrão e permite criar somente o primeiro usuário do banco. Execute-o com credenciais operacionais autorizadas a gravar e bloquear a tabela de usuários.

```powershell
corepack yarn workspace @erp-system/backend db:migrate:deploy
corepack yarn build
$emailInicial = Read-Host 'E-mail inicial'
$senhaInicial = Read-Host 'Senha inicial' -AsSecureString
$ponteiroSenha = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($senhaInicial)
$codificacaoAnterior = $OutputEncoding
try {
  $OutputEncoding = [System.Text.UTF8Encoding]::new($false)
  [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ponteiroSenha) |
    corepack yarn workspace @erp-system/backend auth:bootstrap $emailInicial
} finally {
  $OutputEncoding = $codificacaoAnterior
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ponteiroSenha)
  $senhaInicial.Dispose()
}
```

A transação serializa o bootstrap por meio de um bloqueio na tabela, verifica se já existe uma conta e só então cria o usuário. A senha chega ao processo pelo pipe e o banco recebe somente o hash. A conta inicial tem identidade autenticável e não recebe permissões ou associação a uma empresa.

## Como os controles funcionam

- **Senha.** Argon2id gera hash com sal aleatório e exige memória e CPU para cada tentativa. O custo configurado é 64 MiB, três iterações e paralelismo 1. Para um e-mail inexistente, a verificação usa um hash auxiliar com o mesmo custo.
- **Access token.** O JWT assinado com HS256 contém o ID do usuário e o da sessão. O guard valida assinatura, algoritmo, emissor, público e expiração. Em seguida consulta a sessão ativa e o usuário no PostgreSQL. Essa consulta permite invalidar o acesso imediatamente no logout mesmo que o JWT ainda esteja dentro da validade.
- **Refresh token.** O valor opaco tem 32 bytes gerados por CSPRNG. O banco guarda o SHA-256 do token, adequado para um valor aleatório de alta entropia. A renovação troca o hash em uma atualização condicional e preserva o vencimento absoluto da sessão. Um token anterior é rejeitado e a sessão pode ser revogada no logout.
- **Empresa e permissões.** `User` representa a identidade global e `Session` referencia essa identidade. `AccessGuard` fornece ao controller um principal autenticado por meio de `CurrentPrincipal`. Um guard de autorização futuro poderá usar esse principal para consultar um vínculo ativo entre usuário e empresa e verificar permissões. Cabeçalhos e parâmetros enviados pelo cliente não estabelecem o contexto de empresa. Os endpoints atuais operam somente sobre a identidade e a sessão autenticadas.

## Testes

`corepack yarn test` cobre os fluxos HTTP usando um substituto para a persistência de autenticação por padrão. Para verificar as mesmas asserções contra PostgreSQL, use um banco descartável com as migrações aplicadas. Defina `AUTH_TEST_DATABASE_URL` somente para a execução. Os testes criam contas e sessões no banco informado e preservam seus registros.
