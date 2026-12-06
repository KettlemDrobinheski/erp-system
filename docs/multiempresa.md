# Gestão multiempresa

A plataforma Multi-Tenant SaaS usa uma aplicação, um banco e um schema compartilhados. `User` continua sendo uma identidade global usada pela autenticação. Cada `Membership` descreve o acesso daquela identidade e seus dados cadastrais em uma empresa. Uma pessoa pode ter vínculos independentes, com nomes de exibição, papéis e filiais distintos em cada empresa.

| Estrutura | Integridade |
| --- | --- |
| `Company` | Documento empresarial globalmente único, normalizado para letras maiúsculas e dígitos. Cadastro inclui razão social, fantasia, contato e status por `disabledAt`. |
| `Branch` | Chave composta por empresa e filial, código único por empresa e índice parcial para uma única matriz. Cada provisionamento cadastra a matriz na mesma transação. |
| `Membership` | Chave composta por empresa e vínculo. A combinação empresa e usuário é única. Os dados da identidade global permanecem sob controle da autenticação. |
| `Role`, `Permission`, `RolePermission` | Papéis por empresa e catálogo global de chaves. Índice parcial limita cada tipo de papel inicial a um registro por empresa. |
| `MemberRole`, `MemberBranch` | Chaves estrangeiras compostas obrigam o vínculo, o papel e a filial a pertencerem à mesma empresa. |
| `PlatformAdmin` | Concessão administrativa explícita para provisionar empresas. O acesso às operações de uma empresa continua exigindo vínculo e permissões empresariais. |
| `AuditEvent` | Ator, entidade, ação, registro, momento e escopo, com alterações relevantes em JSON. |

O documento aceita de 8 a 32 caracteres alfanuméricos após normalização. Esta versão não verifica dígitos nacionais ou consulta cadastros fiscais. O endereço da filial é um campo textual. A matriz mantém seu status ativo enquanto a empresa opera. A troca de matriz ainda não está disponível. A desativação de empresa interrompe o acesso a seus recursos e preserva o histórico.

## Como a autorização funciona

O `AccessGuard` da Etapa 03 identifica o usuário e valida a sessão. Em seguida, `TenantGuard` lê a permissão exigida pelo endpoint, resolve `companyId` e `branchId` a partir da rota e pede a `AuthorizationService` para confirmar a empresa ativa, o vínculo ativo e o escopo. Uma rota que use esse guard sem declarar uma permissão é negada. `CurrentTenant` injeta no controller o contexto obtido dessa consulta.

Toda alteração empresarial adquire um bloqueio na linha da empresa e revalida a sessão e a autorização dentro da transação, antes de alterar dados. Essa sequência ordena alterações concorrentes na mesma empresa e permite validar o número de proprietários ativos sobre o estado já confirmado. As alterações e sua trilha de auditoria têm o mesmo commit. A requisição seguinte carrega as permissões atuais mesmo que use o mesmo JWT.

Os papéis ativos combinam suas chaves por união e valem para as filiais autorizadas naquele vínculo. O proprietário tem escopo sobre toda a empresa. Para os demais funcionários, o servidor exige uma filial ativa e restringe consultas individuais de filial à lista autorizada. Na gestão de subordinados, todo o escopo do vínculo alvo deve caber no escopo do responsável. Para detalhes de hierarquia, veja a [matriz de permissões](permissoes.md).

Um proprietário pode delegar a criação, a atualização e a desativação de filiais separadamente. Criar uma filial é uma operação da empresa e não amplia o vínculo de quem cria. Atualizar e desativar exigem acesso à filial alvo, revalidado na transação. A matriz física permanece protegida contra desativação individual. Os papéis iniciais são configuráveis por empresa, com proteção estrutural para o papel de proprietário.

## Rotas

Todas usam Bearer JWT e o prefixo `/api/v1`. IDs na rota e em corpos são validados e cruzados com a empresa autorizada. Os DTOs e os detalhes de cada operação estão no Swagger em `/api/docs`.

| Rotas | Operações |
| --- | --- |
| `GET /companies` | Lista empresas que o usuário pode consultar. |
| `GET/PATCH /companies/{companyId}` | Consulta ou atualiza os dados da empresa. |
| `POST /companies/{companyId}/deactivate` | Desativa a empresa. |
| `GET/POST /companies/{companyId}/branches` | Lista ou cadastra filiais. |
| `GET/PATCH /companies/{companyId}/branches/{branchId}` | Consulta ou atualiza uma filial. |
| `POST /companies/{companyId}/branches/{branchId}/deactivate` | Desativa uma filial fora da matriz. |
| `GET/POST /companies/{companyId}/employees` | Lista ou cadastra vínculos. |
| `GET/PATCH /companies/{companyId}/employees/{membershipId}` | Consulta ou atualiza os dados cadastrais do vínculo. |
| `PUT /companies/{companyId}/employees/{membershipId}/access` | Substitui em conjunto as listas de papéis e filiais. |
| `POST /companies/{companyId}/employees/{membershipId}/activate` e `/deactivate` | Reativa ou desativa um vínculo. |
| `GET/POST /companies/{companyId}/roles` | Lista papéis ou cadastra um papel personalizado. |
| `PATCH /companies/{companyId}/roles/{roleId}` | Atualiza o nome ou substitui as permissões de um papel. |
| `GET /companies/{companyId}/permissions` | Lista as chaves de permissão do catálogo. |
| `POST /platform/companies` | Provisiona empresa, matriz e proprietário existente com uma concessão administrativa explícita. |

No cadastro de funcionário é possível fornecer `email` e uma senha exclusiva de 15 a 128 caracteres para criar uma conta, ou o `userId` de uma identidade existente para criar apenas o vínculo. Somente o proprietário pode usar o segundo formato. Solicite ao funcionário o ID exibido em `/auth/me` por um canal autorizado. A atualização cadastral do vínculo permite nome e telefone internos. Senha e e-mail globais ficam fora dessa operação. Use HTTPS e um canal privado para entregar a credencial inicial. A gestão de convite, redefinição de senha e dados trabalhistas fica para etapas futuras.

## Testes

A suíte padrão executa os testes unitários e os da Etapa 03. Para executar também a integração multiempresa, defina `AUTH_TEST_DATABASE_URL` para um **banco descartável recém-migrado e sem empresas** e rode `corepack yarn test`. A integração cria dados e conserva os registros ao concluir. O caminho com banco real executa também os testes de autenticação usando o PostgreSQL. Aplique a Etapa 04 no banco definitivo somente após aprovação.
