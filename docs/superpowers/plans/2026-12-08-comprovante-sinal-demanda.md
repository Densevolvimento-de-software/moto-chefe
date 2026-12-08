# Comprovante do sinal na demanda — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Todo sinal novo de demanda exige de 1 a 5 comprovantes; a referência sai quando a demanda é encerrada e um cron apaga os arquivos órfãos.

**Architecture:** Coluna `demandas.comprovantes_sinal text[]` + `demandas.reserva_id`. Arquivos no bucket privado `comprovantes`, em `demandas/<grupoId>/…`. Regras puras em `src/lib/comprovante-sinal.ts`; as actions de demanda sobem e gravam; os fluxos de venda/reserva zeram a coluna na própria transação; cron diário apaga órfãos.

**Tech Stack:** Next 16 Server Actions, Drizzle/Postgres, Supabase Storage, node:test (+ `test:db`).

**Spec:** `docs/superpowers/specs/2026-12-08-comprovante-sinal-demanda-design.md`

## Global Constraints

- Formatos JPG, PNG, WebP, PDF; até 10MB cada; **1 a 5** arquivos por sinal — reusar `recusaDoComprovante` (`src/lib/comprovante-caixa.ts`).
- Caminho só do servidor: `demandas/<grupoId da loja da demanda>/<Date.now()>-<uuid>.<ext>`.
- Link assinado de 600 s. Outra Conta e id inexistente recebem a mesma frase: `Demanda não encontrada`.
- Gravação campo a campo (nada de spread de objeto do navegador). Sem cor hardcoded. Sem co-autoria de IA em commit/PR.
- Nunca `db:generate`/`db:migrate`; SQL à mão. Migração `0228_demandas_comprovante_sinal.sql` — confirmar que 0228 está livre na `dev`, nos PRs abertos e no staging (`migrate.ts --status`) antes do commit.
- Teste novo entra na lista `test` (ou `test:db`) do `package.json`. No Windows rodar a lista via `spawnSync(process.execPath, args)`.

## Review Focus

- Sinal marcado de novo após desmarcar: a lista nova substitui a antiga (os arquivos antigos viram órfãos e o cron os apaga) — teste na Task 3.
- Upload ok e insert/update falha: arquivos subidos são removidos na hora — teste na Task 3.
- Cron não apaga arquivo de upload em andamento (com menos de 1 h) nem de demanda aberta ou atendida por reserva ativa — teste na Task 5.
- Pedido forjado: 0 arquivos, 6 arquivos, tipo `text/html` → recusa sem subir nada — teste na Task 3.
- Venda direta sem demanda vinculada não mexe em demanda de outra loja/Conta — teste na Task 4.

---

### Task 1: Migração e schema

**Files:**
- Create: `src/lib/db/migrations/0228_demandas_comprovante_sinal.sql`
- Modify: `src/lib/db/schema.ts` (tabela `demandas`, ~1273)

**Interfaces:**
- Produces: `demandas.comprovantesSinal: text('comprovantes_sinal').array()` (nulo) e `demandas.reservaId: uuid('reserva_id').references(() => reservas.id)` (nulo).

- [ ] SQL: `alter table demandas add column comprovantes_sinal text[], add column reserva_id uuid references reservas(id);` + índice parcial `create index demandas_reserva_id_idx on demandas(reserva_id) where reserva_id is not null;` + comentário com o porquê (spec). Sem GRANT.
- [ ] Atualizar `schema.ts`; `npm run type-check` passa.
- [ ] Commit `feat(demandas): colunas de comprovante do sinal e reserva da demanda`.

### Task 2: Regras puras do comprovante do sinal

**Files:**
- Create: `src/lib/comprovante-sinal.ts`, `src/lib/comprovante-sinal.test.ts` (entra no `test`)

**Interfaces:**
- Consumes: `recusaDoComprovante` de `src/lib/comprovante-caixa.ts`; exportar de lá também a função de extensão (`extensaoDoComprovante(tipo): string`) em vez de copiar o mapa.
- Produces:
  - `MAX_COMPROVANTES_SINAL = 5`
  - `recusaDosComprovantesSinal(arquivos: { type: string; size: number }[]): string | null`
  - `caminhoDoComprovanteSinal(grupoId: string, tipo: string, sufixo: string): string`
  - `PASTA_COMPROVANTES_SINAL = 'demandas/'`
  - `arquivosDoFormData(fd: FormData | undefined): File[]` (lê `getAll('file')`, só `File`)

- [ ] Testes: `[]` → `'Anexe o comprovante do pagamento do sinal'`; 6 arquivos → `'Máximo de 5 comprovantes'`; um `text/html` → mensagem de `recusaDoComprovante`; 2 válidos → `null`; caminho `('g1','application/pdf','123-x')` → `'demandas/g1/123-x.pdf'`.
- [ ] Rodar, ver vermelho; implementar; ver verde. Commit.

### Task 3: Actions de demanda (marcar, criar, baixa, link)

**Files:**
- Modify: `src/app/(dashboard)/demandas/actions.ts`
- Create: `src/app/(dashboard)/demandas/actions.db.test.ts` (entra no `test:db`; padrão de mocks de `src/lib/caixa-isolamento.db.test.ts`)

**Interfaces:**
- Consumes: Task 2; `getGrupoIdDaLoja` (`src/lib/grupo.ts`); `clienteSupabaseAdmin().storage.from('comprovantes')`.
- Produces:
  - `criarDemandaAction(dados: NovaDemanda, comprovantes?: FormData)`
  - `marcarSinalDemandaAction(demandaId: string, sinal: DadosSinal, comprovantes?: FormData)`
  - `linkComprovanteSinalAction(demandaId: string, indice: number): Promise<string>`
  - helper interno `subirComprovantesSinal(lojaId, arquivos): Promise<string[]>` (sobe todos; se um falhar remove os já subidos e lança `Erro no upload`).
  - `desmarcarSinalDemandaAction` passa a zerar `comprovantesSinal`.
  - `darBaixaAction` inalterada (a linha some; o cron cuida do arquivo).

- [ ] Testes de banco (vermelho antes):
  - marcar sinal sem arquivo → `Anexe o comprovante do pagamento do sinal`, nada subido, demanda continua sem sinal;
  - marcar com 2 PDFs → coluna com 2 caminhos `demandas/<grupoId de A>/…`;
  - Conta B marcando sinal em demanda de A → `Demanda não encontrada`, nada subido;
  - falha forçada no update depois do upload (`src/test/falhar-insert.ts` ou demanda apagada no meio) → caminhos subidos aparecem em `apagados`;
  - `linkComprovanteSinalAction` de B em demanda de A e com id aleatório → mesma frase `Demanda não encontrada`; de A com índice 1 → link do 2º caminho; índice fora → `Comprovante não encontrado`;
  - desmarcar e marcar de novo → coluna só com os caminhos novos.
- [ ] Implementar: validar permissão, loja, cliente, pagamentos e arquivos **antes** de subir; subir; gravar `comprovantesSinal`; em erro remover subidos. Ordem do criar: conferir tudo → subir → insert.
- [ ] `npm run test:db` no CI (não há Postgres local); localmente `type-check`. Commit.

### Task 4: Encerramento nos fluxos de venda e reserva

**Files:**
- Modify: `src/app/(dashboard)/vendas/actions.ts` (`criarVendaTx` ~435 e reserva convertida ~427; `registrarReserva` ~1179; `cancelarReserva` ~1255), `src/lib/efetivar-pedido.ts` (~107)
- Create: `src/lib/encerrar-comprovante-sinal.ts`; teste de banco `src/lib/encerrar-comprovante-sinal.db.test.ts` (entra no `test:db`)

**Interfaces:**
- Produces:
  - `soltarComprovantesDaDemandaTx(tx, demandaId: string, lojaId: string): Promise<void>` — `comprovantes_sinal = null` com `loja_id` no `where`.
  - `soltarComprovantesDaReservaTx(tx, reservaId: string): Promise<void>` — `comprovantes_sinal = null where reserva_id = $1`.

- [ ] Testes de banco: venda direta com `demandaVinculadaId` zera a coluna; reserva vincula grava `reserva_id` e **mantém** a coluna; reserva convertida (por `criarVendaTx` e por `efetivarPedidoTx`) zera; reserva cancelada zera; demanda de outra loja com o mesmo id forjado não muda.
- [ ] Implementar: em `registrarReserva` o `update` passa a gravar `reservaId: reservaId` (o id da reserva recém-criada); nos três pontos que fecham reserva/venda chamar o helper dentro da transação.
- [ ] Commit.

### Task 5: Cron de limpeza

**Files:**
- Create: `src/lib/comprovante-sinal-limpeza.ts` (+ `.test.ts` no `test`), `src/app/api/cron/comprovantes-sinal/route.ts`
- Modify: `vercel.json` (`"path": "/api/cron/comprovantes-sinal", "schedule": "30 8 * * *"`)

**Interfaces:**
- Produces: `apagarComprovantesSinalOrfaos(armazem: ArmazemArquivos, referenciados: (caminhos: string[]) => Promise<Set<string>>, agora: Date): Promise<{ apagados: number; falhas: number }>` — percorre `demandas/<grupo>/` com paginação (reusar o tipo/loop de `src/lib/notas-contador-limpeza.ts` se servir; senão extrair), apaga só arquivo com `created_at` > 1 h e ausente das referências.
- Route: `cronAutorizado(req)`; `referenciados` consulta `select unnest(comprovantes_sinal) from demandas where comprovantes_sinal && $1`; 500 se `falhas > 0`.

- [ ] Testes unitários com armazém falso: órfão antigo apagado; órfão de 10 min fica; referenciado fica; erro ao listar conta como falha.
- [ ] Implementar; commit.

### Task 6: Telas

**Files:**
- Create: `src/app/(dashboard)/demandas/components/comprovantes-sinal-campo.tsx` (input múltiplo `accept="image/jpeg,image/png,image/webp,application/pdf"`, lista com remover, valida com `recusaDosComprovantesSinal`; visual do Novo lançamento de caixa) + `.test.tsx` (com `montarDom`)
- Modify: `marcar-sinal-button.tsx`, `nova-demanda-form.tsx`, `demandas-table.tsx`, `src/lib/queries/demandas.ts` (ler `comprovantesSinal`, devolver só a contagem `qtdComprovantes`, nunca os caminhos)

- [ ] Teste de tela: botão confirmar desabilitado sem arquivo; com 2 arquivos chama a action com `FormData` contendo 2 `file` — nos dois formulários.
- [ ] Na tabela, ao lado de "Recibo": "Comprovante" (1) ou "Comprovantes (n)"; clique chama `linkComprovanteSinalAction` e abre em nova aba (`window.open` logo após a resposta).
- [ ] Commit.

### Task 7: Verificação final

- [ ] `npm run type-check`, `npm test` (via spawnSync), `npm run build`.
- [ ] Teste no navegador contra o **staging** com vendedor: criar demanda com sinal + 2 arquivos, marcar sinal em demanda existente, abrir comprovante, dar baixa.
- [ ] Abrir PR para `dev` com `Refs #<issue>` (issue aberta pelo navegador, responsável `LuisCarlos-SE`); aviso no PR: migração 0228 a aplicar no staging/produção e criar cron na Vercel.
