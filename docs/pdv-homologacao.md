# Homologação técnica inicial do PDV

O escopo desta rodada é o backend para até cinco caixas simultâneos. Os ensaios usam PostgreSQL 17.12 descartável, dados sintéticos e confirmações manuais simuladas.

## Cenário e critérios

O critério proposto exige P95 de até três segundos no ciclo de venda, zero HTTP 500 inesperados, zero rejeições inesperadas por saturação, zero deadlocks e integridade financeira e de estoque sem divergências ou duplicidades. Conflitos de negócio esperados são exercitados nos testes dirigidos. A carga informa separadamente erros no primeiro retorno, retries e comandos recuperados.

Os cenários sustentados de 1, 2 e 5 caixas têm janelas individuais de pelo menos cinco minutos. A venda usa produto pesável e alterna dinheiro, PIX, débito, crédito à vista, crédito parcelado, vale, dinheiro com PIX, crediário próprio e crediário familiar. Os terminais alternam chamadas entre dois processos da API no mesmo host. Com dois ou mais caixas, os operadores são distribuídos entre a matriz e uma filial, com saldo por filial e limite familiar compartilhado. O PIN conserva o orçamento de tentativas em uso normal. A validade de 900 segundos do token fica restrita à configuração do executor, que também cobre o preparo anterior à janela de medição.

Durante a janela também há suprimentos, sangrias aprovadas, fechamento cego, recontagem, reabertura, cancelamento de venda preparada e devolução com restituição em dinheiro. O cronômetro de ciclo mede busca, carrinho, reserva, pagamento e conclusão. As operações de caixa fora do ciclo consomem tempo da janela e, portanto, afetam a vazão observada. A contagem esperada de dinheiro é calculada no executor a partir das operações enviadas, antes da comparação com o fechamento retornado pela API.

Nos cenários de dois e cinco caixas, uma sonda com usuário separado perde o vínculo ativo enquanto o ensaio está em andamento. A mesma credencial precisa receber 403 ao consultar terminais no segundo processo. Essa rejeição esperada fica separada dos erros de venda e não envolve desabilitar um dos operadores do cenário nominal. O titular sintético tem limite de R$ 10.000 e o comprador, teto de R$ 5.000, para abrigar o volume nominal sem esgotamento intencional. A rejeição por teto individual e a disputa pelo limite familiar são verificadas em teste próprio com valores que forçam a decisão.

Para reproduzir, compile o backend, aponte `POS_TEST_DATABASE_URL` para um banco descartável com as migrações aplicadas, habilite `POS_PROCESS_TEST=1` e `POS_LOAD_TEST=1` e configure `POS_HOMOLOGATION_BOXES` como `1`, `2` ou `5`. Execute `corepack yarn workspace @erp-system/backend test test/pos.e2e.test.ts --maxWorkers=1 --reporter=verbose`. Use um banco limpo para cada nível. `POS_TIMINGS=1` habilita os histogramas internos.

## Isolamento e continuidade

O estoque e o caixa são conciliados no escopo de cada filial. O crediário usa o mesmo limite do titular nas filiais da empresa. O teste dirigido usa um banco compartilhado por dois processos e verifica vendas simultâneas de empresas distintas, escopo de leituras e uso independente da mesma chave idempotente. O ensaio de upgrade verifica a preservação dos perfis personalizados. [Protocolo de concorrência](pdv-concorrencia.md)

Se a situação externa for desconhecida, o pagamento permanece pendente até a conferência. A finalização e o cancelamento rejeitam comandos incompatíveis com esse estado. A validação de continuidade inclui resposta perdida após commit, reinicialização, confirmação manual preservada após expiração, interrupção simulada durante a baixa, cancelamento e devolução, além de repetição com a mesma chave. Nenhuma chamada a meio de pagamento externo é feita pelo executor. [Procedimento de pagamentos](pagamentos.md)

Na falha induzida de cancelamento, a retenção mantém a quantidade e a chave de comando fica disponível para nova tentativa. Na devolução interrompida, a venda mantém seu histórico, a devolução permanece pendente e nenhum reembolso é gravado. Em ambos os casos a repetição atravessa outro processo e produz um único resultado persistido. As transações interrompidas nessas duas operações foram exercitadas por falha injetada no ledger. O encerramento real do processo foi exercitado no cenário de resposta perdida após commit da confirmação de pagamento.

## Validação funcional

A suíte completa registrou 144 testes aprovados em 15 arquivos, preservando os 142 da rodada anterior. Os dois novos cenários tratam de recuperação de cancelamento e devolução e de vendas simultâneas por empresas distintas. Lint, build, Prisma validate, comparação de schema, ensaio de upgrade e `git diff --check` passaram. Permanecem 173 permissões, 24 tabelas de PDV, 56 índices, 108 constraints e 14 triggers. As sete migrações anteriores permaneceram intactas.

## Resultados sustentados

Host Windows x64, Intel Core i7-3770, oito CPUs lógicas e 16 GiB de RAM. PostgreSQL 17.12 no Docker Desktop com `max_connections=100`. Cada nível usa um banco descartável separado, uma empresa nominal, dois processos NestJS e pools separados. O ciclo usa uma linha de produto pesável e chamadas consecutivas, sem pausa humana simulada.

| Caixas | Duração (s) | Vendas | Vendas/s | P50 ciclo (ms) | P95 ciclo (ms) | P99 HTTP (ms) | Pico de conexões |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 300,16 | 558 | 1,86 | 454,7 | 865,4 | 342,4 | 6 |
| 2 | 300,41 | 1.040 | 3,46 | 489,1 | 677,4 | 315,5 | 6 |
| 5 | 300,95 | 1.115 | 3,70 | 1.086,5 | 1.356,6 | 513,0 | 14 |

Os três níveis concluíram 2.713 de 2.713 tentativas, com 2.713 baixas de venda. Houve zero erros HTTP iniciais inesperados, zero retries, zero comandos recuperados por retry, zero rejeições inesperadas por saturação e zero deadlocks. A reconciliação passou nos três bancos. A sonda de revogação recebeu o 403 esperado nos níveis de dois e cinco caixas. No nível de cinco, a matriz concluiu 669 vendas e a filial, 446.

| Modalidade | Vendas com 1 caixa | Com 2 caixas | Com 5 caixas | Total | P95 com 5 caixas (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Dinheiro | 93 | 173 | 185 | 451 | 1.206,9 |
| PIX manual | 70 | 129 | 138 | 337 | 1.339,9 |
| Débito | 93 | 172 | 185 | 450 | 1.328,2 |
| Crédito à vista | 70 | 131 | 140 | 341 | 1.407,3 |
| Crédito parcelado | 70 | 131 | 140 | 341 | 1.347,3 |
| Vale | 46 | 88 | 95 | 229 | 1.277,6 |
| Dinheiro e PIX | 70 | 130 | 140 | 340 | 1.369,3 |
| Crediário próprio | 23 | 44 | 47 | 114 | 1.444,8 |
| Crediário familiar | 23 | 42 | 45 | 110 | 1.408,8 |

Foram concluídos 70 suprimentos, 70 sangrias, 62 fechamentos com recontagem, 81 cancelamentos e 118 devoluções durante as janelas. As 224 reservas de crédito dos ciclos concluídos foram conciliadas com os pagamentos e as obrigações. A reconciliação compara itens, venda, pagamentos válidos, baixa por linha, retenções remanescentes, caixa, devoluções, restituições, cancelamentos e saldo de fechamento. Os fechamentos tiveram o numerário esperado conferido também pelo executor. O pico observado de conexões esperando bloqueio foi quatro no nível de cinco caixas.

**Recomendação técnica favorável para o escopo nominal de até cinco caixas**, nas condições deste ensaio. Todos os critérios propostos foram atingidos no cenário registrado. Antes do uso comercial, a implantação ainda precisa ser validada com interface, redes, equipamentos e cestas representativas do estabelecimento.

Em 6 de dezembro de 2026, a migração `20261206000700_pos_sales` foi aplicada exclusivamente em `erp_dev`, após restauração e ensaio em PostgreSQL 17.12 descartável. A recompilação das cinco constraints investigadas reproduziu a associação dos grupos de `AND` observada na restauração, preservando os operandos, tipos e demais condições. Os 48 cenários de inserção e atualização produziram os mesmos resultados nas três definições comparadas. Após o deploy, foram confirmadas oito migrações, 81 tabelas públicas, 173 permissões e ausência de divergência no Prisma.

## Requisitos além do backend

A homologação do backend cobre apenas os cenários e a topologia registrados aqui. A operação comercial ainda requer interface, procedimentos dos operadores, homologação fiscal e de equipamentos, backup e restauração no ambiente de uso, além da contratação e conferência dos meios eletrônicos. Desktop On-Premise e Cloud Multi-Tenant SaaS mantêm a mesma base de regras. Seus perfis de rede, disponibilidade e recuperação exigem ensaios próprios.

As metas futuras de 5 vendas/s e P95 de 3 s com 20 caixas continuam abertas. A causa dos dez HTTP 500 históricos permanece indeterminada. O aviso de depreciação de consultas concorrentes no cliente `pg` foi rastreado no adaptador Prisma. No ensaio anterior de escalabilidade, o P99 HTTP subiu de 2.539,4 para 2.839,5 ms. A fila conserva 64 admissões por empresa e processo e espera de até cinco segundos. Mudanças em estoque, crédito, políticas e fechamento continuam sob os bloqueios empresariais já estabelecidos. [Medições e riscos de concorrência](pdv-concorrencia.md)

Os ensaios sustentados desta rodada não incluem cestas longas com muitos SKUs, várias empresas sob carga prolongada no mesmo banco, troca de host, perda de rede, interrupção do PostgreSQL ou equipamentos e meios de pagamento reais. A concorrência entre empresas foi testada em execução dirigida no mesmo PostgreSQL. A revogação em andamento verifica o acesso com a credencial da sonda e não mede uma política de renovação de sessões para uma jornada comercial inteira.
