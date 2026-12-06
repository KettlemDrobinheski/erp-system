# Pagamentos do PDV

A homologação inicial alterna meios internos e confirmações externas simuladas, mantendo os limites de autorização e tentativas do crediário. [Cenários de homologação](pdv-homologacao.md)

A Etapa 08 possui registro manual para meios externos. A confirmação registra uma verificação feita por operador autorizado no equipamento ou na conta recebedora. A API nunca consulta banco ou operadora, não cria QR dinâmico e não produz confirmação automática. Separação entre modo manual, integração semiautomática e TEF futuro evita que uma tentativa de registrar venda seja confundida com liquidar fundos.

O dinheiro registra valor aplicado, valor recebido e troco. Só o valor aplicado entra no caixa físico quando a venda conclui. PIX, cartão, vales e crediário não compõem o numerário. PIX aceita identificador externo ou EndToEndId. Cartão usa operadora, estabelecimento, terminal, modalidade, bandeira, NSU e autorização conforme aplicável. Identificadores externos possuem unicidade no contexto de confirmação. O DTO não aceita PAN, CVV, PIN bancário, senha, trilha ou credencial de operadora. O PCI DSS veda armazenamento de dados sensíveis de autenticação após autorização. O escopo de conformidade deve ser avaliado no futuro com adquirente e provedor. [PCI SSC](https://www.pcisecuritystandards.org/faqs/1533/)

A política por filial habilita formas de pagamento, número máximo de parcelas, valor mínimo e produtos elegíveis a vale. Parcelas distribuem o resto em centavos entre as primeiras posições. O valor bruto é comercial. A taxa vigente e o líquido são estimativas históricas acessíveis por permissão. A previsão assume intervalos de 30 dias a partir da configuração informada, sem indicar liquidação efetiva. Acréscimo comercial deve ser informado ao consumidor antes da confirmação e registrado na revisão aprovada. [Lei nº 13.455/2017](https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2017/lei/l13455.htm)

## Estados e recuperação

- `PENDING` representa a intenção de receber externamente, sem confirmação.
- `MANUAL_CONFIRMED` registra conferência humana. `INTERNAL` identifica dinheiro ou obrigação de crediário da venda concluída.
- `DIVERGENT` preserva a confirmação recebida após o prazo da reserva. A recuperação tenta reservar novamente conforme a disponibilidade, mantendo o pagamento confirmado e a revisão comercial.
- `REJECTED` preserva a rejeição. `REFUND_PENDING` exige confirmação externa de estorno. `REFUNDED` registra devolução confirmada em cancelamento anterior à conclusão.
- Os reembolsos de venda concluída são registros relacionados, com status próprio. O operador deve conferir o estorno externamente antes de confirmar.

O PostgreSQL não permanece em transação enquanto se espera uma verificação externa. Itens e condições ficam congelados após a preparação. Uma operação abandonada precisa ser recuperada ou cancelada com decisão sobre os pagamentos. O cron de produção e sua atuação sobre pendências externas precisam de homologação.

### Atendimento de uma operação interrompida

1. Localize a venda original pela sessão e pelo identificador. Consulte os pagamentos antes de iniciar uma cobrança. Se a resposta do ERP se perdeu, repita a mesma intenção com a chave idempotente e o conteúdo originais.
2. Se a maquininha já processou a operação e o ERP mostra pagamento pendente, compare valor, estabelecimento, terminal, NSU, código de autorização ou referência no equipamento. Para PIX, confira o crédito na conta recebedora e o EndToEndId quando disponível. Um comprovante apresentado pelo cliente não substitui essa conferência.
3. Se a evidência corresponder, registre a confirmação manual no pagamento original com um operador autorizado. O banco verifica a unicidade do EndToEndId por empresa e de NSU e referência por operadora, estabelecimento e equipamento. Informe os identificadores disponíveis de forma consistente. Identificadores diferentes e sem vínculo conhecido exigem conferência humana.
4. Se a reserva expirou, consulte o estado divergente e tente recuperar o estoque. Se não houver quantidade disponível, mantenha o pagamento registrado e siga a resolução de cancelamento. Confirme o estorno somente após a evidência externa correspondente.
5. Após a conclusão, consulte a venda e o comprovante existente. Uma impressão interrompida não exige cobrança, estorno ou nova finalização.

Se o ERP retornar `503 POS_OVERLOADED`, aguarde pelo menos o tempo indicado em `Retry-After`. Repita o comando interno com a mesma chave e os mesmos dados, no máximo duas vezes, aumentando o intervalo e acrescentando uma pequena variação aleatória. Se a operação externa já foi iniciada ou existe dúvida sobre a cobrança, siga primeiro a conferência da operação original. Em erro interno inesperado, registre o identificador `X-Request-Id` para investigação.

Ao registrar pagamentos simultâneos, o ERP soma os valores depois de bloquear a linha da venda. Dois caixas ou processos podem registrar parcelas de vendas diferentes. O mesmo identificador de comando continua sendo exclusivo na empresa, e a API rejeita pagamentos que, juntos, ultrapassem o total. O registro inicial usa a configuração validada sob o bloqueio compartilhado da empresa. A confirmação manual continua sob bloqueio empresarial exclusivo para aplicar a unicidade das evidências externas.

## Crediário

O PIN individual da Etapa 07 confirma o titular ou comprador para o contexto da venda. A reserva vincula venda, revisão, filial, sessão e operador por meio do cabeçalho, titular, comprador, valor, data de vencimento, política e impressão digital da versão da credencial. A confirmação tem até dois minutos e nunca ultrapassa o prazo de estoque. A função verifica novamente a credencial, a política e a autorização na conclusão. A tentativa de PIN não é usada como material da chave idempotente ou na auditoria.

O crédito disponível desconta obrigações líquidas e reservas ativas. O teto individual também desconta os usos do comprador. A exceção autorizada usa alçada específica e não muda o limite cadastral. Se a empresa e a filial configurarem a exceção por atraso, ela deve estar vinculada expressamente à venda. O dia fixo procura a primeira data possível no dia aprovado a partir do prazo. Em meses curtos usa o último dia do mês. O dia da compra é calculado no fuso da empresa. Devolução em crediário gera evento de redução da obrigação, preservando o valor original.

Para uso comercial ainda são necessários homologação fiscal, validação do recebimento por equipe treinada e procedimentos para cartões, Pix, retenção de evidência, conciliação e incidentes. Reservas e obrigações nesta fase são internas, originadas por vendas comerciais registradas. Não há contas a receber completo, cobrança, quitação, juros ou transferência bancária.
