# Provisionamento inicial e administração da plataforma

Use o [guia da Etapa 03](autenticacao.md) para gerar `AUTH_JWT_SECRET` no `.env` ignorado pelo Git e executar `auth:bootstrap` com uma senha exclusiva recebida por pipe. Prepare o schema e compile o back-end no ambiente de destino autorizado. A migration da Etapa 04 só deve ser aplicada ao banco definitivo após aprovação.

## Primeira empresa

O comando `org:provision first-company` é restrito ao terminal com acesso operacional ao back-end. Ele valida um JWT de sessão ativa e exige que a identidade autenticada seja o proprietário informado. A empresa, a matriz, os papéis iniciais, o vínculo e a auditoria são gravados juntos. O comando é recusado se já existir uma empresa, inclusive inativa.

Prepare os dados em um arquivo JSON **sem o JWT**. Use o `id` retornado em `GET /api/v1/auth/me` para `ownerUserId`.

```json
{
  "ownerUserId": "11111111-1111-4111-8111-111111111111",
  "ownerName": "Nome da pessoa responsável",
  "company": {
    "legalName": "Comércio Exemplo Ltda",
    "tradeName": "Comércio Exemplo",
    "document": "12345678000199"
  },
  "headquarters": {
    "code": "MATRIZ",
    "name": "Matriz",
    "address": "Rua Exemplo, 100"
  }
}
```

Obtenha o access token por uma sessão de login autorizada. Rode o comando a seguir na raiz. O token entra apenas pelo pipe e não faz parte do arquivo ou dos argumentos. Nas etapas de login e provisionamento, mantenha as janelas, histórico e logs sem cópias do segredo.

```powershell
$entradaProvisionamento = Get-Content -Raw -Encoding UTF8 'empresa.json' | ConvertFrom-Json
$tokenProtegido = Read-Host 'Access token do proprietário autenticado' -AsSecureString
$ponteiroToken = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($tokenProtegido)
$codificacaoAnterior = $OutputEncoding
try {
  $OutputEncoding = [System.Text.UTF8Encoding]::new($false)
  $entradaProvisionamento | Add-Member -NotePropertyName accessToken -NotePropertyValue (
    [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ponteiroToken)
  )
  $entradaProvisionamento | ConvertTo-Json -Depth 5 -Compress |
    corepack yarn workspace @erp-system/backend org:provision first-company
} finally {
  $entradaProvisionamento.PSObject.Properties.Remove('accessToken')
  $OutputEncoding = $codificacaoAnterior
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ponteiroToken)
  $tokenProtegido.Dispose()
}
```

## Concessão administrativa explícita

Para conceder ou revogar administração de plataforma, um operador autorizado a executar comandos diretamente no back-end usa `org:provision grant-platform` ou `org:provision revoke-platform`. O payload do pipe tem somente `userId` (identidade existente) e `accessToken` (sessão ativa da pessoa que opera o comando). Use o mesmo procedimento de entrada protegida. A trilha registra separadamente a identidade do operador e a do destinatário. Restrinja o acesso ao terminal e às credenciais do banco a operadores aprovados.

Um administrador com concessão ativa usa `POST /api/v1/platform/companies` com o mesmo corpo do provisionamento, enviando o JWT no cabeçalho Bearer. Ele deve indicar uma identidade existente e ativa como proprietária. Operações comerciais exigem autorização pela empresa. O sistema não provisiona contas administrativas automaticamente.

O futuro painel da plataforma poderá reunir provisionamento, planos comerciais, assinaturas, disponibilidade, suporte técnico, implantação e auditoria administrativa. Cada operação deverá ter permissão de plataforma explícita. Um eventual acesso de suporte a dados de cliente deverá ter autorização específica, escopo mínimo por empresa e finalidade, expiração, revogação e trilha de auditoria. Assinaturas, cobrança e painel ficam fora da Etapa 04.
