# Importação de produtos por CSV e XLSX

Baixe o cabeçalho com `GET /api/v1/companies/{companyId}/product-imports/template`. Use CSV UTF-8 com vírgula ou XLSX com uma planilha. A linha de cabeçalho deve ter as colunas na ordem do modelo.

```csv
internalCode,sku,name,description,posDescription,categoryCode,subcategoryCode,brand,baseUnitCode,kind,sellingMode,gtin,cost,price
0001,ARR-5,Arroz tipo 1,,ARROZ,MERCEARIA,,,UN,STANDARD,UNIT,036000291452,10.0100,19.9000
```

Código interno, SKU, nome, nome de PDV, código de categoria, código de unidade, tipo e forma de venda são obrigatórios. A categoria, subcategoria, marca e unidade precisam existir e estar ativas na empresa. A coluna de marca usa o nome já cadastrado. A subcategoria deve pertencer à categoria informada. Colunas monetárias opcionais usam ponto decimal e até quatro casas. Somente o proprietário pode importar custo e preço padrão, e exceções de venda abaixo do custo devem ser feitas depois pela rota de preços, com autorização e justificativa.

No Excel, formate código interno, SKU, códigos de referência e GTIN como texto antes de colar valores. Um GTIN em célula numérica pode ter perdido zeros. A prévia rejeita a linha e permite corrigi-la. Fórmulas XLSX, macros, objetos ativos, vínculos externos e DTD são recusados. O leitor interpreta CSV como texto e a exportação protege campos que seriam interpretados como fórmulas por editores de planilha.

## Fluxo

1. Envie o arquivo no campo multipart `file` para `POST /product-imports/preview`. Com `products.import`, a prévia valida formato, referências, duplicidades e regras cadastrais. A resposta traz contagens, código, SKU e nome das linhas válidas e erros por linha, com omissão dos valores monetários. Um lote integralmente válido recebe um `importId` por 15 minutos. O arquivo original não é guardado.
2. Envie `POST /product-imports/{importId}/confirm`. A confirmação exige `products.import`, `products.create` e o mesmo usuário e empresa da prévia. O servidor revalida permissões, referências e dados sob o bloqueio da empresa. Se algo mudou, o lote inteiro é recusado. A resposta final contém modo `create`, registros importados e indicação de confirmação anterior.

O fluxo **cria produtos**. Duplicidades retornam erros e nenhum produto é sobrescrito. Confirmações concorrentes convergem para o mesmo resultado e uma única escrita. Depois da conclusão, a prévia deixa de armazenar o conteúdo cadastral. Pré-visualizações expiradas são limpas quando o próximo lote válido é preparado pela mesma empresa.

## Limites e verificação

Cada upload aceita 256 KiB e até 100 linhas de dados. Arquivos XLSX têm limite de 70 entradas ZIP, 4 MiB descompactados e profundidade XML limitada. O importador aceita uma planilha com células literais e strings compartilhadas. A exportação baixa uma página do cadastro e omite dados fiscais e valores comerciais.

Execute a suíte padrão com `corepack yarn test`. Para integração, informe `AUTH_TEST_DATABASE_URL`, `PRODUCT_TEST_DATABASE_URL` e `SUPPLIER_TEST_DATABASE_URL` apontando para **bancos descartáveis distintos**, vazios de empresas e com as migrações aplicadas. O script `apps/backend/test/verify-products-upgrade.ps1` cria um PostgreSQL 17.12 descartável, semeia dados sintéticos e verifica a preservação em cada migração da Etapa 05.
