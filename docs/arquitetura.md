# Arquitetura do back-end

A API central será um monólito modular. Um único processo NestJS atende o ERP web e o PDV desktop. Cada módulo tem uma responsabilidade de negócio e expõe aos demais módulos apenas os serviços necessários. Essa organização permite desenvolver e testar cada domínio enquanto a API continua simples de executar.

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

## Isolamento por empresa

Cada empresa será um tenant. O contexto da empresa deverá ser estabelecido pelo servidor a partir da identidade autenticada e do vínculo autorizado. Um identificador enviado pelo cliente poderá indicar a empresa desejada, desde que o servidor valide o acesso a ela.

O plano usa um banco e um schema compartilhados. Nos módulos futuros, os registros de domínio pertencentes a uma empresa carregarão `companyId` obrigatório. Consultas, escritas, relatórios e tarefas em segundo plano deverão filtrar ou atribuir o campo a partir do contexto autorizado. Unicidade de negócio por empresa e chaves estrangeiras compostas que incluam `companyId` deverão proteger a integridade, inclusive quando alguém conhecer o identificador de outro registro.

Quando os primeiros modelos de domínio forem adicionados, os testes deverão usar dados de duas empresas e cobrir tentativas de leitura, alteração e referência cruzada. Na Etapa 2, a migração inicial registra o histórico do Prisma e o módulo Health pertence à infraestrutura, sem contexto de empresa. O [guia de persistência](persistencia.md) descreve a operação local.
