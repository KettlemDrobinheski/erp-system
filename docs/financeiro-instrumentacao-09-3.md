# Etapa 09.3 — Custos do PDV em 14/12/2026

Referência `a5a4068` e diagnóstico de 14/12 anterior à instrumentação. O [protocolo da 09.2](financeiro-desempenho.md) descreve o cenário. A 09.3 adiciona observação e mantém as regras e os limites de aceitação.

## Decisão

Homologação de carga pendente. As três rodadas reprovaram a vazão de um caixa. A primeira e a terceira também reprovaram o P95 de 20 caixas. Sete das 12 janelas cumpriram simultaneamente 5 vendas/s e P95 de até 3.000 ms. Nenhuma venda interrompeu o cenário por falha comercial, e os três bancos de carga registraram zero deadlocks. O ensaio não conta retentativas internas do driver.

| Caixas | Vendas | Vendas/s antes → agora | P95 antes → agora (ms) | Média ponderada atual (ms) |
|---:|---:|---:|---:|---:|
| 1 | 312 | 3,08 → 3,52 | 436,7 → 332,1 | 289,75 |
| 5 | 696 | 6,91 → 7,45 | 984,1 → 894,1 | 651,55 |
| 10 | 730 | 6,92 → 7,71 | 1.732,8 → 1.499,0 | 1.259,67 |
| 20 | 727 | 6,02 → 7,28 | 4.900,9 → 3.247,6 | 2.564,84 |

Vazão e P95 são medianas das três rodadas por nível. As médias ponderam os ciclos pelo número de vendas em cada janela. Foram 2.465 vendas contra 2.127 no diagnóstico e 2.681 na medição original da 09.2. A variação entre execuções impede atribuir ganho à instrumentação. O número de consultas permaneceu em 104 por venda, mais 107 por janela de 20 caixas devido às operações concorrentes. As 256.681 consultas Prisma e as 9.869 confirmações são contagens distintas. As confirmações já integram o fluxo medido.

## Reprodução e limites

- Windows, Node 22.23.2, Docker Desktop, mesmo host, PostgreSQL 17.12-bookworm em tmpfs na porta local 55439 com pg_stat_statements. Use somente as 13 migrações existentes em um modelo descartável. Compile em apps/backend com `tsc -p tsconfig.build.json` para atualizar o segundo processo.
- Para o benchmark, crie uma cópia chamada `bench_test` e defina `BENCH_TEST_DATABASE_URL` explicitamente para 127.0.0.1:55439 nesse banco. Execute `node test/benchmark-db.mjs` sem outra carga. Não há fallback para a URL de desenvolvimento.
- Para a carga, execute a seção Reprodução da 09.2 com um Vitest novo por rodada, sem processos de diagnóstico paralelos. Use uma cópia limpa por rodada e aponte DATABASE_URL e POS_TEST_DATABASE_URL para ela. Defina POS_PROCESS_TEST=1, FINANCE_ACTIVE_LOAD_SECONDS=30, FINANCE_SQL_STATS=1 e POS_TIMINGS=1. O piloto de um segundo foi excluído dos resultados. Não execute o benchmark, a compilação ou a suíte durante as janelas.
- Cada ciclo inclui quatro chamadas HTTP, um item de 0,010 unidade e pagamento em dinheiro de R$ 0,20. Um caixa usa o processo principal. Os demais níveis alternam dois processos. Com 20 caixas há também devolução, baixa de crediário e liquidação de operadora. Cada janela inclui o término das vendas iniciadas em 30 s.
- POS_TIMINGS fica desligado por padrão. Ative antes da criação da aplicação nos dois processos. O relatório agrega nomes de etapas, contagens e tempos. Nenhum corpo HTTP, identificador de negócio, credencial, parâmetro ou texto SQL é necessário. O coletor é global por processo, portanto use instâncias dedicadas. FINANCE_ACTIVE_LOAD contém os percentis dos ciclos por posto ordinal superior. FINANCE_ACTIVE_TIMINGS contém os tempos por processo e a soma em combined. Cada leitura reinicia os contadores locais.
- As medições em memória não avaliam durabilidade de disco. Não houve ensaio A/B intercalado com e sem os novos contadores.

## Comunicação isolada

Uma conexão por pool, 50 aquecimentos por variante, três blocos de 500 operações por variante em ordem rotativa, sem concorrência. Cada operação executa SELECT 1. A variante transacional inclui início, isolamento ReadCommitted e confirmação. Valores em ms. Os percentis e médias abaixo são medianas dos três blocos. O total exclui aquecimento.

| Variante | Operações | Total | Média | P50 | P95 | P99 |
|---|---:|---:|---:|---:|---:|---:|
| pg.Pool | 1.500 | 1.496,976 | 0,984 | 0,895 | 1,320 | 1,618 |
| Prisma | 1.500 | 1.797,357 | 1,220 | 1,120 | 1,792 | 2,243 |
| Prisma transacional | 1.500 | 6.860,690 | 4,433 | 4,199 | 5,853 | 8,695 |

O PostgreSQL registrou 4.650 SELECTs incluindo aquecimentos em 19,462 ms de execução acumulada. O custo observado pelo cliente inclui agendamento, protocolo, adaptador e processamento. Essa diferença não isola a rede nem permite projetar economia linear para consultas comerciais.

## Janelas sustentadas

Tempos em ms. SQL e consultivos são deltas acumulados no servidor. Consultivos estão incluídos em SQL e abrangem a execução da instrução além da espera.

| Rodada | Caixas | Vendas | Vendas/s | Média | P50 | P95 | P99 | Consultas Prisma | SQL | Consultivos |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 1 | 106 | 3,52 | 283,99 | 281,93 | 332,1 | 358,54 | 11024 | 1047,3 | 13,8 |
| 1 | 5 | 219 | 7,22 | 689,34 | 689,86 | 1018,9 | 1112,14 | 22776 | 23591,8 | 21002,3 |
| 1 | 10 | 240 | 7,71 | 1283,45 | 1270,37 | 1499,0 | 1585,78 | 24960 | 24227,0 | 21878,6 |
| 1 | 20 | 233 | 7,28 | 2672,94 | 2635,80 | 3247,6 | 3948,30 | 24339 | 26071,7 | 23638,4 |
| 2 | 1 | 96 | 3,18 | 314,76 | 285,91 | 495,3 | 728,43 | 9984 | 1103,6 | 13,4 |
| 2 | 5 | 250 | 8,23 | 604,17 | 643,12 | 795,2 | 920,27 | 26000 | 23646,5 | 20915,7 |
| 2 | 10 | 270 | 8,75 | 1132,45 | 1132,95 | 1204,3 | 1308,70 | 28080 | 24135,8 | 21726,4 |
| 2 | 20 | 273 | 8,62 | 2262,67 | 2283,62 | 2353,1 | 3006,44 | 28499 | 25834,1 | 23361,0 |
| 3 | 1 | 110 | 3,66 | 273,47 | 268,92 | 321,5 | 372,76 | 11440 | 1045,6 | 13,3 |
| 3 | 5 | 227 | 7,45 | 667,27 | 681,40 | 894,1 | 1074,39 | 23608 | 23674,3 | 20989,3 |
| 3 | 10 | 220 | 7,10 | 1389,86 | 1356,75 | 1779,0 | 1889,92 | 22880 | 24060,6 | 21833,2 |
| 3 | 20 | 221 | 6,92 | 2824,14 | 2788,20 | 3390,9 | 3918,02 | 23091 | 26128,5 | 23788,8 |

## Como interpretar os tempos sem duplicação

O ciclo medido pelo cliente é o denominador. A duração do servidor vai do middleware até finish. serialize-send mede a chamada síncrona de resposta do adaptador Nest, incluindo a serialização JSON para o PDV. O evento finish não confirma chegada ao cliente. O tempo do cliente inclui os intervalos fora do servidor.

Para um caixa, uma decomposição por venda usando apenas fases disjuntas do ciclo de sucesso é a seguinte.

| Parcela | ms/venda |
|---|---:|
| Autenticação | 11,50 |
| Autorização HTTP | 12,12 |
| Fila local total | 0,07 |
| Quatro transações completas | 222,84 |
| Serialização e envio síncrono | 1,64 |
| Restante do ciclo, por diferença | 41,58 |
| **Total** | **289,75** |

As demais linhas são visões internas. A resolução de empresa inclui a consulta conjunta de vínculo, filiais e permissões, tanto na autorização HTTP quanto na revalidação transacional. A checagem de permissões mede a expressão local. A sessão do operador pode vir de leitura própria ou do bloqueio da venda com JOIN. O início no adaptador inclui checkout, BEGIN e SET. A entrada inclui o início. A confirmação mede executeRaw(COMMIT), antes da liberação da conexão. A verificação de idempotência usa a consulta do comando sob proteção da chave. Os caminhos de replay não foram isolados no ensaio de vendas novas.

A preparação inclui a reserva. A finalização inclui baixa e projeção. A projeção contém receita e CMV, que incluem cabeçalhos, partidas e selagem. A auditoria ocorre dentro das operações comerciais. Não some db.query, SQL, tempos de estoque ou etapas internas ao tempo transacional. As filas por recurso detalham a fila total. As execuções de caixas diferentes se sobrepõem.

## Custos por operação

Em cada célula, a primeira coluna de números indica a contagem, a segunda o tempo acumulado em ms e a terceira a média em ms por ocorrência. Valores agregados das três rodadas nos dois processos. As médias são ponderadas pela contagem. O zero arredondado representa uma medição inferior à resolução exibida.

| Métrica | 1 caixa (n / total / média) | 5 caixas | 10 caixas | 20 caixas |
|---|---:|---:|---:|---:|
| `db.pool.checkout.query` | 2496 / 112,27 / 0,045 | 5568 / 661,22 / 0,119 | 5840 / 1192,46 / 0,204 | 5834 / 4368,10 / 0,749 |
| `db.query` | 32448 / 56270,05 / 1,734 | 72384 / 194432,87 / 2,686 | 75920 / 203345,15 / 2,678 | 75929 / 217919,41 / 2,870 |
| `auth.authenticate` | 1248 / 3588,57 / 2,875 | 2784 / 8864,35 / 3,184 | 2920 / 9101,97 / 3,117 | 2917 / 13052,48 / 4,475 |
| `auth.tenant.resolve` | 2496 / 7498,40 / 3,004 | 5568 / 18577,85 / 3,337 | 5840 / 20041,16 / 3,432 | 5834 / 21516,23 / 3,688 |
| `auth.permissions.check` | 2496 / 14,51 / 0,006 | 5568 / 30,27 / 0,005 | 5840 / 33,88 / 0,006 | 5834 / 28,94 / 0,005 |
| `auth.authorize` | 1248 / 3781,11 / 3,030 | 2784 / 9167,72 / 3,293 | 2920 / 10109,62 / 3,462 | 2917 / 11378,49 / 3,901 |
| `pos.queue.wait` | 1248 / 22,18 / 0,018 | 2784 / 186014,74 / 66,816 | 2920 / 644322,29 / 220,658 | 2911 / 1575019,61 / 541,058 |
| `pos.queue.sequence.wait` | 312 / 7,69 / 0,025 | 696 / 907,78 / 1,304 | 730 / 3168,60 / 4,341 | 727 / 33538,39 / 46,133 |
| `db.pool.checkout.transaction` | 1248 / 82,36 / 0,066 | 2784 / 960,81 / 0,345 | 2920 / 937,61 / 0,321 | 2917 / 1135,47 / 0,389 |
| `db.transaction.start` | 1248 / 3149,46 / 2,524 | 2784 / 9185,63 / 3,299 | 2920 / 9518,42 / 3,260 | 2917 / 10149,71 / 3,480 |
| `db.transaction.entry` | 1248 / 3585,19 / 2,873 | 2784 / 10294,28 / 3,698 | 2920 / 10645,80 / 3,646 | 2917 / 11303,80 / 3,875 |
| `db.company-admission` | 1248 / 2161,49 / 1,732 | 2784 / 6346,34 / 2,280 | 2920 / 6528,25 / 2,236 | 2917 / 11290,18 / 3,870 |
| `db.company-lock.statement` | 1248 / 2114,16 / 1,694 | 2784 / 5601,38 / 2,012 | 2920 / 5850,80 / 2,004 | 2917 / 6025,98 / 2,066 |
| `db.session-permissions` | 1248 / 3805,69 / 3,049 | 2784 / 9638,14 / 3,462 | 2920 / 10172,86 / 3,484 | 2917 / 10370,63 / 3,555 |
| `pos.command-lock` | 1248 / 2483,88 / 1,990 | 2784 / 5919,57 / 2,126 | 2920 / 6100,25 / 2,089 | 2908 / 6371,81 / 2,191 |
| `pos.idempotency.lookup` | 1248 / 2464,63 / 1,975 | 2784 / 5883,53 / 2,113 | 2920 / 5997,74 / 2,054 | 2911 / 6233,41 / 2,141 |
| `pos.sequence.lock` | 312 / 495,34 / 1,588 | 696 / 1349,60 / 1,939 | 730 / 1448,48 / 1,984 | 727 / 1721,73 / 2,368 |
| `pos.session.lookup` | 624 / 1273,81 / 2,041 | 1392 / 2966,18 / 2,131 | 1460 / 3088,65 / 2,116 | 1457 / 3217,49 / 2,208 |
| `pos.operator.check` | 2184 / 2,01 / 0,001 | 4872 / 6,17 / 0,001 | 5110 / 6,07 / 0,001 | 5089 / 5,44 / 0,001 |
| `pos.sale.sequence.lookup` | 312 / 590,46 / 1,893 | 696 / 1457,44 / 2,094 | 730 / 1472,95 / 2,018 | 727 / 1581,67 / 2,176 |
| `pos.product.catalog` | 624 / 1485,10 / 2,380 | 1392 / 3642,63 / 2,617 | 1460 / 3833,91 / 2,626 | 1454 / 3945,71 / 2,714 |
| `pos.price.tier` | 624 / 1263,29 / 2,024 | 1392 / 3029,38 / 2,176 | 1460 / 3134,37 / 2,147 | 1454 / 3246,56 / 2,233 |
| `pos.audit` | 1248 / 2794,08 / 2,239 | 2784 / 6126,89 / 2,201 | 2920 / 6474,19 / 2,217 | 2911 / 6553,71 / 2,251 |
| `pos.sale.create` | 312 / 5903,93 / 18,923 | 696 / 13541,19 / 19,456 | 730 / 13964,42 / 19,129 | 727 / 14426,31 / 19,844 |
| `pos.idempotency.save` | 1248 / 2735,33 / 2,192 | 2784 / 6081,49 / 2,184 | 2920 / 6348,21 / 2,174 | 2911 / 6564,23 / 2,255 |
| `db.transaction.commit` | 1248 / 1753,59 / 1,405 | 2784 / 4060,17 / 1,458 | 2920 / 4223,30 / 1,446 | 2917 / 4335,86 / 1,486 |
| `db.transaction` | 1248 / 69524,77 / 55,709 | 2784 / 230238,43 / 82,701 | 2920 / 237469,23 / 81,325 | 2917 / 248342,10 / 85,136 |
| `http.serialize-send` | 1248 / 510,82 / 0,409 | 2784 / 1184,84 / 0,426 | 2920 / 1173,79 / 0,402 | 2917 / 1160,37 / 0,398 |
| `http.finish` | 1248 / 79270,66 / 63,518 | 2784 / 440606,33 / 158,264 | 2920 / 907046,28 / 310,632 | 2917 / 1853896,95 / 635,549 |
| `pos.queue.stock.wait` | 624 / 16,03 / 0,026 | 1392 / 185109,38 / 132,981 | 1460 / 641156,83 / 439,149 | 1454 / 1541484,01 / 1060,168 |
| `pos.stock.lock` | 624 / 1013,20 / 1,624 | 1392 / 65274,74 / 46,893 | 1460 / 67855,76 / 46,477 | 1454 / 68667,90 / 47,227 |
| `pos.sale.row-lock` | 936 / 1930,78 / 2,063 | 2088 / 5505,29 / 2,637 | 2190 / 5578,90 / 2,547 | 2181 / 5839,33 / 2,677 |
| `pos.session.check` | 624 / 0,73 / 0,001 | 1392 / 2,01 / 0,001 | 1460 / 1,95 / 0,001 | 1454 / 2,08 / 0,001 |
| `pos.stock.reserve` | 312 / 8524,32 / 27,322 | 696 / 19776,71 / 28,415 | 730 / 19641,03 / 26,906 | 727 / 20865,57 / 28,701 |
| `pos.sale.prepare` | 312 / 14062,21 / 45,071 | 696 / 33998,65 / 48,849 | 730 / 34547,74 / 47,326 | 727 / 36173,92 / 49,758 |
| `pos.stock.held-estimate` | 624 / 38459,46 / 61,634 | 1392 / 90279,42 / 64,856 | 1460 / 92293,09 / 63,214 | 1454 / 93751,95 / 64,479 |
| `pos.queue.payment.wait` | 312 / 7,97 / 0,026 | 696 / 19,00 / 0,027 | 730 / 18,03 / 0,025 | 727 / 19,80 / 0,027 |
| `pos.payment.record` | 312 / 4699,65 / 15,063 | 696 / 10683,04 / 15,349 | 730 / 10819,72 / 14,822 | 727 / 11469,94 / 15,777 |
| `pos.stock.consume` | 312 / 9708,46 / 31,117 | 696 / 21858,20 / 31,405 | 730 / 22655,17 / 31,034 | 727 / 22490,28 / 30,936 |
| `finance.journal.create` | 624 / 1387,07 / 2,223 | 1392 / 3072,47 / 2,207 | 1460 / 3248,89 / 2,225 | 1466 / 3315,15 / 2,261 |
| `finance.lines.create` | 624 / 1972,70 / 3,161 | 1392 / 4422,53 / 3,177 | 1460 / 4465,27 / 3,058 | 1466 / 4441,16 / 3,029 |
| `finance.journal.seal` | 624 / 1425,82 / 2,285 | 1392 / 3129,05 / 2,248 | 1460 / 3222,81 / 2,207 | 1466 / 3197,83 / 2,181 |
| `finance.revenue` | 312 / 2498,48 / 8,008 | 696 / 5587,07 / 8,027 | 730 / 5729,56 / 7,849 | 727 / 5684,43 / 7,819 |
| `finance.cmv` | 312 / 2338,98 / 7,497 | 696 / 5157,43 / 7,410 | 730 / 5326,69 / 7,297 | 727 / 5268,50 / 7,247 |
| `finance.projection` | 312 / 7367,20 / 23,613 | 696 / 16386,60 / 23,544 | 730 / 16824,11 / 23,047 | 727 / 16614,73 / 22,854 |
| `pos.sale.completed` | 312 / 21981,69 / 70,454 | 696 / 50875,05 / 73,096 | 730 / 52253,79 / 71,581 | 727 / 51953,19 / 71,462 |

## Contenção e custo individual

| Caixas | Fila local de estoque por venda (ms) | Aquisição SQL por entrada (ms) | Retenção estimada por entrada (ms) |
|---:|---:|---:|---:|
| 1 | 0,05 | 1,62 | 61,63 |
| 5 | 265,96 | 46,89 | 64,86 |
| 10 | 878,30 | 46,48 | 63,21 |
| 20 | 2.120,34 | 47,23 | 64,48 |

Cada venda passa duas vezes pela fila de estoque. A aquisição mede a chamada ao bloqueio consultivo, incluindo a viagem ao banco. A retenção começa quando a aplicação recebe a confirmação de aquisição e termina quando a promessa transacional se resolve ou rejeita. É uma aproximação do intervalo de posse no servidor. Com 20 caixas, a fila local equivale a 82,7% da média do ciclo. A fila inclui espera por transações que também podem aguardar o outro processo.

Com um caixa, os 104 eventos Prisma por venda somam 180,35 ms em média. O servidor registrou 10,25 ms por venda. A fila de estoque e a aquisição de conexões consomem pouco nesse nível. As quatro transações somam 222,84 ms, acima do orçamento de 200 ms para o ciclo inteiro. Faltam cerca de 89,75 ms por ciclo na média ponderada. Preparação e finalização concentram 45,07 e 70,45 ms. A reserva usa 27,32 ms, a baixa 31,12 ms e a projeção 23,61 ms. As duas consultas de catálogo e duas de faixa de preço correspondem à criação e à revalidação. A frequência sozinha não prova redundância.

## Investigação do aviso de pg

A suíte com POS_TIMINGS=0 e NODE_OPTIONS=--trace-deprecation emitiu três avisos. A pilha passa por PgTransaction.queryRaw, PgTransaction.performIO e Client.query. Na versão instalada, pg/lib/client.js verifica a existência de consultas pendentes na fila antes de enfileirar a próxima, com pipeline desligado. A depreciação anuncia a retirada desse comportamento em pg 9. A quantidade de avisos não mede a quantidade de ocorrências.

Em execução separada dos testes de integração, uma sonda temporária em memória observou as tabelas ativa, enfileirada e entrante sem persistir comandos, argumentos ou dados de usuários. A sonda foi removida ao terminar o processo. Os avisos ocorreram nos seguintes caminhos.

- Fornecedores e preparação do cenário de estoque. MeasureUnit, ProductConversion, Supplier e Product são relações do vínculo fornecedor-produto em [supplier-products.service.ts](../apps/backend/src/suppliers/supplier-products.service.ts#L13).
- Financeiro. FinancialTitle e FinancialSettlement estavam acompanhados por consultas a transferências, eventos e outras origens do lançamento. A seleção múltipla de [journal.service.ts](../apps/backend/src/financial/journal.service.ts#L51) ocorre na verificação anterior ao estorno.

Uma única seleção relacional do Prisma pode produzir várias consultas no adaptador. A pilha e a fila explicam o aviso sem exigir Promise.all explícito no serviço. O teste de estoque também prepara vínculos de fornecedores. Não há evidência de que a baixa do PDV tenha causado o aviso. Não houve aviso nas três cargas sustentadas. Não foi alterada a ordem das consultas nem suprimida a depreciação.

## Verificações e próxima decisão

A suíte completa com POS_PROCESS_TEST=1 e POS_LOAD_TEST=1 passou em 201,54 s, com 170 testes em 18 arquivos. O build e o TypeScript sem emissão passaram. As três cargas terminaram com código 1 apenas pelas metas descritas acima. As verificações de unicidade, receita, CMV, quantidade e correspondência das baixas passaram. A conferência SQL complementar encontrou 1.736, 1.918 e 1.696 lançamentos nas bases de carga, incluindo preparações. Todos os 5.350 estavam selados, com partidas e saldo contábil zero.

Para avaliação na 09.4, após autorização:

1. Medir em A/B as leituras de pagamentos e reserva de crédito dentro da mesma transação. Preservar validações, estados, idempotência e isolamento por empresa e filial.
2. Priorizar a duração das seções de reserva e baixa. Medir quanto do tempo sob bloqueio é ocupado pela projeção e demais escritas. Preservar atomicidade, ordem e escopo de proteção enquanto não houver prova de equivalência.
3. Reproduzir as leituras relacionais identificadas em testes focados. Comparar projeção única e leituras sequenciais controladas com o resultado atual, mantendo todas as verificações de origem antes do estorno. Não paralelizar operações na mesma conexão.
4. Alternar a referência e a candidata no mesmo host, com as mesmas três rodadas e sem diagnósticos simultâneos. Medir separadamente o efeito da própria instrumentação. Não há evidência para aumentar o pool ou retirar verificações de autorização.
