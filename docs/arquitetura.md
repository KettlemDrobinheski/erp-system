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
