# Etapa 09.5 — Concorrência do estoque e latência do PDV

14/12/2026 · Referência [09.4](financeiro-otimizacao-09-4.md), commit `bca9589`.

## Resultado oficial

**Homologação pendente.** Nove das 12 janelas cumpriram ambos os critérios. As três execuções do teste de carga retornaram código 1 exclusivamente por vazão inferior a 5 vendas/s com um caixa. Todos os P95 ficaram abaixo de 3.000 ms. Houve 3.783 vendas ante 3.467 na 09.4. A média pondera vendas e a vazão e os percentis são medianas das três rodadas por nível.

| Caixas | Vendas | Vendas/s 09.4 → 09.5 | Média (ms) 09.4 → 09.5 | P50 (ms) | P95 (ms) 09.4 → 09.5 | P99 (ms) |
|---:|---:|---:|---:|---:|---:|---:|
| 1 | 413 | 4,59 → 4,56 | 218,40 → 218,62 | 215,88 | 250,3 → 259,7 | 287,27 |
| 5 | 1.055 | 10,46 → 11,58 | 475,71 → 428,77 | 418,44 | 637,9 → 592,4 | 726,84 |
| 10 | 1.154 | 11,31 → 12,54 | 874,95 → 789,41 | 746,98 | 987,3 → 1.014,4 | 1.042,30 |
| 20 | 1.161 | 11,42 → 12,49 | 1.743,52 → 1.582,30 | 1.565,48 | 1.855,5 → 1.742,7 | 2.134,24 |

[Protocolo da 09.2](financeiro-desempenho.md) mantido. Windows, Node 22.23.2, PostgreSQL 17.12-bookworm em Docker com tmpfs, porta 55439, pg_stat_statements. Cada rodada clonou um modelo descartável com as 13 migrações existentes. Dois processos, POS_PROCESS_TEST=1, POS_TIMINGS=1, FINANCE_SQL_STATS=1, FINANCE_ACTIVE_LOAD_SECONDS=30. Rodadas em série sem diagnósticos concorrentes. Mesmo produto, 0,010 unidade, R$ 0,20 em dinheiro. Aos 20 caixas também houve devolução, baixa de crediário e liquidação de operadora. O ambiente não reproduz disco de produção nem a distribuição real dos carrinhos.

| Rodada | Caixas | Vendas | Vendas/s | Média (ms) | P50 | P95 | P99 |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 1 | 140 | 4,65 | 215,14 | 214,14 | 249,4 | 269,67 |
| 1 | 5 | 350 | 11,58 | 430,45 | 430,96 | 592,4 | 688,72 |
| 1 | 10 | 393 | 12,81 | 774,96 | 741,91 | 1000,8 | 1042,3 |
| 1 | 20 | 392 | 12,59 | 1561,86 | 1549,16 | 1676,7 | 2039,32 |
| 2 | 1 | 136 | 4,51 | 221,57 | 216,47 | 266,2 | 319,92 |
| 2 | 5 | 355 | 11,72 | 425,01 | 407,35 | 569,3 | 726,84 |
| 2 | 10 | 383 | 12,54 | 792,22 | 746,98 | 1014,4 | 1038,2 |
| 2 | 20 | 382 | 12,25 | 1608,88 | 1578,42 | 1818 | 2166,3 |
| 3 | 1 | 137 | 4,56 | 219,26 | 215,88 | 259,7 | 287,27 |
| 3 | 5 | 350 | 11,57 | 430,89 | 418,44 | 601,2 | 770,43 |
| 3 | 10 | 378 | 12,38 | 801,6 | 749,54 | 1055 | 1127,5 |
| 3 | 20 | 387 | 12,49 | 1576,78 | 1565,48 | 1742,7 | 2134,24 |

## Consultas e contenção

80 → **76 consultas Prisma por venda** (−5%). Total de 287.829, incluindo 107 consultas adicionais em cada janela com 20 caixas. Tempos em ms. Fila e PostgreSQL são acumulados por venda. Admissão, aquisição e retenção são por entrada, duas entradas por venda.

| Caixas | Fila de estoque 09.4 → 09.5 | Admissão | Aquisição 09.4 → 09.5 | Retenção estimada 09.4 → 09.5 | SQL no PostgreSQL 09.4 → 09.5 | Dos quais SQL com advisory na 09.5 |
|---:|---:|---:|---:|---:|---:|---:|
| 1 | 0,04 → 0,04 | 2,21 | 1,36 → 1,64 | 39,85 → 36,78 | 8,70 → 9,52 | 0,12 |
| 5 | 184,02 → 44,64 | 2,79 | 32,75 → 79,68 | 47,21 → 42,55 | 72,95 → 166,57 | 155,22 |
| 10 | 603,50 → 379,67 | 2,73 | 30,86 → 100,11 | 43,79 → 39,44 | 66,95 → 205,25 | 196,65 |
| 20 | 1.447,64 → 1.148,08 | 2,76 | 30,70 → 100,21 | 43,58 → 39,53 | 69,71 → 208,04 | 197,72 |

Admissão inclui leitura idempotente e chave da empresa. Aquisição inclui consulta, comunicação e espera. A retenção vai do retorno da aquisição até o fim observado da transação e não mede a duração integral da chave compartilhada. O tempo SQL inclui espera nos bloqueios e está dentro dos tempos do cliente Prisma. Não somar essas camadas. A redução da fila compensou o aumento da espera no banco sob concorrência, mas o P95 com 10 caixas piorou. Mais conexões ocupadas aguardando o mesmo produto são um risco sob saturação.

Com um caixa, as quatro transações somaram 151,76 ms ante 148,80 ms. O HTTP somou 180,65 ms e o custo externo estimado foi de 37,97 ms. Para cinco vendas/s o ciclo precisa cair cerca de 18,62 ms até 200 ms. A fila de 0,04 ms oferece pouca margem individual. Recomenda-se comparar o cliente real e o agendamento de conexões ociosas no mesmo ambiente, mantendo o teste oficial, e medir reduções adicionais de idas ao banco no caminho transacional. Não há evidência para aumentar o pool ou desativar a reutilização de conexões.

## Onde ficaram os 42,08 ms

O valor da 09.4 era a diferença entre o ciclo do caixa e a soma de quatro intervalos HTTP no servidor. Uma repetição diagnóstica da referência com um caixa, 78 vendas e 312 requisições encontrou 256,41 ms por venda, 218,02 ms no servidor e 38,39 ms externos. A sonda escuta os eventos do Undici somente no ensaio individual com POS_HTTP_PROBE=1 e POS_TIMINGS=1. Não coleta URL, cabeçalho, corpo ou identidade. As cargas oficiais ficaram sem essa sonda.

| Intervalo externo | ms/venda |
|---|---:|
| JSON.stringify | 0,02 |
| Início do fetch até envio de cabeçalhos | 32,70 |
| Envio até cabeçalhos de resposta menos tempo HTTP do servidor | 3,44 |
| Retomada do fetch | 0,95 |
| Leitura e conversão JSON | 0,75 |
| Asserções | 0,38 |
| Restante aproximado | 0,15 |

O resíduo de 3,44 ms inclui escalonamento e diferenças entre os marcos de tempo. Não permite isolar tempo de rede puro. A serialização e o envio medidos no servidor (1,66 ms) já estão incluídos no HTTP. Dois sockets já aquecidos apareceram, com 310 reutilizações posteriores e nenhuma conexão nova observada. Em outra coleta, com 80 vendas, o despacho levou 30,66 ms, dos quais 1,34 ms até criar a requisição e 29,32 ms até enviar os cabeçalhos após a criação. Esses intervalos estão contidos no despacho.

O Undici embutido no Node 22.23.2 agenda uma verificação com setTimeout(0) antes de reutilizar um socket HTTP/1 ocioso (scheduleIdleSocketValidation). Em apps/backend, `node test/benchmark-http.mjs` mede um eco local independente. Na sequência reutilizar, fechar e reutilizar, o intervalo criação–envio foi de 3,99 / 0,74 / 6,84 ms por requisição, com tempos totais de 5,65 / 2,15 / 8,86 ms. Fechar abriu 100 sockets na amostra. O controle sustenta a hipótese de espera no agendamento do cliente, sujeita a forte variação. Não mede o custo de TLS real. Não se alterou o transporte para obter aprovação.

## Comparações incrementais

Janelas exploratórias de 20 s em bases limpas, um caixa, mesmo teste financeiro restrito em memória pelo Vitest. O processo principal recebeu todas as vendas. A ordem inversa carregou a referência com git show e as variantes em memória. A sequência direta incluiu diagnóstico HTTP em parte das janelas e a inversa ficou sem a sonda. Na versão final a seleção de expiradas foi posicionada depois da espera pelo produto para observar vencimentos ocorridos na fila. Não se deve atribuir diferenças pequenas exclusivamente ao código.

| Variante acumulada | Consultas/venda | Média direta / inversa em ms | Vendas/s direta / inversa |
|---|---:|---:|---:|
| 09.4 | 80 | 256,41 / 220,31 | 3,90 / 4,54 |
| Duas filas e bloqueio granular antecipado | 80 | 274,58 / 221,05 | 3,64 / 4,52 |
| Auditoria e comando juntos | 76 | 256,48 / 221,19 | 3,90 / 4,52 |
| Admissão com idempotência e bloqueio posterior | 76 | 253,21 / 244,08 | 3,95 / 4,10 |
| Lote adicional de reservas e baixas, descartado | 72 | 288,78 / 238,86 | 3,46 / 4,19 |

O lote piorou o P95 para 403,40 ms na ida e o ganho de média na volta não foi reproduzível. Mantivemos a gravação individual no livro de estoque. A redução de quatro consultas é repetível. A melhora de latência individual não foi consistente entre variantes.

### Contenção em pares

Controle A/B/B/A com A em bca9589 e B na versão final. Em cada execução, dois caixas no mesmo processo, 16 pares por cenário. Cronometramos do início simultâneo das preparações até ambas terminarem, após criar os carrinhos. As médias de fila e aquisição são por preparação. Este controle usa a fixture do teste de isolamento com laço temporário em memória, sem substituir as rodadas oficiais.

| Produtos | Par A → B (ms) | Fila A → B (ms) | Aquisição A → B (ms) |
|---|---:|---:|---:|
| Diferentes | 120,21 → 74,65 | 25,51 → 0,04 | 1,50 → 1,90 |
| Mesmo | 115,69 → 101,13 | 23,63 → 0,03 | 1,49 → 17,52 |

O par independente terminou 37,9% mais cedo. No mesmo produto, a espera migrou em parte para o PostgreSQL. A aquisição A mede a empresa e B mede o produto, com admissão separada. O ganho de preparação não deve ser extrapolado para o ciclo completo.

## Garantias e limites

- A fila local continua limitada a 64 comandos por empresa e cinco segundos de espera. Duas filas de estoque permitem sobreposição. Se ambas aguardarem o mesmo produto, um terceiro pedido independente ainda pode esperar. O pool não mudou.
- A empresa continua protegida pelo bloqueio transacional de autorização. A chave de comando precede a consulta de idempotência. Uma repetição valida ator e impressão digital. Venda anônima sem reserva de crédito ativa, com local padrão disponível, toma a mesma chave de estoque da empresa em modo compartilhado. O caminho exclusivo anterior permanece para os demais casos e conflita com o compartilhado, inclusive durante convivência com a versão antiga.
- Após bloquear a linha da venda, a finalização lê itens e pagamentos antes de esperar os produtos. O estado temporal é revalidado depois da espera. As decisões comerciais, leitura dos saldos, movimentações, projeções e auditoria permanecem transacionais. A baixa confere se a posição pertence ao produto rastreado do item.
- A chave de dois inteiros separa empresa/filial e produto, cobrindo lotes e locais. Os hashes distintos são adquiridos em ordem crescente e mantidos até o fim da transação. Colisões podem causar espera adicional. A reserva verifica expirações após a aquisição. Uma expiração que exija tocar outra venda ou a falta de itens no caminho granular provoca rollback e uma única nova tentativa exclusiva com reautorização, sem promover um bloqueio compartilhado em uso.
- Os quatro eventos finais de criação, preparação, pagamento e conclusão são gravados com PosCommand por CTE parametrizada com verificação da contagem. Eventos intermediários continuam separados. Mudanças futuras no esquema ou na sanitização de auditoria precisam atualizar também esse caminho.
- A equivalência depende de todos os escritores respeitarem o protocolo de empresa, venda e produto. Os testes verificam bloqueio real com pg_blocking_pids, avanço independente entre produtos e filiais, carrinhos em ordem oposta, Pix e dinheiro, reserva e cancelamento, expiração e três competidores para uma única reserva (201, 409, 409). A suíte também cobre empresas distintas em processos separados. Ausência de deadlocks nesta amostra não garante ausência em toda carga futura.

## Validação

Build TypeScript do backend, tsc --noEmit e ESLint passaram. Suíte com POS_PROCESS_TEST=1, POS_LOAD_TEST=1, POS_TIMINGS=0 e um worker, 172 testes aprovados em 18 arquivos. As janelas oficiais com instrumentação e metas foram executadas à parte.

Nenhum erro operacional observado na carga e nenhum deadlock nas 36 bases de teste verificadas. Cada uma das 3.783 vendas teve os quatro eventos previstos, baixa única de 0,010 e receita conciliada. Incluindo as fixtures, verificamos 7.986 lançamentos contábeis selados e equilibrados, 3.792 baixas com reservas zeradas e 3.792 pares de eventos de venda e custo. As posições conferiram com os movimentos e nenhum saldo ficou negativo. A venda histórica criada diretamente pela fixture e a venda no crediário têm auditoria diferente das vendas em dinheiro e foram separadas nessa conferência. O contêiner temporário foi descartado.
