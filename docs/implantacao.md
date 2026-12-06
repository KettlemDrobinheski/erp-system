# Decisão de arquitetura — implantação Desktop e Cloud

O ERP System deverá suportar duas modalidades de implantação. Ambas compartilharão o backend NestJS, as regras de negócio, os contratos da API e as migrações PostgreSQL sempre que possível. Configuração, distribuição e operação variam conforme o destino. O isolamento por empresa e as verificações de autorização continuam no servidor.

| Modalidade | Planejamento |
| --- | --- |
| ERP Desktop — On-Premise | Aplicação instalável no Windows, com Electron como opção de interface. Backend NestJS e PostgreSQL executados localmente. As operações locais devem funcionar sem dependência obrigatória de Internet. O cliente poderá usar uma unidade isolada ou disponibilizar o serviço em rede local. Os equipamentos e a infraestrutura física ficam sob responsabilidade do cliente. |
| ERP Cloud — Multi-Tenant SaaS | Aplicação hospedada na nuvem e acessada pelo navegador. Infraestrutura compartilhada, isolamento por empresa e administração centralizada. Planos e assinaturas pertencem à operação da plataforma. |

## Controles operacionais previstos

- **Segurança no Windows.** Executar a API e o PostgreSQL com contas de serviço de menor privilégio. Restringir segredos e backups por ACL. Usar loopback por padrão. Em rede local, autorizar apenas os clientes previstos, exigir transporte seguro e aplicar regras de firewall. O banco não precisa ficar exposto aos computadores clientes.
- **Disponibilidade.** O instalador futuro deverá configurar os serviços, ordem de inicialização, monitoramento, recuperação e diagnóstico. A aplicação local depende do PostgreSQL e da infraestrutura do cliente. Na nuvem, o serviço deverá operar com monitoramento, recuperação e políticas de disponibilidade centralizadas.
- **Migrações e extensões.** Verificar versão do PostgreSQL, espaço, conectividade, histórico e disponibilidade das extensões antes da atualização. O catálogo requer `btree_gist`. Usar um papel de migração aprovado para instalar extensões e manter o papel de execução com privilégios mínimos. Homologar a mesma sequência de migrações nas duas modalidades.
- **Backup e restauração.** Antes de atualizar, gerar backup com acesso restrito, verificar a integridade e ensaiar a restauração em outro banco. Planejar retenção, cópias fora do equipamento, armazenamento protegido e recuperação documentada. No Cloud, incluir isolamento e identificação do tenant nos procedimentos operacionais.
- **Fiscal e conectividade.** Operações locais podem continuar sem Internet dentro dos limites funcionais. Serviços fiscais externos, quando implementados, dependerão dos requisitos de comunicação, certificados e contingência aplicáveis. A emissão e a reconciliação fiscal terão validação própria.
- **Distribuição e atualizações.** Planejar instalador, gerenciamento de serviços, licenciamento, atualização de componentes, janela de manutenção, compatibilidade de versões e recuperação em caso de falha. A assinatura do Cloud e o licenciamento Desktop terão fluxos operacionais próprios.

Esta decisão orienta as próximas etapas. Electron, instalador, licenciamento, sincronização e infraestrutura Cloud ficam fora da Etapa 05.

O controle de estoque usa PostgreSQL nas duas modalidades. Em Desktop, contagens, expedições e conferências podem operar na rede local; dependem da disponibilidade do serviço e do banco locais. A rotina de backup e restauração deve contemplar movimentos, saldos e operações do estoque em conjunto. Em Cloud, as consultas e operações continuam delimitadas por empresa e filiais autorizadas. [Guia de estoque](estoque.md)
