# Etapa 09.8 • Transações do PDV

**Resultado parcial.** A mediana de um caixa subiu de 2,88 para 3,76 vendas/s. Nenhuma das três rodadas atingiu 5 vendas/s com um caixa. Todas as nove janelas B com 5, 10 ou 20 caixas cumpriram as duas metas. O P95 de B ficou abaixo de 3.000 ms nas 12 janelas. Não há homologação definitiva.

Referência em `fd3e267`, árvore limpa no início. PostgreSQL 17.12 em disco, Node 22.23.2 e Prisma 7.10.1. Nenhuma dependência alterada. A comparação usa as medições desta etapa, não as ondas curtas nem os valores isolados da 09.7.

## Desenho do ensaio

- Validei o ID do contêiner erp-growth-096, a imagem, o vínculo 127.0.0.1 porta 55440 e o marcador erp.lab = 096. Antes da criação havia 10.702.540.800 bytes livres em C e 953 GiB livres no sistema de arquivos do PostgreSQL. A identificação foi conferida em cada banco de destino.
- A1–A3 usaram cópias novas do modelo vazio template097_test com 14 migrations e pg_stat_statements. B1–B3 usaram cópias novas de template098_test, derivado do mesmo modelo com a migration adicional. Nenhuma alteração de durabilidade, isolamento ou política de locks. Sem recarga da massa de 10 mil vendas.
- Uma rodada por processo Vitest, em série, um worker, sem cache, aplicação principal e réplica compilada. Mesmo teste “integra caixa”, com POS_PROCESS_TEST, POS_TIMINGS e FINANCE_SQL_STATS em 1 e FINANCE_ACTIVE_LOAD_SECONDS em 30. Cada janela admite ciclos por 30 segundos e inclui a drenagem no tempo total. Ordem fixa de 1, 5, 10 e 20 caixas por rodada, com acúmulo de dados dentro da rodada. As versões foram executadas em blocos. Variação temporal do host e do disco pode afetar os resultados.
- Venda em dinheiro de 0,010 unidade a R$ 0,20, mesmo produto na mesma filial. As quatro chamadas públicas são criação, preparação, pagamento e conclusão. Em 20 caixas há também uma devolução, uma baixa e uma liquidação de operadora. Este ensaio não substitui o perfil misto prolongado nem mede cargas maiores.
- Para reproduzir, compilar a versão correspondente, configurar DATABASE_URL e POS_TEST_DATABASE_URL para a mesma cópia nova já verificada e executar em apps/backend com os binários locais. Usar `vitest run test/pos.e2e.test.ts -t "integra caixa" --no-cache --maxWorkers=1 --reporter=verbose`. Salvar cada log separadamente. `node test/pos-benchmark-summary.mjs A1 A2 A3 B1 B2 B3` recebe os seis caminhos, confere as janelas e extrai as métricas. Conferir também o status e as asserções do Vitest.

## Mapa do ciclo

O caminho medido passou de **76 para 65 eventos Prisma por venda** (−14,47%). Criar passou de 13 para 12, preparar de 23 para 20, pagar permaneceu em 11 e concluir passou de 29 para 22. As quatro transações permaneceram separadas. Cada início também envia BEGIN e SET TRANSACTION ISOLATION LEVEL READ COMMITTED pelo adaptador. Essas oito instruções por ciclo ficam fora de db.query. Os quatro COMMIT já estão incluídos. A função nova executa três instruções no servidor em uma chamada. Uma redução nas viagens não representa a mesma redução nas instruções internas do PostgreSQL.

Para reconstruir a sequência, executei separadamente o mesmo cenário em duas cópias novas, sem FINANCE_ACTIVE_LOAD_SECONDS, com POS_TIMINGS=1 e POS_QUERY_PROFILE=1. O coletor do teste guarda só verbo, nome de relação inferido e duração, até 120 eventos do primeiro caixa. A classificação cruza a ordem observada com o código. Os números nas colunas A e B são posições no ciclo completo. A soma das durações por grupo é uma amostra em ms de cada versão e inclui espera do cliente. Não é uma mediana nem a base para inferência de desempenho.

S indica segurança e autorização, C indica concorrência e idempotência, I indica integridade e R indica regras comerciais. Todos são necessários. A classificação identifica a principal consequência de falha em cada grupo.

| Finalidade | Classe | Ordem A | Ordem B | Chamadas A → B | ms A → B |
|---|---|---|---|---:|---:|
| Autenticar sessão e usuário | S | 1, 14, 37, 48 | 1, 13, 33, 44 | 4 → 4 | 9,01 → 8,73 |
| Resolver vínculo, papéis e filiais HTTP | S | 2, 15, 38, 49 | 2, 14, 34, 45 | 4 → 4 | 11,76 → 9,94 |
| Admissão e FOR SHARE da empresa | C | 3, 16, 39, 50 | 3, 15, 35, 46 | 4 → 4 | 5,45 → 5,22 |
| Revalidar sessão e RBAC na transação | S | 4, 17, 40, 51 | 4, 16, 36, 47 | 4 → 4 | 9,95 → 8,23 |
| Filial ativa e lock do comando | C | 5, 18, 41, 52 | 5, 17, 37, 48 | 4 → 4 | 6,63 → 4,75 |
| Auditoria e persistência do comando | I | 12, 35, 46, 75 | 11, 31, 42, 64 | 4 → 4 | 9,32 → 5,92 |
| COMMIT, incluindo validações diferidas | I | 13, 36, 47, 76 | 12, 32, 43, 65 | 4 → 4 | 46,15 → 38,19 |
| Criar • replay e chave de sequência | C | 6, 7 | 6 | 2 → 1 | 2,86 → 1,21 |
| Criar • sessão, operador e último número | C | 8 | 7 | 1 → 1 | 1,77 → 1,37 |
| Criar • catálogo, unidade, conversão e preços | R | 9 | 8 | 1 → 1 | 2,99 → 2,54 |
| Criar • cabeçalho e itens | I | 10, 11 | 9, 10 | 2 → 2 | 4,34 → 3,74 |
| Preparar/concluir • replay e admissão de estoque | C | 19, 53 | 18, 49 | 2 → 2 | 5,07 → 3,53 |
| Preparar/pagar/concluir • venda FOR UPDATE e sessão | C | 20, 43, 54 | 19, 39, 50 | 3 → 3 | 6,18 → 4,32 |
| Preparar/concluir • chaves ordenadas de produto | C | 21, 57 | 20, 52 | 2 → 2 | 3,16 → 2,56 |
| Preparar • pendências expiradas | R | 22 | 21 | 1 → 1 | 1,56 → 1,30 |
| Preparar • reprecificação e itens persistidos | R | 23, 24 | 22, 23 | 2 → 2 | 4,12 → 3,79 |
| Preparar • abrir operação de reserva | I | 25 | 24 | 1 → 1 | 1,71 → 1,26 |
| Preparar • localização e contagem cega | S | 26, 27 | 25 | 2 → 1 | 3,36 → 1,43 |
| Preparar • disponibilidade por lote e validade | I | 28 | 26 | 1 → 1 | 2,38 → 2,14 |
| Preparar • criar retenções, alocar e concluir operação | I | 29, 32, 33 | 29 | 3 → 1 | 4,57 → 1,91 |
| Preparar • inventário, valorização e movimento HOLD | I | 30, 31 | 27, 28 | 2 → 2 | 4,08 → 3,44 |
| Preparar • atualizar estado e prazo | I | 34 | 30 | 1 → 1 | 1,81 → 1,50 |
| Pagar • replay | C | 42 | 38 | 1 → 1 | 1,44 → 1,18 |
| Pagar • política, crédito e totais já pagos | R | 44 | 40 | 1 → 1 | 2,08 → 1,59 |
| Pagar • registrar pagamento | I | 45 | 41 | 1 → 1 | 1,90 → 1,76 |
| Concluir • pagamentos, itens e presença de crédito | I | 55, 56, 58 | 51 | 3 → 1 | 4,71 → 1,65 |
| Concluir • alocações, posições, retenções e produto | I | 59, 61 | 53 | 2 → 1 | 3,90 → 3,14 |
| Concluir • abrir operação de baixa | I | 60 | 54 | 1 → 1 | 1,46 → 1,54 |
| Concluir • inventário e valorização vigente | I | 62 | 55 | 1 → 1 | 1,96 → 1,48 |
| Concluir • atualizar valorização e movimento SALE | I | 63, 64 | 56, 57 | 2 → 2 | 3,95 → 3,26 |
| Concluir • consumir retenções, vincular baixas e fechar operação | I | 65, 66, 67 | 58 | 3 → 1 | 5,65 → 2,00 |
| Concluir • caixa e conclusão da venda | I | 68, 69 | 59, 60 | 2 → 2 | 4,81 → 3,46 |
| Concluir • configuração, corte e projeção prévia | I | 70 | 61 | 1 → 1 | 2,49 → 1,62 |
| Concluir • cabeçalhos, partidas e selagem | I | 71, 72, 73 | 62 | 3 → 1 | 5,94 → 2,53 |
| Concluir • eventos de receita e CMV | I | 74 | 63 | 1 → 1 | 3,26 → 1,58 |

No cenário granular, a retenção após adquirir o lock de produto inclui os eventos 22–36 e 58–76 em A, contra 21–32 e 53–65 em B. A espera para obter a chave é medida à parte. A retenção é uma estimativa da aplicação até o retorno da transação. O tempo de fila precede a transação. Para carrinhos com cliente, crédito ou necessidade de recuperação, o caminho exclusivo continua disponível. Os números da tabela não devem ser extrapolados para esses caminhos.

## Decisões arquiteturais

- **Autorização e idempotência.** A verificação HTTP impede o acesso indevido antes da operação. A segunda resolução enxerga revogações após a espera na empresa. Ambas permanecem. O comando de criação consulta a chave já bloqueada e só adquire a chave de numeração se não houver replay. A leitura do último número continua em uma instrução posterior, com snapshot novo.
- **Preços e disponibilidade.** Uma junção no catálogo elimina a consulta por linha com localização explícita. A consulta de preparação revalida os preços vigentes porque o catálogo pode ter mudado desde a criação. A reserva busca em lote as localizações e a existência de contagem cega do operador. Se houver contagem ou faltar localização, aplica o caminho completo. O lançamento de cada movimento ainda verifica restrições e valorização.
- **Reserva.** Antes havia dois INSERT por alocação e uma atualização de operação. Depois dos movimentos sequenciais, uma CTE grava retenções, vincula alocações via RETURNING e finaliza a operação somente se a contagem conferir. O limite de 48 alocações permanece. Qualquer falha reverte a transação. A busca de saldo por linha continua porque a linha anterior pode ter consumido parte do mesmo lote.
- **Conclusão.** Depois de bloquear a venda, uma consulta parametrizada com UNION ALL lê pagamentos, itens e existência de crédito ativo. Os valores continuam numeric. Quando existe reserva, o serviço de crédito mantém a releitura, PIN, validade, revisão e regras de limite. A espera pelo produto continua seguida de nova validação temporal.
- **Baixa.** A leitura das alocações inclui retenção, posição, produto e validade, substituindo consultas por alocação e lote. Posições repetidas são relidas após cada movimento anterior. A valorização permanece sequencial por produto. A atualização conjunta de alocações, retenções e operação confere a cardinalidade e o saldo da retenção. Mantive a ordem dos bloqueios e os gatilhos de revisão.
- **Financeiro.** A migration 20261215000100_pos_journal_batch cria a função post_sale_journals como SECURITY INVOKER. Aplicar antes de ativar o novo backend. A função recebe empresa, filial, ator, data e lote parametrizados. Os IDs selados pertencem ao INSERT desta chamada. A ordem cabeçalhos abertos → linhas → selagem respeita o gatilho de inserção e a conferência diferida. O serviço ainda valida datas, limites e equilíbrio, converte decimais para texto no JSON e verifica a quantidade selada. A estrutura das tabelas e os endpoints permanecem iguais.
- **Limites.** Pagamentos externos, troca de credenciais, aprovações, expiração, múltiplos lotes, cancelamentos e backfill têm caminhos próprios. Não paralelizei consultas num mesmo cliente transacional, não alterei fsync ou synchronous_commit, nem relaxei RBAC ou travas para obter melhor pontuação.

## Desempenho sustentado

As comparações abaixo usam a mediana das três vazões, dos três P95 e das três médias de retenção de cada nível. São percentis de janela, sem juntar amostras de diferentes rodadas.

| Caixas | Vendas/s A → B | P95 em ms A → B | Retenção média em ms A → B | Janelas B que cumprem as duas metas |
|---:|---:|---:|---:|---:|
| 1 | 2,88 → 3,76 | 599,8 → 358,3 | 72,06 → 46,22 | 0/3 |
| 5 | 6,97 → 11,54 | 1.164,9 → 612,1 | 70,93 → 42,68 | 3/3 |
| 10 | 8,01 → 12,99 | 1.701,4 → 1.079,1 | 61,82 → 37,91 | 3/3 |
| 20 | 8,15 → 13,05 | 2.968,7 → 1.904,5 | 59,02 → 37,32 | 3/3 |

### Janelas individuais

P50, P95 e P99 medem o ciclo completo em ms. Q é a contagem combinada de eventos Prisma. Q/v é Q dividido pelas vendas, incluindo 107 consultas das outras três operações em cada janela de 20 caixas. Tx é a duração média por transação instrumentada. Commit é a média de confirmação. Retenção é a média estimada por aquisição de estoque. Lock e fila medem aquisição da chave por produto e espera local de estoque, respectivamente. Todos os tempos são em ms. Os intervalos se sobrepõem.

| Série | Caixas | Vendas | Vendas/s | P50 | P95 | P99 | Q | Q/v | Tx | Commit | Retenção | Lock | Fila |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A1 | 1 | 87 | 2,88 | 305,55 | 599,80 | 898,70 | 6612 | 76 | 69,04 | 27,96 | 72,06 | 1,80 | 0,02 |
| A1 | 5 | 204 | 6,68 | 684,99 | 1183,60 | 1437,84 | 15504 | 76 | 150,70 | 21,98 | 74,43 | 146,39 | 38,51 |
| A1 | 10 | 248 | 8,01 | 1207,59 | 1701,40 | 1812,28 | 18848 | 76 | 146,39 | 18,19 | 61,82 | 162,44 | 293,48 |
| A1 | 20 | 254 | 7,91 | 2472,08 | 2736,80 | 3306,50 | 19411 | 76,42 | 148,36 | 17,77 | 61,83 | 161,96 | 877,11 |
| A2 | 1 | 85 | 2,82 | 309,81 | 617,20 | 971,86 | 6460 | 76 | 71,25 | 29,37 | 75,36 | 1,93 | 0,02 |
| A2 | 5 | 212 | 6,97 | 647,45 | 1164,90 | 1320,49 | 16112 | 76 | 143,19 | 18,84 | 70,93 | 136,03 | 37,10 |
| A2 | 10 | 206 | 6,62 | 1494,36 | 2266,50 | 2786,91 | 15656 | 76 | 175,68 | 20,68 | 74,59 | 195,23 | 351,92 |
| A2 | 20 | 260 | 8,15 | 2299,69 | 2968,70 | 3914,76 | 19867 | 76,41 | 143,87 | 18,52 | 59,02 | 156,83 | 844,91 |
| A3 | 1 | 101 | 3,35 | 275,23 | 471,40 | 661,87 | 7676 | 76 | 58,14 | 18,90 | 58,48 | 1,77 | 0,02 |
| A3 | 5 | 244 | 8,02 | 582,29 | 914,80 | 1144,24 | 18544 | 76 | 124,10 | 17,69 | 61,63 | 119,43 | 32,56 |
| A3 | 10 | 304 | 9,88 | 1064 | 1353,80 | 1480,16 | 23104 | 76 | 117,62 | 12,79 | 50,02 | 131,04 | 238,69 |
| A3 | 20 | 282 | 8,83 | 2123,78 | 3188,70 | 3422,74 | 21539 | 76,38 | 131,72 | 15,06 | 55,16 | 144,83 | 791,59 |
| B1 | 1 | 113 | 3,76 | 250,30 | 358,30 | 578,62 | 7345 | 65 | 50,66 | 19,36 | 46,22 | 1,61 | 0,02 |
| B1 | 5 | 358 | 11,74 | 394,75 | 609,40 | 795,27 | 23270 | 65 | 84,49 | 8,95 | 42,17 | 75,47 | 17,56 |
| B1 | 10 | 396 | 12,99 | 801,44 | 1079,10 | 1405,91 | 25740 | 65 | 90,44 | 7,76 | 37,91 | 95,18 | 174,84 |
| B1 | 20 | 407 | 13,05 | 1458,97 | 1904,50 | 2447,11 | 26562 | 65,26 | 91,24 | 7,68 | 37,32 | 93,87 | 533,93 |
| B2 | 1 | 135 | 4,50 | 205,25 | 314,10 | 333,44 | 8775 | 65 | 38,69 | 8,43 | 35,20 | 1,53 | 0,02 |
| B2 | 5 | 348 | 11,54 | 410,46 | 612,10 | 899,39 | 22620 | 65 | 86,28 | 10,17 | 42,68 | 77,60 | 18,00 |
| B2 | 10 | 418 | 13,67 | 755,79 | 958,30 | 1001,01 | 27170 | 65 | 86,73 | 6,81 | 36,42 | 91,41 | 167,74 |
| B2 | 20 | 405 | 13,10 | 1447,73 | 1837,70 | 2322,29 | 26432 | 65,26 | 90,77 | 7,52 | 37,20 | 93,62 | 533,03 |
| B3 | 1 | 93 | 3,09 | 296,89 | 587,10 | 902,39 | 6045 | 65 | 62,22 | 18,57 | 59,12 | 2,46 | 0,03 |
| B3 | 5 | 213 | 7,02 | 672,48 | 1120,80 | 1352,51 | 13845 | 65 | 141,63 | 19,14 | 70,42 | 124,55 | 30,48 |
| B3 | 10 | 322 | 10,50 | 924,19 | 1355,90 | 1395,30 | 20930 | 65 | 112,85 | 10,73 | 47,34 | 119,79 | 218,75 |
| B3 | 20 | 362 | 11,59 | 1635,53 | 2203,70 | 3208,79 | 23637 | 65,30 | 102,55 | 9,64 | 42,05 | 106,13 | 600,86 |

As seis execuções sustentadas tiveram saída de falha na asserção de vazão de um caixa. A3 também reprovou em P95 com 20 caixas. As verificações de desempenho são independentes da suíte funcional. A soma foi de 2.487 vendas em A e 3.570 em B. A diferença de vazão entre B2 e B3 mostra por que uma janela isolada é insuficiente.

### Onde o tempo foi gasto

Medianas das três médias com um caixa, em ms por ocorrência. As linhas são visões sobrepostas do mesmo trabalho. A projeção inclui os lançamentos e a transação inclui todo o trabalho protegido até o commit.

| Medição | Ocorrências/ciclo | A | B |
|---|---:|---:|---:|
| Autenticação HTTP | 4 | 2,97 | 2,74 |
| Autorização HTTP | 4 | 3,01 | 2,69 |
| Revalidação na transação | 4 | 2,87 | 2,52 |
| Início da transação | 4 | 2,56 | 2,28 |
| Transação completa | 4 | 69,04 | 50,66 |
| Commit | 4 | 27,96 | 18,57 |
| Reserva | 1 | 22,51 | 13,73 |
| Baixa | 1 | 19,72 | 14,10 |
| Projeção financeira | 1 | 15,79 | 8,39 |
| Lançamentos de receita e CMV | 1 | 9,59 | 2,99 |

Com um caixa, as quatro transações em B1 somaram cerca de 203 ms por venda antes de incluir os custos externos a elas. Em B2, o ciclo médio completo levou 222,25 ms, ainda acima do orçamento de 200 ms. A confirmação variou de 8,43 a 19,36 ms por transação em B. A variação da confirmação e das consultas sem alteração de código indica influência do ambiente. Não é possível atribuir todo o ganho observado à redução de consultas.

Com 20 caixas, a mediana da espera local caiu de 844,91 para 533,93 ms por entrada de estoque. A aquisição da chave de produto caiu de 156,83 para 93,87 ms. Pelo filtro histórico de pg_stat_statements, os comandos iniciados por SELECT pg_advisory somaram entre 81,4 e 82,4 s por janela em A e entre 75,8 e 76,7 s em B. As somas incluem execução e esperas simultâneas, excluem CTEs e não representam tempo de parede. Com um caixa, em B, o mesmo filtro somou apenas 11,5 a 15,5 ms por janela inteira.

## Verificações de consistência

Usei test/growth-check.sql em transação somente leitura nos bancos growth098a1_test a growth098b3_test. O script confere selagem, equilíbrio, posições contra movimentos, vínculo e quantidade da baixa, retenções, eventos, pagamentos em dinheiro e auditoria. Para os seis bancos da 09.8 também verifica quantidade valorizada, operações incompletas, movimentos vinculados mais de uma vez e os débitos dos lançamentos de receita e CMV das vendas de R$ 0,20. A verificação de quantidade pressupõe ausência de transferências em trânsito neste cenário.

| Banco | Lançamentos | Baixas | Vendas medidas | Divergências | Deadlocks | Bytes do banco |
|---|---:|---:|---:|---:|---:|---:|
| A1 | 1.726 | 796 | 793 | 0 | 0 | 26.154.675 |
| A2 | 1.666 | 766 | 763 | 0 | 0 | 25.990.835 |
| A3 | 2.002 | 934 | 931 | 0 | 0 | 27.809.459 |
| B1 | 2.688 | 1.277 | 1.274 | 0 | 0 | 32.143.027 |
| B2 | 2.752 | 1.309 | 1.306 | 0 | 0 | 32.503.475 |
| B3 | 2.120 | 993 | 990 | 0 | 0 | 28.473.011 |

Foram 12.954 lançamentos, seis posições e 6.075 baixas com os registros de preparação. As quantidades de vendas por banco diferem. pg_database_size exclui WAL. Os bancos existentes foram preservados, sem limpeza do Docker ou Windows.

## Validação funcional e arquivos

Prisma generate 7.10.1, TypeScript com tsc --noEmit, build com tsc -p tsconfig.build.json, ESLint e git diff --check passaram. O Vitest executou 18 arquivos em 223,84 s com 172 testes aprovados e um ignorado. O PDV teve 24 aprovações e a carga mista opcional ignorada. A suíte usou bancos novos por módulo e POS_PROCESS_TEST=1. Autenticação e organização compartilham a variável de teste AUTH_TEST_DATABASE_URL. Nenhuma regressão foi observada nessa cobertura.

Ampliei o teste de integração existente para duas linhas da mesma posição, falha injetada após a projeção financeira, rollback dos lançamentos e eventos, retomada e replay da mesma chave. O caso confere duas baixas distintas, retenções zeradas, dois lançamentos selados e dois eventos. A injeção não roda nas janelas sustentadas. A suíte também exercitou pagamento concorrente, revogação de permissão, disputa da última quantidade, bloqueios de carrinhos em processos diferentes e isolamento de empresas.

Ao final, os 16 bancos da etapa (modelo, seis rodadas, dois diagnósticos e sete bancos funcionais) somaram 323.234.608 bytes e zero deadlocks. Permaneciam 9.650.237.440 bytes livres no SSD. Esses valores não identificam isoladamente o consumo da etapa no host.

| Arquivo | Alteração |
|---|---|
| apps/backend/prisma/migrations/20261215000100_pos_journal_batch/migration.sql | Nova função de lançamento em lote, 15ª migration |
| apps/backend/src/financial/journal.service.ts | Serialização e conferência do lote |
| apps/backend/src/pos/context.ts | Consulta de replay e aquisição condicional de sequência |
| apps/backend/src/pos/sales.service.ts | Validação de localização no catálogo |
| apps/backend/src/pos/payments.service.ts | Leitura conjunta na conclusão |
| apps/backend/src/pos/stock.service.ts | Consultas e gravações de retenções e baixas em lote |
| apps/backend/test/pos.e2e.test.ts | Diagnóstico opcional e cenário de rollback e replay |
| apps/backend/test/growth-check.sql | Verificações adicionais somente leitura para as seis rodadas |
| apps/backend/test/pos-benchmark-summary.mjs | Novo extrator de métricas das rodadas |
| docs/financeiro-escalabilidade-09-8.md | Este relatório |

## Metas e pendências

A redução de consultas foi reproduzida nas três rodadas. A mediana do tempo de retenção caiu nos quatro níveis. A meta de vazão individual permanece aberta mesmo no melhor resultado de 4,50 vendas/s. As metas de vazão concorrente, P95 e integridade foram atendidas na amostra B. Os resultados não comprovam o comportamento de outros meios de pagamento, de um histórico maior ou de uma carga mista sustentada.

Priorizar a medição do tempo de sincronização do WAL e da latência de transporte do adaptador, mantendo a durabilidade. Repetir séries intercaladas A/B para separar a variação de commit do efeito do código. Comparar produtos distintos com o produto único e aferir carrinhos de várias linhas e lotes antes de ampliar o uso de SQL especializado. Nenhuma ação no erp_dev, atualização de dependências, alteração de staging, commit ou push foi realizada.

### Sugestão de commit

    perf(pos): batch stock and journal writes and reduce sale transaction round trips
