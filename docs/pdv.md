# Etapa 08 — Vendas e sistema de caixa

A validação inicial para pequenos estabelecimentos cobre até cinco caixas no backend e tem critérios distintos das metas futuras com 20 caixas. [Homologação técnica inicial](pdv-homologacao.md)

O ensaio inicial e seus resultados estão neste guia. Os relatórios de revisão reúnem a cobertura por requisito, a instrumentação, os resultados com processos separados e o estado de homologação. [Revisão complementar](pdv-revisao.md) · [Revisão de concorrência](pdv-concorrencia.md)

## Plano técnico

1. **08.1 Terminais e sessões.** Vincular terminal à filial, aplicar exclusividade de caixa e operador, autenticar a aceitação de troca e registrar idempotência e auditoria.
2. **08.2 Venda e disponibilidade.** Reusar catálogo, preços vigentes, unidades e ledger. Persistir a revisão do carrinho calculada pelo servidor e congelar a revisão na preparação.
3. **08.3 Pagamento e crediário.** Registrar resultados manuais externos separadamente da conclusão da venda. Reservar estoque e crédito antes da operação externa. Revalidar confirmação vinculada à venda antes de consumir o crédito.
4. **08.4 Operação e fechamento.** Derivar numerário de lançamentos e concluir o caixa antes da revisão financeira. Preservar venda e pagamento originais em cancelamentos e devoluções.
5. **08.5 Validação.** Exercitar isolamento, concorrência, recuperação e carga. Manter o bloqueio por empresa durante a primeira implementação. Aplicar migrações somente a instâncias descartáveis nesta etapa.

## Preparação fiscal e equipamentos

A venda possui estado operacional separado da futura autorização fiscal. Modele emissão, referência autorizada, contingência e cancelamento em recursos fiscais próprios, com credenciais e certificado protegidos por instalação. Um comprovante interno não é fiscal. No Paraná, produção, homologação, credenciamento e contingência devem ser verificados antes do uso comercial. [SEFA-PR — NFC-e](https://sped.fazenda.pr.gov.br/Categoria-de-Pagina/NFCe) · [Manual da NF-e e NFC-e](https://moc.sped.fazenda.pr.gov.br/NFe_NFCe/NFe_NFCe/VisaoGeral.html)

Leitores USB em modo teclado podem fornecer o código à busca. A interpretação de etiquetas de balança precisa de configuração por estabelecimento e equipamento. Balanças, impressoras, gavetas, pinpads e displays exigirão adaptadores próprios e testes de homologação. O backend não abre conexões físicas com equipamentos nesta etapa.

No Desktop On-Premise, terminais compartilham o backend e o PostgreSQL locais. No Cloud Multi-Tenant SaaS, usam as mesmas regras através da API. Pagamentos eletrônicos e documentos fiscais dependem das condições dos respectivos meios. A etapa não implementa sincronização distribuída.

## Operação de uma sessão

A API usa `/api/v1/companies/{companyId}/branches/{branchId}/pos` e o Swagger agrupa os endpoints em terminais e sessões, vendas, pagamentos e operações. IDs da URL são conferidos contra a sessão autenticada e os privilégios vigentes na empresa e filial. Nos comandos, envie `Idempotency-Key` e reutilize a chave com o mesmo conteúdo quando precisar confirmar uma resposta perdida.

1. Cadastre o terminal em `POST /terminals` e abra o caixa em `POST /sessions`. A abertura registra o operador e o fundo declarado. A exclusividade é garantida também por índices parciais.
2. Registre vendas, suprimentos e solicitações de sangria na sessão aberta. O segundo operador aceita uma troca de responsabilidade com a própria autenticação. Uma sangria aprovada gera movimento de saída. Para um aprovador que não é proprietário, configure a permissão `pos.withdrawals.approve` e a alçada monetária `withdrawalApproval` no papel. Sem valor configurado, a alçada é zero. A decisão requer outro operador e o saldo físico deve cobrir a saída.
3. Inicie em `POST /sessions/{id}/closing/start` e entregue a contagem em `POST /sessions/{id}/closing/count`. A contagem cega omite o valor esperado do operador. O fechamento bloqueia novas escritas operacionais.
4. Use as rotas de recontagem e de revisão com um revisor autorizado e independente. A conferência registra a divergência e a decisão. A contagem original fica preservada.
5. Consulte `/audit`, `/reports` e `/reports/export` com as permissões correspondentes. O comprovante da venda é interno e pode ser solicitado em `GET /sales/{id}/receipt`.

| Recursos | Rotas relativas ao prefixo do PDV |
| --- | --- |
| Terminais e sessões | `/terminals`, `/terminals/{id}/state`, `/sessions`, `/sessions/{id}/handoff` e `/handoff/accept` |
| Catálogo, carrinho e alçadas | `/products`, `/sales`, `/sales/{id}/cart`, `/suspend`, `/resume`, `/cancel`, `/approve`, `/price-tiers` e `/authorities` |
| Pagamentos, estoque e crédito | `/payment-policy`, `/payment-providers`, `/payment-fees` e os comandos da venda `/prepare`, `/payments`, `/recover`, `/finalize`, `/reservations/release-expired`, `/credit/confirm` e `/credit/exception` |
| Movimentos e fechamento | Comandos da sessão `/supplies`, `/withdrawals`, `/corrections` e `/closing`, com rotas próprias para aprovação e conferência |
| Vendas concluídas e relatórios | `/sales/{id}/returns`, `/returns/{id}`, `/refunds/{id}/confirm`, `/sales/{id}/receipt`, `/reports`, `/reports/export` e `/audit` |

O relatório é paginado e a exportação CSV acompanha a página selecionada. As visões operacionais incluem vendas, pagamentos, movimentos de caixa, devoluções e fechamento. A visão de fechamentos exige autorização adicional.

## Modelagem e concorrência

| Domínio | Modelos Prisma |
| --- | --- |
| Terminal e autorização | `PosTerminal`, `PosSession`, `PosCommand`, `PosAuthority` |
| Venda, catálogo e estoque | `PosSale`, `PosSaleItem`, `PosPriceTier`, `PosAllocation` |
| Pagamento | `PosPaymentPolicy`, `PosPaymentProvider`, `PosPaymentFee`, `PosPayment` |
| Crediário | `PosCreditReservation`, `PosCreditException`, `PosCreditObligation` |
| Caixa e fechamento | `PosCashMovement`, `PosWithdrawal`, `PosClosing`, `PosCashCount`, `PosCashReview` |
| Devoluções | `PosReturn`, `PosReturnItem`, `PosReturnStock`, `PosRefund` |

A migração adiciona chaves estrangeiras compostas, unicidade parcial para terminais e operadores em uso, controles de estado e triggers de integridade. Bloqueios de escrita são mantidos por empresa para proteger o último estoque vendável e o limite de crédito compartilhado. Empresas independentes têm chaves de bloqueio distintas. Filiais de uma mesma empresa compartilham o bloqueio e podem apresentar espera. Antes da homologação, medir cargas prolongadas, concorrência entre filiais, implantação Cloud e variação de latência em LAN.

Os comandos do PDV aguardam em memória antes de abrir a transação. Cada empresa tem uma fila para operações exclusivas e até quatro para registro de pagamento por venda em cada processo. As filas dividem o limite de 64 comandos, contando os que estão em execução, e a espera máxima é de cinco segundos. Se o limite for atingido, repita a intenção com a mesma chave idempotente. O PostgreSQL coordena as vendas e o bloqueio empresarial entre instâncias, módulos e as transações da verificação de PIN. Regras de autorização e sessão são verificadas novamente dentro da transação.

A implantação em produção precisa de procedimentos de recuperação de reservas e de rotação do pepper, retenção e privacidade, avaliação de Row-Level Security e acompanhamento de HTTP 500 no login, timeouts em transferências e aviso de depreciação do driver `pg`. O escopo atual de alçadas vincula limites a papéis. Operações com equipamentos, TEF e emissão fiscal precisam de homologação própria.

## Matriz de cobertura

| Fluxo | Evidência automatizada | Cobertura a ampliar |
| --- | --- | --- |
| 08.1 Terminais e sessões | Manutenção, abertura concorrente, repetição idempotente, conflito por chave e troca aceita pelo operador designado | Exercício prolongado com múltiplas filiais e recuperação operacional de terminal |
| 08.2 Vendas e catálogo | Busca, item fracionado, atacado, reprecificação ao recuperar e distribuição dos centavos | Etiquetas de balança e matriz completa de combinações comerciais, promoções e alçadas |
| 08.3 Estoque e pagamento | Corrida pelo último saldo, baixa única, troco, valor incompleto, PIX manual expirado e recuperado, valor misto e parcelamento | Conciliação operacional com adquirentes, equipamentos e cenários prolongados |
| 08.3 Crediário | Confirmação individual, PIN substituído, disputa no limite disponível, obrigação na conclusão e data de vencimento | Matriz mais ampla de delegação familiar, exceções, reconfiguração e recuperação de pepper |
| 08.4 Caixa e retorno | Sangria aprovada, fechamento cego, recontagem e revisão, duas devoluções parciais, segregação de avaria e restituição externa pendente | Homologar operação financeira e controles de caixa em loja |
| 08.5 Segurança e dados | Isolamento de empresa e filial, proteção do histórico no banco, regressão das etapas anteriores e upgrade com perfil personalizado | RLS, proteção operacional de segredos, retenção e auditoria de produção |
| 08.5 Carga | Ciclo HTTP de venda em dinheiro com caixas concorrentes no mesmo estoque | Carga representativa com crediário, sangria, fechamento e empresas e filiais simultâneas |

O ensaio de upgrade parte das sete migrações anteriores e preserva os registros sintéticos de organização, perfil personalizado, catálogo, fornecedor, estoque e cliente. Na revisão complementar, as 24 tabelas do PDV passaram a ter 56 índices, com 108 constraints validadas e 14 triggers. O catálogo cresce de 136 para 173 permissões, sem atribuição automática a perfis existentes. As novas chaves são agrupadas em terminal e sessão, venda e alçadas, pagamentos e crediário, fechamento e devolução, relatórios e auditoria.

A suíte inicial registrou 132 testes aprovados em 15 arquivos, incluindo os 118 anteriores e 14 novos. O cenário de carga tem execução separada. A matriz complementar detalha quais lacunas foram cobertas em seguida. O alerta de depreciação de consultas simultâneas ao cliente `pg` apareceu na regressão.

## Ensaio de carga HTTP

Windows x64, Intel Core i7-3770 com 8 CPUs lógicas e 16 GiB de RAM. PostgreSQL 17.12 descartável via Docker Desktop, com `max_connections=100`. Três rodadas por nível, uma empresa, uma filial, um produto pesado rastreado e 50 unidades de estoque inicial para a carga. Cada ciclo faz busca, gravação de carrinho, preparação, registro de dinheiro e conclusão. O P50 e P95 medem ciclos concluídos. O P99 mede requisições HTTP bem-sucedidas quando a amostra do nível alcança 100 requisições. Esperas por lock são amostradas a cada 40 ms enquanto o banco responde à consulta de telemetria.

Na primeira execução com saída detalhada, os níveis de 1, 2, 5 e 10 caixas completaram as 54 vendas. No nível de 20 caixas, 50 de 60 vendas concluíram em 15,66 s. Dez requisições de registro de pagamento retornaram HTTP 500. A mediana dos ciclos concluídos nesse nível foi 4.438 ms e o P95 foi 5.567 ms. Houve até oito conexões esperando por lock na amostragem e nenhum deadlock registrado.

A reprodução com log de exceções, ainda com a implementação anterior à fila, completou as 60 tentativas no nível de 20 caixas em 21,61 s. A espera pelo lock chegou a oito conexões nessa repetição. A origem dos HTTP 500 anteriores ficou indeterminada. A fila reduz a ocupação do pool por comandos aguardando a mesma empresa, sem alterar os timeouts.

| Caixas | Vendas concluídas | Duração (s) | Vendas/s | P50 ciclo (ms) | P95 ciclo (ms) | P99 HTTP (ms) | Pico de conexões |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 3 | 1,11 | 2,69 | 373,0 | 383,0 | — | 3 |
| 2 | 6 | 1,56 | 3,84 | 459,0 | 524,3 | — | 4 |
| 5 | 15 | 3,72 | 4,03 | 1.109,9 | 1.252,1 | — | 10 |
| 10 | 30 | 7,31 | 4,10 | 2.084,5 | 2.417,7 | 760,5 | 10 |
| 20 | 60 | 14,60 | 4,11 | 4.209,2 | 4.915,1 | 1.641,5 | 11 |

O ensaio com a fila concluiu 114 vendas e contou 114 baixas persistidas. A taxa observada de erros foi 0%. Não houve deadlocks ou conexões aguardando locks nas amostras desse ensaio. A amostragem não mede a espera na fila do processo. Os valores são locais, de curta duração e com estoque compartilhado em uma filial. O ensaio pode ser repetido com `POS_LOAD_TEST=1` e `POS_TEST_DATABASE_URL` apontando a um banco descartável limpo com as migrações aplicadas, usando `corepack yarn workspace @erp-system/backend test test/pos.e2e.test.ts --maxWorkers=1 --reporter=verbose`.
