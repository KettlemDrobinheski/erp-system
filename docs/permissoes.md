# Matriz de permissões e delegação

O catálogo usa chaves `recurso.ação`. `OWNER`, `MANAGER`, `CASHIER`, `STOCK` e `FINANCE` são tipos internos estáveis. As operações verificam permissões e escopo. O nome exibido de um papel pode mudar, e o tipo interno continua a determinar sua posição na hierarquia de delegação.

| Perfil inicial | Capacidades iniciais |
| --- | --- |
| Proprietário | Todas as chaves empresariais do catálogo, com escopo integral da própria empresa. |
| Gerente | Consulta empresa e filiais, gerencia funcionários subordinados, consulta papéis e catálogo, opera vendas e estoque, consulta relatórios e confere fechamentos. Inclui as capacidades iniciais de Operador e Estoquista. O proprietário pode delegar acesso financeiro e gestão de filiais. |
| Operador de caixa | Consulta empresa e filial, efetua vendas, abre e fecha o próprio caixa, consulta e imprime os próprios fechamentos. |
| Estoquista | Consulta empresa e filial, consulta e cadastra produtos, atualiza produtos e gerencia estoque. |
| Financeiro | Consulta empresa e filial, administra financeiro, consulta, confere e aprova fechamentos, concilia e exporta relatórios. |
| Administrador da plataforma | A concessão `platform.companies.create` permite provisionar empresas. A concessão fica fora do catálogo de papéis empresariais. |

| Grupo | Chaves no catálogo |
| --- | --- |
| Empresa | `companies.read`, `companies.update`, `companies.deactivate` |
| Filiais | `branches.read`, `branches.create`, `branches.update`, `branches.deactivate` |
| Funcionários | `employees.read`, `employees.create`, `employees.update`, `employees.deactivate`, `employees.assign_role`, `employees.salary.read`, `employees.salary.update` |
| Papéis e permissões | `roles.read`, `roles.manage`, `permissions.read`, `permissions.assign` |
| Produtos e estoque | `products.read`, `products.create`, `products.update`, `inventory.read`, `inventory.manage` |
| Vendas, financeiro e relatórios | `sales.create`, `sales.read`, `finance.read`, `finance.manage`, `reports.read`, `reports.export` |
| Caixa operacional | `cash.open`, `cash.close`, `cash.withdrawal`, `cash.supply` |
| Fechamentos e conciliação | `cash.closing.read_own`, `cash.closing.read_all`, `cash.closing.print`, `cash.closing.reprint`, `cash.closing.review`, `cash.closing.approve`, `cash.closing.export`, `cash.closing.reopen`, `cash.reconciliation` |

`permissions.ts` contém as listas exatas que o provisionamento atribui. Salário, produtos, estoque, vendas, financeiro, relatórios e caixa têm chaves reservadas para seus módulos futuros. As regras operacionais de caixa e impressão estão no [planejamento do PDV](pdv-fechamento.md).

## Regras de delegação

- O proprietário pode criar papéis personalizados, editar qualquer perfil inicial de funcionário e definir acesso por filial. Atualizar ou desativar a empresa, gerenciar papéis e editar permissões são operações reservadas ao proprietário. O papel estrutural `OWNER` é protegido. `branches.create`, `branches.update` e `branches.deactivate` são delegáveis individualmente. Alteração e desativação exigem filial autorizada. O cadastro de uma nova filial preserva o escopo existente de quem a criou.
- Qualquer alteração no próprio conjunto de papéis, nas próprias filiais ou no próprio status do vínculo é recusada. A concessão de propriedade exige outro proprietário atuando dentro da empresa. A retirada ou desativação de outro proprietário exige que reste um proprietário ativo.
- Sem o papel de proprietário, o administrador de funcionários só pode gerir vínculos subordinados de filiais integralmente autorizadas. A lista de papéis delegáveis se limita aos tipos operacionais `CASHIER`, `STOCK` e `FINANCE`. Cada permissão do papel deve pertencer ao conjunto original daquele tipo e ao conjunto efetivo de quem delega. A regra continua valendo se o proprietário personalizar um papel. No perfil padrão, o gerente pode delegar Caixa e Estoque. Para delegar Financeiro, precisaria receber as chaves correspondentes explicitamente e manter o escopo adequado.
- Operações de pessoal exigem suas chaves específicas. O cadastro de um vínculo exige `employees.create` e `employees.assign_role`. Um gerente não altera papéis nem atribui papéis personalizados, gerenciais, de proprietário ou de plataforma. A atualização do acesso sempre valida os papéis atuais do alvo, os novos papéis e as filiais.
- Em módulos futuros, a permissão `read_own` deverá comparar a identidade autenticada com o responsável pelo registro. `read_all` continuará limitada pela empresa e pelas filiais autorizadas. A permissão de impressão ou exportação depende também do acesso ao relatório correspondente.

Por exemplo, o Mercado A pode adicionar `finance.read` e as três chaves de gestão de filiais ao papel Gerente, enquanto o Mercado B mantém o perfil inicial. Alterar o papel do Mercado A afeta somente os vínculos associados a esse papel naquela empresa. A retirada de uma chave vale na próxima requisição, inclusive com um JWT já emitido.

## Catálogo de produtos — Etapa 05

As 42 chaves anteriores permanecem válidas. A migração adiciona 19, totalizando 61.

| Grupo | Chaves |
| --- | --- |
| Cadastro | `products.read`, `products.create`, `products.update` (existentes), `products.deactivate`, `products.import`, `products.export` |
| Comercial | `products.cost.read`, `products.cost.update`, `products.price.read`, `products.price.update`, `products.price.below_cost`, `products.margin.read`, `products.promotion.manage`, `products.history.read` |
| Referências | `categories.read`, `categories.manage`, `brands.read`, `brands.manage`, `units.read`, `units.manage` |
| Fiscal | `products.fiscal.read`, `products.fiscal.update` |

| Perfil inicial de novas empresas | Acesso ao catálogo |
| --- | --- |
| Proprietário | Acesso a todo o catálogo. Alteração de padrões da empresa e importação com valores padrão exigem este perfil. |
| Gerente | Cadastro e atualização, referências, leitura de preço, custo, margem e histórico, ajuste do preço de filial e gestão de promoções. Custo e exceções de venda abaixo do custo dependem de concessão explícita. |
| Operador de caixa | Cadastro consultável e preço vigente dentro das filiais autorizadas. |
| Estoquista | Consulta, cadastro e atualização do produto, bem como gestão das referências. |
| Financeiro | Consulta de cadastro, custo, preço e margem. Alterações de filial dependem de concessão explícita. |

Nas empresas existentes, o proprietário pode usar `PATCH /companies/{companyId}/roles/{roleId}` para atribuir as novas chaves. A lista enviada substitui o conjunto daquele papel, por isso inclua as chaves que pretende manter. A migração preserva os papéis e vínculos existentes. O proprietário tem acesso ao catálogo novo pela identidade estrutural de proprietário. O gerente continua limitado pelas regras de delegação e pelo escopo da filial. Indicadores exigem acesso simultâneo a preço, custo e margem.

## Fornecedores — complemento da Etapa 05

As 61 chaves anteriores são preservadas. O complemento adiciona 12 chaves, totalizando 73.

| Grupo | Chaves |
| --- | --- |
| Cadastro e contatos | `suppliers.read`, `suppliers.create`, `suppliers.update`, `suppliers.deactivate`, `suppliers.contacts.manage` |
| Vínculos e custo | `suppliers.products.read`, `suppliers.products.manage`, `suppliers.cost.read`, `suppliers.cost.update` |
| Comercial e histórico | `suppliers.commercial.read`, `suppliers.commercial.manage`, `suppliers.history.read` |

| Perfil inicial de novas empresas | Acesso a fornecedores |
| --- | --- |
| Proprietário | Acesso completo no tenant. |
| Gerente | Cadastra, atualiza e desativa fornecedores. Gerencia contatos e vínculos, consulta custos, condições e histórico. Escrita de custo e condições é delegável. |
| Estoquista | Consulta fornecedores e vínculos. Cadastro, atualização, associação e leitura de custos dependem de concessão explícita. |
| Financeiro | Consulta fornecedores, vínculos, custos e condições. Escrita depende de concessão explícita. |
| Operador de caixa | Sem permissões de fornecedores no perfil inicial. |

Em empresas já existentes, o proprietário pode incorporar essas chaves aos papéis por `PATCH /companies/{companyId}/roles/{roleId}`, preservando na lista as permissões que deseja manter. O vínculo e o escopo de filial continuam obrigatórios. `suppliers.history.read` permite consultar apenas as categorias autorizadas pelas chaves de leitura individuais. [Guia de fornecedores](fornecedores.md)

## Estoque — Etapa 06

A migração preserva as 73 chaves existentes e adiciona 30, totalizando 103. Os proprietários podem conceder as novas permissões aos perfis existentes, inclusive personalizados, dentro dos respectivos escopos. Provisionamentos novos usam os perfis iniciais definidos no catálogo. A política geral de estoque é exclusiva do proprietário.

| Grupo | Chaves |
| --- | --- |
| Consulta e custo | `inventory.availability.read`, `inventory.cost.read`, `inventory.valuation.read` |
| Movimentação | `inventory.initial_balance.create`, `inventory.entries.create`, `inventory.exits.create`, `inventory.losses.create`, `inventory.movements.read`, `inventory.movements.reverse` |
| Localização, lotes e retenções | `inventory.locations.read`, `inventory.locations.manage`, `inventory.locations.transfer`, `inventory.lots.read`, `inventory.lots.manage`, `inventory.blocks.manage` |
| Inventários e ajustes | `inventory.counts.create`, `inventory.counts.record`, `inventory.counts.review`, `inventory.counts.approve`, `inventory.adjustments.request`, `inventory.adjustments.approve` |
| Transferências | `inventory.transfers.create`, `inventory.transfers.approve`, `inventory.transfers.dispatch`, `inventory.transfers.receive`, `inventory.transfers.resolve` |
| Política e relatórios | `inventory.negative.authorize`, `inventory.settings.manage`, `inventory.reports.read`, `inventory.reports.export` |

Consulte as regras de filial, visibilidade de custos e idempotência no [guia de estoque](estoque.md).

| Perfil inicial | Estoque |
| --- | --- |
| Proprietário | Política, operações, aprovações, custos e relatórios. |
| Gerente | Operação e aprovação de estoque, contagem, transferências, custos e relatórios. Pode receber autorização explícita de saldo negativo. |
| Estoquista | Consulta operacional, entradas sem custo informado, perdas, registro de contagem e solicitação de ajuste. |
| Operador de caixa | Consulta de disponibilidade. |
| Financeiro | Consulta física, custos, valorização, movimentos, relatórios e exportações. |
