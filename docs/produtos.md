# Catálogo de produtos — Etapa 05

O catálogo pertence à empresa. `Product` tem chave composta por empresa e produto, código interno e SKU únicos dentro do tenant, nome e descrição comercial, descrição curta para o PDV, classificação, unidade base, status, datas e criador. Catálogos de referência e dados comerciais usam chaves estrangeiras que incluem `companyId`. O ID da empresa vem do contexto autorizado. O cadastro é único mesmo quando várias filiais vendem o produto.

## Classificação e referências

| Estrutura | Regra |
| --- | --- |
| Tipo | `STANDARD`, `OWN_PRODUCTION`, `KIT` ou `PACKAGING`. Fabricação própria, kits e embalagens reservam classificação para composição e fichas técnicas futuras. |
| Forma de venda | `UNIT`, `WEIGHT` ou `FRACTIONAL`. Um produto `OWN_PRODUCTION` pode ser vendido por peso. |
| Categoria e subcategoria | Códigos por empresa. A subcategoria opcional é filha direta da categoria do produto. A árvore aceita vários níveis, rejeita ciclos e protege associações existentes contra troca incompatível de pai. Desative os filhos antes do pai. |
| Marca | Opcional, com unicidade empresarial pelo nome normalizado. |
| Unidade | A empresa recebe UN, KG, G, L, ML, CX, PCT, FD, DZ e M. Pode cadastrar outras unidades. Dimensões são contagem, massa, volume, comprimento e embalagem. |
| Conversão | Um fator positivo em `NUMERIC(20,6)` indica quantas unidades base há em uma unidade alternativa. A alternativa tem a mesma dimensão da base ou é uma embalagem. |

Um arroz com base UN pode ter uma CX com fator `12.000000`. Para um queijo com base KG, G pode ter fator `0.001000`, e uma porção cadastrada como embalagem pode ter fator `0.250000`. Venda por peso requer base Massa. Venda unitária requer base Contagem. A base permanece fixa após existirem conversões, identificadores ou condições comerciais vinculadas.

Produtos, marcas, categorias e unidades usam desativação lógica. Associações antigas são preservadas. Novas atribuições exigem referências ativas. Alterações nos dados fiscais vinculados preservam a trilha administrativa.

## Identificação

Código interno, SKU, GTIN e código de embalagem têm namespaces explícitos no lookup. GTIN-8, 12, 13 e 14 são recebidos como texto com zeros à esquerda e dígito verificador válido. A chave de unicidade é normalizada em 14 dígitos, evitando que representações equivalentes identifiquem dois produtos do mesmo mercado. Mercados independentes podem usar o mesmo GTIN.

O GTIN pode apontar para uma conversão de embalagem. Um código próprio `PACKAGE` começa com letra e exige unidade com conversão: códigos GS1 numéricos usam `GTIN`. A referência de fornecedor é cadastral, sem exigência de unicidade e fora do lookup. A desativação de um identificador o retira do lookup e reserva sua chave. A futura leitura de etiquetas de balança terá de validar o formato e extrair peso ou valor sem confundir a etiqueta com os namespaces atuais.

## Preços, filiais e promoções

O preço padrão da empresa é separado das condições comerciais por filial. Somente o proprietário altera os padrões por afetarem potencialmente todas as filiais. Uma permissão de escrita por filial aplica-se às filiais autorizadas. O custo e o preço de filial são independentes e, quando nulos, herdam os respectivos valores da empresa. Zero é um valor explícito. Sem configuração local, a filial herda os padrões, e sua disponibilidade é verdadeira enquanto o produto está ativo. A disponibilidade local continua independente da agenda de promoções.

| Cálculo | Regra |
| --- | --- |
| Ganho bruto unitário | Preço de venda menos custo. |
| Margem bruta percentual | (Preço menos custo) ÷ preço × 100. Preço zero produz margem nula. |
| Markup percentual | (Preço menos custo) ÷ custo × 100. Custo zero produz markup nulo. |
| Preço sugerido | Custo ÷ (1 − margem desejada ÷ 100). Aceita margem de 0 até menos de 100 e arredonda para cima na quarta casa. |

A API recebe e devolve valores monetários como strings decimais, com quatro casas na saída e ponto como separador. O PostgreSQL usa `NUMERIC(18,4)`. Os indicadores são calculados com Decimal e arredondamento meio para cima em quatro casas. Custo ou preço ausente retorna indicadores nulos. Estoque de referência e conversões usam seis casas. Margem bruta descreve o resultado antes dos impostos, taxas e despesas operacionais, que serão considerados em etapas futuras.

O complemento de fornecedores vincula diversos fornecedores a um produto existente e calcula o custo de referência por unidade base a partir da conversão do catálogo. Ajustar esse custo de referência mantém os valores padrão do produto e os valores específicos de filial. [Comparação de fornecedores e uso das conversões](fornecedores.md)

No exemplo de um custo `10.0100` e preço de matriz `19.9000`, o ganho bruto é `9.8900` e a margem é `49.6985%`. Outra filial pode manter `30.9000` com custo próprio. Um valor abaixo do custo exige `products.price.below_cost`, confirmação explícita `allowBelowCost: true` e justificativa. Mudanças de custo também consideram preços e promoções ativas afetadas.

Promoções nascem em rascunho e têm ativação e cancelamento explícitos. Uma promoção ativa vence o preço padrão da filial no intervalo semiaberto `[startsAt, endsAt)`. A data de término exata já devolve o preço normal. A API recebe ISO 8601 com offset explícito, conserva o instante como `TIMESTAMPTZ` e expõe o fuso IANA da empresa para apresentação. O proprietário pode atualizar `timeZone` no cadastro da empresa, cujo padrão é `America/Sao_Paulo`. O banco rejeita sobreposição de promoções ativas do mesmo produto e filial com a constraint de exclusão `btree_gist`.

O histórico de preço registra valores anteriores e posteriores, ator, data, escopo e justificativa na mesma transação da alteração. As consultas filtram tipos de evento pelas permissões de leitura de custo e preço. Indicadores exigem leitura de custo, preço e margem. Consulte a [auditoria](auditoria.md).

## Fiscal, imagens e módulos futuros

O cadastro fiscal aceita NCM de 8 dígitos, CEST de 7, origem de 0 a 8, GTIN vinculado ao produto, unidades empresarialmente válidas, CST de 2 dígitos, CSOSN de 3 e referência de perfil tributário. Essas são validações de formato e relação. A API marca todo cadastro como `validatedForIssuance: false`. Antes de comercializar e emitir documentos fiscais, a etapa fiscal deverá validar classificações oficiais vigentes, regime, estabelecimento, operação, unidade comercial e tributável e autorização aplicável. NCM, CEST e tributos precisam de dados verificáveis para classificação.

`imageRef` aceita uma chave opaca. O backend não busca URLs nem carrega conteúdo binário. Um futuro serviço de objetos poderá validar tipo e tamanho, verificar propriedade pelo tenant e fornecer URLs temporárias de leitura.

`trackStock`, `trackLots` e `trackExpiry` pertencem ao produto. `minStock`, `maxStock` e `location` pertencem à filial e são parâmetros, sem saldo. Compras usarão as conversões para quantidades base. Estoque controlará saldos, lotes, validade e inventário no próprio domínio. PDV poderá utilizar o identificador, a disponibilidade e o preço vigente da filial e deverá preservar o valor aplicado no registro da venda. Produção e composição de kits terão modelos próprios.

## Rotas

Prefixo `/api/v1/companies/{companyId}` e autenticação Bearer. A especificação OpenAPI está em `/api/docs`.

| Caminho | Operações |
| --- | --- |
| `/products` | GET paginado e POST cadastro. |
| `/products/{productId}` e `/products/{productId}/status` | GET, PATCH cadastral e PATCH de status. |
| `/products/lookup?kind=GTIN&code=036000291452` | GET identificação exata. Aceita também INTERNAL, SKU e PACKAGE. |
| `/products/export` | GET CSV da página cadastrada, com os mesmos filtros. |
| `/categories`, `/brands`, `/units` | GET paginado, POST, GET por ID, PATCH por ID e PATCH de status. |
| `/products/{productId}/conversions` | PUT cadastra ou atualiza fator por unidade alternativa. |
| `/products/{productId}/identifiers` e `/identifiers/{identifierId}/status` | POST código e PATCH de status. |
| `/products/{productId}/fiscal` | GET e PATCH da preparação fiscal. |
| `/products/{productId}/pricing` | GET e PATCH de padrões. POST em `/suggest` e GET em `/history`. |
| `/branches/{branchId}/products/{productId}` | GET e PATCH de disponibilidade, preços e parâmetros locais. |
| `/branches/{branchId}/products/{productId}/pricing` | POST em `/suggest` e GET em `/history`. |
| `/branches/{branchId}/products/{productId}/promotions` | GET e POST. POST em `/{promotionId}/activate` e `/{promotionId}/cancel`. |
| `/product-imports` | GET `/template`, POST `/preview`, POST `/{importId}/confirm`. |

Listagens aceitam `page` de 1 a 9999 e `limit` de 1 a 100. O catálogo pesquisa nome, SKU, código interno e identificadores ativos com `q`. Os filtros incluem status, categoria, subcategoria, marca, unidade base, tipo e forma de venda. A ordenação aceita apenas `name`, `sku` e `createdAt`, com desempate por ID.

No deploy, a migração cria as referências de unidades para empresas existentes e registra as novas chaves RBAC. Papéis e concessões existentes ficam preservados. O papel de migração precisa poder instalar a extensão confiável `btree_gist` no banco de destino. Consulte [permissões](permissoes.md) e [importação](importacao-produtos.md).
