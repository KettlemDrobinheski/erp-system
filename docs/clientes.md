# Etapa 07 — Clientes e segurança do crediário próprio

## Cadastro, filial e identidade

`CustomersModule` usa JWT, RBAC e a filial autorizada da URL. O cliente, a classificação, o perfil de crédito e as credenciais pertencem à empresa. Filiais autorizadas consultam a mesma linha de crédito. A chave composta impede referências a clientes de outra empresa. Alterações passam pela transação empresarial existente, com revalidação da sessão e da permissão. A numeração por empresa é atribuída sob o mesmo bloqueio. Assim, duas requisições simultâneas não podem criar o mesmo código ou documento.

Consumidores não identificados terão uma referência opcional no futuro PDV, quando aplicável. Clientes cadastrados podem existir sem CPF ou CNPJ e sem crediário. O cadastro rápido exige apenas nome e tipo. A situação ACTIVE, INACTIVE ou ARCHIVED trata o cadastro comercial. A autorização de crédito possui estado próprio e exige processo separado.

CPF e CNPJ preservam zeros à esquerda. O CNPJ aceita o padrão numérico legado e o alfanumérico com 12 posições ASCII alfanuméricas e dois dígitos finais numéricos. O cálculo usa módulo 11, com código ASCII menos 48 para os caracteres da base. A validação matemática detecta erros de digitação. A verificação de identidade depende de evidência do procedimento autorizado. [Receita Federal](https://www.gov.br/receitafederal/pt-br/centrais-de-conteudo/publicacoes/documentos-tecnicos/cnpj/manual-dv-cnpj.pdf)

Telefones brasileiros locais são armazenados com +55 e documentos, contatos e e-mails são normalizados. O mesmo telefone ou e-mail pode servir a vários clientes. Consultas básicas retornam documento mascarado e omitem contatos. A identificação completa e o histórico são acessos distintos. A busca autorizada aceita nome parcial e correspondência exata por código, documento ou telefone. O cadastro oferece endereços, contatos e classificação empresarial, sem consultas externas obrigatórias.

## Crediário

A política inicial é desabilitada, com sugestão de R$ 500,00 e 30 dias. O proprietário pode delegar a administração de ajustes ordinários de política. A concessão e a mudança de valores exigem permissões específicas, justificativa e uma alçada do perfil que confere a permissão. Só o proprietário configura alçadas ou relaxa exigências de confirmação, aprovação gerencial ou segregação. A política permite convocar outro aprovador. O proprietário pode aprovar a própria solicitação quando a segregação foi desabilitada. O histórico guarda valores anteriores e novos e usa o ID do evento como referência.

A solicitação requer documento válido e, para pessoa física, maioridade registrada. Aprovação, rejeição, ajustes de valor ou prazo, bloqueio, desbloqueio e revogação são decisões explícitas. Alterar a identificação principal exige antes encerrar o crédito vigente ou pendente. A revisão de política fica registrada no perfil. Bloqueio por atraso, exceções financeiras, pagamentos parciais e vencimento configurável preparam contratos para os módulos futuros; inexiste saldo editável nesta etapa.

## Correções de identidade e evidência independente

A edição cadastral comum e a correção de privacidade podem atualizar contatos. Para mudar nome principal, documento, tipo de pessoa ou nascimento, o proprietário deve usar `PUT /customers/{customerId}/identity` com justificativa, referência opaca e confirmação independente. Crédito pendente, autorizado ou bloqueado impede essa mudança. Se o pedido for válido, encerre a solicitação ou revogue a autorização antes da correção e siga novamente o fluxo de aprovação.

O titular precisa confirmar a autorização do comprador. O proprietário registra a autorização diretamente com evidência assinada ou testemunhada presencialmente. Para um operador delegado, o proprietário registra a comprovação independente em `POST /customers/{customerId}/evidence`. A aprovação expira em dez minutos e vincula empresa, filial, cliente, operador e finalidade. A inclusão do comprador também vincula o conteúdo aprovado, inclusive documento, vigência e teto. A aprovação é consumida junto com a alteração. Uma edição posterior do cadastro ou dos contatos invalida uma aprovação anterior ainda pendente. Correções de compradores exigem revogação e nova autorização, preservando o registro histórico.

Em operações de PIN, o proprietário deve atestar conferência presencial. Um operador delegado precisa da aprovação do proprietário e também registra a conferência presencial. A alteração de telefone, WhatsApp ou e-mail e uma consulta por esse canal não constituem prova independente. O sistema registra atestação e referência. A comparação da prova com a pessoa e a guarda do comprovante ficam a cargo do estabelecimento.

As alçadas e permissões da aprovação são lidas na mesma transação que decide o crédito. Uma alçada de um papel sem a permissão requerida não amplia a permissão recebida de outro papel. A alteração de política não modifica valores já aprovados. Desabilitar o crediário ou desativar o titular suspende a elegibilidade enquanto a condição persistir, preservando o perfil e a trilha. Revogar a autorização também revoga os compradores e as credenciais. Se o teto for reduzido abaixo do teto individual de um comprador vigente, o sistema rejeita a redução. Um futuro saldo devedor que exceda o novo limite continuará exigível no sistema de contas a receber e deverá bloquear novas autorizações até recuperar disponibilidade.

Compradores precisam de CPF, maioridade, comprovante referenciado de autorização do titular e vigência válida. O operador atesta que recebeu a autorização do titular com `holderConfirmed: true`. Modalidade e referência opaca identificam a evidência mantida pelo estabelecimento. A API valida o registro da evidência e a vigência. A conferência do comprovante é feita pelo estabelecimento. Autorizações vencidas ou revogadas ficam inelegíveis. O limite individual, quando informado, é limitado ao teto do titular. A disponibilidade líquida será verificada no futuro, somando dívida e reservas da conta compartilhada. Revogar o crediário revoga as autorizações existentes.

## PIN e privacidade

PIN e hash nunca são projetados nas respostas. O PIN aceita seis a doze dígitos e recusa sequências, repetições simples e sequências extraídas da identificação registrada. O salt é individual por hash Argon2id. Configure `CUSTOMER_PIN_PEPPER` com 32 bytes aleatórios em hexadecimal num gerenciador de segredos. O pepper é obrigatório nas operações de PIN em produção e pode ser omitido em desenvolvimento. Mudar ou perder o pepper exige recadastrar as credenciais afetadas depois de revalidar a identidade.

Tentativas são reservadas em transação antes do Argon2id. A reserva incrementa o contador da credencial e o orçamento de 20 tentativas por operador e empresa por minuto. Cinco tentativas sem sucesso iniciam bloqueio de um minuto, com progressão até uma hora. O cálculo do hash não segura o bloqueio da empresa. Antes de declarar sucesso, o servidor revalida a autorização de crédito, o titular ou comprador, a sessão e a versão do hash, inclusive após revogação ou redefinição. A resposta é apenas `verified` para `IDENTITY_CHECK`, sem token, autorização de venda ou prova absoluta de identidade. Limites por operador e por credencial atuam independentemente do IP. O futuro PDV deverá oferecer digitação privada pelo consumidor.

O orçamento fica no PostgreSQL e persiste ao reiniciar a API. Após bloqueio temporário, aguarde a expiração ou use a redefinição presencial com aprovação independente. Guarde o pepper fora do banco, do repositório, dos artefatos e dos backups de dados. Em Desktop, use o cofre da instalação com acesso restrito ao serviço. Em Cloud, injete o segredo de um cofre gerenciado e restrinja as permissões e trilhas de acesso. Faça backup do segredo separadamente e ensaie a restauração protegida. Em perda ou rotação, desabilite a verificação durante a transição e recadastre os PINs de forma supervisionada. Os hashes existentes não permitem migrar o PIN para a nova chave. O registro atual não mantém múltiplas versões do pepper.

Pesquisas com termo e exportações filtradas por termo compartilham um orçamento persistente de 20 chamadas por minuto por operador e empresa. A publicação em produção deve evitar registrar termos pessoais de URL em proxies e aplicações. As respostas de PIN para credencial inexistente, bloqueada ou incorreta são genéricas. O cálculo de um hash de cobertura reduz diferenças óbvias de tempo, mas latência do banco e caminhos de auditoria ainda podem variar.

A preferência de comunicação opcional fica separada da finalidade cadastral. Acesso e correção por procedimento de titular exigem permissão e referência opaca. Motivos, referências e finalidades são metadados de auditoria e devem ser preenchidos sem CPF, dados de contato ou segredos. Para produção, defina bases legais por finalidade, prazos de retenção, controle e rotação de segredos, TLS, backups restritos, trilha e procedimentos de atendimento. O atendimento de anonimização deve considerar vínculos e retenção antes de sua futura execução. A técnica não certifica conformidade jurídica. [LGPD, arts. 6, 7, 18 e 46](https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709compilado.htm) · [ANPD, direitos do titular](https://www.gov.br/anpd/pt-br/assuntos/titular-de-dados)

## API v1

Prefixo `/api/v1/companies/{companyId}/branches/{branchId}`. Use o bearer token autorizado para a filial. Consulte o Swagger para DTOs e tipos.

| Recurso após o prefixo | Operações |
| --- | --- |
| `/customers`, `/customers/quick`, `/customers/duplicates` | Listar, pesquisar, identificar possíveis duplicidades e criar |
| `/customers/{customerId}`, `/personal`, `/status` | Consulta básica, consulta pessoal, correção e situação |
| `/customers/classifications`, `/customers/{customerId}/addresses` e `/contacts` | Classificações, múltiplos endereços e contatos |
| `/customers/credit-policy`, `/customers/{customerId}/credit` | Política, situação restrita, solicitação, aprovação, rejeição, limite, prazo, bloqueio, desbloqueio e revogação |
| `/customers/{customerId}/buyers` e `/pin` | Compradores, PIN do titular ou do comprador, verificação e revogação |
| `/customers/{customerId}/history`, `/credit/history`, `/privacy/access`, `/privacy/correction` | Histórico e procedimentos de titular |
| `/customer-imports/template`, `/preview`, `/{importId}/confirm`, `/customers/export` | Importação cadastral e exportação paginada |

Exemplos de corpos JSON:

```json
{"person":"INDIVIDUAL","name":"Cliente de exemplo"}
```

```json
{"limit":"300.00","identityMethod":"IN_PERSON","identityReference":"EVIDENCIA01","reason":"Análise manual registrada"}
```

A planilha CSV UTF-8 ou XLSX de uma aba deve seguir o cabeçalho do modelo em `customer-imports/template`. Use texto em documento e telefone, preservando zeros. O arquivo é limitado a 256 KiB e 100 linhas. A prévia informa os resultados por linha e exige confirmação com o mesmo arquivo dentro de 30 minutos. A confirmação revalida duplicidades em transação. Insere apenas linhas válidas, reserva a identidade por empresa, filial e operador, e é idempotente. O banco guarda digest e resultado, não a planilha. O leitor rejeita macros, fórmulas XLSX, ligações externas conhecidas e expansão excessiva. Os CSVs de exportação neutralizam células que seriam interpretadas como fórmulas. A exportação exige finalidade, respeita filtros e devolve até 100 linhas por página. Dados íntegros exigem acesso pessoal e autorização adicional de exportação.

As linhas inválidas são excluídas da inserção. Todas as linhas aceitas, seus eventos e o resultado do lote são gravados juntos. Uma falha na gravação reverte o grupo e permite repetir a confirmação enquanto a prévia estiver válida. A API processa o arquivo em memória por requisição e não grava arquivos temporários no disco. Não capture o corpo da requisição em logs, tracing ou proxy. O digest e o resultado são metadados cadastrais sujeitos à política de retenção do controlador. A limpeza automatizada desses metadados fica pendente.

## Permissões

- **Cadastro e dados pessoais.** `customers.read`, `customers.personal.read`, `customers.search`, `customers.create`, `customers.quick.create`, `customers.update`, `customers.status.manage`, `customers.addresses.manage`, `customers.contacts.manage`, `customers.classifications.manage`.
- **Crediário.** `customers.credit.status.read`, `customers.credit.read`, `customers.credit.request`, `customers.credit.approve`, `customers.credit.reject`, `customers.credit.limit.update`, `customers.credit.terms.update`, `customers.credit.block`, `customers.credit.unblock`, `customers.credit.revoke`, `customers.credit.policy.manage`.
- **Compradores e PIN.** `customers.buyers.manage`, `customers.pin.manage`, `customers.pin.verify`, `customers.pin.revoke`.
- **Transferência de dados e auditoria.** `customers.import`, `customers.export`, `customers.export.full`, `customers.history.read`, `customers.credit.history.read`, `customers.privacy.manage`.

A migração adiciona 33 permissões às 103 anteriores, incluindo `customers.identity.manage` e `customers.evidence.approve`, reservadas ao proprietário. Os vínculos de papéis existentes não são alterados. Em empresas novas, o proprietário tem acesso administrativo. Gerente recebe gestão cadastral e solicitação. Caixa recebe cadastro rápido, pesquisa e situação restrita. Financeiro recebe consulta cadastral e de crédito. Estoquista não recebe acesso a clientes por padrão. Operações sensíveis delegadas continuam exigindo autorização específica.

## Validação da migração

`20261206000600_customers_credit` inclui a aprovação de evidência e os orçamentos persistentes. A exclusão de períodos sobrepostos para um mesmo comprador usa `btree_gist`, já instalado na Etapa 05. Para repetir a integração, forneça `CUSTOMER_TEST_DATABASE_URL` para um banco descartável migrado, distinto dos bancos de autenticação, produtos, fornecedores e estoque. [Matriz de cobertura](clientes-revisao.md)

Em 6 de dezembro de 2026, a migração foi aplicada somente ao `erp_dev` local após validação do backup e de sua restauração em PostgreSQL 17.12. As 43 tabelas preexistentes tiveram dados e vínculos preservados. O schema `public` passou a ter 57 tabelas incluindo o histórico do Prisma. As 13 tabelas novas têm 29 índices válidos e 54 constraints validadas, incluindo 29 chaves estrangeiras. O catálogo contém 136 permissões e o crediário permanece desabilitado por padrão. As tabelas novas ficaram vazias. A suíte descartável passou com 118 testes. Health, readiness e Swagger responderam 200, e as rotas protegidas examinadas retornaram 401 sem credenciais.

Antes de produção, ensaie o atendimento ao titular, a conferência e guarda da evidência, a rotação e a recuperação separada do pepper, a restauração de dados e a aplicação da política de retenção. Valide o controle de acesso e os logs do proxy e da aplicação, especialmente em pesquisas e exportações. Testes de carga com caixas simultâneos e a confirmação por operação de venda permanecem no planejamento.

## Próximas etapas e implantação

O futuro PDV deverá consumir ou reservar crédito atomicamente entre caixas, validar comprador e credencial no contexto da operação, aplicar exceção gerencial por venda, calcular limite disponível, registrar estornos e vincular o lançamento auditável aos recebíveis. Pagamentos, quitação, inadimplência, extrato e comprovantes terão trilha financeira própria. Na migração de cadernetas, cada lançamento de abertura deve referenciar titular, valor original, origem documental e data-base, com conferência, aprovação, chave idempotente e processo de contestação e correção. A abertura de dívida não criará venda nem movimento de estoque.

A futura confirmação por compra deverá identificar empresa, filial, caixa, titular, comprador, operação, valor e finalidade em um desafio de curta duração. Consuma esse desafio uma única vez na transação que valida política, saldo disponível e reserva ou lançamento. Uma mudança de valor, sujeito, terminal ou finalidade exige novo desafio. A contestação deve vincular comprovante, autorizações, revisão e correção auditável ao lançamento original. Estorno e quitação devem ser eventos próprios, idempotentes e rastreáveis.

O ERP Desktop On-Premise usa o PostgreSQL local e funciona sem internet para cadastro e crediário configurado. O ERP Cloud Multi-Tenant SaaS usa os mesmos contratos com isolamento por empresa e filial. Ambas as modalidades precisam de backup, recuperação, proteção de segredos e controle de acesso. Para produção em Cloud, a política de rate limiting em múltiplas instâncias deverá conservar os contadores persistentes, além dos limites do ingress. O bloqueio por empresa já usado pelo ERP permanece e deve ser medido antes de homologar múltiplos caixas.
