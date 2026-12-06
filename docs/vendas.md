# Motor de vendas do PDV

A homologação de até cinco caixas mede ciclos de venda completos no backend com dados sintéticos, incluindo cancelamentos e devoluções. [Cenário e critérios](pdv-homologacao.md)

A venda usa o escopo autenticado de empresa e filial. O terminal é obtido da sessão e a sessão deve estar aberta e atribuída ao operador. O servidor guarda cada item com produto, unidade, fator, quantidade base, nome, origem do preço e valores. O cliente é opcional. Comprador delegado exige titular.

| Transição | Condições |
| --- | --- |
| Criação → DRAFT | Sessão aberta do operador e catálogo disponível |
| DRAFT → SUSPENDED → DRAFT | A suspensão guarda o carrinho sem reservas. A recuperação executa a precificação novamente e muda a revisão |
| DRAFT → PAYMENT_PENDING | Revisão correspondente, preço vigente, aprovação comercial quando exigida e estoque reservado |
| PAYMENT_PENDING → COMPLETED | Operador e sessão vigentes, reservas válidas e soma exata de pagamentos |
| DRAFT ou SUSPENDED → CANCELLED | Cancelamento autorizado com justificativa |
| PAYMENT_PENDING → CANCELLED | Confirmações externas resolvidas, pagamentos internos devolvidos e reservas liberadas |
| COMPLETED | Produto devolvido por operação relacionada. A venda permanece concluída para preservar seu histórico |

A promoção ativa tem precedência sobre a faixa de quantidade da linha, o preço da filial e o padrão da empresa. A unidade comercial usa o fator cadastrado aplicado à quantidade base. O servidor arredonda a linha em centavos e distribui desconto e acréscimo geral pelo maior resto, com desempate pela ordem da linha. A edição altera a revisão e invalida aprovações. A alçada de autorização é extraída de um papel que possui a própria permissão de autorizar. A alteração manual de preço exige aprovação separada, vinculada à revisão. Carrinhos são limitados a 24 itens.

Na preparação de pagamento, posições físicas elegíveis são reservadas pela localização escolhida ou padrão e pela ordem FEFO. Produtos sem controle não geram baixa. A venda usa o ledger da Etapa 06 para reservar, liberar e efetivar a saída. A finalização movimenta os itens e o caixa e cria a obrigação de crédito, se aplicável, em uma transação. O PDV exige estoque físico em todas as modalidades atuais. Estoque negativo em venda fica indisponível mesmo se a política de estoque autorizar saídas manuais negativas.

O número da venda é calculado por empresa e filial dentro do bloqueio empresarial. Carrinhos e vendas diferentes da mesma empresa ainda disputam esse bloqueio. O mecanismo preserva a revalidação de sessão, papéis, saldo, política de preço e crédito durante as alterações. [Estratégia e medições de concorrência](pdv-concorrencia.md)

As devoluções usam quantidade em unidade base. A diferença acumulada entre o valor proporcional original e as devoluções anteriores aloca os centavos residuais. Mercadoria válida pode voltar ao estoque vendável. Vencimento, produto inativo e avaria impedem retorno livre. Conferência e bloqueio geram retenção no ledger. Perda registra a devolução comercial sem entrada de mercadoria. A reposição usa o custo da baixa original. Restituição por um meio externo requer confirmação separada do retorno físico.

O comprovante comercial usa o identificador estável da venda, inclui dados do estabelecimento, terminal, operador, linhas, totais, parcelas e troco, e inclui o identificador interno do cliente quando presente. As condições de crédito exibem o valor e o vencimento. Nomes e endereços do estabelecimento e do terminal são lidos no cadastro ao consultar. A segunda via pode ser obtida com a mesma consulta autenticada. Uma futura aplicação poderá imprimir depois da conclusão e recuperar o mesmo comprovante em caso de falha de impressão, sem repetir a finalização.

## Exemplo de fluxo

Use o prefixo `/api/v1/companies/{companyId}/branches/{branchId}/pos`, bearer e `Idempotency-Key` distinta por intenção. Crie `POST /sales` com `sessionId` e `items`. Um item pesado pode usar `{"productId":"<uuid>","quantity":"0.350"}`. Carregue a revisão e o total retornados pelo servidor. Prepare em `POST /sales/{id}/prepare` com `{"revision":1}`, registre os pagamentos e finalize na revisão preparada. `GET /sales/{id}/receipt` produz o comprovante interno não fiscal, sem documentos pessoais.
