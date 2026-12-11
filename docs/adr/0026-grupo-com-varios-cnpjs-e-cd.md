# 0026. Grupo com vários CNPJs, e CD como espaço do grupo sem CNPJ

- **Status:** Revisada por [0027](0027-rede-grupo-loja-e-cnpj.md),
  [0028](0028-open-finance-conta-a-conta-e-mensalidade-por-loja.md) e
  [0030](0030-cd-e-juncao-de-grupos.md)
- **Data da decisão:** 2026-12-08
- **Fontes:** grilling com o Luis em 08/12/2026 (issue-mãe a abrir pelo `/to-spec`); ADRs
  [0007](0007-multi-tenant-por-cnpj.md), [0018](0018-conta-acima-do-grupo.md),
  [0022](0022-liberacao-gradual-por-grupo.md) e [0023](0023-conta-de-outro-cnpj-do-mesmo-dono.md);
  #552 (`src/lib/notagateway/grupo-emissor.ts`, migração `0168_grupo_entrada_moto.sql`);
  `src/lib/certificado-grupo.ts`; `docs/fiscal/ng-certificado-digital.md`; MOC 7.0, Anexo I, p. 74
  (rejeição 213)
- **Revisa:** [0007](0007-multi-tenant-por-cnpj.md) (grupo deixa de ser um CNPJ) e
  [0023](0023-conta-de-outro-cnpj-do-mesmo-dono.md) (o que conta como CNPJ do próprio grupo)

## Contexto

O ADR-0007 fez de cada grupo um CNPJ. Um cliente com vários CNPJs e uma só operação (mesmo dono,
mesmo estoque, mesma equipe de gestão) precisa hoje de um grupo por CNPJ: cada grupo com uma loja,
listas separadas (modelos, categorias, clientes) e transferência entre grupos para mover moto.
Para o cliente, é uma operação só.

Esse cliente também tem um centro de distribuição: recebe as motos compradas pelos CNPJs e
transfere para as lojas, sem vender. Hoje ele é cadastrado como grupo, com um CNPJ de
preenchimento.

Já existe o que a decisão aproveita: a NF de saída da moto sai pelo grupo que a comprou (#552,
`grupoEmissorDaVenda`, `motos.grupo_entrada_id`), e o certificado A1 de mesma raiz de CNPJ já é
aceito (`src/lib/certificado-grupo.ts`).

## Decisão

**Grupo ≠ CNPJ.** O grupo é a operação, com nome. Dentro dele há um ou mais **CNPJs do grupo**
(termo no `CONTEXT.md`), e cada loja fica em nome de um deles. O isolamento continua por grupo
(ADR-0007 e ADR-0018): o que muda é que um grupo pode ter mais de um CNPJ.

- **Cadastro.** O `admin_geral` cria o grupo com um nome e cadastra os CNPJs dentro dele. Cada loja
  aponta para um CNPJ do grupo.
- **Fiscal por CNPJ.** Certificado A1, Nota Gateway, regras fiscais, notas recebidas e inutilização
  são de cada CNPJ. A filial pode usar o A1 da matriz (mesma raiz; a SEFAZ confere a raiz, rejeição
  213 do MOC 7.0).
- **NF de saída pelo CNPJ de entrada.** A regra da #552 continua: a NF sai pelo CNPJ que comprou a
  moto, mesmo vendida em loja de outro CNPJ do grupo. A transferência entre grupos da Conta
  (`contas.transferencia_entre_grupos`) continua como está.
- **Nota de entrada só para CNPJ do grupo.** A entrada recusa o XML cujo destinatário não é um CNPJ
  do grupo. Esse CNPJ fica gravado na moto como o CNPJ de entrada. Hoje a conferência só existe no
  script de importação (`src/lib/entrada-xml-lote.ts`); a tela Entrada passa a fazer a mesma.
- **Contrato e documentos da venda** saem no nome do CNPJ da loja que vendeu, mesmo quando a NF sai
  pelo CNPJ de entrada.
- **Maquininha por CNPJ.**
- **Banco e Open Finance.** A credencial é por CNPJ. PIX, despesas do banco, saldos e cartões
  mostram juntas as contas de todos os CNPJs do grupo, com o nome do CNPJ e filtro por ele. A
  Conta de outro CNPJ (ADR-0023) continua igual; só deixa de ser "outro" o CNPJ que está no grupo.
- **Despesas e caixa** por grupo ou por CNPJ: o `admin_geral` escolhe ao criar o grupo.
- **Mensalidade: uma cobrança por grupo**, com valor combinado com o cliente (pode ser preço ×
  CNPJs). Atraso bloqueia o grupo inteiro.
- **CD (centro de distribuição).** Espaço do grupo, criado pelo `admin_geral`, **sem CNPJ**.
  Recebe entrada de motos e transfere para as lojas. Vendedor não reserva nem vende moto do CD, e
  não é lotado nele; mecânico e `aux_adm` podem ser. O `admin_rede` responde pelo grupo e não
  precisa de loja.
- **Galpão Matriz e os grupos do Cesar não mudam.** O Galpão Matriz (`src/lib/loja-galpao.ts`) tem
  a regra oposta à do CD (qualquer vendedor reserva e vende) e continua como está.
- **Atrás de Liberação gradual, por grupo** (ADR-0022). Grupo sem a liberação segue com um CNPJ, como
  hoje. Como toca o CNPJ emissor, é exceção fiscal do ADR-0022, decidida pelo Luis.
- **Junção de grupos existentes.** Juntar grupos de um cliente num só é operação de dados sem volta
  (desligar a liberação não desfaz): script em transação, com conferências antes e depois, ensaiado
  na cópia local da produção. Listas somadas sem nome repetido; onde só cabe um valor (comissão
  vigente, metas), vale o do grupo que o cliente indicar.

## Por quê

- **Grupo é a operação, CNPJ é a empresa no fisco.** O que o cliente gerencia junto (estoque,
  equipe, listas, relatórios) é o grupo. O que a SEFAZ e o banco enxergam é o CNPJ. Amarrar os dois
  obrigou um cliente a se dividir em grupos que ele não reconhece.
- **NF pelo CNPJ de entrada:** a moto é estoque do CNPJ que a comprou; sair por outro CNPJ
  pediria uma nota de transferência entre CNPJs antes da venda.
- **Contrato pelo CNPJ da loja:** é com a loja que o cliente negocia e é ela que aparece para ele.
- **Exceção fiscal na liberação:** para um grupo que hoje é um grupo por CNPJ, o CNPJ emissor de cada
  moto é o mesmo antes e depois da junção (o CNPJ de entrada já decide). A liberação controla quem
  passa para o modelo novo, não o resultado fiscal.
- **CD sem CNPJ:** o CD não compra nem vende; quem compra é um CNPJ do grupo. Dar CNPJ ao CD
  inventaria um emissor que não emite.
- **Uma mensalidade por grupo:** o grupo é a unidade que se bloqueia; bloquear um CNPJ e deixar
  outro do mesmo estoque funcionando não tem efeito prático.

## Alternativas descartadas

- **Manter grupo = CNPJ e ligar grupos por Conta:** é o que existe; listas, estoque e equipe ficam
  partidos, e mover moto pede transferência entre grupos.
- **Contrato no nome do CNPJ que emite a NF:** o cliente assinaria com uma empresa diferente da loja
  onde comprou.
- **CD como loja com CNPJ de preenchimento:** é o arranjo de hoje; põe um CNPJ falso no cadastro e
  deixa o vendedor reservar e vender moto do CD.
- **Mensalidade por CNPJ:** bloqueio parcial sem efeito, e cobrança que não segue o combinado com o
  cliente.

## Situação em 2026-12-08

Nada implementado. Falta a spec (`/to-spec`) e os tickets. Fases sugeridas, sem aprovação:
cadastro de CNPJs e preenchimento de um CNPJ por grupo existente → fiscal por CNPJ → entrada com
conferência do destinatário → CD → tela do admin (criar grupo com vários CNPJs, escolha de despesas)
→ banco e maquininha → junção do primeiro cliente. Telas novas pedem protótipo aprovado.

Pontos de código que assumem um CNPJ por grupo e mudam: as tabelas fiscais e de integração com chave
ou único em `grupo_id` (configuração da Nota Gateway, regras fiscais, certificados, notas recebidas,
inutilização, maquininhas, sincronização do banco, mensalidade) e as buscas que acham o grupo pelo
CNPJ (conciliação de cartão, credencial do mcp.ai).

## Quando revisar

- Um CD precisar vender, ou um cliente pedir CD com CNPJ próprio.
- A SEFAZ recusar o A1 da matriz para a filial por motivo do MOVA (hoje a recusa conhecida é de
  cadastro na SEFAZ, fora do MOVA).
- Um cliente precisar de isolamento entre CNPJs do mesmo grupo (aí são grupos diferentes).
