# Desempenho do PDV com integração financeira

Consulte também a [instrumentação detalhada e os resultados da Etapa 09.3](financeiro-instrumentacao-09-3.md).

A [Etapa 09.4](financeiro-otimizacao-09-4.md) apresenta as reduções de consultas, comparações A/B e a validação das três rodadas seguintes.

A [Etapa 09.5](financeiro-concorrencia-09-5.md) detalha a espera do cliente HTTP, a concorrência por produto e as três rodadas com o novo bloqueio.

## Protocolo de 13/12/2026

O ponto de partida foi `dfef28b`. A referência inclui a instrumentação da 09.1. A comparação usa a mesma instrumentação com as mudanças da 09.2. O cenário é o teste “integra caixa” em `apps/backend/test/pos.e2e.test.ts`. Ele é diferente do ensaio de cinco minutos de pagamentos mistos.

Ambiente observado em ambas as séries

- Windows, Intel Core i7-3770 a 3,40 GHz e Node.js 22.23.2.
- Docker Engine 29.10.1 com 8 CPUs lógicas e 8.306.450.432 bytes de memória disponíveis para a máquina Docker.
- Imagem `postgres:17.12-bookworm`, porta local 55439, dados em tmpfs, configuração padrão com `shared_preload_libraries=pg_stat_statements`. Os resultados não estimam durabilidade ou latência de disco em produção.
- Uma instância no Vitest e outra no processo filho compilado. Um caixa usa o processo principal. A partir de cinco, o índice do caixa alterna entre processos.

## Reprodução

1. Em `apps/backend`, compile cada versão com `tsc --noEmit` e `tsc -p tsconfig.build.json` usando os binários locais. Confirme que o cliente Prisma foi gerado para o esquema atual.
2. Inicie o PostgreSQL descartável com os parâmetros acima. Crie um banco modelo exclusivo de teste, habilite `CREATE EXTENSION pg_stat_statements` e aplique as 13 migrações com `prisma migrate deploy` apontando `DATABASE_URL` explicitamente para o modelo descartável.
3. Para cada rodada, crie um novo banco com `createdb -T modelo` no contêiner de teste. Aponte `DATABASE_URL` e `POS_TEST_DATABASE_URL` para a mesma cópia limpa. Não execute outras cargas no host ou clientes nesse banco durante a janela.
4. Na pasta do backend, execute a sequência a seguir no PowerShell. Repita três vezes por versão, em série, com um processo Vitest novo por rodada.

```powershell
$env:POS_PROCESS_TEST = '1'
$env:FINANCE_ACTIVE_LOAD_SECONDS = '30'
$env:POS_TIMINGS = '1'
$env:FINANCE_SQL_STATS = '1'
../../node_modules/.bin/vitest.cmd run test/pos.e2e.test.ts -t 'integra caixa' --configLoader runner --no-cache --maxWorkers=1 --reporter=verbose
```

5. Confira as asserções, inclusive as de vazão e P95, e consulte `pg_stat_database.deadlocks` por banco. Uma reprovação de desempenho retorna código diferente de zero. Guarde também as demais falhas. Remova somente o ambiente descartável ao concluir.

## Interpretação

Cada nível mede vendas de um item de 0,010 unidade por R$ 0,20 em dinheiro, com criação, preparação, pagamento e conclusão. O denominador inclui o término das vendas iniciadas antes de 30 segundos. Com 20 caixas, uma devolução, uma baixa de crediário e uma liquidação de operadora concorrem com as vendas.

- `FINANCE_ACTIVE_LOAD` fornece a vazão e o P95 dos ciclos completos nos dois processos. Os limites por janela são 5 vendas/s e 3.000 ms.
- `FINANCE_ACTIVE_TIMINGS.combined` soma contagens e durações e mantém o maior máximo. Divida `totalMs` por `count` para obter a média ponderada. A contagem de `db.query` dividida pelas vendas inclui a carga paralela de 20 caixas. Os histogramas individuais ficam em `local` e `remote.timings`.
- `serverMs` é a diferença de tempo de execução acumulado no PostgreSQL para comandos de primeiro nível. Inclui esperas internas. `advisoryMs` é a parcela dos comandos iniciados por `SELECT pg_advisory`, incluindo o custo de execução. Não representa exclusivamente tempo bloqueado.
- A fila local (`pos.queue.*.wait`) e a aquisição de conexão (`db.pool.checkout.*`) são medidas na aplicação. `db.query` inclui a comunicação pelo adaptador. Os tempos são sobrepostos e cumulativos entre processos. Somá-los ou subtraí-los diretamente não mede a latência de rede.
- As medições de receita e CMV abrangem a contabilização de cada lançamento. Criação do cabeçalho, inserção de partidas e selagem são medidas internas. A reconciliação posterior à janela não integra a contagem de consultas.

## Resultados das seis rodadas

A referência completou 2.471 vendas e a versão otimizada completou 2.681. Cada linha representa uma janela independente de medição dentro da sequência. A coluna SQL inclui os comandos consultivos. Ambas as colunas de tempo do servidor estão em milissegundos acumulados e arredondados.

| Versão | Rodada | Caixas | Vendas | Vendas/s | P95 (ms) | Consultas Prisma | SQL (ms) | Consultivos (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 09.1 | 1 | 1 | 106 | 3,51 | 364,8 | 11978 | 973 | 7 |
| 09.1 | 1 | 5 | 207 | 6,79 | 1129,6 | 23391 | 23060 | 20511 |
| 09.1 | 1 | 10 | 250 | 8,07 | 1306,4 | 28250 | 23831 | 21575 |
| 09.1 | 1 | 20 | 245 | 7,76 | 2843,6 | 27792 | 25689 | 23355 |
| 09.1 | 2 | 1 | 105 | 3,49 | 356,0 | 11865 | 985 | 7 |
| 09.1 | 2 | 5 | 224 | 7,35 | 932,5 | 25312 | 23518 | 20842 |
| 09.1 | 2 | 10 | 240 | 7,78 | 1530,0 | 27120 | 23644 | 21459 |
| 09.1 | 2 | 20 | 251 | 7,84 | 2692,9 | 28470 | 25851 | 23546 |
| 09.1 | 3 | 1 | 110 | 3,66 | 339,7 | 12430 | 1015 | 7 |
| 09.1 | 3 | 5 | 236 | 7,73 | 855,6 | 26668 | 23444 | 20833 |
| 09.1 | 3 | 10 | 249 | 8,00 | 1418,7 | 28137 | 23930 | 21689 |
| 09.1 | 3 | 20 | 248 | 7,81 | 2817,1 | 28131 | 25871 | 23560 |
| 09.2 | 1 | 1 | 115 | 3,82 | 301,6 | 11960 | 1058 | 13 |
| 09.2 | 1 | 5 | 244 | 8,02 | 850,6 | 25376 | 23440 | 20850 |
| 09.2 | 1 | 10 | 271 | 8,83 | 1201,9 | 28184 | 23941 | 21591 |
| 09.2 | 1 | 20 | 276 | 8,69 | 2466,1 | 28811 | 25979 | 23551 |
| 09.2 | 2 | 1 | 115 | 3,82 | 323,2 | 11960 | 1070 | 13 |
| 09.2 | 2 | 5 | 252 | 8,27 | 783,7 | 26208 | 23795 | 21122 |
| 09.2 | 2 | 10 | 250 | 8,06 | 1802,9 | 26000 | 24184 | 21884 |
| 09.2 | 2 | 20 | 265 | 8,38 | 2758,5 | 27667 | 25729 | 23253 |
| 09.2 | 3 | 1 | 118 | 3,92 | 279,8 | 12272 | 1068 | 13 |
| 09.2 | 3 | 5 | 248 | 8,18 | 816,4 | 25792 | 23476 | 20878 |
| 09.2 | 3 | 10 | 265 | 8,61 | 1240,9 | 27560 | 24081 | 21724 |
| 09.2 | 3 | 20 | 262 | 8,24 | 2744,2 | 27355 | 26077 | 23661 |

Com 1, 5 e 10 caixas foram registradas exatamente 113 consultas por venda na referência e 104 na 09.2. Com 20 caixas, o total em cada janela equivale às vendas multiplicadas por esse valor mais 107 consultas, com as três operações concorrentes. A diferença de nove consultas por venda de um item decorre de quatro verificações de filial consolidadas com a aquisição da chave, duas leituras de venda e duas de sessão incorporadas ao bloqueio, e uma validação de produto reaproveitada na reserva.

### Mediana das médias por operação

Os tempos abaixo estão em milissegundos. Cada média de uma rodada considera as amostras de ambos os processos. As comparações usam a mediana das três médias.

| Operação | 1 caixa 09.1 | 1 caixa 09.2 | 20 caixas 09.1 | 20 caixas 09.2 |
|---|---:|---:|---:|---:|
| Consulta no Prisma | 1,59 | 1,56 | 2,54 | 2,64 |
| Fila de estoque | 0,02 | 0,02 | 1037,62 | 970,44 |
| Bloqueio de estoque | 1,43 | 1,49 | 46,13 | 43,17 |
| Receita | 7,40 | 7,65 | 6,98 | 7,17 |
| CMV | 7,05 | 7,01 | 6,53 | 6,81 |
| Cabeçalho | 2,05 | 2,11 | 1,97 | 2,05 |
| Partidas | 2,92 | 2,95 | 2,73 | 2,91 |
| Selagem | 2,13 | 2,14 | 2,00 | 2,03 |
| Reserva | 26,66 | 24,72 | 27,85 | 25,45 |
| Baixa | 28,36 | 26,84 | 28,20 | 28,32 |
| Transação | 55,67 | 50,08 | 82,44 | 76,54 |

### Critérios

As seis execuções sustentadas reprovaram apenas a vazão de um caixa. O P95 ficou abaixo de 3.000 ms nas 24 janelas. Nenhuma rodada registrou deadlock ou divergência nas verificações de eventos, partidas e baixas. A conferência complementar dos seis bancos comparou os saldos livres, reservados, bloqueados e em conferência com as somas das movimentações. Também verificou a selagem e o equilíbrio dos 11.144 lançamentos presentes, incluindo a preparação do cenário, e a unicidade de eventos de receita e CMV por venda.

A homologação permanece pendente. O tamanho da amostra não permite atribuir cada variação de tempo a uma mudança individual. Os resultados não incluem outros meios de pagamento sob carga sustentada, múltiplos itens por venda ou várias empresas competindo pelo mesmo recurso.

## Regressão funcional

Em cada versão, o TypeScript e os 169 testes dos 18 arquivos passaram. O Vitest foi executado em série com POS_PROCESS_TEST=1 e POS_LOAD_TEST=1, sem a variável de duração financeira, em cópias do modelo separadas por módulo. A suíte levou 189,18 s na 09.1 e 187,72 s na 09.2. O teste de falha sintética no lote de abertura gera uma mensagem de erro esperada. Os ensaios sustentados foram execuções separadas da suíte funcional.
