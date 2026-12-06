# Auditoria administrativa

`AuditEvent` registra o usuário responsável, a empresa, a filial quando aplicável, a ação, a entidade, o ID afetado, os detalhes e a data. Eventos globais de concessão de plataforma têm empresa e filial vazias. O provisionamento registra quem executou a operação e qual vínculo recebeu o papel.

A auditoria cobre criação, atualização e desativação de empresas e filiais, ciclo de vida dos vínculos e substituição de papéis, filiais e permissões. Alterações cadastrais guardam os nomes dos campos, preservando a privacidade de contatos e nomes. Mudanças de autorização registram IDs e chaves antes e depois quando aplicável. Senhas, hashes, tokens e payloads completos não fazem parte dos eventos.

Eventos entram na mesma transação que a alteração. Falhas ou recusas deixam os dados e os eventos daquela operação sem commit. Um trigger do PostgreSQL rejeita `UPDATE`, `DELETE` e `TRUNCATE` comuns na tabela. Operações de manutenção privilegiadas, como alterações de DDL, precisam ser controladas fora da aplicação. Em ambientes de produção, separe os papéis de migração e da aplicação e limite as credenciais de operação.

Nesta etapa a trilha é consultável por acesso operacional autorizado ao banco. O módulo futuro de auditoria poderá definir interfaces de consulta, alertas e retenção.

Uma consulta futura da trilha empresarial deverá aplicar `companyId` e escopo de filial no servidor. Eventos globais pertencem ao domínio de plataforma e exigirão uma permissão administrativa específica. A auditoria de suporte deverá vincular autorização, finalidade, escopo, duração e ações da sessão temporária.

Na Etapa 05, eventos de catálogo registram criação, atualização, status, identificadores, conversões, fiscal, importação e alterações comerciais. Eventos comerciais descrevem o tipo da operação. Valores monetários e justificativas ficam no histórico `ProductPriceHistory`, protegido por trigger contra alterações comuns. As rotas de histórico exigem permissão de histórico e filtram os eventos por acesso a preço, custo ou configuração. A justificativa é projetada somente com leitura de preço e de custo. O arquivo de importação e os valores da prévia não são incluídos na auditoria.

Fornecedores gravam a mutação, o evento de auditoria e o registro de `SupplierHistory` na mesma transação. A auditoria geral registra IDs, escopo e campos alterados. O histórico dedicado guarda os valores de custo e as condições anterior e posterior quando pertinentes. Ele omite dados pessoais de contatos e o texto das observações comerciais. A rota de histórico filtra eventos conforme as permissões da categoria e a filial da rota. O trigger do banco impede alteração, exclusão ou truncamento comuns do histórico.

Na Etapa 06, operações de estoque guardam ator, contexto, ação, motivo, referência e chave de idempotência. Movimentos preservam antes e depois da posição e da filial. A API de Kardex expõe as quantidades conforme o escopo e projeta custos conforme a permissão. Estornos deixam o original disponível para reconciliação. [Guia de estoque](estoque.md)
