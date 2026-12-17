# ERP System — Roadmap oficial

Kettlem, proprietária do projeto, definiu estas 12 etapas. Qualquer mudança de escopo, nome ou ordem exige sua autorização explícita. A prioridade é concluir um ERP funcional, seguro e profissional em curto prazo.

- **Etapa 01 — Fundação do back-end e preparação do ambiente.** ✅ Concluída.
- **Etapa 02 — PostgreSQL, Docker Compose e Prisma.** ✅ Concluída.
- **Etapa 03 — Autenticação e segurança.** ✅ Concluída.
- **Etapa 04 — Empresas, funcionários e permissões.** ✅ Concluída.
- **Etapa 05 — Produtos, categorias e fornecedores.** ✅ Concluída.
- **Etapa 06 — Controle de estoque.** ✅ Concluída.
- **Etapa 07 — Cadastro de clientes.** ✅ Concluída.
- **Etapa 08 — Vendas e sistema de caixa (PDV).** ✅ Concluída.
- **Etapa 09 — Gestão financeira.** 🟡 Implementada, com pendências de validação e atualização do banco.
- **Etapa 10 — Relatórios e indicadores.** Pendente.
- **Etapa 11 — Front-end administrativo e interface do PDV.** Pendente.
- **Etapa 12 — Testes finais, segurança e publicação.** Pendente.

## Etapa atual — 09 — Gestão financeira

O diagnóstico ERP-DB-REC-001 em 16/12/2026 confirmou que o `erp_dev` correspondia às nove primeiras migrações. A simulação das migrações 10 a 16 em uma cópia restaurada preservou os registros e coincidiu com uma instalação limpa de 16 migrações. Havia somente permissões e histórico de migrações na origem, sem movimentação operacional para validar saldos.

Para concluir a etapa, faltam as seguintes ações.

- **Atualizar o banco após autorização.** Reconfirmar o histórico e os dados, criar um novo backup e testar a restauração. Repetir o procedimento homologado com uma cópia temporária das primeiras 16 migrações originais. Usar `prisma migrate deploy` com configuração apontada para esse conjunto, sem editar o histórico. Executar o deploy com as 17 migrações incluiria Compras.
- **Validar a atualização.** Conferir os 16 registros concluídos, os checksums, a preservação dos dados e a equivalência com a referência limpa de 16 migrações. Confirmar que somente `20261216000000_purchases` permanece pendente. Executar a regressão financeira e de integração com PDV e estoque em bancos descartáveis com dados de teste.
- **Concluir a validação de desempenho.** O [relatório 09.9](docs/financeiro-escalabilidade-09-9.md) registra metas pendentes de 5 vendas/s com um caixa e P95 de até 3.000 ms com 20 caixas. Repetir o protocolo com ordem alternada, monitorar o armazenamento e validar o perfil misto de cinco minutos com integração contábil ativa. Apresentar os resultados e eventuais desvios ao Tech Lead antes de concluir a etapa.

## Compras

O trabalho existente e a migração de Compras ficam preservados. A expansão e a aplicação da migração estão suspensas. Compras está fora das 12 etapas oficiais. A Etapa 10 continua reservada a relatórios e indicadores.

Consulte as [regras de desenvolvimento](AGENTS.md) antes de iniciar uma tarefa.
