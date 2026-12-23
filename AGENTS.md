<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# MOVA — guia para quem desenvolve aqui

Sistema de gestão das lojas MotoChefe (motos elétricas): estoque, vendas, OS,
peças, financeiro, folha, fiscal. Em produção em `moto-chefe.vercel.app`, usado
todo dia pelas lojas. Converse e comente em **português**; nomes de código
seguem o padrão do arquivo em volta.

Cada regra abaixo nasceu de um incidente real. Se uma parecer exagerada, pergunte
ao Cesar antes de contornar. Erro real corrigido vira regra nova aqui pela skill
`registrar-licao` (`.claude/skills/registrar-licao/`).

## ⚠️ Local é staging; produção só explícita

O `.env.local` aponta para o **staging** (`mova-staging`, dado sintético ou réplica anonimizada, D3). A
**produção** fica em `.env.prod.local`, que só existe na máquina de quem
opera a produção. Máquina que ainda tenha a produção no `.env.local`: troque antes
de qualquer coisa (passo a passo em `docs/infra/segredos.md`).

- `npm run dev` e script rodado com o env padrão falam com o staging. Na dúvida, o
  `sql.ts` e o `migrate.ts` imprimem o banco antes de tudo.
- Produção sempre explícita: `npx dotenv-cli -e .env.prod.local -- ...` (o `sql.ts` e o
  `migrate.ts` exigem também `--prod`).
- O nome é `.env.prod.local` de propósito: o Next carregaria sozinho um
  `.env.production.local` em `next build`/`next start`, e o build local que o
  "Antes de dar por pronto" pede passaria a usar a produção.
- `npm run dev:staging` continua valendo: só sobe se banco e Supabase forem o
  staging (detalhes em `docs/infra/staging.md`).
- Antes de todo `update`/`delete`/`drop`, rode um `select` com o mesmo `where` e confira.
- Nunca imprima, logue, commite ou cole em chat o conteúdo de nenhum `.env*` com valores
  (o `.env.example` só tem nomes e padrões não secretos, como `http://localhost:3000`).
- Segredos que dão poder real: `CERT_MASTER_KEY` (abre os certificados A1 →
  emite nota fiscal em nome das empresas), `SUPABASE_SERVICE_ROLE_KEY` (ignora
  RLS), `DATABASE_URL`.
- **Todo push na `main` vai ao ar sozinho** (deploy automático na Vercel).
  **Ninguém dá push direto em `main` ou `dev`, nem o Cesar nem um agente
  rodando na máquina dele**: trabalhe em branch e abra Pull Request para `dev`
  (ver `CONTRIBUTING.md` e `docs/adr/0002-branches-dev-main-e-revisao.md`).
  O responsável técnico (Luis) revisa e decide o que sobe.
- Na Vercel, só o Owner do time MOVA (Luis) publica. Commit de outro autor
  chega à `main` mas o deploy é recusado ("Deployment failed"); foi o que
  aconteceu com o `30150e3` em 2026-10-06.
- **Sem co-autoria de IA em commit, squash ou PR**: nada de `Co-Authored-By: Claude`,
  `Claude-Session:`, `Generated with Claude Code` ou equivalente, nem quando a ferramenta põe
  sozinha. Desligue na configuração da ferramenta ou apague antes do push; no squash, apague
  da mensagem antes de confirmar. Regras e o caso do #459 no `CLAUDE.md` ("Sem co-autoria de IA").

## Antes do código: issue, spec e protótipo

Toda mudança nasce de issue e de um plano escrito antes do código. A regra geral exige
aprovação do plano antes de implementar.

**Exceção para o Jarvis:** a atribuição de uma issue triada autoriza a implementação sem
uma segunda aprovação do plano somente quando o escopo e os critérios de aceite estão
fechados, não há decisão pendente nem trabalho duplicado em andamento, e risco, impacto
e alcance da mudança são todos baixos ou médios. O Jarvis registra o plano e o reuso,
trabalha em uma worktree e branch próprias e segue os requisitos de spec, protótipo e testes
abaixo. Menção no Slack, atribuição ou label isolada não tornam uma issue apta.

Se faltar contexto ou se risco, impacto ou alcance forem altos, o Jarvis sinaliza o motivo
ao Luis e espera a decisão dele antes da etapa crítica. Na entrega, abre uma PR pequena
com `Refs #N`, registra o que validou e o que ficou sem teste e pede revisão ao Luis.
O Jarvis não faz push direto em `dev` ou `main`, merge, release ou deploy, não opera em
produção e não fecha a issue na entrega da PR.

Os demais requisitos continuam valendo para todos:

- **Spec** (`/to-spec` gera a issue-mãe; `/to-tickets` quebra em uma issue por PR) quando
  qualquer um destes vale:
  - a entrega vira 2 ou mais PRs/issues que dependem entre si;
  - tem regra de negócio nova que o Cesar precisa validar;
  - toca fiscal, isolamento entre Contas, venda/caixa/estoque ou migração, onde errar custa caro;
  - mais de uma dupla vai trabalhar nela.
- **Entrega com PRs dependentes:** registre a spec na issue-mãe antes de delegar e crie
  uma issue filha por PR, com escopo, critérios de aceite verificáveis e dependências explícitas.
  Agrupe as issues da entrega em um milestone, conforme o `CONTRIBUTING.md`. Cada PR cita
  sua issue filha com `Refs #N`, deve ser pequena o bastante para revisar, testar e reverter,
  e passa pela própria revisão. Se a necessidade de dividir surgir durante o trabalho, registre
  o recorte e as dependências antes de continuar; não aumente o PR para encaixar tudo.
  Um merge em `dev` não conclui a entrega-mãe: acompanhe o que já saiu em produção e o que falta.
- Sem nenhum desses: a issue com checklist basta (bug, ajuste de tela, feature de 1 PR).
  Uma entrega de uma issue só não precisa de milestone, salvo pedido de acompanhamento do Cesar.
- Decisão tomada em conversa fora da spec (o que fica de fora, limite escolhido) vai como
  comentário na issue antes de delegar; senão some com o histórico do agente.
- **Procure antes de escrever.** Antes de criar função, tipo, constante ou helper, busque no
  `src/` (`git grep`) se já existe algo que faz o mesmo e reuse. Achou cópia que você ia
  repetir: extraia para `src/lib` e troque as cópias no mesmo PR, se for pequeno; senão abra
  issue. Lista de valores (regime, status) nasce num lugar só e o resto deriva dela. No #590,
  o IP do pedido chegou à 5ª cópia (`x-forwarded-for`) e `soDigitos` foi reescrito com outro
  nome. Como procurar, porque buscar só pelo nome que você daria não acha:
  - Antes de mexer numa pasta, leia os arquivos dela e dos vizinhos e o que eles já importam
    de `src/lib`: o helper que você precisa costuma estar ali.
  - Busque pelo **comportamento**, não só pelo nome: 2 ou 3 sinônimos (em português e em
    inglês) e o trecho típico do código (ex.: data em Brasília: `git grep -n "Sao_Paulo"`;
    mês seguinte: `git grep -n "getMonth() + 1\|mesAnterior\|proximoMes"`).
  - O plano (seção Reuso) diz o que reusa, com arquivo:linha; "não existe" diz o que buscou.
  - Na folha responsiva (#628, #629), a Fase 0 afirmou "nenhuma data DD/MM em Brasília" e
    reescreveu `diaCurtoBrt`; `mesAdjacente` repetiu `mesAnterior`/`proximoMes`; o filtro de
    URL chegou a 15 cópias e o boilerplate de JSDOM a 8 (#632).
  - **Tabela também.** Antes de criar tabela, procure em `schema.ts` uma que guarde a mesma
    coisa, com o mesmo ciclo e as mesmas consultas; se só uma coluna atrapalha (um `not null`),
    afrouxe-a numa migração e reuse gravação, consulta e filtro de Conta. Na #655 o Codex criou
    `notas_fiscais_saida_inutilizacoes_faixas` com as 15 colunas de
    `notas_fiscais_saida_inutilizacoes`, só sem `nota_id`; `nota_id` nulo bastou (~250 linhas a
    menos). Tabela própria só quando muda a regra de acesso (bucket `holerites` separado de
    `comprovantes`, migração 0077), a origem (`nfe_bling_arquivo`, NF que o MOVA não emitiu) ou
    quando reusar afrouxaria uma trava do fluxo antigo; o porquê vai no comentário da migração.

## Stack

Next.js 16 (App Router, Server Actions) · React 19 · Drizzle ORM sobre Postgres
(Supabase) · Tailwind 4 · `@base-ui/react` (não Radix) · Vercel.

```bash
npm run dev          # local contra o staging (.env.local)
npm run dev:staging  # como o dev, mas recusa subir fora do staging; ver docs/infra/staging.md
npm run type-check   # tsc --noEmit
npm test             # testes node:test — lista explícita no package.json
npm run build        # rode antes de subir: pega erro de fronteira server/client que o tsc não pega
```

**Teste novo precisa entrar na lista do script `test` do `package.json`** (teste de
banco, `*.db.test.ts`, vai no `test:db`) — não há descoberta automática. Testes ficam ao lado do código (`src/lib/x.test.ts`).

## Banco e migrações

**Nunca rode `npm run db:generate` nem `db:migrate`.** O journal do Drizzle está
quebrado desde a fusão multi-grupo; o generate cospe uma migração tentando
recriar tabelas que já existem.

O fluxo real:
1. Edite `src/lib/db/schema.ts`.
2. Escreva SQL à mão em `src/lib/db/migrations/NNNN_nome.sql` — **confira o
   próximo número livre** na `dev` (`ls src/lib/db/migrations/*.sql | tail`), nos PRs abertos
   e no staging (`migrate.ts --status`): no #616 o plano pegou a 0169, já de um PR aberto.
3. Abra o PR: o workflow `Migrações` aplica baseline + migrações num Postgres descartável
   e barra SQL quebrado. Depois do merge na `dev`, ele mesmo aplica no **staging**.
   Para testar no staging antes do merge, aplique à mão (o CI vê que já está aplicada).
   Depois disso, não edite o arquivo nem abandone o PR sem desfazer no staging: o
   `migrate.ts` acusa checksum diferente ou registro sem arquivo, e o job do staging trava.
   PR que vai ficar parado também se desfaz no staging: a 0169/0170 do #590/#591, sem
   arquivo na `dev`, fizeram o job falhar em todo merge e deixaram a 0171 do #623 de fora:
   `npx dotenv-cli -e .env.local -- node --import tsx scripts/migrate.ts --aplicar`
   (`--status` mostra o que está pendente sem aplicar nada).
4. Confira lá: `npx dotenv-cli -e .env.local -- node --import tsx scripts/sql.ts --query "select ..."`.
5. Na **produção** (sempre manual): `npx dotenv-cli -e .env.prod.local -- node --import tsx scripts/migrate.ts --aplicar --prod`.

`sql.ts` e `migrate.ts` imprimem o banco antes de tudo e **recusam a produção sem
`--prod`**. Produção só com `-e .env.prod.local` e `--prod`.

**Migração na produção só pelo `migrate.ts`** — nunca pelo MCP do Supabase
(`apply_migration`/`execute_sql`) nem pelo SQL Editor do painel (o `sql.ts --file`
já recusa a produção, mesmo com `--prod`). O que entra por fora
não fica anotado em `schema_migrations`, e o próximo `--aplicar` tenta rodar de novo.
Também não edite um arquivo de migração já aplicado: o `migrate.ts` compara o
checksum e trava. Correção vira arquivo novo.

Cada arquivo roda numa transação. `ALTER TYPE ... ADD VALUE` não pode usar o valor
novo no mesmo arquivo: separe em dois.

Constraint criada inline ganha nome `<tabela>_<col>_key`, não o que o schema.ts
sugere — `drop constraint if exists` com nome errado não faz nada e não avisa.

**Não mexa em `src/lib/db/index.ts`** (pool `pg` + `attachDatabasePool`, `max: 10`).
A configuração do pool já derrubou /folha e /estoque em produção três vezes.

## Armadilhas do Drizzle (o tsc não pega nenhuma)

- **Array dentro de `` sql`` ``**: vira `($1,$2,$3)` — serve para `IN`, mas quebra
  qualquer cast (`${ids}::bigint[]`). Use `sql.param(ids)`. Custou 12 dias de
  dado perdido calado no sync do Kommo.
- **`${tabela.id}` em subconsulta correlacionada de query SEM join** sai sem
  qualificar e casa com o `id` da tabela de dentro (erro `uuid = text` ou soma
  sempre 0). Use `sql.raw('"tabela"."id"')`.
- **Datas dentro de `` sql`` ``**: passe string ISO, não `Date`.
- `db.execute()` devolve `{ rows }` em runtime apesar do tipo; use `execRows()`
  de `src/lib/db`.
- Join com `kommo_stages` multiplica leads pelo número de etapas — deduplique
  numa CTE antes. Regra geral: confira se a soma das partes bate com o total.

## Datas e fuso (Brasília)

- `<input type="date">` → **`parseDataInput()`** (`src/lib/data-venda.ts`), nunca
  `new Date(str)` — vira 21h do dia anterior.
- "Hoje" → **`hojeBrt()`**, nunca `new Date().toISOString().slice(0,10)` — das
  21h à meia-noite isso já é amanhã, e a venda some do fechamento do mês.

## Multi-grupo e permissões

**Regra absoluta: nenhuma Conta lê, sobrescreve ou se liga a dado de outra Conta.** Sem
exceção, em tela, busca, importação, upsert, contagem ou mensagem de erro. Vale para toda
leitura e gravação:

- Consulta de usuário que não é `admin_geral` filtra pela Conta (`contaDoGrupoAtivo()`,
  `lojasDaConta()`) **dentro da consulta**, não depois no JS.
- Busca por chave única global (chassi, CPF, código) procura só na Conta. "Não encontrado"
  não pode revelar que o registro existe em outra.
- Ação sobre um registro pelo id (editar, excluir, mudar status): busque com a Conta no `where`
  e devolva `null` se não for dele, como `osDoUsuario` e `agendamentoDoUsuario`. Registro de
  outra Conta e id inexistente recebem a mesma frase ("OS não encontrada"); "Sem permissão"
  para um e "não encontrada" para o outro revela que o registro existe.
- Mensagem de erro que passa a aparecer na tela (antes genérica ou escondida, como na #404) é
  mudança de isolamento: confira se ela diferencia "não existe" de "é de outra Conta".
- `upsert`/`onConflictDoUpdate` em tabela com Conta leva `setWhere` com a mesma Conta, e a
  tela conta só as linhas que de fato entraram.
- Gravação que referencia outro registro (moto, cliente, loja) confere no servidor que ele é
  da Conta.
- Lançamento novo que grava na loja que a tela mandou usa `lojaParaLancar`
  (`src/lib/acesso-registro.ts`): recusa a tela aberta em outra loja e confere o acesso e o CD.
  Fora dele, chame `exigirLojaQueLanca` depois de conferir a Conta e o acesso: o CD não recebe lançamento (ADR-0030), e a frase dele
  antes da conferência diria a quem forja um id que a loja de outra Conta é um CD.
- Arquivo com dado pessoal ou fiscal no Storage: bucket privado, caminho montado a partir do
  `grupoId` ou do CNPJ dele (`cnpjGrupoId`), lido no servidor (nunca de entrada do usuário),
  acesso por link assinado com validade, e já nasce com expiração e uma rotina que limpa os
  vencidos de todos os grupos (cron). Limpeza que só roda na próxima ação do próprio grupo
  deixa arquivo para sempre no grupo que não volta (#402).
- Todo fluxo novo ou alterado tem teste de banco provando que a Conta B não lê nem sobrescreve
  dado da Conta A. Isso custou os hotfixes v1.8.1 e v1.8.2 (#320, #325).
- **Opção que depende do cliente é dado do grupo no banco**: maquininha, banco, categoria,
  modelo, marca, regra fiscal, integração, robô, quem aprova o quê. Mora numa tabela com
  `grupo_id`, é lida por um ponto só filtrando pelo grupo da loja do registro, e a gravação
  confere no servidor que a opção é do grupo. Grupo novo começa sem nenhuma e cadastra as suas.
  Lista fixa no código (`const`, `type` união, `<option>` no JSX) serve só para o que vale igual
  para qualquer Conta: status, papéis, regra da lei. Nome de cliente, CNPJ, e-mail ou grupo
  escrito no código é dado de cliente fora do lugar: trate como vazamento e abra issue. As
  maquininhas da MotoChefe em lista fixa apareciam para todas as Contas (#460).

- O sistema é **multi-tenant por grupo** (grupos Sul de Minas, BH e Vale); um grupo pode ter mais de um CNPJ (ADR-0026). **Toda
  funcionalidade nova nasce separada por grupo**: tabela com
  `grupo_id not null references grupos(id)`, consulta filtrada por
  `getGrupoAtivo()` / `listarLojaIdsDoGrupoAtivo()` (`src/lib/grupo.ts`),
  configuração e credencial de integração por grupo — nunca env var global, salvo o token da Nota Gateway (conta única, ADR-0010, #628).
- Permissão de venda/OS/peça é avaliada no **grupo da loja do registro**, não
  no grupo ativo da sessão.
- Papéis: `admin_geral` e `admin_socio` (sócios — não operam a rotina),
  **`aux_adm` (quem opera a loja)**, vendedor, mecânico etc. Ação administrativa
  de rotina **inclui `aux_adm`**. Quando o Cesar diz "adm", quase sempre é `aux_adm`.
- Admin › Lojas (`/admin/lojas`): o `admin_socio` e o `admin_rede` leem as lojas dos grupos que enxergam, com o CNPJ de cada uma
  (`listarLojasComCnpj`); só leitura, escrever é do `admin_geral` (#632).
- Liberou um módulo? O item do menu aparece para **todos** que têm a permissão,
  inclusive admin — senão o Cesar não consegue validar. Menu e permissão de rota
  ficam em `src/lib/navegacao.ts`.
- `listarLojasDoGrupoAtivo` devolve as lojas sem o CD (ADR-0030): a tela em que ele aparece pede `comCd`, e total ou
  permissão nunca saem dela sem `comCd` (o DRE a pede com `comCd`; os demais usam `listarLojaIdsDoGrupoAtivo`, que traz o CD).
- Tela nova em `ITENS` fica fora do menu e da rota de quem tem o CD como loja e não é de `ADMINS` até o id
  entrar em `ITENS_DO_CD` (`navegacao.ts`, ADR-0030); página ou impressão que confere o papel à mão, sem
  `usuarioPodeAcessar`, abre para ele.
- Quem aprova o quê se configura em `/admin/usuarios`, não com e-mail no código.

## Liberação gradual

Funcionalidade nova que o `admin_geral` liga primeiro para alguns grupos e depois para todos, sem
release (ADR-0022, termo no `CONTEXT.md`).

**Quando usar.** Funcionalidade nova que o Luis quer testar com poucos grupos antes dos outros.
**Quando não.**
- Fiscal (emissão, CNPJ emissor, cancelamento, inutilização): fora, salvo decisão do Luis caso a caso.
- Opção permanente do cliente (maquininha, regra do grupo): é dado do grupo no banco, não liberação.

**Como pôr uma funcionalidade atrás dela.** A mesma chave decide menu, página e ação:
1. Chave: uma linha em `LIBERACOES_GRADUAIS` (`src/lib/liberacao-gradual-lista.ts`). Renomear perde o
   estado gravado no banco.
2. Menu: no item de `src/lib/navegacao.ts`, `liberacao: '<chave>'` junto com `regraPropria: true` e
   `soPeloPapel: true`. O item segue só o papel: módulo extra por pessoa não o abre.
3. Página: primeira linha útil, `exigirLiberacaoPagina(usuario, chave)` (`src/lib/liberacao-gradual-uso.ts`),
   antes de buscar dado. Desligada mostra "não encontrado" dentro do sistema, com resposta 200, para
   todo papel, inclusive `admin_geral` (decisão do Luis, #363). Depois, `podeAcessarComLiberacao`
   (`src/lib/navegacao-servidor.ts`) para o papel. A matriz rota x papel (`esperado` em
   `scripts/lib/acesso-rotas.ts`) já reconhece rota com liberação: a matriz espera "não encontrado".
4. Ação, nesta ordem: `getUsuarioLogado()` (login),
   `exigirLiberacaoAcao(usuario, chave)` (liberação; desligada recusa com
   `MENSAGEM_LIBERACAO_DESLIGADA`) e `podeAcessarComLiberacao(usuario, href)` (papel, recusa com
   `RecusaUsuario`).

**Qual grupo vale.**
- Menu, página e ação sem registro: o grupo ativo da sessão (`liberadaNaSessao`).
- Ação sobre venda, OS ou peça: o grupo da **loja do registro**, por `liberadaParaLoja(chave, lojaId)`
  (`src/lib/liberacao-gradual.ts`). `exigirLiberacaoAcao` não serve aí. O `lojaId` sai do registro
  lido no servidor, nunca do pedido.
- Chaves fiscais da NF de moto (`nf_ano_revisao`, #498, e `nf_tributacao_editavel`, #842) decidem pelo grupo do CNPJ que emite a NF (`grupoEmissorDaVenda`: o CNPJ de entrada da moto (`motos.cnpj_entrada_id`), que é do grupo de entrada quando a transferência entre grupos da mesma Conta está ligada, senão do grupo da loja; sem CNPJ de entrada, o CNPJ da loja). Exceção do ADR-0022.
- Usuário sem grupo enxerga a função desligada (`liberadaNaSessao` trata `UsuarioSemGrupo` num ponto só);
  qualquer outra falha estoura, não vira "o item sumiu".
- A mudança vale em até 30 segundos por servidor (`JANELA_LIBERACOES_MS`). Tela aberta segue até a
  próxima ação, e aí o servidor recusa.

**Modelo.** A primeira função real é `despesas_conta_outro_cnpj`: o servidor decide com `liberadaParaGrupo`
(`src/app/(dashboard)/despesas/open-finance.ts`) e o teste de banco é
`src/lib/despesa-conta-outro-cnpj.db.test.ts`. Ela não tem menu, página nem ação: os passos 2 a 4 acima ainda
não têm exemplo no código, e a primeira função que os usar vira o modelo (e traz o seu teste, abaixo).

**Teste.** Os dois estados, ligada e desligada, com o papel real: menu, página e ação concordam. Teste de banco
que grava a liberação segura `travarChaveDeTeste()` (`src/test/trava-liberacao-de-teste.ts`) do `before` ao
`after` (os arquivos do `test:db` rodam em paralelo no mesmo banco e dividem as linhas da liberação) e grava só
por `src/test/semear-liberacao.ts` (`ligarLiberacao`, `desligarLiberacao`), que recusa gravar sem a trava. Os testes
do mecanismo usam `CHAVE_DOS_TESTES` desse arquivo: a chave sair da lista quebra o `type-check` num ponto só.

**Como remover.** Duas etapas, nesta ordem:
1. PR que tira a chave da lista e as checagens (menu, página, ação). Sobe numa release.
2. Só depois do deploy, o `admin_geral` exclui a linha pelo botão da tela `/admin/liberacao-gradual`
   (bloco "Funções que já saíram daqui"). Enquanto não for excluída, a linha fica no banco e é
   ignorada, porque a chave não está mais na lista.
Por quê: a migração roda na produção antes do deploy; apagar a linha por migração desligaria a
função para todos por alguns minutos, com o código antigo ainda no ar.

## Interface

- `@base-ui/react`: `Button` **não tem `asChild`** (use `buttonVariants()` num
  `<Link>`); `Dialog` usa `disablePointerDismissal`.
- `SelectValue` com função de render: devolva o texto do placeholder quando não houver valor.
  Devolver vazio apaga o placeholder e o campo parece quebrado (#460).
- Largura de diálogo: **`sm:max-w-*`** (com prefixo). `max-w-*` sozinho não vence
  o `sm:max-w-lg` da base.
- `<Select>` do design system mostra o UUID cru quando `value` ≠ texto exibido.
  Nesses casos use `<select>` nativo.
- **Server Action + `revalidatePath` desmonta componente** que só existe num
  ramo da condição que a própria action muda — o diálogo fecha sozinho e a tela
  de sucesso some. Dê a mesma `key` às variantes, ou dispare o efeito
  (`window.open`) logo que a action volta. Só aparece testando no navegador.
- Trocou `throw` por retorno `{ ok: false, erro }` numa Server Action (#404)? Confira
  cada ramo da tela que lê o erro: um ramo feito para outro erro pode embrulhar a
  recusa com um texto errado ("Não deu para conferir a NF..." no cancelar venda, #415).
- Formulário controlado + busca assíncrona: `onChange(prev => ({ ...prev, ...patch }))`,
  nunca `{ ...value, ...patch }` — a resposta async desfaz a última tecla.
- **Avise, não bloqueie**: validação que discorda do usuário vira aviso e deixa
  gravar; só o efeito derivado (preencher um valor sozinho) é que não acontece.
  Exceções: venda com NF de saída do MOVA viva em produção (autorizada, em
  emissão ou em cancelamento) não se cancela; o "Cancelar venda" recusa e orienta
  a cancelar a NF antes (ADR-0014). A venda cuja NF do MOVA tem devolução Autorizada
  pode ser cancelada, inclusive pelo `aux_adm`, em todo grupo (adendo ao ADR-0014, #713;
  a liberação gradual saiu na #766).
  Para o `aux_adm`, também recusa venda com número de NF preenchido (Bling ou
  "Confirmar NF"; adendo ao ADR-0014, #191), exceto a NF do MOVA devolvida (#713).
  E CPF/CNPJ inválido do comprador bloqueia
  venda, reserva e demanda (ADR-0015).
  Também bloqueiam CPF/CNPJ com dígito errado digitado no balcão a venda de peças e
  a OS (inclusive agendamento → OS); documento que não mudou em registro antigo não
  é reconferido, e OS com cliente do cadastro não passa por essa regra (adendo ao
  ADR-0015, #399).

## Fiscal — cuidado redobrado

- **Antes de criar, editar, apagar ou investigar algo fiscal** (`src/lib/notagateway/`, NF de saída,
  inutilização, cancelamento, carta de correção, webhook, status, rejeição SEFAZ): leia
  `docs/fiscal/sumario.md` e o resumo do assunto, e use a skill `nota-gateway-docs`. Decisão fiscal
  cita a página oficial da NG e o trecho; assunto sem resumo, crie no mesmo PR; divergência entre
  doc e código, pergunte.
- NF-e própria via **Nota Gateway** (`src/lib/notagateway/`,
  `/admin/notas-fiscais`). Ambiente por CNPJ; **homologação nunca fatura a venda
  nem manda e-mail ao cliente**. Não apague linhas de `notas_fiscais_saida`
  (o número da próxima tentativa sai do histórico).
- **Status da NF de saída**: para saber se a nota trava a venda, se ainda está em
  andamento ou se foi recusada, use `src/lib/notagateway/status.ts`. A API tem
  status intermediários que uma lista de nomes escrita à mão deixa escapar (#80:
  podia liberar uma segunda nota para a mesma venda).
- O **nome fiscal do produto na NF de saída é SEMPRE o literal da nota de
  entrada** (`motos_fiscal.x_prod`) — decisão firme do Cesar; não "padronize".
- Origem na saída: entrada 1 sai 2; 0, 2 e 4 saem iguais (regra do contador).
- **A NF de saída da moto sai SEMPRE pelo CNPJ que a comprou** (`motos.cnpj_entrada_id`),
  não pelo da loja que vende. Regra inquebrável, confirmada pelo Cesar e pela rede (#552).
  A transferência do MOVA é só física, sem nota, e não muda o dono fiscal da moto. Por isso
  ninguém escolhe o CNPJ da NF, nem na transferência nem na venda. Mudar o dono exige NF de
  transferência entre os CNPJs, e esse fluxo ainda não existe. Em produção, uma moto comprada
  por um CNPJ foi transferida para outro grupo em 16/09/2026 e vendida em 13/10/2026 com NF
  autorizada pelo CNPJ da loja que vendeu.
- Segredo de integração guardado no banco é cifrado com `src/lib/cripto.ts`
  (AES-256-GCM). Credencial nova: cifre igual.
- **Token e `empresaId` da Nota Gateway nunca aparecem em log, saída de terminal,
  issue, PR ou chat**, nem em pedaços. Script que chama a NG passa todo log e
  toda saída pelo mascarador de `scripts/lib/postman-ng.ts`, que esconde qualquer
  trecho de 8+ caracteres de um segredo, e termina com a varredura do log, que
  reescreve mascarado e sai com erro se achar trecho. Não escreva máscara própria
  por formato de linha: o Postman quebra a URL e o corpo onde quer, e cada
  formato novo vazou antes de ser coberto (#362, três rodadas).
- O Bling ainda convive durante a transição e vai ser desligado.

## Teste de banco

A efetivação de pedido de venda falhava na produção (#181, corrigida em outubro de 2026):
dependia de uma configuração que não existe em nenhum banco, e nenhum teste a exercitava.
"Zero uso na produção" parecia desuso, e era erro.

- Fluxo que grava venda, pedido, reserva, caixa ou estoque precisa de teste de banco
  (`npm run test:db`), contra o schema real num Postgres descartável. O CI roda em todo PR.
- Função SQL não depende de configuração do banco (`current_setting('app.*')`): ela não
  vem com as migrações e quebra calada onde faltar.

## Rodadas de revisão

Cada rodada custa implementador, revisor e quem coordena, e o limite semanal de tokens é curto
(04/12/2026: o #549 chegou à 27ª rodada e o #546 à 21ª, quase só por título e comentário de teste).

- **Bloqueio e "deveria" só para defeito real do PR**: isolamento, segurança, fiscal, regra deste
  arquivo ou do `docs/agents/review.md`, critério da issue não cumprido, ou comportamento diferente
  da `dev` sem pedido. O resto é nit ou issue de seguimento.
- **Título e comentário de teste são nit**, salvo quando afirmam algo falso sobre isolamento ou
  segurança. Corrija todos de uma vez, varrendo o diff inteiro, não só os apontados.
- **3 rodadas sem bloqueio bastam**: da 3ª em diante, o PR vai ao Luis com os nits restantes
  listados no corpo, sem nova rodada.
- **Pausa pedida pelo Luis para tudo**: nenhuma rodada nova, push ou PR até ele retomar.

## Antes de dar por pronto

`npm run type-check` → `npm test` → `npm run build`. Mexeu em gravação de venda, pedido,
reserva, caixa ou estoque: `npm run test:db` também (seção acima). Fluxo com diálogo,
Server Action ou permissão: teste no navegador também.
