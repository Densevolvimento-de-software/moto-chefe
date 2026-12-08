# Fábrica pela API — PR 1: chave por loja e leitura da fábrica — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O MOVA guarda a chave da API da Motochefe de cada loja (cifrada) e mantém uma cópia
local dos pedidos de compra e das garantias de cada loja, lida uma vez por dia e por botão. A
primeira leitura vale como linha de base.

**Architecture:** Funções puras em `src/lib/fabrica-api/` (formato da chave, cliente HTTP com
`fetch` injetável, normalização da resposta) e uma gravação por loja que faz upsert em duas
tabelas novas (`fabrica_documentos` e `fabrica_documento_itens`), com a Conta garantida pelo
`grupo_id` da loja. Um cron diário e uma Server Action rodam a mesma gravação loja a loja, no
padrão de `src/lib/fabrica-por-loja.ts`. Este PR não mostra tela de Chegadas nem mexe em
estoque: isso é o PR 2, com plano próprio, escrito depois do merge deste.

**Tech Stack:** Next.js 16 (App Router, Server Actions), Drizzle sobre Postgres, `node:test` +
`tsx`, `src/lib/cripto.ts` (AES-256-GCM).

**Spec:** `docs/superpowers/specs/2026-12-08-pecas-fabrica-api-design.md`. Leia junto com
`AGENTS.md`, `CLAUDE.md` e `docs/agents/review.md`.

## Global Constraints

- Branch a partir da `origin/dev`; PR para `dev` citando `Refs #N` (a issue-mãe do Luis), nunca
  `Closes`. Sem linha de co-autoria de IA em commit ou PR.
- Migração escrita à mão: `src/lib/db/migrations/0224_fabrica_api.sql`. Antes, confira se 0224
  ainda está livre na `dev`, nos PRs abertos e no staging (`migrate.ts --status`). Nunca
  `db:generate`/`db:migrate`.
- Tabela nova leva `grupo_id uuid not null references grupos(id)`. Sem `GRANT` a `anon` ou
  `authenticated` e sem policy aberta (a 0187 confere).
- A chave é dado da loja no banco, cifrada com `cifrar`/`decifrar` de `src/lib/cripto.ts`. Nunca
  vai para env var, log, tela, erro ou repo. A tela mostra só a data do cadastro e os 4 últimos
  caracteres.
- Formato da chave: `mcb_live_` seguido de 40 letras e números.
- Base da API: `https://motochefebrasil.store/api/v1`. Cabeçalho `X-API-KEY`. Limite de 300
  chamadas por minuto por chave; 429 traz `Retry-After` em segundos.
- Status de chegada: `Retirado` e `Entregue`. Status de cancelado: `Cancelado` e `CANCELADA`.
  A comparação ignora maiúsculas e acentos.
- Teste novo entra na lista do `package.json`: unidade em `test`, `*.db.test.ts` em `test:db`.
- Antes de dar por pronto: `npm run type-check`, `npm test`, `npm run test:db`, `npm run build`.

## Review Focus

1. **Chave colada com espaço ou quebra de linha** (copiada do painel): ela é aparada antes de
   validar e de cifrar. Teste na Task 1.
2. **Garantia com acento estragado ou status em caixa diferente** (`EM SEPARAÇÃO`,
   `Aguardando Reposição`, `CANCELADA`): a classificação de chegada e cancelado não depende
   de caixa nem de acento. Teste na Task 3.
3. **429 da API no meio da leitura de uma loja:** espera o `Retry-After` uma vez e tenta de
   novo. Se falhar de novo, a loja fica com erro, e as outras seguem. Teste na Task 2 (cliente)
   e na Task 5 (laço).
4. **Mensagem de erro da API que ecoe a chave:** nada que contenha a chave chega ao erro
   gravado ou ao log. Teste na Task 2.
5. **Leitura repetida no mesmo dia:** não duplica documento nem item, e não refaz a linha de
   base. Teste na Task 4.

---

### Task 1: Migração, schema e chave cifrada por loja

**Files:**
- Create: `src/lib/db/migrations/0224_fabrica_api.sql`
- Modify: `src/lib/db/schema.ts` (`lojas`, ~linha 164; tabelas novas logo depois de `fabricaSyncLoja`, ~linha 155)
- Create: `src/lib/fabrica-api/chave.ts`
- Test: `src/lib/fabrica-api/chave.test.ts`

**Interfaces:**
- Produces:
  - colunas `lojas.fabrica_api_chave text null` (pacote de `cifrar`) e `lojas.fabrica_api_chave_em timestamptz null`;
  - tabela `fabrica_api_sync_loja` (`loja_id uuid pk → lojas on delete cascade`, `grupo_id not null`, `status text not null` ∈ `ok|erro`, `erro text null`, `documentos integer not null default 0`, `linha_de_base_em timestamptz null`, `executado_em timestamptz not null default now()`);
  - tabela `fabrica_documentos` (`id uuid pk`, `grupo_id not null`, `loja_id not null → lojas`, `tipo text not null check in ('compra','garantia')`, `numero integer not null`, `status text not null`, `status_pagamento text null`, `tipo_entrega text null`, `codigo_rastreio text null`, `valor_total numeric(12,2) null`, `criado_na_fabrica timestamp null` (horário de Brasília, sem fuso, como vem), `anterior_a_integracao boolean not null default false`, `detalhe_lido_em timestamptz null`, `visto_em timestamptz not null default now()`, `atualizado_em timestamptz not null default now()`; `unique (loja_id, tipo, numero)`);
  - tabela `fabrica_documento_itens` (`id uuid pk`, `documento_id uuid not null → fabrica_documentos on delete cascade`, `posicao integer not null`, `produto_id integer not null`, `produto_nome text not null`, `quantidade integer not null`, `preco_unitario numeric(12,2) null`, `status text null`, `chassi text null`, `nota_fiscal text null`, `descricao text null`; `unique (documento_id, posicao)`);
  - `src/lib/fabrica-api/chave.ts`:
    `normalizarChave(bruta: string): string` (apara);
    `chaveValida(chave: string): boolean` (`/^mcb_live_[A-Za-z0-9]{40}$/`);
    `cifrarChave(chave: string): string`;
    `lerChave(pacote: string | null): string | null`;
    `finalDaChave(chave: string): string` (4 últimos).

O comentário da migração diz por que `fabrica_api_sync_loja` não reusa `fabrica_sync_loja`.
`fabrica_sync_loja` é a leitura do site pelo robô e alimenta o card do dashboard. As duas leituras
convivem até o PR 4, que tira o robô e apaga a tabela antiga.

- [ ] **Step 1: Write the failing test** `chave.test.ts`
  - `chaveValida('mcb_live_' + 'a1'.repeat(20)) === true`;
  - `chaveValida('mcb_live_' + 'a'.repeat(39)) === false`;
  - `chaveValida('mcb_test_' + 'a'.repeat(40)) === false`;
  - `normalizarChave('  mcb_live_X…\n') === 'mcb_live_X…'`;
  - `lerChave(cifrarChave(k)) === k`, com `CERT_MASTER_KEY` de teste no `process.env`, como os testes que já usam `cripto.ts`;
  - `cifrarChave(k)` não contém `k`;
  - `lerChave(null) === null`;
  - `finalDaChave(k) === k.slice(-4)`.
- [ ] **Step 2:** `node --import tsx --test src/lib/fabrica-api/chave.test.ts` → FAIL (módulo ausente).
- [ ] **Step 3:** Escrever a migração, o schema e `chave.ts`.
- [ ] **Step 4:** O teste passa. Aplicar a 0224 no staging (`npx dotenv-cli -e .env.local -- node --import tsx scripts/migrate.ts --aplicar`) e conferir as colunas com `sql.ts --query`.
- [ ] **Step 5:** Adicionar o teste ao `test` do `package.json`. Commit `feat(fabrica-api): chave por loja e tabelas da leitura (Refs #N)`.

### Task 2: Cliente da API

**Files:**
- Create: `src/lib/fabrica-api/cliente.ts`
- Test: `src/lib/fabrica-api/cliente.test.ts`

**Interfaces:**
- Consumes: nada de outras tasks.
- Produces:
  ```ts
  export type PedidoResumoApi = { id: number; numero: number; status: string; payment_status: string | null;
    tipo_entrega: string | null; valor_total: number | null; codigo_rastreio: string | null; criado_em: string }
  export type ItemPedidoApi = { produto_id: number; produto_nome: string; quantidade: number; preco_unitario: number; status: string | null }
  export type PedidoApi = PedidoResumoApi & { itens: ItemPedidoApi[] }
  export type GarantiaResumoApi = { id: number; numero: number; status: string; tipo_entrega: string | null;
    criado_em: string; codigo_rastreio: string | null }
  export type ItemGarantiaApi = { produto_id: number; produto_nome: string; quantidade: number; nota_fiscal: string | null;
    chassi: string | null; descricao: string | null; status: string | null }
  export type GarantiaApi = GarantiaResumoApi & { itens: ItemGarantiaApi[] }
  export class ErroFabricaApi extends Error { constructor(readonly status: number, mensagem: string) }
  export type ClienteFabricaApi = {
    listarPedidos(): Promise<PedidoResumoApi[]>; detalhePedido(id: number): Promise<PedidoApi>
    listarGarantias(): Promise<GarantiaResumoApi[]>; detalheGarantia(id: number): Promise<GarantiaApi> }
  export function criarClienteFabricaApi(chave: string, opcoes?: { fetch?: typeof fetch; esperar?: (ms: number) => Promise<void> }): ClienteFabricaApi
  ```
  - `GET /pedidos` → `.pedidos`; `GET /pedidos/{id}` → `.pedido`.
  - `GET /garantias` → `.garantias`; `GET /garantias/{id}` → `.garantia`.

- [ ] **Step 1: Write the failing tests**, com `fetch` falso:
  - manda `X-API-KEY` com a chave e chama `https://motochefebrasil.store/api/v1/pedidos`;
  - `detalheGarantia(47391)` devolve `itens[0].chassi`;
  - **429 com `Retry-After: 2`**: chama `esperar(2000)` uma vez e repete; no segundo 429, lança `ErroFabricaApi` com `status === 429`;
  - **401**: lança `ErroFabricaApi` com `status === 401` e mensagem `'Chave recusada pela fábrica (401)'`;
  - **erro com a chave no corpo**: corpo `{"status":"error","message":"chave <K> inválida"}` com status 422; a `message` do erro não contém `K`;
  - **resposta não-JSON (500)**: lança `ErroFabricaApi` com a mensagem `'HTTP 500'`.
- [ ] **Step 2:** Rodar → FAIL.
- [ ] **Step 3: Implementar.**
  - Mensagem do erro: a `message` da API, com qualquer trecho de 8 ou mais caracteres da chave trocado por `***`, cortada em 200 caracteres. Sem `message`, usa `HTTP <status>`. Ver `docs/agents/review.md` (#607).
  - Nunca loga a URL com cabeçalhos.
- [ ] **Step 4:** PASS.
- [ ] **Step 5:** Adicionar ao `test`. Commit.

### Task 3: Normalização para o formato do MOVA

**Files:**
- Create: `src/lib/fabrica-api/normalizar.ts`
- Test: `src/lib/fabrica-api/normalizar.test.ts`

**Interfaces:**
- Consumes: tipos da Task 2.
- Produces:
  ```ts
  export type TipoDocumentoFabrica = 'compra' | 'garantia'
  export type DocumentoFabrica = { tipo: TipoDocumentoFabrica; numero: number; status: string; statusPagamento: string | null;
    tipoEntrega: string | null; codigoRastreio: string | null; valorTotal: number | null; criadoNaFabrica: string }
  export type ItemDocumentoFabrica = { posicao: number; produtoId: number; produtoNome: string; quantidade: number;
    precoUnitario: number | null; status: string | null; chassi: string | null; notaFiscal: string | null; descricao: string | null }
  export function statusChaveado(status: string): string          // minúsculo, sem acento, espaços simples
  export function chegou(status: string): boolean                 // 'retirado' | 'entregue'
  export function cancelado(status: string): boolean              // 'cancelado' | 'cancelada'
  export function docDePedido(p: PedidoResumoApi): DocumentoFabrica
  export function docDeGarantia(g: GarantiaResumoApi): DocumentoFabrica
  export function itensDePedido(p: PedidoApi): ItemDocumentoFabrica[]      // posicao = índice
  export function itensDeGarantia(g: GarantiaApi): ItemDocumentoFabrica[]
  ```

- [ ] **Step 1: Write the failing tests:**
  - `chegou('Entregue')`, `chegou('RETIRADO')`, `chegou(' entregue ')` → true;
  - `chegou('Aguardando coleta')` → false;
  - `cancelado('CANCELADA')` e `cancelado('Cancelado')` → true;
  - `statusChaveado('EM SEPARAÇÃO') === 'em separacao'`;
  - `statusChaveado('Aguardando  Reposição') === 'aguardando reposicao'`;
  - `itensDeGarantia` do JSON real da garantia 47391 (2 itens, chassis `LYDAE3936T1207952` e `R5XWL6328TM070242`) → `precoUnitario === null` nos dois e `posicao` 0 e 1;
  - `docDePedido` do pedido 34059 → `{ tipo: 'compra', numero: 34059, statusPagamento: 'PAGO', codigoRastreio: 'AE153175094BR', valorTotal: 280.2 }`.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar (`normalize('NFD')` e tirar as marcas de acento). **Step 4:** PASS.
- [ ] **Step 5:** Adicionar ao `test`. Commit.

### Task 4: Gravação da leitura de uma loja (com linha de base)

**Files:**
- Create: `src/lib/fabrica-api/sincronizar-loja.ts`
- Test: `src/lib/fabrica-api/sincronizar-loja.db.test.ts`

**Interfaces:**
- Consumes: `ClienteFabricaApi` (Task 2); normalizadores (Task 3); tabelas (Task 1).
- Produces:
  ```ts
  export type ResultadoSyncLoja = { status: 'ok' | 'erro'; documentos: number; detalhesLidos: number; linhaDeBase: boolean; erro?: string }
  export async function sincronizarLojaFabricaApi(
    exec: Pick<typeof db, 'select' | 'insert' | 'update' | 'execute' | 'transaction'>,
    lojaId: string, cliente: ClienteFabricaApi): Promise<ResultadoSyncLoja>
  ```

**Regras:**
- O `grupo_id` de toda linha sai de `lojas.grupo_id` da `lojaId`, lido no servidor.
- **Linha de base.** Se a loja não tem `fabrica_api_sync_loja.linha_de_base_em`, esta é a linha de
  base:
  - documento que já `chegou` ou está `cancelado` é gravado com `anterior_a_integracao = true`,
    sem ler o detalhe;
  - os demais são gravados normalmente;
  - ao final, preenche `linha_de_base_em = now()`.
- **Detalhe.** O detalhe (itens) é lido quando o documento:
  - não é anterior à integração; e
  - é novo, ou mudou de `status`, ou ainda não tem `detalhe_lido_em`.

  Os itens do documento são substituídos pelo detalhe novo (delete + insert dentro da
  transação do documento).
- **Upsert** por `(loja_id, tipo, numero)`, com `setWhere` na `loja_id`. Atualiza `status`,
  `status_pagamento`, `codigo_rastreio`, `valor_total`, `atualizado_em`. Nunca reescreve
  `visto_em` nem `anterior_a_integracao`.
- **Erro** de qualquer chamada: grava `fabrica_api_sync_loja` com `status='erro'` e a mensagem do
  `ErroFabricaApi`, e devolve `status:'erro'`. Não lança, e o que já foi gravado fica.

- [ ] **Step 1: Write the failing db tests.**
  - Usar Postgres descartável e `emTransacaoDesfeita`, no molde de `src/lib/estoque-pecas-loja.db.test.ts`.
  - Semear Conta A (lojas X e Y) e Conta B (loja Z). O `ClienteFabricaApi` é falso, montado com
    os JSON reais de Itajubá (pedidos 34059 `Entregue`, 36798 `Aguardando Pagamento`; garantias
    47391 `Entregue`, 50315 `EM SEPARAÇÃO`).
  - `linha de base marca o que já chegou e não lê o detalhe`: 34059 e 47391 ficam com
    `anterior_a_integracao = true` e 0 itens; 36798 e 50315 ficam com
    `anterior_a_integracao = false` e com os itens; `linhaDeBase === true`.
  - `segunda leitura não refaz a linha de base nem duplica`: rodar duas vezes dá a mesma
    contagem de documentos e itens; a segunda tem `linhaDeBase === false`.
  - `documento que chega depois da linha de base entra com itens`: o 36798 passa a `Retirado`
    na 2ª leitura → `anterior_a_integracao = false`, `status = 'Retirado'`, itens relidos.
  - `isolamento`: a leitura da loja X não cria nem altera linha da loja Y nem da Z. O mesmo
    número 34059 pode existir na Z (Conta B) sem conflito.
  - `erro no meio não lança`: o cliente lança `ErroFabricaApi(429)` em `detalheGarantia`; o
    resultado é `status:'erro'`, os pedidos gravados ficam, e `fabrica_api_sync_loja.erro` não
    contém a chave.
  - Contagens sempre filtradas pelas lojas semeadas, nunca a tabela inteira (`docs/agents/review.md`).
- [ ] **Step 2:** `npm run test:db` só deste arquivo → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** PASS.
- [ ] **Step 5:** Adicionar ao `test:db`. Commit.

### Task 5: Cron diário, botão "Atualizar" e cadastro da chave na loja

**Files:**
- Create: `src/lib/fabrica-api/por-loja.ts`
- Create: `src/app/api/cron/fabrica-api/route.ts`
- Modify: `vercel.json` (cron `/api/cron/fabrica-api`, `"0 11 * * *"`, 08:00 em Brasília)
- Create: `src/app/(dashboard)/pecas-fabrica/atualizar-fabrica-api-action.ts`
- Modify: `src/app/(dashboard)/admin/lojas/actions.ts:38-55` (`editarLojaAction`)
- Modify: `src/app/(dashboard)/admin/lojas/components/editar-loja-dialog.tsx` (campo da chave)
- Modify: `src/app/(dashboard)/admin/lojas/page.tsx` (passar `fabricaApiChaveEm` e `fabricaApiFinal`, nunca a chave)
- Test: `src/lib/fabrica-api/por-loja.db.test.ts`, `src/app/(dashboard)/admin/lojas/actions.db.test.ts` (criar, se não existir)

**Interfaces:**
- Consumes: `sincronizarLojaFabricaApi` (Task 4); `criarClienteFabricaApi` (Task 2); `lerChave`, `chaveValida`, `normalizarChave`, `cifrarChave`, `finalDaChave` (Task 1).
- Produces:
  ```ts
  export type ResultadoFabricaApiLoja = { lojaId: string; loja: string; status: 'ok' | 'erro' | 'sem_chave'; erro?: string; documentos: number }
  export async function sincronizarLojasFabricaApi(lojaIds: string[], criarCliente?: typeof criarClienteFabricaApi): Promise<ResultadoFabricaApiLoja[]>
  export async function atualizarFabricaApiAction(): Promise<ResultadoFabricaApiLoja[]>
  ```

**Regras:**
- **Laço.** Sequencial, uma loja por vez; erro de uma loja não interrompe as outras (mesmo padrão
  de `paraCadaLojaNaFabrica`).
- **Cron.** Passa todas as lojas ativas com `fabrica_api_chave` não nula, de todos os grupos (cada
  loja só grava nas próprias linhas). Protegido por `cronAutorizado`, com `maxDuration = 300`.
- **Action.**
  - Primeira linha: `getUsuarioLogado()`.
  - Papéis: `admin_geral`, `admin_socio` e `aux_adm` (os mesmos do `pecas-fabrica/actions.ts`).
  - Escopo: admin e sócio, as lojas ativas do grupo ativo; `aux_adm`, só a própria loja
    (mesma regra de `src/lib/fabrica-contas.ts`). Nunca aceita `lojaId` vindo da tela.
- **`editarLojaAction`.** Lê `fabricaApiChave` do `FormData`.
  - Vazio: não mexe na chave.
  - Preenchido: `normalizarChave`. Se não passar em `chaveValida`, lança
    `'Chave da API inválida: começa com mcb_live_ e tem 40 letras e números depois'`. Se passar,
    grava `fabricaApiChave: cifrarChave(...)` e `fabricaApiChaveEm: new Date()`, campo a campo,
    sem spread.
  - Checkbox "remover chave": grava os dois campos como `null`.
  - A linha de base não é refeita ao trocar a chave.
- **Diálogo.**
  - Campo "Chave da API da fábrica" do tipo `password`, vazio sempre.
  - Abaixo, quando houver chave: "Cadastrada em DD/MM/AAAA · final abcd" (data por `diaBrt`).
  - Só cores do `globals.css`.

- [ ] **Step 1: Write the failing db tests.**
  - `sincronizarLojasFabricaApi`:
    - loja sem chave → `sem_chave`;
    - loja cujo cliente lança 401 → `erro` com `'Chave recusada pela fábrica (401)'`, e a loja seguinte segue `ok`.
  - `editarLojaAction`:
    - chave válida com espaços → gravada cifrada (o valor no banco ≠ chave e `lerChave(valor)` === chave), `fabrica_api_chave_em` preenchida;
    - chave inválida → lança e não grava;
    - campo vazio → mantém a chave anterior;
    - usuário que não é `admin_geral` → recusa (regra que já vale para a action).
  - Teste de rota: `GET /api/cron/fabrica-api` sem o segredo → 401.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** PASS.
- [ ] **Step 5: Teste no navegador** (staging ou cópia local da produção, nunca a produção):
  - cadastrar uma chave de teste na loja;
  - conferir a linha "Cadastrada em … · final …";
  - rodar o botão/action;
  - conferir em `sql.ts --query` as linhas de `fabrica_documentos` da loja.

  A chave real só o Cesar ou o Luis colam, na tela. Ela nunca vai para o chat nem para arquivo
  do repo.
- [ ] **Step 6:** `npm run type-check && npm test && npm run test:db && npm run build`. Commit. Abrir o PR para `dev` com `Refs #N`.

## Depois deste PR

O botão "Atualizar" que chama `atualizarFabricaApiAction` aparece na tela Chegadas, no PR 2.
Neste PR a action fica pronta e testada, sem botão.

O plano do PR 2 (tela Chegadas + conferência de compra no estoque de peças) é escrito depois do
merge deste, em cima das tabelas e dos nomes que ele deixar. A tela precisa de protótipo
aprovado pelo Luis antes do código.
