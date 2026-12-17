# ERP System — Regras de desenvolvimento

Consulte o [ROADMAP.md](ROADMAP.md) antes de cada tarefa. Identifique a etapa atual e trabalhe somente no escopo autorizado. Priorize entregas funcionais completas, simplicidade, qualidade essencial e conclusão das 12 etapas em curto prazo.

## Responsabilidades

- **Kettlem, proprietária do projeto**, define o escopo, autoriza mudanças no planejamento, aprova decisões relevantes de produto e executa manualmente os commits e pushes.
- **ChatGPT, Tech Lead**, organiza as tarefas, orienta tecnicamente, analisa resultados, aprova entregas e garante o cumprimento do roadmap.
- **Codex, desenvolvedor**, analisa o código, implementa o trabalho autorizado, executa os testes, corrige erros e apresenta resultados objetivos.

## Escopo

- Preserve as 12 etapas oficiais, seus nomes e sua ordem. Não crie novas etapas. Alterações no planejamento, novos módulos e funcionalidades adicionais exigem autorização explícita da proprietária.
- Preserve a arquitetura e as tecnologias adotadas. Solicite autorização para mudanças.
- Evite subdivisões desnecessárias, otimização prematura, refatorações sem necessidade comprovada e validações repetitivas sem justificativa técnica.
- Registre melhorias não essenciais como sugestões para versões futuras.
- Preserve o código, o schema e a migração existentes de Compras. Mantenha sua expansão suspensa e não aplique sua migração sem autorização explícita da proprietária.

## Fluxo de trabalho

1. Consulte o roadmap, confirme a etapa atual e verifique o estado do Git.
2. Analise o código existente e implemente somente o necessário para concluir a tarefa autorizada.
3. Execute testes essenciais e de regressão. Corrija erros dentro do escopo e valide as correções.
4. Apresente o relatório técnico resumido e aguarde a aprovação do Tech Lead.
5. Forneça os comandos completos de versionamento manual para a entrega aprovada. Quando houver alterações versionáveis, aguarde a confirmação do commit e do push pela proprietária.
6. Confira a sincronização com o GitHub e o estado final do repositório. Avance somente para a próxima tarefa ou etapa autorizada.

## Segurança e qualidade

- Preserve os dados, o isolamento entre empresas e filiais, a consistência financeira e do estoque, a autenticação, as permissões e os demais controles de segurança.
- Antes de alterações relevantes no banco, confirme o destino e as migrações pendentes. Faça backup fora do repositório e valide sua restauração. Use bancos descartáveis para testes de integração.
- Não exclua dados existentes, não execute operações destrutivas sem autorização e não modifique migrações já aplicadas.
- Não exponha credenciais. Não ignore falhas relevantes nos testes nem comprometa a segurança para acelerar a entrega.
- Interrompa a execução somente diante de bloqueios reais. Explique objetivamente o motivo e proponha uma solução segura. Respeite os pontos de aprovação do fluxo.

## Versionamento obrigatório e GitHub

- Todo trabalho versionável concluído, testado e aprovado deve ser registrado e enviado ao GitHub. Cada commit deve ser acompanhado de push.
- O Codex não pode executar automaticamente `git add`, `git commit`, `git push` ou `git merge`. Não faça merge na branch `main` sem autorização.
- Sugira mensagens em inglês no padrão Conventional Commits com os tipos `feat`, `fix`, `refactor`, `docs`, `test` ou `chore`.
- Inclua nos comandos manuais a conferência do estado antes e depois, a seleção explícita dos arquivos da tarefa, a revisão do conteúdo preparado, o commit e o push da branch correta. Confirme a sincronização com o GitHub após o push.
- Evite commits vazios ou desnecessários. Nunca versione credenciais, arquivos sensíveis ou temporários e backups de banco de dados.

## Relatório técnico

Prefira até 30 linhas. Informe etapa atual, funcionalidades ou entregas realizadas, arquivos criados ou alterados, testes e resultados, erros ou pendências relevantes, status final, sugestão de commit em inglês, comandos completos para versionamento manual e próxima ação recomendada dentro do roadmap. Detalhe além desse limite somente a pedido da proprietária ou quando um problema crítico exigir.
