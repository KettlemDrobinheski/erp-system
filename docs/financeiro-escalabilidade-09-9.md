# Etapa 09.9 — Confirmação durável e desempenho do PDV

15/12/2026 · Base 7f86741 · PostgreSQL 17.12 · Prisma 7.10.1

**Homologação pendente.** O ciclo simples passou de 65 para 57 chamadas observadas pelo Prisma (−12,31%). A mediana de um caixa subiu 4,1%, de 3,19 para 3,32 vendas/s. Com 20 caixas o P95 mediano piorou de 2.657,4 para 3.081,9 ms. A redução de chamadas é determinística neste caminho. As variações de vazão e cauda exigem nova medição antes de atribuir causalidade à mudança.

## Protocolo e controle

Docker erp-growth-096 com porta 127.0.0.1:55440, identidade do contêiner, marcador erp.lab=096 e nome do banco conferidos. Windows, WSL2 6.18.58.1-microsoft-standard-WSL2, 8 CPUs e 8.306.442.240 bytes visíveis no ambiente Linux. Havia 9.647.714.304 bytes livres em C no início. Verificação de espaço antes das cópias. Bancos novos preservados. fsync, full_page_writes e synchronous_commit ligados, wal_sync_method=fdatasync. Ativada somente a coleta track_wal_io_timing nos bancos de medição, conferida em nova conexão.

A1–A3 usaram a base com instrumentação e 15 migrations. B1–B3 usaram a mesma instrumentação e 16 migrations. Cópia nova de modelo vazio por rodada, execuções em série, sem outros testes simultâneos. Cada rodada acumulou vendas entre janelas na ordem 1, 5, 10 e 20 caixas, 30 s por nível mais drenagem. Dois processos, um caixa no principal, demais distribuídos. Mesmo produto disputado, quantidade 0,010, dinheiro, total 0,20. Com 20 caixas há também três operações financeiras. A comparação é entre níveis iguais. A ordem A depois B deixa possível deriva do host. A mediana histórica de 3,76 da 09.8 não serve de controle para estas rodadas instrumentadas.

Para repetir, criar cópias descartáveis novas com pg_stat_statements, conferir identidade e durabilidade e apontar DATABASE_URL e POS_TEST_DATABASE_URL exclusivamente para a cópia. Em apps/backend compilar o backend e executar `vitest run test/pos.e2e.test.ts -t "integra caixa" --no-cache --maxWorkers=1 --reporter=verbose` com POS_PROCESS_TEST, POS_TIMINGS, POS_WAL_DIAGNOSTICS e FINANCE_SQL_STATS iguais a 1 e FINANCE_ACTIVE_LOAD_SECONDS=30. Salvar stdout completo e passar os arquivos a `node test/pos-wal-summary.mjs`. O ensaio com histórico usa também POS_GROWTH_VOLUME=1000. Os nomes aceitos pelas proteções de carga precisam ser exclusivos e vazios antes de repetir.

## Medianas das três rodadas

Cada coluna é a mediana da respectiva medida por janela. Vazão (rate) em vendas/s, tempos em ms, percentis do ciclo completo. Ponto decimal nas tabelas. held estima retenção desde o retorno do bloqueio de produtos até o fim da transação, lock inclui aquisição e espera no banco, queue é espera na fila local de estoque. checkout mede obtenção de conexão para transações, start inclui abertura e isolamento. commit e perSync são médias por evento.

| Rodada | cashiers | rate | p50 | p95 | p99 | held | lock | queue | checkout | start | commit | perSync |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| a | 1 | 3.19 | 282.97 | 562.3 | 832.94 | 56.679 | 1.997 | 0.024 | 0.069 | 2.737 | 24.791 | 21.208 |
| a | 5 | 8.35 | 556.63 | 962.8 | 1213.23 | 59.246 | 108.904 | 26.073 | 0.186 | 3.754 | 17.546 | 9.128 |
| a | 10 | 8.34 | 1163 | 1774.4 | 1941.99 | 59.645 | 154.272 | 273.051 | 0.343 | 3.71 | 20.069 | 10.276 |
| a | 20 | 8.82 | 2166.09 | 2657.4 | 3284.33 | 55.327 | 142.533 | 783.568 | 0.373 | 3.796 | 17.791 | 9.229 |
| b | 1 | 3.32 | 278.61 | 466.9 | 567.88 | 57.225 | 2.002 | 0.025 | 0.069 | 2.692 | 21.483 | 17.497 |
| b | 5 | 8.74 | 549.1 | 779.3 | 1085.77 | 56.762 | 113.245 | 26.172 | 0.169 | 3.722 | 18.244 | 9.096 |
| b | 10 | 8.74 | 1147.79 | 1723.7 | 2018 | 56.525 | 152.213 | 265.642 | 0.347 | 3.873 | 19.288 | 9.774 |
| b | 20 | 8.97 | 2059.56 | 3081.9 | 4071.86 | 54.597 | 145.34 | 781.598 | 0.38 | 3.728 | 15.437 | 8.097 |

## Diagnóstico e decisões

- **Transações.** Criação, preparação, pagamento e conclusão continuam independentes, com suas próprias garantias de repetição e rollback. Em B com um caixa, 4 × 57,315 ≈ 229 ms transacionais por ciclo, incluindo cerca de 86 ms em quatro confirmações. O orçamento total para 5 vendas/s é 200 ms em série. Dos cerca de 301 ms observados, mesmo descontar hipoteticamente todo o COMMIT ainda deixaria cerca de 215 ms. O melhor B foi 3,68. A meta não se mostrou reproduzível. É preciso reduzir também custos de aplicação e transporte.
- **Persistência.** COMMIT cronometrado no cliente engloba transporte, escalonamento, verificações diferidas e persistência. O P99 mediano de COMMIT em B com um caixa foi 225,776 ms. O tempo médio por sincronização em B1 foi 17,50 ms contra 0,145 ms por escrita WAL. Há custo expressivo de sincronização e variação entre rodadas. pg_stat_wal é global e assíncrono, inclui atividade de fundo e pode cruzar as bordas das janelas. Uma sincronização pode atender vários commits. Não há correspondência individual que permita subtrair essas métricas para medir o disco.
- **Pool e segurança.** Em B com um caixa o checkout avulso levou 0,048 ms, o transacional 0,069 ms. Autenticar, autorizar e revalidar permissões custou em média 3,003, 3,196 e 3,069 ms por invocação respectivamente (medianas entre rodadas). As medidas se sobrepõem a consultas e transações. Mantidos RBAC, sessão e revalidação sob bloqueio da empresa. Sem evidência para ampliar o pool ou guardar permissões em cache.
- **Concorrência.** A retenção de produto com um caixa permaneceu próxima de 57 ms. Com 20, fila local e espera no banco dominam o caminho de estoque, com duas passagens por venda. O checkout médio ficou abaixo de 0,4 ms na mediana. Ampliar o pool não resolve a disputa pelo mesmo produto. Investigar a cauda de confirmação e comparar em ensaio separado um mix de produtos com o caso de produto único antes de mudar filas.
- **Aplicação.** A nova função parametrizada admit_pos_command (VOLATILE, SECURITY INVOKER) reúne três viagens em uma por etapa. Valida filial, bloqueia a chave por empresa e relê o comando em nova instrução após a espera em READ COMMITTED. Uma repetição retorna antes de disputar sequência, venda ou estoque. O serviço confere ator e impressão do pedido. Na criação, lê o máximo após obter a sequência. Nos demais comandos bloqueia a venda e consulta a sessão, preservando na preparação e na conclusão a ordem de bloqueio de estoque e a alternativa exclusiva. O contexto só vale na transação atual. Não houve agrupamento de pagamentos, lançamentos ou eventos comerciais entre requisições. Aplicar a migration antes da versão do serviço.
- **Contagem.** db.query inclui COMMIT. BEGIN e SET TRANSACTION ISOLATION LEVEL READ COMMITTED do adaptador somam outras oito instruções por ciclo fora desse contador. A função executa várias instruções internas. A economia é de viagens do cliente. Com 20 caixas a contagem também inclui operações paralelas. O tempo acumulado de db.query por venda com um caixa caiu de 220,527 para 208,839 ms na mediana.

## Comunicação e adaptador

No banco de sondagem, três repetições de 500 operações em série, uma conexão aquecida por caminho no host, 50 aquecimentos e ordem rotativa. Médias em ms. As transações de leitura incluem BEGIN, definição de isolamento, SELECT 1 e COMMIT, sem a carga de persistência da venda.

| Caminho | 1 | 2 | 3 |
|---|---:|---:|---:|
| pgbench local no contêiner, SELECT 1 | 0.140 | 0.129 | 0.130 |
| pg no host | 1.097 | 1.050 | 0.915 |
| PrismaPg direto | 1.252 | 1.643 | 0.956 |
| Prisma queryRaw | 1.458 | 1.831 | 1.315 |
| pg transação | 4.978 | 3.812 | 4.082 |
| Prisma transação | 5.605 | 7.104 | 5.634 |

pg_stat_statements registrou 9.250 SELECTs com 0,004603 ms de execução média no servidor. Há custo mensurável no cliente e no percurso Windows–Docker. A diferença para o socket local também incorpora clientes e protocolos distintos. Sem controle nativo equivalente, a parcela exclusiva de WSL, virtualização e SSD permanece indeterminada. Próximo experimento recomendado no mesmo laboratório com o mesmo cliente Node dentro e fora da rede virtual, intercalando A e B, com telemetria de I/O do host e durabilidade integral.

## Perfis adicionais após a alteração

- **history** teve 1.000 produtos, 1.000 clientes sintéticos e 10.000 vendas anteriores. O agrupamento por empresa e filial confirmou as 10.000 e outras 1.003 vendas de 0,20 no mesmo grupo (uma de referência e 1.002 medidas). Banco com 134.461.107 bytes ao final. Os quatro P95 ficaram abaixo de 3 s. A única rodada com histórico não isola o efeito do volume.
- **mix1, mix2 e mix5** executaram o arquivo completo de PDV com POS_LOAD_TEST=1, POS_HOMOLOGATION_BOXES igual a 1, 2 e 5 respectivamente, POS_PROCESS_TEST, POS_TIMINGS e POS_WAL_DIAGNOSTICS ativos, sem FINANCE_ACTIVE_LOAD_SECONDS. Foram 300,14, 300,17 e 300,20 s, nove formas de pagamento, cancelamentos, devoluções, suprimentos, sangrias e fechamentos. Todas as 3.584 tentativas concluíram, sem erros ou repetições. P99 HTTP de 446,4, 476,1 e 548,8 ms. As consultas e confirmações incluem as operações adicionais. O protocolo misto exercita o PDV sem abertura financeira ativa para os operadores da carga. Os lançamentos desse banco pertencem a testes complementares. A evidência de integração contábil sob carga vem das janelas financeiras de 30 s.

## Medições por janela

sales conta vendas, queries e commits são totais dos processos. tx, held, lock e queue são médias por ocorrência. Os percentis de ciclo e de confirmação usam amostras das duas instâncias quando presentes.

| Rodada | cashiers | sales | rate | p50 | p95 | p99 | queries | commits | tx | held | lock | queue |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| a1 | 1 | 96 | 3.19 | 282.97 | 562.3 | 735.64 | 6240 | 384 | 60.63 | 56.679 | 1.997 | 0.024 |
| a1 | 5 | 254 | 8.35 | 556.63 | 927.5 | 1051.75 | 16510 | 1016 | 119.782 | 59.246 | 108.904 | 26.073 |
| a1 | 10 | 251 | 8.15 | 1251.6 | 1846.6 | 2028.38 | 16315 | 1004 | 146.176 | 61.055 | 158.344 | 284.479 |
| a1 | 20 | 236 | 7.38 | 2443.01 | 4219.8 | 4503.64 | 15447 | 947 | 161.39 | 65.823 | 168.825 | 927.402 |
| a2 | 1 | 91 | 3.02 | 295.28 | 605.3 | 1102.46 | 5915 | 364 | 65.065 | 59.768 | 2.103 | 0.026 |
| a2 | 5 | 267 | 8.82 | 531.78 | 962.8 | 1213.23 | 17355 | 1068 | 114.487 | 56.069 | 105.34 | 23.614 |
| a2 | 10 | 322 | 10.5 | 923.3 | 1544.7 | 1681.48 | 20930 | 1288 | 112.796 | 46.991 | 119.831 | 218.509 |
| a2 | 20 | 380 | 12.18 | 1554.63 | 2025.4 | 2463.52 | 24807 | 1523 | 97.536 | 39.934 | 100.714 | 571.625 |
| a3 | 1 | 101 | 3.31 | 271.44 | 547.1 | 832.94 | 6565 | 404 | 59.1 | 55.366 | 1.81 | 0.022 |
| a3 | 5 | 230 | 7.47 | 594.45 | 1290.8 | 1869.15 | 14950 | 920 | 134.138 | 65.964 | 123.164 | 29.382 |
| a3 | 10 | 261 | 8.34 | 1163 | 1774.4 | 1941.99 | 16965 | 1044 | 142.615 | 59.645 | 154.272 | 273.051 |
| a3 | 20 | 282 | 8.82 | 2166.09 | 2657.4 | 3284.33 | 18437 | 1131 | 135.183 | 55.327 | 142.533 | 783.568 |
| b1 | 1 | 101 | 3.32 | 278.61 | 466.9 | 567.88 | 5757 | 404 | 57.315 | 60.056 | 2.123 | 0.025 |
| b1 | 5 | 253 | 8.33 | 570.13 | 887.3 | 1142.99 | 14421 | 1012 | 120.262 | 59.61 | 119.98 | 28.039 |
| b1 | 10 | 257 | 8.37 | 1191.59 | 1638.9 | 2154.15 | 14649 | 1028 | 140.163 | 59.407 | 159.126 | 280.029 |
| b1 | 20 | 269 | 8.43 | 2214.95 | 3335.5 | 4254.07 | 15440 | 1079 | 139.679 | 56.994 | 153.605 | 815.067 |
| b2 | 1 | 101 | 3.32 | 278.61 | 525.6 | 574.14 | 5757 | 404 | 58.143 | 57.225 | 2.002 | 0.025 |
| b2 | 5 | 265 | 8.74 | 549.1 | 779.3 | 1085.77 | 15105 | 1060 | 114.442 | 56.762 | 113.245 | 26.172 |
| b2 | 10 | 269 | 8.78 | 1147.79 | 1737.6 | 1996.86 | 15333 | 1076 | 132.675 | 56.308 | 150.574 | 265.642 |
| b2 | 20 | 283 | 8.97 | 2059.56 | 3081.9 | 4071.86 | 16238 | 1135 | 129.919 | 54.597 | 145.34 | 781.598 |
| b3 | 1 | 111 | 3.68 | 265.13 | 319.5 | 529.14 | 6327 | 444 | 51.083 | 50.418 | 1.921 | 0.024 |
| b3 | 5 | 281 | 9.26 | 523.56 | 712.3 | 945.1 | 16017 | 1124 | 107.797 | 53.405 | 106.934 | 24.051 |
| b3 | 10 | 270 | 8.74 | 1120.24 | 1723.7 | 2018 | 15390 | 1080 | 133.887 | 56.525 | 152.213 | 265.197 |
| b3 | 20 | 307 | 9.77 | 1941.43 | 2299.7 | 3288.01 | 17606 | 1231 | 119.746 | 49.812 | 132.682 | 709.751 |
| history | 1 | 105 | 3.49 | 265.47 | 376.9 | 709.48 | 5985 | 420 | 54.438 | 51.009 | 1.952 | 0.024 |
| history | 5 | 281 | 9.24 | 527.07 | 702.1 | 844.62 | 16017 | 1124 | 107.788 | 53.531 | 106.801 | 24.327 |
| history | 10 | 300 | 9.82 | 1012.33 | 1332.6 | 1532.95 | 17100 | 1200 | 119.151 | 50.601 | 135.411 | 239.33 |
| history | 20 | 316 | 10.07 | 1887.77 | 2399 | 3092.05 | 18119 | 1267 | 116.199 | 48.41 | 129.333 | 693.352 |
| mix1 | 1 | 636 | 2.12 | 373.5 | 852.5 | 1142.9 | 59849 | 3369 | 64.192 | 60.017 | 2.328 | 0.027 |
| mix2 | 2 | 1178 | 3.92 | 354.9 | 833 | 1352.2 | 105513 | 6241 | 63.945 | 54.356 | 2.209 | 0.028 |
| mix5 | 5 | 1770 | 5.9 | 567.7 | 1021.8 | 1311.9 | 155244 | 9374 | 90.364 | 50.226 | 9.936 | 1.029 |

### Confirmação e WAL

commit é o tempo médio por COMMIT e c50, c95 e c99 são seus percentis por posição na amostra ordenada. records, bytes, fpi, writes e syncs são deltas de registros, bytes, imagens completas de página, escritas e sincronizações. writeMs e syncMs são tempos acumulados. full conta saturações de buffers WAL.

| Rodada | cashiers | commit | c50 | c95 | c99 | records | bytes | fpi | writes | syncs | writeMs | syncMs | perSync | full | deadlocks |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| a1 | 1 | 21.597 | 15.388 | 44.72 | 226.446 | 17790 | 2247824 | 3 | 416 | 416 | 46.359 | 7181.571 | 17.263 | 0 | 0 |
| a1 | 5 | 17.546 | 15.39 | 35.858 | 88.193 | 46813 | 5735023 | 0 | 1017 | 1016 | 186.67 | 9274.115 | 9.128 | 0 | 0 |
| a1 | 10 | 20.069 | 19.548 | 38.248 | 112.482 | 49326 | 6211841 | 6 | 1034 | 1033 | 285.736 | 10614.745 | 10.276 | 0 | 0 |
| a1 | 20 | 21.383 | 14.591 | 36.546 | 216.88 | 44592 | 5338391 | 0 | 959 | 958 | 178.402 | 10762.185 | 11.234 | 0 | 0 |
| a2 | 1 | 26.006 | 18.882 | 40.767 | 263.262 | 16792 | 2118274 | 3 | 386 | 386 | 44.399 | 8378.769 | 21.707 | 0 | 0 |
| a2 | 5 | 16.407 | 7.318 | 34.061 | 101.431 | 48914 | 5991241 | 0 | 1062 | 1061 | 122.21 | 9644.821 | 9.09 | 0 | 0 |
| a2 | 10 | 11.863 | 5.785 | 32.365 | 39.36 | 61631 | 10271483 | 511 | 1318 | 1317 | 156.63 | 8367.806 | 6.354 | 0 | 0 |
| a2 | 20 | 8.675 | 5.03 | 29.534 | 37.463 | 72840 | 9533098 | 139 | 1584 | 1583 | 157.987 | 7327.039 | 4.629 | 0 | 0 |
| a3 | 1 | 24.791 | 18.253 | 41.736 | 248.572 | 18097 | 2147169 | 0 | 415 | 414 | 53.422 | 8780.188 | 21.208 | 0 | 0 |
| a3 | 5 | 22.992 | 18.508 | 44.616 | 171.387 | 43566 | 5512037 | 3 | 951 | 951 | 242.135 | 10286.001 | 10.816 | 0 | 0 |
| a3 | 10 | 22.117 | 17.81 | 49.035 | 234.239 | 50036 | 6274294 | 8 | 1062 | 1060 | 121.59 | 12099.873 | 11.415 | 0 | 0 |
| a3 | 20 | 17.791 | 17.067 | 33.716 | 40.232 | 54076 | 6508328 | 0 | 1157 | 1156 | 130.921 | 10668.803 | 9.229 | 0 | 0 |
| b1 | 1 | 21.483 | 16.263 | 36.506 | 225.776 | 18747 | 2595393 | 49 | 426 | 426 | 61.672 | 7453.773 | 17.497 | 0 | 0 |
| b1 | 5 | 19.961 | 18.733 | 43.032 | 57.524 | 47163 | 5786352 | 0 | 1009 | 1007 | 160.348 | 10765.076 | 10.69 | 0 | 0 |
| b1 | 10 | 19.306 | 16.965 | 37.003 | 91.009 | 48930 | 6186451 | 7 | 1037 | 1037 | 159.3 | 10135.714 | 9.774 | 0 | 0 |
| b1 | 20 | 20.694 | 9.867 | 45.822 | 67.653 | 51458 | 6127769 | 0 | 1098 | 1096 | 160.744 | 11937.651 | 10.892 | 0 | 0 |
| b2 | 1 | 24.108 | 18.845 | 40.697 | 246.473 | 18352 | 2313181 | 3 | 420 | 420 | 66.372 | 8769.252 | 20.879 | 0 | 0 |
| b2 | 5 | 18.244 | 18.092 | 34.98 | 46.274 | 49009 | 6000543 | 0 | 1058 | 1056 | 136.263 | 9605.391 | 9.096 | 0 | 0 |
| b2 | 10 | 17.131 | 9.433 | 35.921 | 75.667 | 51779 | 6527788 | 7 | 1097 | 1096 | 179.961 | 9935.955 | 9.066 | 0 | 0 |
| b2 | 20 | 15.437 | 10.73 | 34.079 | 50.425 | 54640 | 9608946 | 539 | 1164 | 1162 | 193.968 | 9408.695 | 8.097 | 0 | 0 |
| b3 | 1 | 18.53 | 17.466 | 30.329 | 35.906 | 19841 | 2357736 | 0 | 457 | 456 | 52.712 | 7207.055 | 15.805 | 0 | 0 |
| b3 | 5 | 16.776 | 15.737 | 33.151 | 46.216 | 52972 | 6611485 | 3 | 1148 | 1147 | 150.766 | 9736.606 | 8.489 | 0 | 0 |
| b3 | 10 | 19.288 | 17.136 | 34.722 | 74.228 | 51281 | 6353227 | 0 | 1093 | 1092 | 172.775 | 10691.333 | 9.791 | 0 | 0 |
| b3 | 20 | 14.093 | 7.246 | 30.01 | 36.603 | 59865 | 7331005 | 8 | 1263 | 1262 | 167.053 | 9346.65 | 7.406 | 0 | 0 |
| history | 1 | 21.13 | 13.773 | 40.472 | 243.241 | 19039 | 2385411 | 0 | 445 | 444 | 13.515 | 8057.438 | 18.147 | 0 | 0 |
| history | 5 | 16.19 | 13.448 | 31.904 | 42.139 | 62214 | 29515836 | 5334 | 1144 | 1139 | 57.361 | 9536.845 | 8.373 | 0 | 0 |
| history | 10 | 15.232 | 7.238 | 36.789 | 44.012 | 56583 | 12342172 | 993 | 1217 | 1214 | 40.053 | 9620.718 | 7.925 | 0 | 0 |
| history | 20 | 13.75 | 6.062 | 35.14 | 44.78 | 60714 | 8709703 | 260 | 1285 | 1284 | 43.468 | 9425.582 | 7.341 | 0 | 0 |
| mix1 | 1 | 25.942 | 17.103 | 48.512 | 270.603 | 93928 | 14314909 | 354 | 3482 | 3480 | 252.433 | 79513.318 | 22.849 | 0 | 0 |
| mix2 | 2 | 20.253 | 9.567 | 37.765 | 239.581 | 175856 | 24371637 | 217 | 6239 | 6234 | 803.285 | 89283.288 | 14.322 | 0 | 0 |
| mix5 | 5 | 12.892 | 5.633 | 32.956 | 48.075 | 267132 | 40194507 | 899 | 9194 | 9187 | 1006.738 | 79133.849 | 8.614 | 0 | 0 |

## Verificação dos dados

Nos dez bancos de carga, growth-check.sql conferiu 35.704 lançamentos quanto a selo, presença de linhas e equilíbrio, 20.338 alocações baixadas quanto a movimento e reserva, saldos por posição, quantidades de avaliação, duplicações e operações órfãs. Conferiu também receita e custo por evento, caixa e auditoria da venda de 0,20. Sem divergências nesses controles.

A verificação adicional do valor bruto de 20.339 vendas concluídas inclui as fixtures dos testes. Inicialmente apareceu uma diferença de 10 por banco. A fixture de abertura cria uma venda legada de 13 com Pix de 3 e obrigação de 10. Para carrinho legado vazio sem pagamento STORE_CREDIT, a consulta soma a obrigação original, evitando duplicar o crédito nas vendas atuais. Resultado final de zero diferenças. Essa comparação não mede liquidações líquidas após estorno.

## Arquivos

Caminhos relativos a apps/backend, exceto o relatório.

- prisma/migrations/20261215000200_pos_command_admission/migration.sql adiciona a função de admissão.
- src/pos/context.ts, src/pos/stock-lock.ts, src/pos/sales.service.ts e src/pos/payments.service.ts integram a função sem mudar contratos HTTP.
- src/pos/timings.ts, test/pos-wal.ts e test/pos-wal-summary.mjs coletam e consolidam as janelas. Amostras de COMMIT opcionais, até 50.000 por processo e janela. O resumo exige amostras completas.
- test/benchmark-db.mjs compara cliente, adaptador e transações.
- test/growth.ts, test/growth.sql e test/growth-check.sql restringem a carga histórica e conferem integridade.
- test/pos.e2e.test.ts e test/pos.unit.test.ts cobrem repetição concorrente, coleta e isolamento de métricas.
- docs/financeiro-escalabilidade-09-9.md registra o experimento na raiz do projeto.

## Testes e metas

Prisma generate 7.10.1, tsc --noEmit, tsc -p tsconfig.build.json e eslint . passaram no backend. Vitest completo com POS_PROCESS_TEST=1, --maxWorkers=1 e --no-cache em sete bancos novos por módulo passou em 18 arquivos, 173 testes aprovados e 1 ignorado em 229,41 s. O caso opcional de carga foi executado separadamente nos três perfis mistos, cada execução com 25 testes de PDV aprovados. Incluídos concorrência entre processos, repetição da criação com a mesma chave, conflito de ator ou conteúdo, revogação de permissão, isolamento de empresas e rollback.

| Meta | Evidência | Situação |
|---|---|---|
| 5 vendas/s com 1 caixa | 3,32 / 3,32 / 3,68 em B, 3,49 com histórico, 2,12 no misto | Pendente |
| 5 vendas/s com 5 caixas | mediana B de 8,74 e 5,90 no misto | Atingida nas janelas medidas |
| 5 vendas/s com 10 caixas | mediana B de 8,74 | Atingida nas janelas medidas |
| 5 vendas/s com 20 caixas | mediana B de 8,97 | Atingida nas janelas medidas |
| P95 até 3.000 ms | falhas em A1, B1 e B2 com 20 caixas | Pendente |
| Zero deadlocks | zero nas janelas e nos dez bancos conferidos | Atingida no escopo |
| Zero divergências financeiras e de estoque | reconciliações descritas acima | Atingida no escopo |
| Nenhuma regressão funcional observada | suíte e testes dirigidos aprovados | Atingida no escopo |

Os testes de desempenho financeiro falharam nas asserções de vazão individual nas seis rodadas e na rodada histórica, além dos três excessos de P95. As falhas permanecem no comparativo. Repetir o protocolo com ordem alternada e monitoramento do armazenamento antes de promover a alteração. Validar também um perfil misto de cinco minutos com integração contábil ativa.

Sugestão de commit em inglês

`perf(pos): batch command admission and measure durable commit latency`
