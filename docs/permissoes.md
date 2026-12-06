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
