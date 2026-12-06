# Auditoria administrativa

`AuditEvent` registra o usuário responsável, a empresa, a filial quando aplicável, a ação, a entidade, o ID afetado, os detalhes e a data. Eventos globais de concessão de plataforma têm empresa e filial vazias. O provisionamento registra quem executou a operação e qual vínculo recebeu o papel.

A auditoria cobre criação, atualização e desativação de empresas e filiais, ciclo de vida dos vínculos e substituição de papéis, filiais e permissões. Alterações cadastrais guardam os nomes dos campos, preservando a privacidade de contatos e nomes. Mudanças de autorização registram IDs e chaves antes e depois quando aplicável. Senhas, hashes, tokens e payloads completos não fazem parte dos eventos.

Eventos entram na mesma transação que a alteração. Falhas ou recusas deixam os dados e os eventos daquela operação sem commit. Um trigger do PostgreSQL rejeita `UPDATE`, `DELETE` e `TRUNCATE` comuns na tabela. Operações de manutenção privilegiadas, como alterações de DDL, precisam ser controladas fora da aplicação. Em ambientes de produção, separe os papéis de migração e da aplicação e limite as credenciais de operação.

Nesta etapa a trilha é consultável por acesso operacional autorizado ao banco. O módulo futuro de auditoria poderá definir interfaces de consulta, alertas e retenção.

Uma consulta futura da trilha empresarial deverá aplicar `companyId` e escopo de filial no servidor. Eventos globais pertencem ao domínio de plataforma e exigirão uma permissão administrativa específica. A auditoria de suporte deverá vincular autorização, finalidade, escopo, duração e ações da sessão temporária.
