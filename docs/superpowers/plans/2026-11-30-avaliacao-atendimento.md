# Avaliação de atendimento por venda — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Link público por venda, gerado pelo Aux. Adm/sócios, em que o cliente dá 10 notas de 1 a 5 ao atendimento; a nota vai para o vendedor, com relatório para a gestão e card anônimo para o vendedor — só em grupos com a avaliação ligada.

**Architecture:** Tabela `avaliacoes_atendimento` (uma linha por venda, criada ao gerar o link) + flag `grupos.avaliacao_atendimento_ativa`. Regras puras em `src/lib/avaliacao-atendimento/`, gravações e leituras com Conta no `where`, Server Actions finas por cima. Página pública `/avaliacao/[codigo]` fora do matcher do middleware.

**Tech Stack:** Next.js 16 (App Router, Server Actions), React 19, Drizzle/Postgres, `@base-ui/react`, Tailwind 4, `node:test`.

**Spec:** `docs/superpowers/specs/2026-11-30-avaliacao-atendimento-design.md`

## Global Constraints

- Ler `AGENTS.md`, `CLAUDE.md` e `docs/agents/review.md` antes da 1ª tarefa; ler o guia do Next em `node_modules/next/dist/docs/` para página e Server Action.
- Isolamento entre Contas: Conta no `where` de toda leitura/gravação; id de outra Conta e inexistente recebem a mesma frase.
- Gravação monta o objeto campo a campo; nada de spread de dado do navegador. Grupo, loja, autor e datas saem do servidor.
- Nada de `GRANT`/policy para `anon`/`authenticated` (regra da 0187).
- Sem cor hardcoded: só variáveis do `globals.css`.
- Nunca `npm run db:generate`/`db:migrate`; SQL à mão em `src/lib/db/migrations/NNNN_*.sql` — conferir o próximo número livre na `dev`, nos PRs abertos e no staging (hoje a última é `0212`).
- Commits e PR **sem co-autoria de IA** (nenhum trailer `Co-Authored-By`/`Generated with`). PR para `dev`, `Refs #N`, nunca `Closes`.
- Teste novo entra na lista do `package.json` (`test` para puro/tela, `test:db` para `*.db.test.ts`).
- Datas: "hoje" por `hojeBrt()`; mês em Brasília reusando o helper de período existente (`git grep -n "Sao_Paulo\|mesAnterior\|proximoMes" src/lib`), sem reescrever.
- Textos fixos da spec, literais: as 10 perguntas da tabela "O questionário"; "Link inválido ou expirado"; "Obrigado! Já recebemos sua avaliação."; "Ainda poucas avaliações neste mês (N)".
- Comentário: até 1.000 caracteres. Mínimo de 3 avaliações no mês para o card do vendedor.

## Review Focus

1. **Vendedor chamando action direto (DevTools) na própria venda** — gerar e ler a avaliação devem recusar com a mesma frase de "venda não encontrada". Teste na Task 3 e na Task 5.
2. **Cliente clicando "Enviar" duas vezes / duas abas ao mesmo tempo** — grava uma vez, a segunda vê "Obrigado! Já recebemos…". Teste de corrida na Task 4.
3. **Venda cancelada depois do link enviado** — o link abre "Link inválido ou expirado", e a nota sai das médias. Teste na Task 6.
4. **Grupo desligado depois de gerar o link** — o link já enviado continua respondível; gerar link novo recusa. Teste na Task 4 e na Task 3.
5. **Venda das 22h do último dia do mês (Brasília)** — conta no mês da venda em Brasília, não no seguinte em UTC. Teste na Task 7.

---

### Task 0: Pré-requisitos de processo (humanos, antes do código)

- [ ] Abrir a issue (Issue Type "Feature", responsável `LuisCarlos-SE`, Project "MOVA — Desenvolvimento" com Módulo e Prioridade) citando a spec; registrar as decisões da conversa como comentário. `gh` não está instalado nesta máquina: pelo navegador.
- [ ] Protótipo das 4 telas (página do cliente, aba "Avaliação", relatório, card) aprovado pelo Luis no desktop e no celular. As Tasks 4b, 5, 7b e 8b só começam com o protótipo aprovado; as tarefas de dados (1, 2, 3, 4a, 6, 7a, 8a) podem andar antes.

### Task 1: Migração, schema, tipos de log e gerador de token

**Files:**
- Create: `src/lib/db/migrations/0213_avaliacoes_atendimento.sql` (número a confirmar)
- Modify: `src/lib/db/schema.ts` (tabela nova + coluna em `grupos`, perto de `auxAdmPodeForcarConciliacao`)
- Modify: `src/lib/log-acoes.ts` (`TIPOS_LOG`)
- Create: `src/lib/token-publico.ts`, `src/lib/token-publico.test.ts`
- Modify: `src/app/(dashboard)/vendas/assinatura-actions.ts:298,398`, `src/app/(dashboard)/admin/adesoes/actions.ts:174` (trocar a cópia inline)

**Interfaces:**
- Produces: `avaliacoesAtendimento` (Drizzle) com `id, grupoId, lojaId, vendaId, codigo, geradoPor, geradoEm, respondidaEm, nota1…nota10, comentario`; `grupos.avaliacaoAtendimentoAtiva: boolean`; tipos de log `'avaliacao_link_gerado' | 'avaliacao_atendimento_ligada'`; `gerarTokenPublico(bytes?: number): string` (padrão 32 bytes, base64url) e `gerarCodigoAvaliacao(): string` (16 bytes → 22 caracteres base64url); `codigoAvaliacaoValido(c: string): boolean` (`/^[A-Za-z0-9_-]{22}$/`).

- [ ] **Teste que falha** em `token-publico.test.ts`: `gerarCodigoAvaliacao()` tem 22 caracteres e passa em `codigoAvaliacaoValido`; 1.000 chamadas não repetem; `gerarTokenPublico()` tem 43 caracteres; `codigoAvaliacaoValido('abc')`, com espaço ou com `/` → `false`.
- [ ] Rodar `node --import tsx --test src/lib/token-publico.test.ts` → FAIL (módulo ausente; criar o arquivo vazio primeiro para o vermelho ser de asserção).
- [ ] Implementar com `randomBytes`. Trocar as 3 cópias inline por `gerarTokenPublico()` (as de `api/bling` e `api/kommo` são `state` OAuth, também trocar).
- [ ] Migração: tabela com FKs (`grupo_id` → grupos, `loja_id` → lojas, `venda_id unique` → vendas **sem** cascade, `gerado_por` → usuarios), `codigo text not null unique`, `check (nota_N between 1 and 5)` para N=1..10, check "respondida ⇒ todas as notas não nulas", `check (char_length(comentario) <= 1000)`; índice em `(grupo_id, respondida_em)`; `alter table grupos add column avaliacao_atendimento_ativa boolean not null default false`; recriar `log_acoes_tipo_check` com a lista inteira da 0212 + os 2 tipos novos. Comentário no topo: por que tabela nova (spec, seção "Dados"), Refs da issue.
- [ ] Rodar a 0187 mentalmente: nenhum `grant`. `npm run type-check` → passa.
- [ ] Adicionar o teste ao script `test`. Commit: `feat(db): tabela de avaliação de atendimento e gerador de token público`.

### Task 2: Regras puras (perguntas, validação, médias)

**Files:**
- Create: `src/lib/avaliacao-atendimento/regras.ts`, `src/lib/avaliacao-atendimento/regras.test.ts`

**Interfaces:**
- Produces:
  - `PERGUNTAS_AVALIACAO: readonly string[]` (as 10 frases literais da spec, na ordem)
  - `type NotasAvaliacao = [number, number, number, number, number, number, number, number, number, number]`
  - `validarResposta(entrada: unknown): { ok: true; notas: NotasAvaliacao; comentario: string | null } | { ok: false; erro: string }`
  - `mediaDasNotas(notas: readonly number[]): number` (média simples, sem arredondar)
  - `primeiroNome(nome: string): string`
  - `MINIMO_PARA_VENDEDOR = 3`

- [ ] **Testes que falham:** `PERGUNTAS_AVALIACAO.length === 10` e `[4]` igual a "Na entrega técnica, explicou como funciona a moto e os cuidados que ela precisa"; `validarResposta({ notas: [5,5,5,5,5,5,5,5,5,5] })` ok com `comentario: null`; 9 notas, nota 0, nota 6, nota 4.5, nota `'5'` → `ok: false`; comentário só com espaços → `null`; 1.001 caracteres → `ok: false`; campo extra (`grupoId`) é ignorado e não aparece no resultado; `mediaDasNotas([5,4,…])`; `primeiroNome('  João  da Silva')` → `'João'`.
- [ ] Rodar → FAIL. Implementar. Rodar → PASS. Entrar no script `test`. Commit.

### Task 3: Gerar o link (lib + action)

**Files:**
- Create: `src/lib/avaliacao-atendimento/link.ts`, `src/lib/avaliacao-atendimento/link.db.test.ts`
- Create: `src/app/(dashboard)/vendas/avaliacao-actions.ts`

**Interfaces:**
- Consumes: `podeEditarVendaDaLoja` (`src/lib/acesso-registro.ts` — mesmo conjunto admin_geral/admin_socio/aux_adm, aux_adm preso à própria loja; a persona do admin_rede chega como admin_socio), `vendasDoEscopo` (`src/lib/venda-do-usuario.ts`), `gerarCodigoAvaliacao` (Task 1), `registrarAcao`/`registrarSemFalhar` (`src/lib/log-acoes.ts`).
- Produces:
  - `type EstadoAvaliacao = { estado: 'sem_link' } | { estado: 'pendente'; link: string; geradoPor: string; geradoEm: string } | { estado: 'respondida'; respondidaEm: string; media: number; notas: NotasAvaliacao; comentario: string | null }`
  - `avaliacaoDaVendaParaGestor(usuario, vendaId: string, exec?): Promise<EstadoAvaliacao | null>` — `null` = não pode (venda de outra Conta, inexistente, sem papel, **usuário é o vendedor da venda**, grupo da loja desligado).
  - `gerarLinkAvaliacao(usuario, vendaId: string, origem: Origem, exec?): Promise<{ ok: true; link: string } | { ok: false; erro: string }>` — mesma recusa e mesma frase ("Venda não encontrada.") em todos os casos de `null` acima; idempotente (segunda chamada devolve o mesmo link, sem nova linha); `grupoId`/`lojaId` da venda+loja, `geradoPor = usuario.id`; log `avaliacao_link_gerado` com `{ vendaId }` e **sem** o código.
  - `linkDaAvaliacao(codigo: string): string` — `${NEXT_PUBLIC_APP_URL ou origem já usada nas assinaturas}/avaliacao/${codigo}` (reusar a mesma base de URL que `assinatura-actions.ts` usa).
  - Actions: `lerAvaliacaoDaVendaAction(vendaId: string)` e `gerarLinkAvaliacaoAction(vendaId: string)` — login no início, chamam as funções acima.
- Regra "é o vendedor": `venda.vendedorId === usuario.id`. O grupo ligado é o **da loja da venda** (`lojas.grupoId` → `grupos.avaliacaoAtendimentoAtiva`).

- [ ] **Testes de banco que falham** (padrão `src/lib/venda-do-usuario.db.test.ts`, `semearContaBase`/`semearUsuario`, transação desfeita): aux da loja gera link num grupo ligado → `ok`, 1 linha, `grupo_id`/`loja_id` da venda; segunda chamada → mesmo link, ainda 1 linha; aux que é o vendedor da venda → `ok: false` "Venda não encontrada." e 0 linhas; vendedor → recusa; aux de outra loja do mesmo grupo → recusa; sócio da Conta B na venda da Conta A → recusa e 0 linhas; grupo desligado → recusa; o `detalhe` do log não contém o código; `avaliacaoDaVendaParaGestor` do vendedor da venda → `null` mesmo com a avaliação respondida.
- [ ] Rodar contra Postgres descartável (CI ou `npm run test:db:local`) → FAIL. Implementar. → PASS.
- [ ] Entrar no `test:db`. Commit.

### Task 4a: Responder (lib)

**Files:**
- Create: `src/lib/avaliacao-atendimento/resposta.ts`, `src/lib/avaliacao-atendimento/resposta.db.test.ts`

**Interfaces:**
- Consumes: `validarResposta`, `primeiroNome` (Task 2), `codigoAvaliacaoValido` (Task 1).
- Produces:
  - `avaliacaoPublica(codigo: string, exec?): Promise<{ estado: 'invalido' } | { estado: 'respondida' } | { estado: 'aberta'; loja: string; vendedor: string }>` — `vendedor` = primeiro nome do vendedor **atual** da venda; nada de CPF, valor, modelo, sobrenome. Não olha a flag do grupo (link já gerado continua valendo).
  - `responderAvaliacao(codigo: string, entrada: unknown, exec?): Promise<'gravada' | 'ja_respondida' | 'invalido' | { erro: string }>` — `update … set nota_1 = $, …, comentario = $, respondida_em = now() where codigo = $ and respondida_em is null returning id`; sem linha → distingue `ja_respondida` de `invalido` por um `select` do código.

- [ ] **Testes que falham:** código mal formado e código inexistente → `invalido`; aberta mostra loja e só o primeiro nome; resposta válida → `gravada` e as 10 colunas batem; segunda resposta → `ja_respondida` e as notas não mudam; notas inválidas → `{ erro }` e nada grava; campos extras (`grupo_id`, `venda_id`) no objeto não mudam nada; **corrida**: duas `responderAvaliacao` em paralelo (padrão de `src/test/corrida.ts`) → exatamente uma `gravada`; grupo desligado depois de gerar → ainda `aberta` e `gravada`.
- [ ] FAIL → implementar → PASS. Entrar no `test:db`. Commit.

### Task 4b: Página pública

**Files:**
- Create: `src/app/avaliacao/[codigo]/page.tsx`, `src/app/avaliacao/[codigo]/formulario.tsx` (client), `src/app/avaliacao/[codigo]/actions.ts`
- Modify: `src/middleware.ts` (matcher: incluir `avaliacao`, e o comentário acima dele)
- Test: `src/app/avaliacao/[codigo]/formulario.test.tsx` (com `montarDom()`)

**Interfaces:**
- Consumes: `avaliacaoPublica`, `responderAvaliacao`, `PERGUNTAS_AVALIACAO`.
- Produces: `responderAvaliacaoAction(codigo: string, entrada: unknown)` (pública, sem login).

- [ ] **Teste de tela que falha:** renderiza as 10 perguntas literais e o título "Como foi seu atendimento com João?"; "Enviar" desabilitado até as 10 notas; durante o envio, botão desabilitado; ao voltar `ja_respondida` mostra "Obrigado! Já recebemos sua avaliação."; o que a action recebe é `{ notas: [...10], comentario }` e nada mais.
- [ ] FAIL → implementar conforme o protótipo aprovado (botões 1–5 grandes, uma coluna no celular, só variáveis de cor). Página `invalido` → "Link inválido ou expirado". `export const dynamic = 'force-dynamic'`, `robots: noindex`.
- [ ] PASS; conferir no navegador que `/avaliacao/<código>` abre sem login e `/vendas` continua exigindo login. Commit.

### Task 5: Aba "Avaliação" na venda

**Files:**
- Create: `src/app/(dashboard)/vendas/components/painel-avaliacao.tsx`, `painel-avaliacao.test.tsx`
- Modify: `src/app/(dashboard)/vendas/components/detalhes-venda-dialog.tsx:55-56` (aba nova) e o ponto que monta o diálogo, para passar `mostrarAvaliacao`

**Interfaces:**
- Consumes: `lerAvaliacaoDaVendaAction`, `gerarLinkAvaliacaoAction` (Task 3).
- Produces: `PainelAvaliacao({ vendaId, aberto }: { vendaId: string; aberto: boolean })`. A aba aparece só quando o servidor diz que pode: a página de vendas calcula, por venda, `podeVerAvaliacao` com a **mesma** função da Task 3 (sem repetir regra na tela; `docs/agents/review.md`, "Tela e servidor decidem pela mesma função").

- [ ] **Teste de tela que falha:** `sem_link` mostra "Gerar link de avaliação"; após gerar, mostra o link e "Copiar" (copia exatamente o link); `pendente` mostra "Gerado por X em dd/mm" com `diaBrt`; `respondida` mostra a média com uma casa, as 10 notas com as perguntas e o comentário; resposta `null` da action → "Venda não encontrada." sem link.
- [ ] **Teste de banco (Review Focus 1):** `lerAvaliacaoDaVendaAction` chamado pelo vendedor da venda → `null`, sem link no retorno.
- [ ] FAIL → implementar (cuidado com `revalidatePath` desmontando o diálogo, `AGENTS.md` "Interface") → PASS. Commit.

### Task 6: Venda cancelada apaga a avaliação

**Files:**
- Modify: `src/lib/apagar-venda.ts` (`apagarVendaTx`, antes do `delete(vendas)`)
- Test: `src/lib/apagar-venda.db.test.ts` (caso novo)

- [ ] **Teste que falha:** venda com avaliação respondida → `apagarVendaTx` não estoura FK, a linha de `avaliacoes_atendimento` some, e `avaliacaoPublica(codigo)` → `invalido`.
- [ ] FAIL (erro de FK) → `await tx.delete(avaliacoesAtendimento).where(eq(avaliacoesAtendimento.vendaId, vendaId))` → PASS. Commit.

### Task 7a: Consultas do relatório e o interruptor

**Files:**
- Create: `src/lib/avaliacao-atendimento/relatorio.ts`, `relatorio.db.test.ts`
- Create: `src/lib/avaliacao-atendimento/interruptor.ts` (ou dentro de `relatorio.ts` se ficar pequeno)

**Interfaces:**
- Produces:
  - `relatorioAvaliacoes(usuario, filtro: { mes: string /* 'YYYY-MM' */; lojaId?: string }, exec?): Promise<RelatorioAvaliacoes>` com `resumo { vendas, linksGerados, respondidas }`, `porVendedor[] { vendedorId, nome, vendas, semLink, avaliacoes, media, piorItem: { indice, media } | null }`, `porLoja[]` (mesmo formato, por loja), `porItem: number[10]`, `semLink[] { vendaId, numero, dataVenda, cliente, vendedor, loja }`, `respostas[] { vendaId|null, numero|null, dataVenda|null, cliente|null, vendedor, loja, media, comentario }`.
  - Escopo: lojas do grupo ativo que o usuário pode ver (aux_adm: só a própria loja), Conta no `where`; `lojaId` do filtro conferido contra esse conjunto.
  - Mês = mês da **data da venda** em Brasília.
  - Linhas em que `vendas.vendedor_id = usuario.id`: em `respostas` e `semLink`, `vendaId`, `numero`, `dataVenda` e `cliente` vêm `null`.
  - `ligarAvaliacaoAtendimento(usuario, ligada: boolean, origem, exec?)`: só `admin_geral`/`admin_socio`, no grupo ativo; log `avaliacao_atendimento_ligada`.
  - `avaliacaoLigadaNoGrupoAtivo(usuario): Promise<boolean>`.

- [ ] **Testes que falham:** médias e `piorItem` com 2 vendedores e 3 respostas conhecidas; `semLink` lista a venda sem linha e `linksGerados` conta as pendentes; venda de 31/10 às 22h BRT conta em `2026-10` (Review Focus 5); Conta B não aparece em nada, e `lojaId` da Conta B no filtro → relatório vazio; aux_adm que vendeu vê a própria linha com cliente/número/data `null`; `ligarAvaliacaoAtendimento` por aux_adm → recusa; sócio da Conta B não liga grupo da A.
- [ ] FAIL → implementar → PASS. Entrar no `test:db`. Commit.

### Task 7b: Tela `/admin/avaliacoes-atendimento`

**Files:**
- Create: `src/app/(dashboard)/admin/avaliacoes-atendimento/page.tsx`, `components/*`, `actions.ts`
- Modify: `src/lib/navegacao.ts` (`ITENS`, Gestão: `{ id: 'avaliacoes-atendimento', href: '/admin/avaliacoes-atendimento', label: 'Avaliações de atendimento', categoria: 'gestao', papeis: GESTORES }`)
- Create: `docs/produto/avaliacao-atendimento.md` (como ligar, regra "todo cliente recebe o link", o que o vendedor vê)

- [ ] Primeira linha útil da página é o guard `usuarioPodeAcessar(usuario, '/admin/avaliacoes-atendimento')`.
- [ ] Grupo desligado: sócio vê só o interruptor; aux_adm vê "A avaliação de atendimento não está ligada neste grupo."
- [ ] Ligado: blocos da spec (resumo, por vendedor com "sem link" em destaque, por loja, por item, vendas sem link com atalho para abrir a venda, respostas), filtros mês/loja pela URL, conforme o protótipo.
- [ ] Teste de tela dos blocos com dados fixos (`montarDom()`). `npm run e2e:acesso:local` antes da release (rota nova). Commit.

### Task 8a: Consulta do vendedor

**Files:**
- Create: `src/lib/avaliacao-atendimento/do-vendedor.ts`, `do-vendedor.db.test.ts`

**Interfaces:**
- Produces: `minhaAvaliacao(usuario, mes: string, exec?): Promise<{ ligada: false } | { ligada: true; avaliacoes: number; suficiente: false } | { ligada: true; avaliacoes: number; suficiente: true; media: number; porItem: number[]; comentarios: string[] }>` — só vendas com `vendedor_id = usuario.id` nas lojas do grupo ativo; a query seleciona **só** notas e comentário (nenhuma coluna de cliente, venda, data ou código); comentários embaralhados.

- [ ] **Testes que falham:** 2 respostas → `suficiente: false`, sem números; 3 → média e itens certos; resposta de outro vendedor não entra; grupo desligado → `ligada: false`; o objeto devolvido não tem nenhuma chave além das do tipo (checar `Object.keys`).
- [ ] FAIL → implementar → PASS. Entrar no `test:db`. Commit.

### Task 8b: Card no dashboard

**Files:**
- Create: `src/app/(dashboard)/dashboard/components/card-avaliacao-atendimento.tsx`, `.test.tsx`
- Modify: `src/app/(dashboard)/dashboard/page.tsx` (para `isVendedor = temPapel(usuario, 'vendedor')`, com o mês dos filtros do dashboard)

- [ ] **Teste de tela:** `suficiente: false` → "Ainda poucas avaliações neste mês (2)"; `true` → média com uma casa, os 10 itens e os comentários; `ligada: false` → não renderiza nada.
- [ ] FAIL → implementar → PASS. Commit.

### Task 9: Verificação final

- [ ] `npm run type-check` → sem erro.
- [ ] `npm test` (no Windows, pela lista via `spawnSync(process.execPath, args)`, comparando com as falhas de ambiente já existentes na `dev`) → nenhuma falha nova.
- [ ] `npm run build` → passa.
- [ ] `test:db` no CI do PR → verde.
- [ ] Navegador contra a cópia local da produção (com a migração da branch aplicada **só na cópia**): sócio liga o grupo → aux_adm gera link → aba incógnita responde pelo celular (largura 375) → aba mostra respondida → relatório e card do vendedor (com 3+ respostas) → aux_adm que é o vendedor não vê a aba → cancelar a venda e o link vira inválido.
- [ ] `npm run e2e:acesso:local`.
- [ ] PR(s) para `dev` com `Refs #N`, citando o protótipo aprovado; conferir que nenhum commit tem trailer de IA.
