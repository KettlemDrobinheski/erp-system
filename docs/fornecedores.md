# Fornecedores — complemento da Etapa 05

A Etapa 05 contempla **Produtos, Categorias e Fornecedores**. `SuppliersModule` gerencia o cadastro de fornecedores, representantes, condições comerciais e vínculos com o catálogo de produtos. As regras são compartilhadas entre o futuro ERP Desktop On-Premise e o ERP Cloud Multi-Tenant SaaS. [Decisão de implantação](implantacao.md)

## Cadastro e documentos

O fornecedor pertence à empresa. Código interno e documento normalizado são únicos dentro da empresa. Empresas distintas podem cadastrar o mesmo documento. As listagens são paginadas, pesquisam código e nomes e aceitam filtros por status, tipo de pessoa, UF e documento exato. Para reduzir a exposição, a lista omite CPF/CNPJ, endereços e canais de contato. O detalhe cadastral exige `suppliers.read`.

- `INDIVIDUAL` exige CPF e `COMPANY` exige CNPJ. A API valida a máscara opcional e os dígitos verificadores. O CNPJ numérico e o alfanumérico são armazenados em texto e mantêm zeros à esquerda. No alfanumérico, as primeiras 12 posições admitem letras e dígitos, e as duas finais são dígitos verificadores. [Receita Federal — Cálculo do DV do CNPJ Alfanumérico](https://www.gov.br/receitafederal/pt-br/centrais-de-conteudo/publicacoes/documentos-tecnicos/cnpj) · [Receita Federal — Validação de CPF](https://sped.rfb.gov.br/estatico/EF/FC4A235FE985E588633C8DB0FCF5884B287F64/Manual%20e-Financeira%20-%20Anexo%20IV%20-%20Leiaute%20Previd%C3%AAncia%20Privada.pdf#page=13)
- Inscrição estadual é opcional. Sua validação é sintática, sem consulta ao cadastro estadual. A validação de CPF, CNPJ, CEP, UF, e-mail e telefones também é local. A API não comprova existência, titularidade ou situação cadastral.
- O fornecedor pode ter zero ou vários representantes. Ao promover um contato ativo a principal, a transação retira a indicação do principal anterior. Desativar um contato remove sua preferência e conserva o registro.
- Desativar fornecedor mantém contatos, vínculos de produtos, condições e histórico. A desativação bloqueia novas alterações operacionais de contatos e condições, salvo a desativação de contatos e vínculos. A reativação mantém os dados cadastrados.

## Fornecimento e comparação

`SupplierProduct` associa um produto existente e um fornecedor da mesma empresa. Cada par tem um vínculo, com código opcional do fornecedor, unidade, custo de referência, quantidade mínima, prazo e status. O código do item, quando preenchido, é único por fornecedor. O campo cadastral antigo `Product.supplierRef` continua disponível como referência livre.

O vínculo aponta para a unidade base (fator `1.000000`) ou para uma conversão já cadastrada no produto. A API calcula a referência por unidade base dividindo o custo de fornecimento pelo fator vigente. Por exemplo, uma caixa de 12 unidades com custo de referência `60.0000` equivale a `5.0000` por unidade base. O custo fica em `NUMERIC(18,4)` e é transmitido como string decimal com quatro casas. O fator e a quantidade mínima têm seis casas. O histórico de custo guarda a unidade e o fator no momento do ajuste. Uma mudança futura na conversão altera a comparação calculada, sem alterar o custo registrado por unidade de fornecimento.

Alterar o custo de referência preserva o preço e o custo efetivo do produto, inclusive os valores da filial. Antes de trocar a unidade de fornecimento de um vínculo que possui custo ou quantidade mínima, limpe os valores na rota autorizada para evitar reinterpretá-los. A unidade base de um produto vinculado permanece protegida.

Pode haver um vínculo ativo preferencial por produto dentro da empresa. Marcar outro como preferencial desmarca o anterior na mesma transação. A chave parcial do PostgreSQL também protege a regra contra gravação direta. Desativar um vínculo limpa sua preferência. Um vínculo cujo produto, unidade ou fornecedor esteja inativo não é apresentado como disponível ou preferencial. Se o fornecedor for reativado e a escolha anterior não tiver sido substituída, ela volta a aparecer como preferencial.

## Condições comerciais e filiais

`SupplierCommercial` guarda prazo de entrega, pedido mínimo, prazo e termos de pagamento, dias de entrega e observações. `SupplierBranch` guarda a autorização de compra por filial e substituições pontuais. A autorização fica desligada até uma configuração explícita da filial. Campos nulos na filial herdam o padrão empresarial, e zero é um valor explícito. Na lista de dias, `null` herda e `[]` indica uma lista local vazia.

O guard valida vínculo ativo e filial autorizada. O serviço também valida que a filial pertence à empresa e está ativa. Alterar condições padrão exige o proprietário ou o poder comercial delegado com acesso a todas as filiais ativas, pois a alteração pode afetar condições herdadas. As alterações específicas exigem autorização na filial alvo.

O custo de referência exige `suppliers.cost.read` para aparecer em consultas. Valores mínimos, prazos negociados e condições comerciais usam `suppliers.commercial.read`. Escrita de custo e escrita comercial têm permissões próprias. O catálogo e os vínculos podem ser consultados por papéis que carecem das permissões de custo. [Matriz RBAC](permissoes.md#fornecedores--complemento-da-etapa-05)

## API REST

Todas as rotas usam Bearer JWT e o prefixo `/api/v1/companies/{companyId}`. Os DTOs estão no Swagger em `/api/docs`.

| Caminho | Operações |
| --- | --- |
| `/suppliers` | GET lista e POST cadastra. |
| `/suppliers/{supplierId}` | GET detalhe, PATCH dados e PATCH em `/status`. |
| `/suppliers/{supplierId}/contacts` | GET lista, POST cria, GET/PATCH por contato e PATCH em `/{contactId}/status`. |
| `/suppliers/{supplierId}/products` | GET lista, GET/POST/PATCH em `/{productId}`, PATCH em `/{productId}/status` e `/{productId}/cost`. |
| `/products/{productId}/suppliers` | GET compara os vínculos ativos e seus custos quando autorizados. |
| `/suppliers/{supplierId}/commercial` e `/history` | GET/PATCH das condições padrão e GET do histórico sem eventos específicos de filial. |
| `/branches/{branchId}/suppliers/{supplierId}/commercial` e `/history` | GET/PATCH das condições da filial e GET do histórico da filial indicada. |

As listas aceitam `page` de 1 a 9999 e `limit` de 1 a 100. Para recursos com status, use `active`, `inactive` ou `all`. O histórico apresenta tipos de evento autorizados, sem copiar dados pessoais de representantes. [Auditoria](auditoria.md)

## Validação

A migração `20261206000400_suppliers` é aditiva. Ela cria seis tabelas, índices e restrições, registra 12 permissões e preserva os papéis configurados. Execute as integrações com `AUTH_TEST_DATABASE_URL`, `PRODUCT_TEST_DATABASE_URL` e `SUPPLIER_TEST_DATABASE_URL` apontando para três bancos descartáveis PostgreSQL 17.12 já migrados. O script `apps/backend/test/verify-products-upgrade.ps1` testa a migração com dados sintéticos anteriores e verifica a preservação de produtos, preços, promoções, auditoria e perfis.

O módulo registra cadastro e condições de compra. Pedidos de compra, recebimento, estoque, contas a pagar, emissão fiscal e PDV pertencem a seus próprios domínios.
