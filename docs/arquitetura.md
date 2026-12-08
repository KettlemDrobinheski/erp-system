# Arquitetura do back-end

A validação de capacidade inicial trata do backend de pequenos estabelecimentos. Os critérios, a topologia ensaiada e os requisitos de homologação comercial estão registrados separadamente. [Homologação inicial do PDV](pdv-homologacao.md)

A API central será um monólito modular. Um único processo NestJS atende o ERP web e o PDV desktop. Cada módulo tem uma responsabilidade de negócio e expõe aos demais módulos apenas os serviços necessários. Essa organização permite desenvolver e testar cada domínio enquanto a API continua simples de executar.

O produto terá duas modalidades futuras, ERP Desktop instalado no Windows e ERP Cloud Multi-Tenant SaaS. As duas compartilharão a base de código e as regras de negócio sempre que possível. [Decisão de implantação](implantacao.md)

## Módulos planejados

| Módulo | Responsabilidade |
| --- | --- |
| Auth | Autenticar usuários e gerenciar sessões. |
| Companies | Cadastrar empresas e manter suas configurações. |
| Users | Gerenciar contas e vínculos com empresas. |
| Employees | Cadastrar funcionários e manter seus dados operacionais. |
| Roles | Definir cargos e conceder permissões por empresa. |
| Customers | Cadastrar clientes e seus dados de contato. |
| Products | Manter o catálogo de produtos. |
| Categories | Organizar produtos em categorias. |
| Suppliers | Cadastrar fornecedores. |
| Inventory | Controlar saldos e movimentações de estoque. |
| Purchases | Registrar compras de fornecedores. |
| Sales | Registrar vendas e seus itens. |
| Cash Register | Gerenciar abertura, movimentações e fechamento de caixa. |
| Payments | Registrar formas e operações de pagamento. |
| Financial | Gerenciar contas a pagar, contas a receber e fluxo financeiro. |
| Reports | Gerar consultas consolidadas e relatórios. |
| Audit | Registrar ações relevantes com empresa, ator e data. |

O `AuthModule` da Etapa 03 fornece login, renovação, logout e identificação do usuário. O guard de acesso valida a identidade e a sessão e fornece o principal utilizado na Etapa 04. O [guia de autenticação](autenticacao.md) descreve o contrato e a operação.

O `OrganizationModule` reúne os componentes das áreas Companies, Users, Employees, Roles e Audit envolvidos na gestão de acessos. Filiais fazem parte de Companies. O provisionamento administrativo usa uma concessão de plataforma independente dos papéis empresariais. O [guia multiempresa](multiempresa.md) descreve a implementação e suas rotas.

## Isolamento por empresa

### Decisão da Etapa 04 — Multi-Tenant SaaS

Na modalidade Cloud, uma aplicação compartilhada e atualizada centralmente atende várias empresas. Cada empresa tem ambiente administrativo, configurações, funcionários, filiais e papéis próprios. Uma pessoa pode administrar mais de uma empresa quando cada vínculo a autorizar explicitamente. A administração da plataforma pertence a um domínio separado.

Cada empresa será um tenant. O contexto da empresa deverá ser estabelecido pelo servidor a partir da identidade autenticada e do vínculo autorizado. Um identificador enviado pelo cliente poderá indicar a empresa desejada, desde que o servidor valide o acesso a ela.

`User` tem identidade global e `Membership` é único por empresa e usuário. Papéis e filiais são associados ao vínculo por chaves compostas que incluem a empresa. As sessões e os JWTs carregam dados de autenticação. As rotas de empresa resolvem o vínculo e as permissões do usuário no servidor antes de ler ou escrever dados.

O plano usa um banco e um schema compartilhados. Nos módulos futuros, os registros de domínio pertencentes a uma empresa carregarão `companyId` obrigatório. Consultas, escritas, relatórios e tarefas em segundo plano deverão filtrar ou atribuir o campo a partir do contexto autorizado. Unicidade de negócio por empresa e chaves estrangeiras compostas que incluam `companyId` deverão proteger a integridade, inclusive quando alguém conhecer o identificador de outro registro.

Produtos, estoque, vendas, clientes, fornecedores, financeiro e PDV deverão exigir contexto autorizado também em consultas por ID, agregações, exportações e tarefas assíncronas. Os testes de cada módulo deverão usar duas empresas e cobrir leituras, escritas e referências cruzadas. Health pertence à infraestrutura, sem contexto empresarial.

Na Etapa 05, `ProductsModule` entrega Products e Categories, com marcas, unidades, identificação, preços e importação. O cadastro e as referências são da empresa. A oferta comercial e a promoção usam a chave composta por empresa, produto e filial. Os guardas autorizam o contexto, e as mutações reutilizam a transação e o bloqueio da empresa da Etapa 04. Consultas de custo, preço, margem e histórico usam projeções de acordo com a permissão. [Guia do catálogo](produtos.md)

A Etapa 05 também entrega Suppliers em `SuppliersModule`. O cadastro e os contatos pertencem à empresa. As condições locais usam uma chave composta por empresa, fornecedor e filial. `SupplierProduct` aponta para o produto existente e reutiliza a unidade base ou a conversão, mantendo o custo de referência separado do custo efetivo da filial. As modalidades Desktop e Cloud usam as mesmas regras de autorização. [Guia de fornecedores](fornecedores.md)

### Avaliação de Row-Level Security

RLS é uma camada viável para reduzir o impacto de uma consulta que omita o filtro de empresa. Políticas de leitura e escrita podem exigir o tenant da transação, com negação por padrão quando o contexto estiver ausente. A aplicação precisaria de um papel de banco sem superusuário, sem `BYPASSRLS` e separado do proprietário das tabelas. `FORCE ROW LEVEL SECURITY` também sujeita o proprietário às políticas. Integridade referencial e operações como `TRUNCATE` têm tratamento próprio. Os filtros da aplicação, o RBAC e as chaves compostas continuam necessários. [PostgreSQL 17 — Row Security Policies](https://www.postgresql.org/docs/17/ddl-rowsecurity.html)

Com Prisma e pooling, a aplicação poderia definir o contexto com `set_config(..., true)` dentro de uma transação interativa e executar todas as consultas do tenant pelo cliente da mesma transação. Configuração de sessão poderia sobreviver ao empréstimo de uma conexão e atingir outro tenant. Migrations teriam conexão direta e papel próprio. Antes de aprovar RLS, seria necessário validar resolução inicial do vínculo, provisão, auditoria, tarefas assíncronas e testes de isolamento com conexões reutilizadas. A Etapa 04 opera com autorização e filtros no servidor, chaves compostas e testes com dois tenants. [Prisma — configuração com PgBouncer](https://docs.prisma.io/docs/orm/prisma-client/setup-and-configuration/databases-connections/pgbouncer) · [Prisma — pooling transacional](https://www.prisma.io/docs/postgres/database/connection-pooling)

### Planejamento de segurança para produção

Antes da operação comercial, avaliar RLS em uma homologação com o mesmo pool e os mesmos papéis de banco previstos para produção. A avaliação deve cobrir ausência de contexto, alternância entre tenants em conexões reaproveitadas, leitura e escrita cruzadas, provisionamento, tarefas internas, auditoria, migrações, backup e restauração. Registrar o impacto sobre latência, operação e recuperação antes de decidir pela adoção. A aplicação em produção depende dessa avaliação e de aprovação específica.

Na Etapa 06, o `InventoryModule` implementa o controle físico, a valoração e os fluxos de inventário e transferência. O ledger é comum às duas modalidades de implantação e usa as fronteiras de autorização e transação existentes. [Guia de estoque](estoque.md)

Na Etapa 07, `CustomersModule` compartilha o cadastro e o perfil de crédito entre filiais autorizadas da empresa. A API separa projeção pessoal, autorização de crédito e credenciais. A reserva persistente das tentativas ocorre antes da verificação Argon2id. Vendas, reservas de limite e registros financeiros terão contratos próprios. [Guia de clientes](clientes.md)

A migração da Etapa 07 foi aplicada ao ambiente local de desenvolvimento após ensaio de upgrade e restauração do backup. Evidência independente, redução de exposição de dados pessoais, orçamento persistente e rotação supervisionada do pepper fazem parte do desenho comum ao ERP Desktop On-Premise e Cloud Multi-Tenant SaaS. A avaliação de RLS e os testes de carga do futuro PDV permanecem no planejamento de produção. [Revisão da Etapa 07](clientes-revisao.md)

O `PosModule` usa o RBAC da organização para empresa e filial, a precificação do catálogo, o ledger do estoque e a verificação individual do PIN do cliente. As escritas respeitam o protocolo comum de coordenação por empresa. Recebimento externo e finalização são comandos distintos. A finalização grava venda, pagamentos, caixa, baixa e obrigação de crédito na mesma transação PostgreSQL. Reservas e estados persistidos permitem recuperar uma operação interrompida entre a conferência externa e a conclusão. [Operação e validação do PDV](pdv.md)

A fila local do PDV limita a admissão por empresa e processo. A linha da empresa no PostgreSQL serializa a autorização e a gravação entre processos, inclusive quando Desktop ou Cloud executam concorrência sobre a mesma base. Os índices protegem cada identificador de confirmação de pagamento dentro do seu escopo. A migração da Etapa 08 incorpora essas restrições enquanto permanece pendente no banco local. [Revisão complementar](pdv-revisao.md)

A arquitetura mantém a linha da empresa como ponto de coordenação com organização, catálogo, fornecedores, estoque e crediário. No registro de pagamento, o bloqueio compartilhado dessa linha permite que vendas distintas avancem simultaneamente. A chave idempotente empresarial e a linha da venda recebem bloqueios próprios. Confirmação externa, fechamento, conclusões e os escritores legados continuam adquirindo o bloqueio exclusivo da empresa. [Revisão de concorrência](pdv-concorrencia.md)

## Etapa 09.2 — Fundação financeira

O `FinancialModule` mantém um plano de contas hierárquico e centros de custos por empresa. As contas de caixa, banco, compensação e trânsito, assim como o diário, pertencem à filial. Contas sintéticas agrupam contas da mesma natureza. Contas analíticas recebem partidas. Uma partida vinculada a conta financeira usa classificação do ativo. Os cadastros da fundação expõem criação e consulta. O plano e as contas financeiras têm estrutura imutável para preservar o significado do histórico.

O diário distingue duas datas civis. A competência representa o reconhecimento gerencial do fato. A data de caixa é obrigatória quando o lançamento inclui caixa ou banco, e representa movimentação realizada naquele dia. Uma transação sem caixa ou banco tem somente competência. Datas futuras para caixa realizado são recusadas pelo calendário da empresa. Transferências, projeções e relatórios terão contratos próprios nas subetapas correspondentes.

O proprietário define uma data de corte por empresa, uma única vez. O diário só recebe lançamentos com datas a partir desse corte, inclusive. A migração cria a estrutura vazia e o serviço exige definição do corte antes da primeira partida. Uma futura carga inicial deve reconciliar saldos na abertura do corte e identificar as origens de forma estável. A fundação não importa movimentos históricos nem captura eventos de PDV ou crediário.

Os valores em BRL entram como strings decimais de até duas casas e são calculados com Decimal. A API rejeita precisão superior a centavos. Cabeçalho, partidas, auditoria e registro idempotente são gravados na mesma transação, após revalidação de acesso. O PostgreSQL verifica o equilíbrio, exige o fechamento do cabeçalho na transação e impede mudanças nas partidas depois do lançamento. O estorno cria um lançamento único com lados invertidos e vínculo ao original, preservando as dimensões e valores. As datas do estorno respeitam o corte e as datas de origem.

## Etapa 09 — Gestão Financeira

Os títulos manuais usam o prefixo por filial `/api/v1/companies/{companyId}/branches/{branchId}/finance`. `/payables` vincula o título a fornecedor ativo e `/receivables` a cliente ativo. A constituição gera uma partida por competência que liga passivo e despesa, ou ativo e receita. Os valores das parcelas determinam o total. A referência do título é única por empresa, filial e tipo.

`POST /payables/{id}/settlements` e `POST /receivables/{id}/settlements` registram uma intenção de baixa de uma parcela. A referência é exclusiva na conta financeira. Pagamentos passam por aprovação de outro usuário dentro da alçada configurada pelo proprietário em `/approval-limits/{membershipId}`. O aprovador fica impedido de efetivar o pagamento que aprovou. `/settlements/{id}/post` altera o saldo e registra o lançamento em uma transação. Juros, multas e descontos são montantes explícitos e usam classificação gerencial. `/settlements/{id}/reverse` cria partida compensatória. Cancelamentos de título exigem que as baixas estejam canceladas ou estornadas. O saldo e o atraso são calculados sobre o principal remanescente.

`/transfers` registra saída de caixa ou banco para uma conta de trânsito na mesma filial. A confirmação movimenta o trânsito para o destino. O estorno compensa as partidas existentes. `/bank-evidence` recebe evidência manual por conta e referência. Uma evidência pode ser ligada a várias partidas e uma partida a várias evidências por `/bank-evidence/{id}/matches`, respeitando o saldo de cada lado. A diferença não conciliada permanece visível. A reversão da associação preserva evidência e vínculo original. Uma partida conciliada deve ser desconciliada antes do estorno.

`/reports/summary` e `/reports/export` aceitam período e escopo de empresa ou filial. O fluxo realizado usa data de caixa e elimina abertura e transferências internas. A projeção combina parcelas abertas de títulos com a previsão por parcela das operadoras. Baixas, devoluções e compensações consomem as parcelas externas a partir da primeira posição disponível. Datas estimadas ausentes ficam explícitas e não entram em períodos datados. A DRE inclui receita líquida, despesa, CMV e resultado por competência. A cobertura informa vendas fora da integração, eventos incompletos, recebíveis sem previsão e compensações pendentes. O CMV usa os movimentos de baixa e devolução do estoque. Devoluções que retornam ao saldo livre repõem o CMV, com arredondamento acumulado para evitar sobras em centavos. Custos ausentes e devoluções retidas ficam sinalizados.

A integração é opt-in por filial. O proprietário configura contas e categorias e vincula o lançamento de abertura em `POST /pos-setup`. O servidor confere a data de corte, a titularidade das contas, os saldos declarados e as contrapartidas de patrimônio. `POST /pos-setup/opening` importa até 25 saldos conciliados por lote, com referência de evidência e chave da obrigação ou do pagamento original. O saldo anterior ao corte entra contra patrimônio, com opção de declarar saldo zero. Repetições com os mesmos dados são reconhecidas pela chave de origem e alterações conflitantes são recusadas.

Outro integrante autorizado revisa a evidência e executa `POST /pos-setup/activate`. A ativação direta processa até 100 eventos. Para volumes maiores, `POST /pos-setup/backfill` abre uma janela de manutenção da filial. Durante essa janela o PDV bloqueia a efetivação de eventos com impacto financeiro. `POST /pos-setup/backfill/next` aplica até 20 eventos, ordenados por instante, tipo e identificador, e grava o cursor na mesma transação. `GET /pos-setup` expõe o progresso. Se houver interrupção, a operação retoma pelo cursor persistido. A ativação explícita encerra a janela após o último lote. Pagamentos legados em estado divergente ou aguardando restituição precisam de resolução operacional quando não constituem recebível importável.

Vendas concluídas são reconhecidas uma vez e têm contrapartidas separadas para numerário, compensação externa e crediário. A venda, a baixa de estoque e o lançamento financeiro são gravados na mesma transação. Sangrias e suprimentos movimentam numerário e trânsito sem entrar na receita ou despesa. A liquidação externa em `/external-receivables/{saleId}/{paymentId}/settle` exige data, referência e valores efetivos, baixa o valor bruto e separa taxa e líquido bancário. O estorno compensa esse lançamento. A confirmação de pagamento no PDV representa evidência operacional.

A exposição de crediário integrado deduz baixas efetivadas, ajustes de devolução e reclassificações. A venda original permanece vinculada ao título. Devoluções reduzem a receita e aplicam a parcela de crediário contra o principal ainda aberto. Valores já recebidos geram restituição vinculada à devolução. O pagamento e o estorno da restituição geram partidas próprias. Quando a baixa original possui restituição vinculada, o estorno com reclassificação destina a obrigação ainda em aberto ao principal restaurado, preservando o valor já restituído em dinheiro ou banco. Compensações de operadora associam saldos opostos da mesma operadora e filial. A confirmação da restituição já registra o efeito na conta de compensação, e a associação e sua reversão preservam o histórico do recebível sem repetir o lançamento. O módulo de Compras permanece uma origem futura de títulos.

Criação, preparação, pagamento e finalização de vendas adquirem o bloqueio compartilhado da empresa antes de revalidar o acesso. Uma fila consultiva no PostgreSQL coordena a entrada de transações compartilhadas e exclusivas entre processos. O PostgreSQL serializa a numeração por filial, as reservas e baixas de estoque e crédito por empresa e os pagamentos por venda. Preparação e finalização também bloqueiam a venda para coordenar alterações com o registro de pagamentos. A chave idempotente é bloqueada por empresa antes dos recursos da operação. Devoluções, liquidações e alterações administrativas mantêm o bloqueio exclusivo da empresa.

O cenário HTTP em `test/pos.e2e.test.ts` usa dados sintéticos em PostgreSQL descartável. Com `POS_PROCESS_TEST=1` e o backend compilado, distribui 1, 5, 10 e 20 caixas entre dois processos. Cada caixa repete o ciclo de criação, preparação, recebimento em dinheiro e finalização. Defina `FINANCE_ACTIVE_LOAD_SECONDS=30` para sustentar cada nível por 30 segundos e medir até o término das vendas já iniciadas. No nível de 20 caixas, uma devolução, uma baixa de crediário e uma liquidação de operadora disputam as janelas de escrita. `FINANCE_ACTIVE_LOAD` informa vendas, duração, vazão e P95. `POS_TIMINGS=1` detalha as esperas e as transações de cada processo. O ensaio sustentado confere eventos e partidas de receita e registra planos para as consultas de pagamentos e eventos financeiros.
