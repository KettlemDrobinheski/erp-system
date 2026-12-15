# Etapa 09.7 • Consultas e escalabilidade

Em 15/12/2026 a vazão com um caixa ficou em **3,47 vendas/s**, abaixo das 5 exigidas. Com 20 caixas o P95 ficou apenas 50,7 ms abaixo do teto. Uma rodada por versão é insuficiente para homologar ou atribuir a diferença de vazão ao índice.

## Laboratório

PostgreSQL 17.12 em disco, contêiner erp-growth-096, 127.0.0.1 porta 55440, marcador erp.lab = 096. Node 22.23.2, Prisma 7.10.1. Sem mudança de dependências. O Yarn global era 1.22.22. Os comandos usaram os binários locais. Nenhuma carga foi repetida no banco populado.

O provisionamento da primeira empresa recusou a cópia já populada (409). Essa cópia serviu para as leituras após a migration. Para as vendas HTTP criei um modelo vazio com pg_stat_statements e as 13 migrations e duas cópias novas, aplicando a 14ª somente à segunda antes de medir. O modelo recebeu depois a 14ª para os testes funcionais. O primeiro aviso de depreciação do carregador runner interrompeu o PowerShell. As duas medições usaram o carregador padrão.

## Histórico financeiro

A migration 20261215000000_financial_journal_history cria FinancialJournal_sealed_history_idx em companyId, branchId, competenceDate DESC e id ASC com WHERE sealed. O índice parcial é gerenciado por SQL. O Prisma aplicou a migration sem alterar o cliente ou remover índices. O CREATE INDEX convencional bloqueia escritas durante a construção. Planejar janela de manutenção e medir a duração no volume de destino.

Medição com test/growth-plans.mjs sobre growth1000_test. Cada leitura é a mediana de três EXPLAIN ANALYZE com buffers. Cada escrita mede um lote de 500 em transação revertida. A e A2 não têm o índice candidato. B e B2 criam o índice temporariamente. Tempos em ms.

| Operação | A | B | B2 | A2 |
|---|---:|---:|---:|---:|
| Primeiros 100 lançamentos | 7,060 | 0,163 | 0,211 | 7,700 |
| Inserir sem selar | 33,777 | 24,165 | 22,941 | 22,988 |
| Selar | 39,301 | 44,907 | 44,272 | 41,985 |

A leitura passou de 676 blocos para 102. O índice ocupou 1.671.168 bytes e a construção levou 88 e 30 ms. A selagem inclui a entrada no índice e gerou 410.992 a 415.726 bytes de WAL contra 360.400 a 362.625. Na dupla B2/A2 o acréscimo de tempo foi de 5,45%. Na inserção sem selagem a primeira amostra teve WAL atípico de 3.944.403 bytes. B2 e A2 ficaram próximas em tempo. O ensaio isolado de selagem não inclui o commit e as verificações diferidas. Os testes HTTP exercitam transações completas.

## Paginação

Nos GET de pos/sales e finance/journal, enviar cursor com o UUID do último item recebido, manter filtros e omitir page ou usar 1. A primeira consulta continua sem cursor. A resposta preserva o formato anterior. Uma lista vazia encerra a travessia. A âncora precisa estar visível no escopo atual. Cursor inválido, invisível ou combinado com outra página retorna 400. A autorização continua valendo antes da consulta.

Vendas seguem createdAt decrescente e UUID crescente, incluindo filtros de operador, sessão e fechamento cego. No diário, dois intervalos disjuntos cobrem a mesma competência com UUID maior e as competências anteriores. Cada intervalo lê até 100 linhas. A ordenação externa devolve até 100. A garantia de sequência vale para conjunto estável. As requisições HTTP não compartilham snapshot. Novas entradas anteriores ao cursor aparecem ao reiniciar a consulta.

Medições em ms sobre 1.000 produtos e clientes sintéticos e 10.000 vendas sintéticas, mais os registros de preparação. Páginas de 100, página 10 nos cadastros e 100 em vendas e diário. SQL isolado exclui a busca da âncora e simplifica os filtros. O serviço inclui essa busca, serialização de negócio e filtros, sem transporte HTTP. Medianas de 21 pares alternados após travessia.

| Consulta | SQL OFFSET | SQL cursor | Serviço OFFSET | Serviço cursor |
|---|---:|---:|---:|---:|
| Produtos | 0,953 | 0,246 | 6,657 | 8,382 |
| Clientes | 0,406 | 0,090 | 8,216 | 9,780 |
| Vendas | 10,684 | 0,158 | 30,435 | 13,093 |
| Diário com índice | 5,635 | 0,326 | 11,661 | 8,649 |

Sem índice o diário profundo levou 25,045 ms por OFFSET e 0,407 ms por cursor. Produtos e clientes mantêm a API anterior porque o protótipo aumentou a latência do serviço. O teste test/growth-cursors.mjs compara página a página os IDs das duas listagens implementadas, verifica unicidade e mede tempos em uma cópia migrada e estável. Foram conferidas 10.043 vendas e 21.105 lançamentos no escopo selecionado.

## PDV sustentado

Protocolo de [desempenho financeiro](financeiro-desempenho.md), duas instâncias, 30 s de admissões por nível, incluindo a conclusão das vendas em curso no denominador. Um único produto, quatro chamadas HTTP por venda e três operações financeiras concorrentes com 20 caixas. POS_PROCESS_TEST, POS_TIMINGS e FINANCE_SQL_STATS em 1 e FINANCE_ACTIVE_LOAD_SECONDS em 30. Executar o teste “integra caixa” com um worker. As ondas curtas anteriores e o ensaio misto de cinco minutos são cenários distintos.

| Versão | Caixas | Vendas | Vendas/s | P50 ms | P95 ms | P99 ms |
|---|---:|---:|---:|---:|---:|---:|
| Antes | 1 | 94 | 3,12 | 285,20 | 574,0 | 638,89 |
| Depois | 1 | 105 | 3,47 | 267,20 | 421,4 | 456,80 |
| Antes | 5 | 208 | 6,79 | 678,26 | 1.132,2 | 1.482,85 |
| Depois | 5 | 215 | 7,06 | 651,45 | 1.082,1 | 1.279,47 |
| Antes | 10 | 202 | 6,34 | 1.557,79 | 2.277,5 | 2.661,95 |
| Depois | 10 | 239 | 7,67 | 1.283,87 | 1.907,9 | 2.324,48 |
| Antes | 20 | 235 | 7,32 | 2.632,03 | 3.077,9 | 3.823,50 |
| Depois | 20 | 262 | 8,24 | 2.311,26 | 2.949,3 | 3.393,88 |

Os limites são 5 vendas/s e P95 até 3.000 ms em cada janela. O teste sustentado reprovou antes por vazão com um caixa e P95 com 20. Depois reprovou apenas com um caixa. O P99 acima é do ciclo completo.

### Contenção

Médias em ms por ocorrência nos dois processos. A última coluna é a soma em ms dos comandos iniciados por SELECT pg_advisory na janela, incluindo execução e espera. Essa soma pode superar o tempo de parede e não inclui as CTEs de admissão.

| Caixas | Fila estoque antes → depois | Aquisição por produto | Retenção estimada | Consultivos acumulados |
|---|---:|---:|---:|---:|
| 1 | 0,02 → 0,03 | 2,15 → 2,13 | 63,85 → 51,40 | 15 → 17 |
| 5 | 38,75 → 37,41 | 138,82 → 133,98 | 73,02 → 70,32 | 56.600 → 56.497 |
| 10 | 369,08 → 307,90 | 202,02 → 169,09 | 77,97 → 64,55 | 80.628 → 79.771 |
| 20 | 946,19 → 848,72 | 174,92 → 154,35 | 66,77 → 59,22 | 82.304 → 80.587 |

Todos disputam o mesmo produto na preparação e na conclusão. Com 20 caixas, comando e sequência levaram 2,49 e 2,38 ms por aquisição após a alteração. A fila local e a disputa pela chave de produto dominam. Com um caixa, 7.980 consultas Prisma para 105 vendas equivalem a 76 por ciclo, com 2,43 ms de média por consulta. Os consultivos somaram 17 ms em 30,23 s. Priorizar a redução de viagens ao banco dentro da transação e comparar produtos distintos com produto único antes de rever a fila. Os locks, a ordem de aquisição, os controles de idempotência e os limites transacionais foram mantidos.

## Integridade e armazenamento

Conferência por test/growth-check.sql em modo somente leitura, ajustando o nome autorizado ao banco exato de cada cópia. Zero deadlocks e zero divergências de partidas, posições, baixas, eventos, dinheiro e auditoria nos três bancos. A valorização sintética foi verificada nos 1.000 produtos da cópia populada.

| Banco | Bytes do banco | Lançamentos | Posições | Baixas |
|---|---:|---:|---:|---:|
| growth097pre_test | 25.220.787 | 1.618 | 1 | 742 |
| growth097post_test | 26.629.811 | 1.782 | 1 | 824 |
| growth097a_test | 125.007.539 | 21.214 | 1.009 | 10.063 |

Os volumes de vendas concluídas diferem. O índice no banco sustentado final ocupava 188.416 bytes. Não atribuir a diferença total de armazenamento ao índice. Os bancos descartáveis foram preservados. Nenhuma limpeza do Docker ou do Windows foi executada.


## Arquivos e validação

Caminhos relativos a apps/backend, além deste relatório em docs/financeiro-escalabilidade-09-7.md.

| Ação | Arquivos |
|---|---|
| Criar | prisma/migrations/20261215000000_financial_journal_history/migration.sql, src/cursor.ts, test/growth-cursors.mjs |
| Alterar | src/financial/financial.controller.ts, src/financial/journal.service.ts |
| Alterar | src/pos/sales.controller.ts, src/pos/sales.dto.ts, src/pos/sales.service.ts |
| Alterar | test/financial.e2e.test.ts, test/pos.e2e.test.ts, test/growth-plans.mjs |

Prisma generate 7.10.1, tsc --noEmit, tsc -p tsconfig.build.json, eslint . e git diff --check passaram. A especificação Swagger gerada expôs um cursor UUID opcional em cada rota. A suíte funcional com um worker passou em 18 arquivos, com 172 testes aprovados e um ignorado, a carga mista opcional. As falhas de desempenho das duas rodadas sustentadas foram apuradas separadamente.

Pendências para homologação incluem atingir 5 vendas/s com um caixa, repetir séries independentes com as duas versões, sustentar a margem de P95 com 20 caixas, medir o PDV com a massa histórica na própria empresa e executar o protocolo misto de cinco minutos.

Sugestão de commit em inglês

    perf(backend): index sealed journals and add scoped cursors for sales and journal history

### Revalidação final

A repetição dirigida em dois bancos novos confirmou 34 aprovações e uma carga opcional ignorada entre PDV e financeiro, incluindo rejeição de cursores entre empresas e filiais. A segunda travessia dos serviços confirmou os mesmos 10.043 e 21.105 IDs. As medianas OFFSET → cursor foram 26,209 → 10,860 ms nas vendas e 9,292 → 6,781 ms no diário. Os 13 bancos da etapa, incluindo modelo e bancos funcionais, somaram 324.953.879 bytes e zero deadlocks ao final. A soma de pg_database_size exclui WAL e não mede a ocupação física total do SSD.
