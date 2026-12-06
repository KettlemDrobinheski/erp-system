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

As leituras, escritas, relatórios e tarefas em segundo plano referentes a uma empresa deverão usar esse contexto. Na etapa de PostgreSQL e Prisma, chaves e restrições deverão considerar o tenant para impedir referências entre empresas. A validação deverá incluir testes com dados de duas empresas, cobrindo tentativas de ler e alterar registros da outra empresa, inclusive quando o identificador do registro é conhecido.

O módulo Health pertence à infraestrutura da aplicação e funciona sem contexto de empresa.
