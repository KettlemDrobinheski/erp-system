# Planejamento do fechamento de caixa e relatórios do PDV

O catálogo da Etapa 04 reserva as chaves descritas na [matriz de permissões](permissoes.md). Os fluxos abaixo são critérios para a futura implementação do PDV.

O catálogo distingue fechamento operacional (`cash.close`), leitura própria (`cash.closing.read_own`), leitura autorizada de terceiros (`cash.closing.read_all`), impressão e reimpressão, conferência, aprovação, exportação, reabertura e conciliação. Os formatos de saída e a consolidação diária usam as permissões de acesso ao relatório correspondente. A API futura deverá verificar a propriedade da sessão e as filiais autorizadas também na geração de PDF, impressão ou reimpressão.

## Fechamento operacional

O operador poderá fechar o próprio caixa e consultar seu relatório completo assim que fechar, independentemente da aprovação do gerente ou do financeiro. Fechar encerra a sessão operacional e bloqueia novas vendas nela. Uma divergência abre uma pendência para conferência financeira e não bloqueia o fechamento nem a abertura de uma nova sessão. O PDV deve registrar a conclusão antes de acionar a impressão, para que uma falha da impressora não interrompa o fechamento.

## Conferência financeira

O status financeiro é independente do operacional. O fluxo futuro prevê **aguardando conferência**, **em conferência**, **com divergência**, **conferido** e **conciliado**. O financeiro poderá consultar, conferir, aprovar e conciliar dentro de sua empresa e filiais autorizadas. Cada empresa poderá configurar os passos de aprovação e a separação entre quem executa e quem confere. A reabertura e as correções exigirão permissão específica e registros de ajuste auditáveis. Operações comuns devem preservar os registros originais.

## Relatórios de fechamento

Prever relatório individual por sessão e consolidado diário do próprio operador, impressão térmica de 58 e 80 mm, impressão A4, PDF, impressão automática configurável, duas vias e reimpressão identificada como segunda via. O operador poderá consultar, imprimir e reimprimir apenas seus próprios relatórios. Proprietário, gerente e financeiro poderão consultar fechamentos de outros operadores conforme as permissões e o escopo de filial.

| Parte | Conteúdo |
| --- | --- |
| Identificação | Empresa, filial, operador, caixa e sessão. |
| Horários e valores | Abertura, fechamento, fundo inicial, total e quantidade de vendas, cancelamentos, descontos, devoluções, suprimentos, sangrias e totais por forma de pagamento. |
| Conferência | Dinheiro esperado, dinheiro informado, diferenças, status operacional e status financeiro. |
| Rodapé | Campo de assinatura e identificação de documento não fiscal. |
