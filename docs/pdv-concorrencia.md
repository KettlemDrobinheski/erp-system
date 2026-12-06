# Concorrência, escalabilidade e estabilidade do PDV

A rodada para pequenos estabelecimentos usa janelas de cinco minutos com 1, 2 e 5 caixas, com critérios próprios de aceitação. As metas de escalabilidade com 20 caixas continuam registradas abaixo. [Homologação de até cinco caixas](pdv-homologacao.md)

A migração da Etapa 08 aguarda revisão e autorização. Os ensaios usam PostgreSQL 17.12 descartável e registros sintéticos. O banco `erp_dev` é consultado somente para verificar saúde e histórico.

## Instrumentação

`POS_TIMINGS=1` ativa histogramas agregados e limitados por nome de operação. Cada amostra guarda contagem, soma, máximo e faixas fixas. O relatório mostra médias e limite superior da faixa onde caiu o P95. Ele não armazena textos SQL, parâmetros, credenciais, nomes de clientes ou identificadores empresariais. A consulta de telemetria amostra `pg_stat_activity` a cada 40 ms quando o banco consegue responder. O intervalo real também depende da disponibilidade do pool e do host.

| Métrica | Medição | Limite da interpretação |
| --- | --- | --- |
| Fila | Tempo até iniciar a transação e contagem das esperas expiradas | Percentis das admissões não incluem comandos recusados |
| Entrada na transação | Do início de `$transaction` à entrada no callback | Agrega aquisição, início da transação e adaptação Prisma. Não separa o checkout do pool |
| Lock da empresa | Tempo da chamada `SELECT … FOR UPDATE` e amostra de conexões esperando lock | A chamada inclui trânsito e execução. A amostra não mede espera individual |
| Transações e consultas | Duração da transação completa e duração medida nos eventos Prisma | As etapas internas se sobrepõem. Não somar as colunas |
| Permissões | Sessão e RBAC revalidados dentro da transação | Não inclui toda a validação anterior à fila |
| Venda, pagamento e auditoria | Cronômetros separados por comando e por gravação de auditoria | O cronômetro dos comandos não inclui a permanência na fila |
| Sequencial | Consulta do último número da venda dentro da transação | A parte da espera imposta pela ordem da empresa aparece no lock e na fila |
| Argon2id | Verificador do PIN da operação de crédito | Carga nominal de dinheiro, PIX e cartões não percorre esse caminho |
| CPU, memória e conexões | CPU e RSS por processo, pico de conexões no PostgreSQL | Conexões do banco incluem telemetria. Não há ocupação instantânea separada por pool |

O HTTP 503 de admissão usa `POS_OVERLOADED` e `Retry-After: 1`. No PDV, uma exceção inesperada retorna um identificador de correlação e a API registra classe, código técnico e nomes de arquivos com linha, sem dados da requisição, parâmetros ou mensagem interna. A falha sintética após escrita de estoque exercita esse contrato e o rollback. O aviso do driver continua independente da investigação dos dez HTTP 500 iniciais. [Histórico do driver e adaptador](persistencia.md)

## Ordem atual e dependências

1. A camada HTTP autentica a sessão e verifica o escopo. Comandos do PDV aguardam admissão em uma fila por empresa e processo.
2. A transação obtém `FOR UPDATE` na linha de `Company`. Em seguida, consulta novamente a sessão e o RBAC, checa filial ativa e procura a decisão idempotente.
3. Depois da validação, lê e atualiza os recursos da operação. Quando há múltiplas posições em consumo ou liberação de reserva, o PDV percorre por ID de posição e ID de alocação. Na preparação, as posições elegíveis seguem a ordem FEFO.
4. O commit publica conjuntamente os registros comerciais, o ledger, o caixa, a obrigação de crédito e a decisão idempotente aplicáveis. Operações externas e verificações humanas acontecem fora dessa transação. A verificação Argon2id do comprador também acontece fora do trecho de bloqueio empresarial.

| Grupo | Dependência da exclusividade atual | Alternativa a comprovar |
| --- | --- | --- |
| Organização e RBAC | Alterações de empresas, filiais, papéis, funcionários e vínculos usam o mesmo lock que as escritas comerciais para que a revalidação enxergue revogações já confirmadas | Coordenação explícita de versão de autorização em todos os escritores, com teste de revogação entre admissão e commit |
| Catálogo, preços e fornecedores | Ativação, unidades, importação, promoções, produtos e condições de fornecedores compartilham o lock de escrita. Preparação do PDV revalida preços e condições de estoque | Bloqueio de linhas de produto e política ou geração de preço comparada na escrita, com cobertura de promoção e revisão |
| Estoque | Movimentos, transferências, inventários, retenções, lotes, saldos e custo médio usam o ledger sob o mesmo lock | Posições agrupadas por filial, produto e localização. Valorização continua compartilhada por produto e filial. Transferências exigem ordem estável envolvendo origem e destino |
| Clientes e crediário | Políticas, titular, comprador, credenciais, reservas e obrigações compartilham limite e orçamento de tentativas. O titular atravessa filiais | Linha ou lock transacional do titular com ordem global e coordenação da política da empresa |
| Caixa e venda | Sessão, carrinho, número sequencial, preparação, pagamento, conclusão, fechamento e restituição hoje se coordenam pelo lock empresarial | Isolar comandos de uma venda com lock da sessão e da venda. Fechamento e revogação precisam participar da mesma ordem |
| Pagamento e idempotência | Unicidade da chave, evidência externa, avaliação do total e persistência do resultado | Índices e atualizações condicionais para identidade e estado, coordenados com a venda |
| Sequenciais | Busca do último número sob o lock da empresa, com unicidade também no banco | Contador por empresa e filial por recurso. Um contador separado não elimina conflitos de estoque, crédito ou sessão |

A proposta para um ensaio futuro é experimentar uma ordem de recursos, e não fazer a migração direta. Versão de autorização e política precederiam sessão e venda, seguidas de titular, posições e valorização em ordem estável e de evidências e contadores em ordem documentada. A ordem precisaria passar também nas entradas do estoque e do crediário legados. Locks consultivos transacionais são candidatos para uma chave lógica sem linha própria. PostgreSQL, constraints e atualizações condicionais continuam como garantia durável. A fila é controle de admissão do processo.

No Desktop On-Premise, o resultado depende do host local, da disponibilidade do PostgreSQL e da rede entre terminais e API. No Cloud Multi-Tenant SaaS, a mesma semântica vale com múltiplos processos, mas distribuição entre hosts acrescenta latência de rede e altera o número de pools. A carga local com dois PIDs não substitui a homologação dessas topologias.

## Sobrecarga e recuperação

Ao receber `POS_OVERLOADED` para um comando interno, reapresente a mesma chave e o mesmo corpo. Aguarde pelo menos o `Retry-After`, limite a duas novas tentativas e aumente o intervalo com dispersão. O cenário de teste aceita `POS_LOAD_RETRY=1` para avaliar esse comportamento separadamente do nominal. O limite da fila e o timeout de banco continuam iguais aos da revisão anterior.

Se houve chamada a uma maquininha, ou a situação externa ficou desconhecida, consulte o recebimento externo e o estado da venda antes de repetir o comando do ERP. A tentativa interna não deve disparar nova cobrança. O processo de teste encerra a segunda instância depois da confirmação persistida e verifica repetição em uma nova instância. Isso cobre perda do processo após a decisão durável, sem simular morte no meio de todas as transações possíveis. [Recuperação operacional de pagamentos](pagamentos.md)

## Matriz de evidências e pendências

| Seções da revisão | Evidência | Escopo pendente |
| --- | --- | --- |
| 1–3. Diagnóstico e bloqueios | Instrumentação dos principais pontos de latência, mapa das escritas e ordem de bloqueios documentados | Checkout exato do pool, ocupação por instância e espera exclusiva do PostgreSQL. Protótipo de granularidade só depois de cobertura de concorrência entre módulos |
| 4. Regressão legada | Suítes de saúde, autenticação, autorização, perfis, catálogo, fornecedores, estoque e clientes, mais ensaio de upgrade | Repetir o conjunto após qualquer mudança futura na ordem de bloqueios |
| 5. Estoque | A última quantidade vendável admite uma reserva. Cancelamento repetido libera a mesma retenção. Reconciliação por linha compara quantidade com o ledger. A regressão de estoque cobre FEFO, múltiplos lotes, retenções, inventário, transferências e custo médio | Venda de SKUs independentes sob carga, venda concorrente com transferência, inventário ou retenção, cancelamento versus devolução concorrente no PDV e testes dedicados de FEFO em venda |
| 6. Crediário | Duas filiais e compradores disputam o mesmo limite. A venda vencedora cria uma obrigação. Troca de PIN invalida confirmação anterior. A regressão de clientes cobre política, revogação e aprovação | Carga prolongada com PIN, titulares diferentes, redução de limite concorrente à compra e autorizações excepcionais sob carga |
| 7–9. Financeiro, fila e processos | Dois PIDs disputam a mesma venda e a mesma confirmação. A revogação durante a espera impede gravação. Alçada e revisão independente continuam exercitadas. Testes de fila e do cabeçalho de retry | Três instâncias, fechamento e sangrias sob carga simultânea, reembolso concorrente, ensaio de saturação de várias empresas com retry e recuperação durante falha de um nó |
| 10–11. Carga e metas | Cinco níveis no mesmo host. Quatro fazem três rodadas de dinheiro. O nível de 20 caixas percorre produto pesável, estoque compartilhado, dinheiro, PIX, débito, crédito, parcelado e misto, com dois processos. Ensaio separado em sete perfis de pagamento, incluindo vale | Carga sustentada por perfil e carga de crediário, sangria, fechamento, filiais e empresas. Implantação distribuída em hosts separados |
| 12. Recuperação | Após confirmação durável, perda de resposta e encerramento do processo. Falha induzida após escrita de estoque, rollback e mesma chave. Cancelamento concorrente com a mesma chave | Encerramento durante reserva de crédito, cancelamento, devolução e restituição. Falha de rede entre API e PostgreSQL |
| 13–18. Reconciliação, diagnóstico e entrega | Totais de venda, pagamento, caixa, estoque e crédito, cancelamento, devolução, reembolso e fechamento. Migração e perfis verificados no upgrade. Logs de exceção sanitizados | A causa dos dez HTTP 500 originais continua indeterminada. Aprovação depende das metas de carga e da cobertura pendente |

## Ensaio nominal em processos separados

Host Windows x64, Intel Core i7-3770 com oito CPUs lógicas e 16 GiB de RAM, Docker Desktop e PostgreSQL 17.12 com `max_connections=100`. As instâncias NestJS tiveram PIDs distintos e pools próprios. Os quatro níveis menores usaram o processo primário com dinheiro. No nível de 20, dois processos atenderam uma empresa e uma filial, com o mesmo produto pesável e estoque compartilhado. Foram usadas vendas de dinheiro, PIX manual, débito, cartão à vista, cartão parcelado e dinheiro com PIX. O executor não repetiu 503 nesse ensaio e outras validações dividiram o host em parte da janela.

| Caixas | Concluídas / tentativas | Duração (s) | Vendas/s | P50 ciclo (ms) | P95 ciclo (ms) | HTTP P99 (ms) | Conexões de pico |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 3 / 3 | 1,21 | 2,47 | 381,4 | 428,7 | — | 3 |
| 2 | 6 / 6 | 1,66 | 3,62 | 491,5 | 561,1 | — | 4 |
| 5 | 15 / 15 | 4,18 | 3,58 | 1.243,6 | 1.517,2 | — | 10 |
| 10 | 30 / 30 | 7,26 | 4,13 | 2.098,1 | 2.399,8 | 760,0 | 10 |
| 20 | 800 / 800 | 302,62 | 2,64 | 6.061,3 | 10.395,3 | 3.029,9 | 21 |

O ensaio comparável anterior concluiu 748 de 760 tentativas, com 1,58% de falhas, P95 de 13.138,7 ms e 2,49 vendas/s. Nesta rodada houve 0% de erros, zero deadlocks, 854 vendas e 854 baixas nos cinco níveis e reconciliação sem divergência. As topologias e condições de execução diferiram. O resultado não atribui causalidade à instrumentação nem prova que os HTTP 500 originais foram resolvidos. A vazão ficou abaixo da meta interna de cinco vendas/s e o P95 ultrapassou a meta de três segundos.

### Gargalos medidos com 20 caixas

| Etapa | Média no processo primário (ms) | Média no segundo processo (ms) | Faixa do P95 nos processos (ms, limite superior) |
| --- | ---: | ---: | --- |
| Espera na fila | 1.084,93 | 1.095,58 | 3.000 |
| Entrada na transação | 6,06 | 5,48 | 20 |
| Comando de lock empresarial | 63,09 | 60,66 | 200 |
| Transação completa | 144,12 | 138,67 | 500 |
| Sessão e permissões na transação | 15,80 | 16,16 | 50 |
| Consulta Prisma | 5,31 | 5,08 | 20 |
| Busca do número sequencial | 2,98 | 3,20 | 5 a 10 |
| Auditoria | 3,12 | 3,06 | 5 |
| Criação da venda | 35,07 | 36,72 | 100 |
| Preparação da venda | 79,99 | 80,81 | 200 |
| Registro de pagamento | 26,30 | 27,43 | 50 |
| Confirmação manual | 19,71 | 19,03 | 50 |
| Conclusão da venda | 70,55 | 70,23 | 200 |

A espera na fila foi o maior componente medido. A maior espera admitida foi 3.677 ms, abaixo dos cinco segundos configurados. O comando de lock mostra contenção entre processos e inclui a execução da consulta. A telemetria observou pico de uma conexão aguardando lock e 4.688 observações acumuladas de espera. A preparação e a conclusão foram as fases de negócio mais longas nas duas instâncias. Consulta individual, revalidação de sessão, auditoria e busca do sequencial tiveram médias muito menores. Trocar apenas o contador ou aumentar a fila não ataca o principal componente observado.

O processo primário usou 95,33 s de CPU durante o nível de 20 caixas e terminou com RSS de 327 MiB. O segundo processo registrou aproximadamente 94,66 s de CPU no mesmo recorte, descontada a leitura anterior, e terminou com RSS de 195 MiB. No teste dedicado de crediário familiar, as três verificações Argon2id tiveram médias de 225,37 ms no processo primário (uma medição) e 215,62 ms no segundo (duas). Os valores de PIN não foram registrados. Essa amostra não representa carga sustentada de crédito.

### Perfis de pagamento isolados

O ensaio em duas instâncias executou três rodadas de cinco caixas por perfil, com um produto pesável e saldo compartilhado. No vale, a política habilitou o produto do cenário. Todas as modalidades externas usaram confirmação simulada no ERP.

| Perfil | Vendas | Duração (s) | Vendas/s | P95 ciclo (ms) |
| --- | ---: | ---: | ---: | ---: |
| Dinheiro | 15 | 5,92 | 2,53 | 2.318,4 |
| PIX | 15 | 5,81 | 2,58 | 2.017,5 |
| Débito | 15 | 5,51 | 2,72 | 1.898,2 |
| Crédito à vista | 15 | 6,25 | 2,40 | 2.324,1 |
| Crédito parcelado | 15 | 7,24 | 2,07 | 3.132,6 |
| Dinheiro e PIX | 15 | 6,72 | 2,23 | 2.449,0 |
| Vale | 15 | 5,67 | 2,65 | 2.036,5 |

O teste concluiu 105 vendas e 105 baixas, sem falhas, novas tentativas ou deadlocks. O pico foi de 10 conexões nos sete perfis. As amostras pequenas servem para comparar fluxos no ambiente de teste e têm variação entre rodadas. O cenário pode ser repetido com `POS_LOAD_TEST=1` e `POS_LOAD_PROFILES=1`, com `POS_LOAD_PROLONGED` desabilitado.

## Validação e reprodução

A regressão com processos separados teve 139 testes aprovados em 15 arquivos e um teste de carga opcional executado à parte. O conjunto dirigido verificou também perda da resposta pós-commit, encerramento da instância, repetição em novo processo, revogação enquanto a requisição esperava a linha da empresa, cancelamento concorrente e reconciliação de baixa por item e fechamento. Lint, build, validação Prisma, comparação com o schema, upgrade e `git diff --check` passaram. O rastreamento do aviso do `pg` na regressão voltou a passar por `PgTransaction.performIO` e `PgTransaction.queryRaw` no adaptador Prisma. A rodada preservou as sete migrações anteriores e o perfil personalizado de teste.

Para repetir, compile com `corepack yarn build`, configure `POS_TEST_DATABASE_URL` para um PostgreSQL descartável limpo com as migrações aplicadas e habilite `POS_TIMINGS=1`, `POS_PROCESS_TEST=1`, `POS_LOAD_TEST=1` e `POS_LOAD_PROLONGED=1`. Execute `corepack yarn workspace @erp-system/backend test test/pos.e2e.test.ts --maxWorkers=1 --reporter=verbose`. Sem a opção de carga, a suíte mantém os testes funcionais e permite exercitar as duas instâncias com `POS_PROCESS_TEST=1`.

## Otimização progressiva

O cenário nominal de 20 caixas executa busca, criação, preparação, registro e conclusão. PIX e cartões acrescentam confirmação. O fluxo misto acrescenta um segundo registro. Na composição ensaiada, cada ciclo fez 5,95 chamadas HTTP e abriu 4,95 transações de escrita em média. Busca percorre as leituras de autenticação, autorização e catálogo.

O primeiro ajuste reaproveita a sessão aberta retornada pela validação do operador no registro de pagamento. A busca do terminal usa o mesmo registro já lido na transação. Os controles de identidade, sessão aberta e equipamento continuam aplicados.

A otimização mantida restringe a mudança ao registro interno de parcelas em `POST …/payments`. A ordem é bloqueio compartilhado da empresa, revalidação de sessão e permissões, bloqueio consultivo transacional da chave idempotente empresarial e bloqueio de linha da venda. A leitura da decisão idempotente antecede a escrita e a constraint da chave continua ativa. Uma colisão do hash do bloqueio consultivo apenas serializa comandos adicionais. A leitura e a soma dos pagamentos são feitas depois de obter o bloqueio da venda.

Preparação, confirmação manual, renovação, cancelamento, devolução, reembolso, fechamento e conclusão continuam com bloqueio exclusivo empresarial. A mesma exclusividade continua valendo para escritas de organização, RBAC, catálogo, fornecedores, estoque e crediário. O bloqueio compartilhado do registro de pagamento conflita com o exclusivo desses escritores. Isso serializa a revogação e a edição de políticas com o pagamento sem exigir mudança nos módulos legados. A seleção de lotes, retenções e reservas conserva o protocolo anterior.

O PDV oferece quatro filas locais de pagamento e uma de operações exclusivas por empresa. As cinco dividem o limite de 64 comandos e mantêm a espera máxima de cinco segundos. A venda determina uma fila local estável. Colisões de filas podem preservar alguma espera no mesmo processo. O banco coordena os bloqueios entre filas e processos.

O terceiro ajuste lê os seis campos usados para registrar o pagamento na própria consulta que bloqueia a venda. O caminho mantém a validação de operador, estado, validade, saldo de pagamento e equipamento. No modo de diagnóstico, o adaptador mede a chamada de aquisição ao pool separadamente da entrada no callback da transação. A segunda métrica ainda inclui a aquisição e o início pelo Prisma, e a primeira pode incluir abertura de conexão quando o pool precisa crescer.

O mapa de chamadores do bloqueio inclui `CompaniesService` para empresas e filiais, `EmployeesService` e `RolesService` na organização, `ProductsService`, `ReferencesService`, `PricingService` e a importação de catálogo em produtos, e os serviços de fornecedores, contatos, vínculos de produtos e condições comerciais. O estoque entra pelo `InventoryLedger` e clientes entram pelo `CustomerScope`, inclusive crediário e PIN. O PDV entra pelo `PosScope`, com um caminho separado para registro de pagamento. Leituras públicas de saúde e sessões de autenticação seguem seus mecanismos próprios. Os demais escritores continuam incompatíveis com um registro de pagamento concorrente na mesma empresa. A prova em dois processos verificou que, enquanto uma venda mantinha o bloqueio compartilhado, uma venda diferente conseguiu registrar pagamento e uma entrada de estoque aguardou o bloqueio exclusivo.

### Portões de validação

- A linha de base repetida, ainda com exclusividade empresarial, concluiu 840 de 840 vendas em 300,22 s com 20 caixas. Vazão de 2,80 vendas/s e P95 de 8.858,7 ms. A reconciliação após carga passou. Depois do ensaio, o cenário funcional de revogação falhou porque o observador não detectou a espera esperada. Essa execução serve como referência de carga e não como regressão funcional aprovada.
- A remoção da leitura repetida da sessão concluiu 114 vendas na rodada curta. Passaram os 18 cenários HTTP com carga e quatro testes unitários. O ensaio da etapa correu enquanto a carga de referência usava o host. Os tempos curtos isoladamente não atribuem uma variação de vazão à consulta removida.
- O bloqueio por venda concluiu 114 vendas na rodada curta. O cenário adicional de concorrência precisou corrigir o cadastro sintético para incluir a descrição obrigatória no caixa. A repetição passou com 23 testes funcionais e unitários, incluindo dois produtos independentes, o bloqueio de uma entrada de estoque enquanto o pagamento ainda mantinha o bloqueio compartilhado, o empate entre pagamentos que excederiam o total e o limite de 64 admissões somado entre filas.
- A projeção com leitura e bloqueio da venda na mesma consulta passou pela suíte dirigida com 23 testes. A regressão final aprovou 142 testes em 15 arquivos. Entre eles, há o ensaio de suprimentos, sangrias e fechamentos simultâneos em duas filiais, com R$ 12,00 de saldo físico conciliado em cada sessão. Lint, build, Prisma validate, comparação de schema, upgrade e `git diff --check` passaram.

### Comparação nominal

O ambiente manteve Windows x64, Intel Core i7-3770 com oito CPUs lógicas, 16 GiB e PostgreSQL 17.12 descartável com `max_connections=100`. Os níveis de 1 a 10 caixas usaram o mesmo perfil de dinheiro em um processo, em três rodadas. O nível de 20 usou dois processos, a mesma empresa, filial, produto pesável, saldo compartilhado, composição de pagamentos e janela de cinco minutos. Parte de cada rodada dividiu o host com verificações descartáveis. Os resultados são observações locais.

| Caixas | Vendas antes → depois | Vazão antes → depois (vendas/s) | P95 antes → depois (s) |
| ---: | ---: | ---: | ---: |
| 1 | 3 → 3 | 2,09 → 2,39 | 0,48 → 0,49 |
| 2 | 6 → 6 | 3,10 → 3,23 | 0,72 → 0,64 |
| 5 | 15 → 15 | 3,08 → 3,65 | 1,67 → 1,37 |
| 10 | 30 → 30 | 3,27 → 3,38 | 3,06 → 3,20 |
| 20 | 840 → 1.140 | 2,80 → 3,79 | 8,86 → 7,02 |

Com 20 caixas, a versão otimizada rodou por 300,83 s. A vazão aumentou cerca de 35% e o P95 caiu cerca de 21%. Houve zero erros HTTP iniciais, zero retries, zero rejeições e zero deadlocks. Os cinco níveis tiveram 1.194 vendas com uma baixa por venda no cenário de um item e nenhuma divergência na reconciliação. O pico permaneceu em 21 conexões. A duração média da transação ficou entre 129,54 e 135,73 ms nos dois processos, próxima da linha de base.

Na versão otimizada, o checkout de uma conexão para transação foi de 0,41–0,43 ms em média. A entrada no callback completo foi de 3,67–4,12 ms. A fila agregada caiu de 1.021–1.028 ms para 724–738 ms em média, enquanto o registro de pagamento esperou em sua fila em média 2,62–6,54 ms. A fila exclusiva ainda esperou em média 943–957 ms. O comando de lock empresarial passou de 57–59 ms para 74–78 ms em média, incluindo execução e trânsito. As amostras do banco chegaram a quatro conexões esperando por lock ao mesmo tempo, frente a uma na linha de base. A espera diminuiu na admissão do processo, mas o lock exclusivo segue limitando o ciclo completo. O P99 HTTP passou de 2.539,4 para 2.839,5 ms.

Foram mantidos o reaproveitamento da sessão, a leitura junto ao bloqueio da venda e os bloqueios locais ao registro de pagamento. Foram descartadas, nesta rodada, a extensão da granularidade à reserva de estoque, à conclusão e ao titular de crediário, e a troca do contador sequencial. Essas propostas exigiriam a coordenação de outros escritores, e o diagnóstico não apontou o contador como gargalo. A aprovação permanece pendente porque as metas de 3 s no P95 e 5 vendas/s ainda não foram atingidas. A origem dos dez HTTP 500 históricos continua indeterminada.

### Carga sustentada para 1, 2 e 5 caixas

Cada nível durou pelo menos 60 segundos no mesmo PostgreSQL descartável. Um processo atendeu vendas em dinheiro de um produto pesável, com estoque compartilhado. Os operadores enviaram novos ciclos assim que os anteriores terminaram. O perfil representa o fluxo exercitado no host de teste e não define capacidade comercial.

| Caixas | Vendas concluídas | Duração (s) | Vazão (vendas/s) | P50 do ciclo (s) | P95 do ciclo (s) | Conexões no pico |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 190 | 60,20 | 3,16 | 0,316 | 0,345 | 4 |
| 2 | 268 | 60,31 | 4,44 | 0,415 | 0,479 | 6 |
| 5 | 280 | 60,30 | 4,64 | 0,946 | 1,093 | 11 |

O ensaio registrou 738 vendas e a mesma quantidade de baixas, sem erros HTTP iniciais, retries, deadlocks ou divergências. A reconciliação relacionou itens, valores de pagamento, dinheiro físico, reservas, estoque e obrigações. Os testes adicionais passaram com dois processos em filiais distintas para disputa do limite familiar, sangrias e fechamento. A disputa pelo último estoque, produtos independentes e isolamento entre empresas também foram exercitados funcionalmente. Crediário, vales, sangrias, fechamento, filiais e empresas ainda precisam de janelas próprias de carga sustentada. Para repetir os três níveis desta seção, habilite `POS_LOAD_TEST=1` e `POS_LOAD_SMALL=1`, sem habilitar o modo prolongado de 20 caixas.

### Compatibilidade por meio de pagamento

O ensaio final de perfis separados usou cinco caixas em dois processos, três rodadas por perfil. Dinheiro, PIX manual, débito, crédito à vista, parcelado, dinheiro com PIX e vale concluíram 15 vendas cada. As 105 vendas corresponderam a 105 baixas, sem erros iniciais, retries, deadlocks ou divergências. O P95 observado variou de 1,22 s no vale a 1,60 s no dinheiro. O ensaio é curto e não substitui o teste sustentado de cada perfil.
