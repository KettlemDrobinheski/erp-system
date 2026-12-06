# Etapa 06 — Controle de Estoque

O estoque usa os produtos, as unidades, as conversões, as filiais e os vínculos de fornecedores da Etapa 05. O mesmo módulo atende ao ERP Desktop On-Premise e ao ERP Cloud Multi-Tenant SaaS. Todos os lançamentos são operações locais do backend sobre PostgreSQL. [Decisão de implantação](implantacao.md)

## Saldos e movimentações

- A menor posição é empresa, filial, produto, localização e lote, quando controlado. A localização padrão permite iniciar sem cadastrar endereços individuais. Endereços físicos e lotes podem ser incluídos conforme a operação.
- O saldo físico soma livre, reservado, bloqueado e em conferência. Trânsito é registrado separadamente e atribuído ao destino no consolidado. O disponível exclui as retenções, os lotes vencidos e os saldos negativos. Bloqueios por validade também protegem baixas por lote informado manualmente.
- As movimentações são imutáveis. O banco verifica a sequência da posição e atualiza seu saldo na mesma transação. A operação registra autor, filial, justificativa e referência. Correções geram movimentos compensatórios com referência ao original.
- Quantidades são convertidas à unidade base com a conversão do produto ou fornecedor. A conversão usada fica registrada. Valores usam decimal; o custo médio ponderado por filial guarda o valor acumulado para reduzir erro de arredondamento. Uma transferência leva o custo da origem. O custo desconhecido permanece explícito.
- O modo inicial é estrito. O modo controlado requer autorização para saldo negativo e o flexível também depende da elegibilidade por produto. A baixa negativa fica limitada à saída manual sem lote na localização padrão; reservas e transferências exigem disponibilidade. O saldo negativo e sua recomposição aparecem no histórico.
- FEFO ordena por validade, com desempate pela criação do lote e pelo identificador da posição. Para lotes sem vencimento, a ordem segue a criação do lote. Validade é uma data do calendário da empresa. A baixa de vencidos é uma perda autorizada. Estoque vencido recebido em transferência permanece bloqueado.

## Fluxos operacionais

- Saldo inicial individual ou em lote é gravado como movimento. O lote de posições é transacional. O sistema impede uma segunda abertura da mesma posição e rejeita importação parcial do lote.
- Reservas, bloqueios e conferência mantêm o vínculo entre quantidade, posição e motivo. Liberação, consumo e perda atualizam a pendência e o movimento juntos.
- Ajustes registram solicitação, decisão e trilha de auditoria, com limites configuráveis para aprovação. Estorno manual exige permissão, motivo e o movimento mais recente elegível. Fluxos compostos usam suas próprias ações compensatórias.
- A transferência registra solicitação, aprovação quando configurada, separação, expedição e recebimento. O cabeçalho recebe número por empresa e reúne até 40 itens, inclusive diferentes lotes do mesmo produto. Todos os itens são expedidos na mesma transação. Quantidades expedidas, recebidas, em conferência, pendentes e divergentes são acompanhadas por item. O recebido fica em conferência até confirmação. Cada divergência pode ser resolvida por recebimento posterior, retorno ou perda justificada. Antes da expedição é possível cancelar o cabeçalho. O limite de 40 itens restringe o trabalho feito sob o bloqueio da empresa e poderá ser revisto após medir as expedições e a concorrência com os testes de carga.
- O inventário permite delimitar filial, localização, categoria, produtos ou lotes. A contagem cega oculta a referência durante a coleta. A segunda contagem segue a política. O inventário em movimento usa revisões de posição para preservar o instante da contagem. Divergências podem exigir aprovação, e a aprovação e a aplicação do ajuste ocorrem na mesma transação. O sistema rejeita ajustes impossíveis com o saldo atual.

Na contagem cega padrão, quem possui permissões de consulta pode continuar usando os relatórios gerais. Na modalidade rigorosa, crie o inventário com `blind: true`, `strictBlind: true` e `counterIds` contendo os IDs de usuários autorizados a coletar na filial. O criador é distinto dos coletores. Durante a coleta, o servidor protege as posições relevantes em consultas, histórico, alertas, transferências e CSV. Resumos e valorização omitem o produto na filial atingida para evitar inferência pela soma. A disponibilidade individual retorna acesso negado quando protegida. A reconciliação global da filial fica indisponível para o coletor nesse período. Operações que poderiam revelar a disponibilidade pelo sucesso ou pela rejeição também são restringidas. Um responsável externo à coleta inicia ou encerra a fase; a restrição termina no envio à revisão ou no cancelamento.

O modo rigoroso atua sobre respostas do servidor durante a coleta. Consultas anteriores, arquivos já baixados e informações fornecidas por terceiros continuam acessíveis a quem já os recebeu. Quando uma diferença deixa de ser aplicável ao saldo livre, o responsável deve revisar o caso e, se necessário, cancelar e abrir nova contagem.

O custo médio gerencial poderá servir de base para CMV e formação de preços em etapas futuras. O fluxo de estoque preserva o custo comercial do produto e o custo de referência do fornecedor em seus registros próprios.

## API v1

Use JWT e o contexto autorizado de empresa e filial. O Swagger documenta os DTOs. As operações de estoque exigem `Idempotency-Key`. Repetir a mesma requisição devolve o resultado original. Reutilizar a chave com conteúdo diferente retorna conflito. O servidor revalida a sessão e as permissões antes de gravar.

As escritas adquirem primeiro o bloqueio da linha da empresa. Isso serializa as operações dentro de cada empresa, inclusive transferências entre suas filiais, e deixa empresas distintas avançarem de forma independente. A revisão da posição e as restrições SQL adicionam verificações ao histórico. Saldo, custo, estado do fluxo e auditoria são confirmados ou revertidos juntos.

Para criar uma transferência, envie `targetBranchId`, `justification` e `items`. Cada item aceita `productId`, `quantity`, `lotId` quando necessário e as localizações opcionais `locationId` e `targetLocationId`. A consulta do cabeçalho devolve os `itemId` usados nas ações `receive`, `confirm`, `diverge`, `return` e `loss`. Em transferências com vários itens, informe o item em cada ação. O envio legado de um único item permanece aceito e permite a ação sem `itemId`. A quantidade divergente representa o trânsito marcado e ainda sem resolução. O cabeçalho indica o recebimento mais recente e os movimentos preservam as datas de cada recebimento. O retorno resolve quantidade ainda em trânsito. Uma remessa de volta após o recebimento segue como nova transferência.

## Concorrência e capacidade

O PDV continua usando o ledger e a mesma ordem de entrada das escritas empresariais para reservas, baixas e devoluções. Qualquer separação futura entre posições precisará preservar o saldo, a valorização compartilhada por produto e filial, o inventário cego e a aquisição das origens e destinos de uma transferência em ordem previsível. [Revisão de concorrência do PDV](pdv-concorrencia.md)

A ordem atual começa pela linha da empresa. Durante a expedição, os itens são processados por posição de origem e identificador, e cada atualização de posição precede a conclusão do cabeçalho. Filiais da mesma empresa compartilham a fila de escritas. Com vários caixas, uma operação extensa pode aumentar a espera dos demais. A homologação do PDV deve incluir testes de carga com caixas simultâneos, recebimentos e inventários, medindo latência, espera por lock e taxa de rollback. Se a fila se tornar um gargalo, a evolução é bloquear somente os saldos envolvidos, ordenados por empresa, filial, produto, localização e lote, e validar novamente operações cruzadas e alterações de autorização.

## Revisão dos requisitos

| Requisito | Situação |
| --- | --- |
| Negativo | Rigoroso por padrão. Controlado exige permissão e justificativa. Flexível exige elegibilidade por produto e gera evento auditável e indício consultável em `alerts/negative` até regularização. Os modos permissivos protegem retenções, lotes, validade e transferências. |
| Inventário e ajustes | Coleta individual por posição e coletiva por escopo, segunda contagem por limiar, revisão e bloqueio localizado. Ajustes independentes guardam decisão e aprovador. Proprietário pode decidir sua própria solicitação quando a política permite. A aprovação de inventário e sua aplicação são atômicas e registradas na auditoria. |
| Relatórios, custos e histórico | Disponibilidade, alertas por limites do catálogo e janela de validade por empresa, Kardex, estorno elegível, reconciliação e valorização gerencial. Custos são projetados conforme permissão. Perfis personalizados são preservados no upgrade. |
| Integrações futuras | Reposição automática, CMV integrado, PDV, compras e financeiro ficam para as etapas correspondentes. A homologação de capacidade do PDV depende de testes de carga. |

| Prefixo do recurso após `/api/v1/companies/{companyId}` | Recursos |
| --- | --- |
| `/inventory` | Política geral e por produto, lotes, consolidado e valorização das filiais autorizadas |
| `/branches/{branchId}/inventory` | Localizações, saldo inicial, entradas, saídas, perdas, consumo e transferências internas |
| `/branches/{branchId}/inventory` | Retenções em `holds`, movimentos e estornos, ajustes, transferências entre filiais e contagens |
| `/branches/{branchId}/inventory` | Posições, disponibilidade por produto, Kardex, valorização, alertas, reconciliação e exportação CSV |

Alertas cobrem limites, vencimentos e proximidade de vencimento, bloqueios, saldos negativos, divergências e transferências pendentes. A disponibilidade pode ser consultada sem acesso ao custo. Valorização e valores de movimentos têm permissões próprias. O CSV usa as mesmas restrições das consultas HTTP. A API delimita o tamanho de páginas, contagens e exportações. [Permissões](permissoes.md)

## Migração e verificação

A migração `20261206000500_inventory` é aditiva. Ela cadastra as novas permissões e inicializa uma localização padrão por filial existente, sem gerar saldo de abertura. Os vínculos de papéis existentes são preservados. O proprietário pode delegar as chaves novas de acordo com a operação.

Para os testes completos, use `corepack yarn test` com `AUTH_TEST_DATABASE_URL`, `PRODUCT_TEST_DATABASE_URL`, `SUPPLIER_TEST_DATABASE_URL` e `INVENTORY_TEST_DATABASE_URL` apontando para quatro bancos descartáveis distintos e migrados. O script `apps/backend/test/verify-products-upgrade.ps1` valida o upgrade em PostgreSQL 17.12 descartável com dados sintéticos.

Em 6 de dezembro de 2026, a suíte passou com 99 testes em 11 arquivos, usando quatro workers e os bancos descartáveis. Após backup fora do repositório e validação de sua restauração, a migração foi aplicada ao `erp_dev` local. Foram conferidos os cinco checksums anteriores, o conteúdo das 29 tabelas preexistentes, 14 tabelas de estoque, 38 índices, 69 constraints validadas, seis triggers de aplicação e as 103 permissões. A comparação Prisma não detectou diferenças. O banco local não tinha filiais nem movimentos de estoque. A reconciliação SQL não encontrou diferenças e a suíte descartável exercitou a reconciliação com dados. Health, readiness e Swagger responderam 200. Autenticação e estoque protegidos responderam 401 sem credenciais. [Investigação do login](persistencia.md#investigação-do-http-500-no-login)

Pedidos de compra, vendas, PDV, emissão fiscal e reposição automática ficam para as etapas correspondentes. As referências dos movimentos deixam pontos de integração para esses módulos.
