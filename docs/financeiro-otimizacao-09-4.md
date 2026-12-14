# Etapa 09.4 — Consultas e duração do ciclo do PDV

Base `01e0ec1`, [diagnóstico da 09.3](financeiro-instrumentacao-09-3.md), 14/12/2026.

## Resultado

O cenário de um item com pagamento em dinheiro passou de 104 para **80 consultas Prisma por venda** (−23,1%). As quatro transações passaram de 222,84 para 148,80 ms acumulados por venda com um caixa. Nove das 12 janelas cumpriram os dois limites, ante sete na 09.3. A homologação permanece pendente. Nas três rodadas, a única reprovação foi a vazão de um caixa, abaixo de 5 vendas/s. O P95 ficou abaixo de 3.000 ms em todas as janelas.

| Caixas | Vendas | Vendas/s 09.3 → 09.4 | Média 09.3 → 09.4 (ms) | P50 (ms) | P95 09.3 → 09.4 (ms) | P99 (ms) |
|---:|---:|---:|---:|---:|---:|---:|
| 1 | 414 | 3,52 → 4,59 | 289,75 → 218,40 | 215,86 | 332,1 → 250,3 | 275,08 |
| 5 | 951 | 7,45 → 10,46 | 651,55 → 475,71 | 498,20 | 894,1 → 637,9 | 764,68 |
| 10 | 1.039 | 7,71 → 11,31 | 1.259,67 → 874,95 | 857,48 | 1.499,0 → 987,3 | 1.051,43 |
| 20 | 1.063 | 7,28 → 11,42 | 2.564,84 → 1.743,52 | 1.709,27 | 3.247,6 → 1.855,5 | 2.255,25 |

A média pondera as janelas pelo número de vendas. Vazão e percentis são medianas das três medições por nível. P50, P95 e P99 medem o ciclo completo. O total de vendas subiu de 2.465 para 3.467. As 277.681 consultas da 09.4 equivalem a 80 por venda e 107 adicionais por janela de 20 caixas. O volume de vendas difere entre versões. Compare consultas por venda, não o total bruto.

## Comparação incremental

Cada par de linhas consecutivas representa a mudança de um grupo. As colunas mostram a sequência de aplicação e uma repetição na ordem inversa. Cada observação foi feita em uma cópia limpa, com um caixa, processo novo, janela de 20 segundos, mesmo teste financeiro, POS_TIMINGS e estatísticas SQL. Para isolar o efeito no processo principal, um plugin temporário do Vitest restringiu o laço de carga a [1] em memória. A repetição inversa carregou os módulos de referência com git show e alternou a consulta de bloqueio em memória. O segundo processo não recebeu vendas nessa janela. A correção de fornecedores ficou fora do caminho medido.

| Grupo acumulado | Consultas/venda | Média direta (ms) | Média inversa (ms) | Vendas/s direta | Vendas/s inversa |
|---|---:|---:|---:|---:|---:|
| Referência 09.3 | 104 | 299,36 | 244,63 | 3,34 | 4,09 |
| Pagamento e sessão | 101 | 297,69 | 251,90 | 3,36 | 3,97 |
| Catálogo e sequência | 96 | 275,52 | 235,81 | 3,63 | 4,24 |
| Estoque e fuso da empresa | 88 | 262,08 | 224,27 | 3,82 | 4,46 |
| Lote financeiro e evento | 84 | 249,07 | 221,41 | 4,01 | 4,52 |
| Admissão e bloqueio compartilhado | 80 | 282,58 | 218,57 | 3,54 | 4,58 |

As duas sequências confirmaram a mesma contagem em cada variante. A latência global variou entre execuções. No registro de pagamento, a duração interna caiu de 15,55 para 10,21 ms na direta e de 12,12 para 8,64 ms na inversa. A projeção caiu de 23,79 para 16,05 ms e de 19,67 para 12,90 ms, respectivamente. Com a mudança de estoque, reserva e baixa juntas passaram de 57,12 para 42,64 ms na direta e de 47,91 para 34,68 ms na inversa.

Como a primeira janela com 80 consultas ficou mais lenta que a de 84, foram feitos quatro ensaios adicionais B/A/A/B. B usa o bloqueio compartilhado consolidado. A usa as duas instruções anteriores. As médias do ciclo foram 275,94 / 278,03 / 269,64 / 227,07 ms. O tempo por admissão mais bloqueio foi 2,40 / 3,84 / 3,56 / 1,74 ms. A redução local se repetiu, mas não é possível atribuir toda a diferença de vazão à alteração nem separar estatisticamente o efeito de cada linha de código. Todas as janelas curtas também reprovaram o limite de vazão individual.

## Mudanças e garantias

- [context.ts](../apps/backend/src/pos/context.ts) e [payments.service.ts](../apps/backend/src/pos/payments.service.ts). O bloqueio da venda consulta sessão, operador e terminal. A política, os valores ativos, os vales e a reserva de crédito passaram a uma leitura parametrizada com valores numeric. Essa leitura vem depois do FOR UPDATE, com novo snapshot para observar pagamentos concorrentes. A expiração e atualizações que só precisam do identificador usam projeções menores.
- [sales.service.ts](../apps/backend/src/pos/sales.service.ts). Sessão e último número são lidos juntos sob proteção da sequência. Cada linha recebe catálogo, unidade, fator, promoção e faixa de preço em uma consulta por carrinho. O índice da linha preserva repetições do produto. A validação de quantidade positiva e a conversão decimal continuam no código. A preparação recalcula preços e os compara aos itens persistidos.
- [authorization.ts](../apps/backend/src/organization/authorization.ts). A admissão consultiva compartilhada e o bloqueio FOR SHARE usam uma CTE materializada com subconsulta correlacionada. O modo exclusivo conserva as duas instruções. A autenticação HTTP e a revalidação de sessão e permissões após a espera continuam separadas para capturar revogações. O fuso vem da resolução transacional da empresa. Não há cache entre requisições.
- [ledger.ts](../apps/backend/src/inventory/ledger.ts) e [stock.service.ts](../apps/backend/src/pos/stock.service.ts). Para HOLD e SALE, a leitura reúne localização, custo e existência de contagem cega. Havendo contagem cega, continuam as verificações detalhadas de escopo. A baixa confere posição, retenção e produto juntos. Cada baixa relê a posição para refletir movimentos anteriores no mesmo carrinho. Foram reduzidos os campos retornados nas escritas.
- [pos-projector.ts](../apps/backend/src/financial/pos-projector.ts) e [journal.service.ts](../apps/backend/src/financial/journal.service.ts). A configuração inclui a verificação de evento de venda existente. Receita e CMV mantêm identificadores e equilíbrio individuais. Três operações em lote criam cabeçalhos, inserem partidas e selam lançamentos. A contagem de selagens é verificada. Os gatilhos e a transação permanecem ativos. A consulta de origem de estorno usa filtros relacionais para as nove origens.
- [supplier-products.service.ts](../apps/backend/src/suppliers/supplier-products.service.ts). Após escrever o vínculo, a leitura usa JOINs com empresa e chaves vinculadas. A projeção de custo e condições comerciais continua condicionada às permissões. Esta alteração e os filtros de origem do estorno eliminam o disparo de leituras relacionais concorrentes observado na 09.3.
- [pos.e2e.test.ts](../apps/backend/test/pos.e2e.test.ts). Novo teste de duas linhas do mesmo produto com faixas distintas, preparação e liberação das reservas. Na primeira execução, duas verificações de espera procuravam a grafia antiga do SQL. Agora identificam a conexão bloqueadora com pg_blocking_pids e a relação pelo RowShareLock em pg_locks. As asserções de revogação, progresso independente da segunda venda, espera do escritor exclusivo e idempotência foram preservadas.

## Protocolo oficial e dados brutos

Seguir o [protocolo da 09.2](financeiro-desempenho.md) com o build atualizado nos dois processos. Windows, Node 22.23.2, PostgreSQL 17.12-bookworm em tmpfs na porta 55439, pg_stat_statements, modelo descartável com as 13 migrações existentes. Cada rodada usa uma cópia nova. POS_PROCESS_TEST=1, POS_TIMINGS=1, FINANCE_SQL_STATS=1 e FINANCE_ACTIVE_LOAD_SECONDS=30. Execuções em série, sem compilação ou diagnóstico paralelo. Um item de 0,010 unidade por R$ 0,20 em dinheiro. Com 20 caixas há devolução, baixa de crediário e liquidação de operadora simultâneas. Os resultados não estimam latência de disco em produção ou a capacidade com carrinhos maiores.

Tempos em ms. SQL é o tempo acumulado de execução no PostgreSQL e inclui os comandos consultivos. A coluna de consultivos inclui esperas e execução das instruções que começam com SELECT pg_advisory. A nova CTE de admissão compartilhada integra SQL, mas não esse filtro histórico. Não compare as parcelas consultivas como se tivessem a mesma cobertura.

| Rodada | Caixas | Vendas | Vendas/s | Média | P50 | P95 | P99 | Prisma (n) | SQL | Consultivos |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 1 | 138 | 4,59 | 217,84 | 215,86 | 250,3 | 278,74 | 11040 | 1133,2 | 10,1 |
| 1 | 5 | 309 | 10,21 | 487,82 | 498,20 | 687,4 | 777,93 | 24720 | 23156,8 | 19840,6 |
| 1 | 10 | 351 | 11,52 | 861,42 | 857,48 | 946,8 | 965,36 | 28080 | 23142,7 | 20311,0 |
| 1 | 20 | 343 | 10,95 | 1798,15 | 1772,20 | 2140,3 | 2255,25 | 27547 | 24610,4 | 20990,5 |
| 2 | 1 | 137 | 4,55 | 219,99 | 218,02 | 251,3 | 270,50 | 10960 | 1315,9 | 10,1 |
| 2 | 5 | 325 | 10,72 | 464,23 | 488,86 | 628,1 | 721,01 | 26000 | 23203,6 | 19651,8 |
| 2 | 10 | 341 | 11,18 | 887,75 | 869,86 | 1010,6 | 1096,52 | 27280 | 23131,6 | 20260,3 |
| 2 | 20 | 359 | 11,42 | 1722,27 | 1709,27 | 1855,5 | 2186,70 | 28827 | 24724,0 | 20980,5 |
| 3 | 1 | 139 | 4,60 | 217,38 | 215,42 | 245,1 | 275,08 | 11120 | 1154,2 | 10,4 |
| 3 | 5 | 317 | 10,46 | 475,67 | 498,43 | 637,9 | 764,68 | 25360 | 23010,3 | 19734,5 |
| 3 | 10 | 347 | 11,31 | 876,06 | 847,67 | 987,3 | 1051,43 | 27760 | 23284,4 | 20390,9 |
| 3 | 20 | 361 | 11,48 | 1712,76 | 1702,03 | 1812,5 | 2303,46 | 28987 | 24762,6 | 21068,0 |

## Custos internos

Médias ponderadas em ms por venda com um caixa. São intervalos aninhados e não devem ser somados. A projeção passa a registrar finance.sale.journals para o lote conjunto em vez de atribuir tempos fictícios individuais a receita e CMV. pos.product.catalog incorpora as faixas, pos.session.sequence inclui a sessão e db.company.shared-locks inclui a admissão compartilhada.

| Operação | 09.3 | 09.4 |
|---|---:|---:|
| `db.query` | 180,35 | 123,66 |
| `db.transaction` | 222,84 | 148,80 |
| `pos.sale.create` | 18,92 | 11,38 |
| `pos.sale.prepare` | 45,07 | 29,48 |
| `pos.payment.record` | 15,06 | 8,12 |
| `pos.sale.completed` | 70,45 | 43,61 |
| `pos.stock.reserve` | 27,32 | 17,81 |
| `pos.stock.consume` | 31,12 | 17,18 |
| `finance.projection` | 23,61 | 13,33 |
| `http.finish` | 254,07 | 176,32 |

| Caixas | Fila de estoque por venda (ms) | Aquisição por entrada (ms) | Retenção estimada por entrada (ms) |
|---:|---:|---:|---:|
| 1 | 0,04 | 1,36 | 39,85 |
| 5 | 184,02 | 32,75 | 47,21 |
| 10 | 603,50 | 30,86 | 43,79 |
| 20 | 1447,64 | 30,70 | 43,57 |

## Validação e limites

- 171 testes aprovados em 18 arquivos, 177,89 s, com POS_PROCESS_TEST=1 e POS_LOAD_TEST=1. TypeScript, compilação e ESLint aprovados. Com NODE_OPTIONS=--trace-deprecation o aviso de client.query simultâneo não reapareceu. O aviso separado do carregador runner do Vitest permanece.
- As três cargas oficiais retornaram código 1 exclusivamente pela meta de um caixa. Nenhum erro comercial interrompeu os ciclos. O cenário não mede retentativas internas do driver. Zero deadlocks nos bancos consultados.
- Conferência SQL complementar das três bases, incluindo a preparação. Foram 2.422, 2.464 e 2.468 lançamentos. Todos os 7.354 estavam selados, com partidas e saldo zero. As 3.476 alocações baixadas tinham movimento SALE de quantidade e posição correspondentes, com retenção zerada. Os 3.476 grupos de eventos de venda tinham exatamente uma receita e um CMV. Em cada base, os quatro saldos da posição conferiram com as somas dos movimentos.
- A média individual ainda excede o orçamento de 200 ms em 18,40 ms. A diferença entre o ciclo e o tempo até finish no servidor foi de 42,08 ms por venda. Inclui processamento do cliente de teste e comunicação. Com 20 caixas a fila local ainda representa cerca de 83% da média. Medir esses componentes separadamente antes de atribuir causa ou propor mudanças de proteção. Não houve alteração de pool, esquema ou escopo de bloqueios.
