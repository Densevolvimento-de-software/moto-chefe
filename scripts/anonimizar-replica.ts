/**
 * Anonimiza a cópia local da produção para virar a réplica do staging
 * (inventário e regras: docs/infra/staging-replica-inventario.md).
 *
 * Só roda na cópia local criada por prod-local/copiar-prod.py (que cria a marca public._copia_local_prod):
 *   DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     npx dotenv-cli -e .env.local -- node --import tsx scripts/anonimizar-replica.ts --alvo copia-local [--simular]
 *
 * Tudo numa transação. As conferências rodam antes do COMMIT: se uma falhar, nada é gravado.
 * --simular desfaz no fim mesmo quando tudo passa. SEED_SENHA vem do env (senha única de teste).
 * Cópia já anonimizada é recusada: a varredura precisa dos originais (tmp_mapa), que só existem na cópia crua.
 *
 * Nenhum valor original é impresso. Os originais ficam só na tabela temporária tmp_mapa, que some no
 * COMMIT ou no ROLLBACK.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import postgres from 'postgres'
import { descreverAlvo, rotuloAlvo } from './lib/alvo-banco'
import { motivoRecusaCopiaLocal, TABELA_MARCA_COPIA_LOCAL } from './lib/copia-local'
import { DOMINIO_FALSO_EMAIL, falsosDoTipo, identidadeDe, PLACEHOLDER_GERAL, PLACEHOLDER_TEXTO, semValores, type TipoFalso } from './lib/anonimizacao'
import {
  AcaoJson, CAMINHOS_DE_EMPRESA_JSON, CAMINHOS_DE_VOCABULARIO_JSON, COLUNAS, COLUNAS_DE_CIDADE, COLUNAS_DE_VOCABULARIO, criadaPorMigracao,
  JSON_COLUNAS, Regra, TIPO_PIX_PARA_FALSO, tipoFalsoDaChavePix,
} from './lib/anonimizacao-catalogo'
import {
  arr, dividirCaminhoLista, lit, q, sqlContarChaveNaLista, sqlRemoverDaLista, sqlValoresDaLista,
} from './lib/anonimizacao-lista'
import { GRUPOS, grupoDaLoja, montarUsuarios } from './lib/seed-dados'

const args = process.argv.slice(2)
const alvoArg = args[args.indexOf('--alvo') + 1]
const simular = args.includes('--simular')
const DATABASE_URL = process.env.DATABASE_URL
const SENHA = process.env.SEED_SENHA

function sair(msg: string): never {
  console.error(msg)
  process.exit(1)
}

if (alvoArg !== 'copia-local') sair('Use --alvo copia-local. Este script só roda na cópia local (ver cabeçalho).')
if (!DATABASE_URL) sair('DATABASE_URL não definida (ver cabeçalho do script).')
if (!SENHA) sair('SEED_SENHA não definida: senha única dos usuários de teste.')

const alvo = descreverAlvo(DATABASE_URL)
console.error(rotuloAlvo(alvo))
const recusaLocal = motivoRecusaCopiaLocal(alvo)
if (recusaLocal) sair(`Recusado: ${recusaLocal}`)

type Tx = postgres.TransactionSql
type Meta = { schema: string; tabela: string; coluna: string; tipo: string; udt: string; anulavel: boolean }

class SimulacaoConcluida extends Error {}

/** Nome qualificado da tabela: public sem prefixo, o resto com schema. */
const nomeTabela = (schema: string, tabela: string) => (schema === 'public' ? tabela : `${schema}.${tabela}`)
/** 'auth.users' vira "auth"."users"; 'usuarios' vira "public"."usuarios". */
function tabSql(nome: string): string {
  const [schema, tabela] = nome.includes('.') ? nome.split('.') : ['public', nome]
  return `${q(schema)}.${q(tabela)}`
}
/** 'auth.users.email' vira ['auth.users', 'email']; 'usuarios.nome' vira ['usuarios', 'nome']. */
function separa(chave: string): [string, string] {
  const i = chave.lastIndexOf('.')
  return [chave.slice(0, i), chave.slice(i + 1)]
}

const resultados: { nome: string; ok: boolean; detalhe?: string }[] = []
const conferencia = (nome: string, ok: boolean, detalhe?: string) => resultados.push({ nome, ok, detalhe })

/** Tabelas de auth que ficam: usuários (login do CI e do seed) e o controle de migrações do GoTrue (apagar faria o Auth reaplicar as migrações). */
const AUTH_PRESERVADAS = new Set(['users', 'identities', 'schema_migrations'])

/** Contas de teste de quem usa a produção (@teste.meumova.com) não viram falso: nem o e-mail, nem a chave PIX. */
const EMAIL_PRESERVADO = /@teste\.meumova\.com$/i

async function carregarMeta(tx: Tx): Promise<Map<string, Meta>> {
  const linhas = await tx<{ table_schema: string; table_name: string; column_name: string; data_type: string; udt_name: string; is_nullable: string }[]>`
    select c.table_schema, c.table_name, c.column_name, c.data_type, c.udt_name, c.is_nullable
      from information_schema.columns c
      join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
     where c.table_schema in ('public', 'auth') and t.table_type = 'BASE TABLE'`
  const meta = new Map<string, Meta>()
  for (const l of linhas) {
    meta.set(`${nomeTabela(l.table_schema, l.table_name)}.${l.column_name}`, {
      schema: l.table_schema, tabela: l.table_name, coluna: l.column_name,
      tipo: l.data_type, udt: l.udt_name, anulavel: l.is_nullable === 'YES',
    })
  }
  return meta
}

/** Tabelas que entram na conferência de contagem: public inteiro e as duas de usuário do Auth. */
function tabelasContadas(meta: Map<string, Meta>): string[] {
  const s = new Set<string>()
  for (const m of meta.values()) {
    if (m.schema === 'public' || (m.schema === 'auth' && (m.tabela === 'users' || m.tabela === 'identities'))) {
      s.add(nomeTabela(m.schema, m.tabela))
    }
  }
  return [...s].sort()
}

/** Tabelas de auth que são esvaziadas: todas as do information_schema, menos as preservadas. */
function tabelasAuthEsvaziadas(meta: Map<string, Meta>): string[] {
  const s = new Set<string>()
  for (const m of meta.values()) if (m.schema === 'auth' && !AUTH_PRESERVADAS.has(m.tabela)) s.add(m.tabela)
  return [...s].sort()
}

async function contar(tx: Tx, tabelas: string[]): Promise<Map<string, number>> {
  const saida = new Map<string, number>()
  for (const t of tabelas) {
    const [{ n }] = await tx.unsafe(`select count(*)::int as n from ${tabSql(t)}`)
    saida.set(t, n)
  }
  return saida
}

function lerMigracoes(): string {
  const pasta = join(process.cwd(), 'src/lib/db/migrations')
  return readdirSync(pasta).filter(f => f.endsWith('.sql')).map(f => readFileSync(join(pasta, f), 'utf8')).join('\n')
}

/**
 * Regra de coluna que a cópia ainda não tem: a tabela não existe e uma migração do repo a cria
 * (ex.: cnpjs_grupo, 0227; precificacao_loja, 0262). Vale depois da migração; até lá é pulada e listada. Coluna ausente em
 * tabela que existe, ou tabela que nenhuma migração cria, é erro. Em `COLUNAS_DE_VOCABULARIO` a pendente é só
 * pulada, aqui e na varredura (`varrerResiduos`), sem entrar na lista; as outras listas de mantidos não têm essa tolerância.
 */
function validarCatalogo(meta: Map<string, Meta>): string[] {
  for (const [chave, acoes] of Object.entries(JSON_COLUNAS)) {
    for (const a of acoes) {
      if (dividirCaminhoLista(a.caminho) && a.acao.k !== 'remover') throw new Error(`lista em ${chave}: só 'remover' é suportado (${a.caminho.join('.')})`)
      if (a.matches && a.acao.k === 'remover' && !dividirCaminhoLista(a.caminho)) throw new Error(`remover com regex só existe dentro de lista (${chave} ${a.caminho.join('.')})`)
    }
  }
  const existentes = new Set([...meta.values()].map(m => nomeTabela(m.schema, m.tabela)))
  let migracoes: string | null = null
  const pendenteDeMigracao = (chave: string) => {
    const tab = separa(chave)[0]
    if (existentes.has(tab)) return false
    migracoes ??= lerMigracoes()
    return criadaPorMigracao(tab, migracoes)
  }
  const naoExistem = [
    ...COLUNAS_DE_VOCABULARIO.filter(c => !pendenteDeMigracao(c)), ...COLUNAS_DE_CIDADE,
    ...CAMINHOS_DE_EMPRESA_JSON.map(([c]) => c), ...CAMINHOS_DE_VOCABULARIO_JSON.map(([c]) => c),
  ].filter(c => !meta.has(c))
  if (naoExistem.length > 0) throw new Error(`catálogo de mantidos aponta para colunas que não existem: ${naoExistem.join(', ')}`)

  const faltando: string[] = []
  const pendentes: string[] = []
  for (const chave of [...Object.keys(COLUNAS), ...Object.keys(JSON_COLUNAS)]) {
    if (meta.has(chave)) continue
    if (pendenteDeMigracao(chave)) pendentes.push(chave)
    else faltando.push(chave)
  }
  if (faltando.length > 0) throw new Error(`catálogo aponta para colunas que não existem nem têm migração pendente: ${faltando.join(', ')}`)
  return pendentes
}

/** Colunas com nome suspeito que não têm regra: ficam como estão; a lista vai ao inventário para revisão. */
const NOME_SUSPEITO = /cpf|cnpj|email|nome|tel|fone|cel|whats|cep|endere|logradouro|bairro|numero|complemento|senha|token|secret|api_|key|chave|hash|\bip\b|user_agent|geo|_lat|_lon|payload|raw|json|detalhe|xml|pdf|path|arquivo|observ|descri|motivo|texto|conteudo|titulo|placa|cliente|pagador|favorecido|titular|respons|representante|benefici|autor|documento|mensagem|erro|correcao|justific|cred|login|cookie|sessao|razao|rotulo|resumo|comprovante|url|link|transacao|nsu|autoriza/i

function colunasSuspeitasSemRegra(meta: Map<string, Meta>): string[] {
  const regradas = new Set([...Object.keys(COLUNAS), ...Object.keys(JSON_COLUNAS)])
  const saida: string[] = []
  for (const [chave, m] of meta) {
    if (m.schema === 'auth' && m.tabela !== 'users' && m.tabela !== 'identities') continue
    if (!regradas.has(chave) && NOME_SUSPEITO.test(m.coluna)) saida.push(chave)
  }
  return saida.sort()
}

/** Usuários do seed (CI e uso diário). Os e-mails são os de teste; o CPF deles é reservado para o falso não repetir. */
const USUARIOS_TESTE = montarUsuarios()
const EMAILS_TESTE = USUARIOS_TESTE.map(u => u.email)
const CPFS_TESTE = new Set(USUARIOS_TESTE.flatMap(u => (u.cpf ? [u.cpf] : [])))

/** A cópia crua tem que estar crua: sem e-mail já falso e sem conta de teste do seed (não substitui conta da produção). */
async function conferirCopiaCrua(tx: Tx) {
  const [{ anonimizados }] = await tx<{ anonimizados: number }[]>`
    select count(*)::int as anonimizados from auth.users where email like ${`%@${DOMINIO_FALSO_EMAIL}`}`
  if (anonimizados > 0) throw new Error('cópia já anonimizada (há e-mails em exemplo.invalid): restaure com prod-local/copiar-prod.py e rode de novo')
  const [{ existentes }] = await tx<{ existentes: number }[]>`
    select count(*)::int as existentes from auth.users where email in ${tx(EMAILS_TESTE)}`
  if (existentes > 0) throw new Error(`${existentes} usuário(s) de teste do seed já existem na cópia: o script não substitui conta da produção`)
}

/**
 * Mapa tipo+original → falso, em tabela temporária. É a referência das conferências (some no fim).
 * Colisão entre valores diferentes é resolvida em lote (falsosDoTipo); o unique de tmp_mapa aborta
 * se, mesmo assim, sobrar uma.
 */
async function montarMapa(tx: Tx, meta: Map<string, Meta>): Promise<number> {
  await tx.unsafe(`create temp table tmp_mapa (tipo text not null, orig text not null, fake text not null, primary key (tipo, orig), unique (tipo, fake)) on commit drop`)

  const origens = new Map<TipoFalso, Set<string>>()
  // Valor sem letra nem dígito (vazio, '---') não é dado pessoal e fica como está.
  const adiciona = (tipo: TipoFalso, v: string) => {
    if (!/[A-Za-z0-9]/.test(v)) return
    if (tipo === 'email' && EMAIL_PRESERVADO.test(v)) return
    if (!origens.has(tipo)) origens.set(tipo, new Set())
    origens.get(tipo)!.add(v)
  }
  for (const [chave, regra] of Object.entries(COLUNAS)) {
    if ((regra.k !== 'mapa' && regra.k !== 'mapa_se') || !meta.has(chave)) continue
    const [tab, col] = separa(chave)
    const filtro = regra.k === 'mapa_se' ? ` and ${q(col)}::text ~ ${lit(regra.matches)}` : ''
    for (const r of await tx.unsafe(`select distinct ${q(col)}::text as v from ${tabSql(tab)} where ${q(col)} is not null${filtro}`)) adiciona(regra.tipo, r.v)
  }
  for (const [chave, acoes] of Object.entries(JSON_COLUNAS)) {
    const [tab, col] = separa(chave)
    for (const a of acoes) {
      if (a.acao.k !== 'mapa') continue
      const P = arr(a.caminho)
      const filtro = a.matches ? ` and (${q(col)} #>> ${P}) ~ ${lit(a.matches)}` : ''
      for (const r of await tx.unsafe(`select distinct (${q(col)} #>> ${P}) as v from ${tabSql(tab)} where (${q(col)} #>> ${P}) is not null${filtro}`)) {
        adiciona(a.acao.tipo, r.v)
      }
    }
  }
  for (const r of await tx<{ pix_tipo: string | null; pix_chave: string }[]>`select distinct pix_tipo, pix_chave from public.usuarios_dados where pix_chave is not null`) {
    adiciona(tipoFalsoDaChavePix(r.pix_tipo), r.pix_chave)
  }

  // Identidades numéricas de todos os tipos: um falso de CEP ou telefone não pode repetir um CPF original.
  const numericos = new Set<string>()
  for (const tipo of ['doc', 'tel', 'ie', 'cep'] as const) for (const v of origens.get(tipo) ?? []) numericos.add(identidadeDe(tipo, v))

  let total = 0
  for (const [tipo, valores] of origens) {
    const reservados = new Set<string>(numericos)
    if (tipo === 'doc') for (const c of CPFS_TESTE) reservados.add(c)
    const pares = [...falsosDoTipo(tipo, valores, reservados)]
    for (let i = 0; i < pares.length; i += 2000) {
      const lote = pares.slice(i, i + 2000)
      await tx.unsafe(
        `insert into tmp_mapa (tipo, orig, fake) select * from unnest($1::text[], $2::text[], $3::text[])`,
        [lote.map(() => tipo), lote.map(([o]) => o), lote.map(([, f]) => f)],
      )
    }
    total += pares.length
  }
  console.log(`Mapa de falsos: ${total} valores distintos em ${origens.size} tipos.`)
  return total
}

/** Aplica uma regra a uma coluna comum. Devolve quantas linhas mudaram. */
async function aplicarColuna(tx: Tx, chave: string, regra: Regra, meta: Map<string, Meta>): Promise<number> {
  const [tab, col] = separa(chave)
  const m = meta.get(chave)!
  const T = tabSql(tab)
  const C = q(col)
  const r = await (async () => {
    switch (regra.k) {
      case 'mapa':
        return tx.unsafe(`update ${T} as t set ${C} = m.fake from tmp_mapa m where m.tipo = $1 and t.${C} = m.orig`, [regra.tipo])
      case 'mapa_se':
        return tx.unsafe(`update ${T} as t set ${C} = m.fake from tmp_mapa m where m.tipo = $1 and t.${C} = m.orig and t.${C}::text ~ $2`, [regra.tipo, regra.matches])
      case 'fixo':
        if (m.udt.startsWith('_')) return tx.unsafe(`update ${T} set ${C} = '{}'::${m.udt.slice(1)}[]`)
        return tx.unsafe(`update ${T} set ${C} = $1::text::${q(m.udt)} where ${C} is not null and ${C} is distinct from $1::text::${q(m.udt)}`, [regra.valor])
      case 'texto':
        return tx.unsafe(`update ${T} set ${C} = $1 where ${C} is not null`, [PLACEHOLDER_TEXTO])
      case 'nulo':
        return m.anulavel
          ? tx.unsafe(`update ${T} set ${C} = null where ${C} is not null`)
          : tx.unsafe(`update ${T} set ${C} = $1 where ${C} is not null`, [PLACEHOLDER_GERAL])
      case 'segredo':
        return m.anulavel
          ? tx.unsafe(`update ${T} set ${C} = null where ${C} is not null`)
          : tx.unsafe(`update ${T} set ${C} = '' where ${C} is not null`)
      case 'ruido': {
        const por = `coalesce(t.${q(regra.por)}::text, '')`
        const novo = regra.modo === 'soma'
          ? `round(t.${C} + ((abs(hashtext(${por})::bigint) % 97) + 1), 2)`
          : `round(t.${C} * (1 + ((abs(hashtext(${por})::bigint) % 9) + 1) / 100.0), 4)`
        return tx.unsafe(`update ${T} as t set ${C} = ${novo} where t.${C} is not null`)
      }
      case 'manter':
        return { count: 0 } as { count: number }
      default:
        throw new Error(`regra ${regra.k} não se aplica a coluna comum (${chave})`)
    }
  })()
  return r.count
}

async function aplicarCaminho(tx: Tx, chave: string, a: AcaoJson): Promise<number> {
  const [tab, col] = separa(chave)
  const T = tabSql(tab)
  const C = q(col)
  const lista = dividirCaminhoLista(a.caminho)
  if (lista) return (await tx.unsafe(sqlRemoverDaLista(T, C, lista, a.matches))).count
  const P = arr(a.caminho)
  const acao = a.acao
  let r: { count: number }
  switch (acao.k) {
    case 'remover':
      r = await tx.unsafe(`update ${T} as t set ${C} = t.${C} #- ${P} where t.${C} #> ${P} is not null`)
      break
    case 'mapa':
      r = await tx.unsafe(
        `update ${T} as t set ${C} = jsonb_set(t.${C}, ${P}, to_jsonb(m.fake)) from tmp_mapa m where m.tipo = $1 and (t.${C} #>> ${P}) = m.orig`
          + (a.matches ? ` and (t.${C} #>> ${P}) ~ ${lit(a.matches)}` : ''),
        [acao.tipo],
      )
      break
    case 'fixo':
      r = await tx.unsafe(`update ${T} as t set ${C} = jsonb_set(t.${C}, ${P}, to_jsonb($1::text)) where t.${C} #> ${P} is not null`, [acao.valor])
      break
    case 'texto':
      r = await tx.unsafe(`update ${T} as t set ${C} = jsonb_set(t.${C}, ${P}, to_jsonb($1::text)) where t.${C} #> ${P} is not null`, [PLACEHOLDER_TEXTO])
      break
    default:
      throw new Error(`ação ${acao.k} não se aplica a jsonb (${chave})`)
  }
  return r.count
}

const CASO_PIX = Object.entries(TIPO_PIX_PARA_FALSO).map(([tipo, falso]) => `when ${lit(tipo)} then ${lit(falso)}`).join(' ')
const TIPO_PIX_SQL = `(case %PIX% ${CASO_PIX} else 'pix_aleatoria' end)`

async function aplicarPix(tx: Tx): Promise<number> {
  const r = await tx.unsafe(
    `update public.usuarios_dados as t set pix_chave = m.fake
       from tmp_mapa m
      where m.tipo = ${TIPO_PIX_SQL.replace('%PIX%', 't.pix_tipo')}
        and t.pix_chave = m.orig`,
  )
  return r.count
}

/** Conferências que precisam dos originais (estão no tmp_mapa e nas somas antes). */
async function conferirComOriginais(tx: Tx, meta: Map<string, Meta>, somasAntes: Map<string, { soma: string | null; n: number }>) {
  for (const [chave, regra] of Object.entries(COLUNAS)) {
    if ((regra.k !== 'mapa' && regra.k !== 'mapa_se') || !meta.has(chave)) continue
    const [tab, col] = separa(chave)
    const [{ n }] = await tx.unsafe(`select count(*)::int as n from ${tabSql(tab)} t where t.${q(col)} in (select orig from tmp_mapa where tipo = $1) and t.${q(col)} not in (select fake from tmp_mapa where tipo = $1)`, [regra.tipo])
    conferencia(`0 iguais ao original: ${chave}`, n === 0, n ? `${n} linhas` : undefined)
  }
  for (const [chave, acoes] of Object.entries(JSON_COLUNAS)) {
    const [tab, col] = separa(chave)
    for (const a of acoes.filter(x => x.acao.k === 'mapa')) {
      const [{ n }] = await tx.unsafe(
        `select count(*)::int as n from ${tabSql(tab)} t where (t.${q(col)} #>> ${arr(a.caminho)}) in (select orig from tmp_mapa where tipo = $1) and (t.${q(col)} #>> ${arr(a.caminho)}) not in (select fake from tmp_mapa where tipo = $1)`,
        [(a.acao as { tipo: TipoFalso }).tipo],
      )
      conferencia(`0 iguais ao original: ${chave} ${a.caminho.join('.')}`, n === 0, n ? `${n} linhas` : undefined)
    }
  }
  const [{ n: pixIguais }] = await tx.unsafe(
    `select count(*)::int as n from public.usuarios_dados t join tmp_mapa m on m.orig = t.pix_chave and m.tipo = ${TIPO_PIX_SQL.replace('%PIX%', 't.pix_tipo')}`,
  )
  conferencia('0 iguais ao original: usuarios_dados.pix_chave', pixIguais === 0, pixIguais ? `${pixIguais} linhas` : undefined)

  for (const [chave, antes] of somasAntes) {
    const [tab, col] = separa(chave)
    const [{ depois, n }] = await tx.unsafe(`select sum(${q(col)})::text as depois, count(${q(col)})::int as n from ${tabSql(tab)}`)
    if (antes.n === 0) conferencia(`valores deslocados: ${chave}`, n === 0, 'coluna sem valor: nada a deslocar')
    else conferencia(`valores deslocados: ${chave}`, depois !== antes.soma && n === antes.n)
  }
}

/** Conferências que valem no estado final. */
async function conferirEstadoFinal(tx: Tx, meta: Map<string, Meta>, hash: string, tabelasAuth: string[]) {
  for (const [chave, regra] of Object.entries(COLUNAS)) {
    if (!meta.has(chave)) continue
    if (regra.k !== 'texto' && regra.k !== 'nulo' && regra.k !== 'segredo' && regra.k !== 'fixo') continue
    const [tab, col] = separa(chave)
    const T = tabSql(tab)
    if (regra.k === 'fixo') {
      const [{ n }] = await tx.unsafe(`select count(*)::int as n from ${T} where ${q(col)} is not null and ${q(col)}::text <> $1`, [regra.valor])
      conferencia(`valor fixo: ${chave}`, n === 0, n ? `${n} linhas` : undefined)
      continue
    }
    const aceitos = regra.k === 'texto' ? [PLACEHOLDER_TEXTO] : regra.k === 'nulo' ? [PLACEHOLDER_GERAL, ''] : ['']
    const [{ n }] = await tx.unsafe(`select count(*)::int as n from ${T} where ${q(col)} is not null and ${q(col)}::text not in (${aceitos.map(lit).join(',')})`)
    conferencia(`${regra.k} sem valor real: ${chave}`, n === 0, n ? `${n} linhas` : undefined)
  }
  for (const [chave, acoes] of Object.entries(JSON_COLUNAS)) {
    const [tab, col] = separa(chave)
    for (const a of acoes) {
      const P = arr(a.caminho)
      const lista = dividirCaminhoLista(a.caminho)
      if (lista) {
        const [{ n }] = await tx.unsafe(sqlContarChaveNaLista(tabSql(tab), q(col), lista, a.matches))
        conferencia(`removido: ${chave} ${a.caminho.join('.')}${a.matches ? ' (com regex)' : ''}`, n === 0, n ? `${n} linhas` : undefined)
      } else if (a.acao.k === 'remover') {
        const [{ n }] = await tx.unsafe(`select count(*)::int as n from ${tabSql(tab)} where ${q(col)} #> ${P} is not null`)
        conferencia(`removido: ${chave} ${a.caminho.join('.')}`, n === 0, n ? `${n} linhas` : undefined)
      } else if (a.acao.k === 'fixo' || a.acao.k === 'texto') {
        const valor = a.acao.k === 'fixo' ? a.acao.valor : PLACEHOLDER_TEXTO
        const [{ n }] = await tx.unsafe(
          `select count(*)::int as n from ${tabSql(tab)} where (${q(col)} #>> ${P}) is not null and (${q(col)} #>> ${P}) <> $1`,
          [valor],
        )
        conferencia(`valor fixo/texto: ${chave} ${a.caminho.join('.')}`, n === 0, n ? `${n} linhas` : undefined)
      }
    }
  }
  for (const t of tabelasAuth) {
    const [{ n }] = await tx.unsafe(`select count(*)::int as n from auth.${q(t)}`)
    conferencia(`auth esvaziada: ${t}`, n === 0, n ? `${n} linhas` : undefined)
  }
  // Compara com o hash gerado nesta execução: todo usuário do Auth tem exatamente essa senha.
  const [{ n: senhaErrada }] = await tx.unsafe(`select count(*)::int as n from auth.users where encrypted_password is distinct from $1`, [hash])
  conferencia('senha única nos usuários do Auth', senhaErrada === 0, senhaErrada ? `${senhaErrada} linhas` : undefined)

  const fks = await tx<{ tab: string; nome: string }[]>`
    select conrelid::regclass::text as tab, conname as nome from pg_constraint
     where contype = 'f' and connamespace = 'public'::regnamespace`
  const quebradas: string[] = []
  for (const fk of fks) {
    try {
      // Savepoint: uma FK quebrada não aborta a transação (as conferências seguintes ainda rodam).
      await tx.savepoint(sp => sp.unsafe(`alter table ${fk.tab} validate constraint ${q(fk.nome)}`))
    } catch (e) {
      quebradas.push(`${fk.tab}.${fk.nome}: ${semValores(e instanceof Error ? e.message : String(e))}`)
    }
  }
  conferencia(`chaves estrangeiras válidas (${fks.length})`, quebradas.length === 0, quebradas.join(' | ') || undefined)
}

/**
 * Colunas de empresa mantidas por decisão (inventário §2): CNPJ, CEP, nome e razão social de grupo,
 * loja, adesão, fornecedor e emitente. Um número ou nome de cliente que coincide com um desses valores
 * é dado de empresa, não vazamento; esses valores ficam fora da varredura.
 */
const COLUNAS_DE_EMPRESA: [string, string][] = [
  ['grupos', 'cnpj'], ['grupos', 'nome'], ['grupos', 'razao_social'], ['cnpjs_grupo', 'cnpj'],
  ['lojas', 'cep'], ['lojas', 'nome'],
  ['adesoes_mova', 'cnpj'], ['adesoes_mova', 'sede_cep'], ['adesoes_mova', 'razao_social'], ['adesoes_mova', 'loja'],
  ['motos_fiscal', 'emitente_cnpj'], ['motos_fiscal', 'emitente_nome'],
  ['nfe_recebidas', 'emitente_cnpj'], ['nfe_recebidas', 'emitente_nome'],
  ['notas_entrada', 'fornecedor_cnpj'], ['pecas_vinculo_fornecedor', 'fornecedor_cnpj'],
  ['certificados_digitais', 'cnpj'],
]

/**
 * Varredura do que sobrou, em toda coluna texto ou jsonb de public e auth. Os originais (tmp_mapa)
 * são comparados pelo valor inteiro normalizado: documento, telefone, IE e CEP só por dígitos (pega
 * CPF gravado sem máscara); nome e placa em minúsculas sem espaço nas pontas. Em jsonb, cada folha.
 * Também: CPF e telefone com máscara fora dos falsos, e e-mail fora de exemplo.invalid/teste.meumova.com.
 * Só contagens saem no terminal.
 */
async function varrerResiduos(tx: Tx, meta: Map<string, Meta>): Promise<string[]> {
  const CPF = String.raw`[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2}`
  const TEL = String.raw`\([0-9]{2}\) ?[0-9]{4,5}-[0-9]{4}`
  const EMAIL = String.raw`[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}`
  const EMAIL_OK = String.raw`(exemplo\.invalid|teste\.meumova\.com)$`

  const empresa = COLUNAS_DE_EMPRESA.map(([t, c]) => `select regexp_replace("${c}"::text, '[^0-9]', '', 'g') as d, lower(btrim("${c}"::text)) as t from public."${t}" where "${c}" is not null`).join(' union all ')
  await tx.unsafe(`create temp table tmp_empresa on commit drop as select distinct d, t from (${empresa}) e`)
  await tx.unsafe(`create temp table tmp_digitos (d text primary key) on commit drop`)
  await tx.unsafe(`insert into tmp_digitos select distinct regexp_replace(orig, '[^0-9]', '', 'g') from tmp_mapa
                    where tipo in ('doc', 'tel', 'ie', 'cep') and orig ~ '^[0-9 ./()-]+$'
                      and length(regexp_replace(orig, '[^0-9]', '', 'g')) >= 8
                      and regexp_replace(orig, '[^0-9]', '', 'g') not in (select d from tmp_empresa where length(d) in (8, 14))`)
  // Valor que não é nome de pessoa por decisão (inventário §6): vocabulário e catálogo, cidade e nome de empresa em jsonb.
  // Um original de nome igual a um deles não conta; o mesmo valor em coluna sem regra continua sendo a checagem.
  const mantidos = [
    ...COLUNAS_DE_VOCABULARIO.filter(c => meta.has(c)).map(c => { const [t, col] = separa(c); return `select lower(btrim(${q(col)}::text)) as t from ${tabSql(t)} where ${q(col)} is not null` }),
    ...COLUNAS_DE_CIDADE.map(c => { const [t, col] = separa(c); return `select lower(btrim(${q(col)}::text)) as t from ${tabSql(t)} where ${q(col)} is not null` }),
    ...CAMINHOS_DE_EMPRESA_JSON.map(([c, caminho]) => {
      const [t, col] = separa(c)
      return `select lower(btrim(${q(col)} #>> ${arr(caminho)})) as t from ${tabSql(t)} where ${q(col)} #>> ${arr(caminho)} is not null`
    }),
    ...CAMINHOS_DE_VOCABULARIO_JSON.map(([c, caminho]) => {
      const [t, col] = separa(c)
      const lista = dividirCaminhoLista(caminho)
      if (!lista) throw new Error(`vocabulário em jsonb sem lista: ${c} ${caminho.join('.')}`)
      return `select lower(btrim(valor)) as t from (${sqlValoresDaLista(tabSql(t), q(col), lista)}) v`
    }),
  ]
  await tx.unsafe(`create temp table tmp_mantidos (t text primary key) on commit drop`)
  await tx.unsafe(`insert into tmp_mantidos select distinct t from (${mantidos.join(' union all ')}) m where t <> ''`)
  await tx.unsafe(`create temp table tmp_textos (texto text primary key) on commit drop`)
  await tx.unsafe(`insert into tmp_textos select distinct lower(btrim(orig)) from tmp_mapa
                    where ((tipo = 'nome' and btrim(orig) like '% %' and length(btrim(orig)) >= 6) or (tipo = 'placa' and length(btrim(orig)) >= 7))
                      and lower(btrim(orig)) not in (select t from tmp_empresa)
                      and lower(btrim(orig)) not in (select t from tmp_mantidos)`)

  const porTabela = new Map<string, Meta[]>()
  for (const m of meta.values()) {
    if (!['text', 'character varying', 'jsonb', 'json'].includes(m.tipo)) continue
    const nome = nomeTabela(m.schema, m.tabela)
    if (!porTabela.has(nome)) porTabela.set(nome, [])
    porTabela.get(nome)!.push(m)
  }

  const achados: string[] = []
  for (const [tab, colunas] of porTabela) {
    const T = tabSql(tab)
    const partes: string[] = []
    for (const m of colunas) {
      const c = q(m.coluna)
      const eJson = m.tipo === 'jsonb' || m.tipo === 'json'
      const jsonb = m.tipo === 'json' ? `t.${c}::jsonb` : `t.${c}`
      const de = eJson ? `${T} t cross join lateral jsonb_path_query(${jsonb}, '$.**') fv` : `${T} t`
      const valor = eJson ? `(fv #>> '{}')` : `(t.${c}::text)`
      const sub = {
        dig: `(select count(*) from ${de} join tmp_digitos d on d.d = regexp_replace(${valor}, '[^0-9]', '', 'g') and ${valor} ~ '^[0-9 ./()-]+$')`,
        txt: `(select count(*) from ${de} join tmp_textos x on x.texto = lower(btrim(${valor})))`,
        cpf: `(select count(*) from ${T} t, lateral regexp_matches(t.${c}::text, ${lit(CPF)}, 'g') r where exists (select 1 from tmp_digitos d where d.d = regexp_replace(r[1], '[^0-9]', '', 'g')))`,
        tel: `(select count(*) from ${T} t, lateral regexp_matches(t.${c}::text, ${lit(TEL)}, 'g') r where exists (select 1 from tmp_digitos d where d.d = regexp_replace(r[1], '[^0-9]', '', 'g')))`,
        email: `(select count(*) from ${T} t, lateral regexp_matches(t.${c}::text, ${lit(EMAIL)}, 'g') r where r[1] !~* ${lit(EMAIL_OK)})`,
      }
      for (const [k, s] of Object.entries(sub)) partes.push(`${s}::int as ${q(`${m.coluna}__${k}`)}`)
    }
    const [linha] = await tx.unsafe(`select ${partes.join(', ')}`)
    for (const m of colunas) {
      const k = (s: string) => linha[`${m.coluna}__${s}`] as number
      const total = k('dig') + k('txt') + k('cpf') + k('tel') + k('email')
      if (total > 0) achados.push(`${tab}.${m.coluna}: doc/ie/cep=${k('dig')} nome/placa=${k('txt')} cpf=${k('cpf')} tel=${k('tel')} email=${k('email')}`)
    }
  }
  return achados
}

/** Usuários do seed (CI e uso diário), ligados a lojas da réplica. */
async function inserirUsuariosTeste(tx: Tx, senhaHash: string): Promise<number> {
  const gruposReais = await tx<{ id: string; conta_id: string | null }[]>`select id, conta_id from public.grupos order by nome`
  if (gruposReais.length === 0) throw new Error('réplica sem grupos: não dá para ligar os usuários de teste')
  const lojasReais = await tx<{ id: string; grupo_id: string }[]>`select id, grupo_id from public.lojas order by nome`

  let criados = 0
  for (const u of USUARIOS_TESTE) {
    let lojaId: string | null = null
    let contaId: string | null = null
    if (u.loja) {
      const idx = GRUPOS.findIndex(g => g.chave === grupoDaLoja(u.loja!))
      const grupo = gruposReais[idx % gruposReais.length]
      const loja = lojasReais.find(l => l.grupo_id === grupo.id)
      if (!loja) throw new Error('grupo da réplica sem loja para os usuários de teste')
      lojaId = loja.id
      contaId = grupo.conta_id
    }
    if (u.papel === 'admin_geral') contaId = null

    const [usuario] = await tx<{ id: string }[]>`
      insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
                              raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                              confirmation_token, recovery_token, email_change_token_new, email_change,
                              is_sso_user, is_anonymous)
      values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
              ${u.email}, ${senhaHash}, now(), '{"provider":"email","providers":["email"]}', '{}', now(), now(),
              '', '', '', '', false, false)
      returning id`
    await tx`
      insert into auth.identities (id, user_id, identity_data, provider, provider_id, created_at, updated_at)
      values (gen_random_uuid(), ${usuario.id}, jsonb_build_object('sub', ${usuario.id}::text, 'email', ${u.email}::text, 'email_verified', true),
              'email', ${usuario.id}::text, now(), now())`
    await tx`
      insert into public.usuarios (id, nome, email, papel, loja_id, aprova_pagamento_sensivel, conta_id)
      values (${usuario.id}, ${u.nome}, ${u.email}, ${u.papel}::papel, ${lojaId}, ${u.aprovaPagamentoSensivel}, ${contaId})`
    if (u.cpf) {
      await tx`
        insert into public.usuarios_dados (usuario_id, cpf, pix_tipo, pix_chave, data_nascimento)
        values (${usuario.id}, ${u.cpf}, 'email', ${u.email}, '1990-01-15')`
    }
    criados++
  }
  return criados
}

async function executar() {
  const sql = postgres(DATABASE_URL!, { max: 1, prepare: false, connect_timeout: 15 })
  try {
    await sql.begin(async tx => {
      const [{ marca }] = await tx<{ marca: boolean }[]>`select to_regclass(${TABELA_MARCA_COPIA_LOCAL}::text) is not null as marca`
      const recusa = motivoRecusaCopiaLocal(alvo, marca)
      if (recusa) throw new Error(`Recusado: ${recusa}`)

      const meta = await carregarMeta(tx)
      const pendentes = validarCatalogo(meta)
      await conferirCopiaCrua(tx)
      const tabelas = tabelasContadas(meta)
      const tabelasAuth = tabelasAuthEsvaziadas(meta)
      const suspeitas = colunasSuspeitasSemRegra(meta)
      const antes = await contar(tx, tabelas)
      console.log('Anonimizando a partir dos dados originais.')

      const aplicado: Record<string, number> = {}
      const soma = (k: string, n: number) => { aplicado[k] = (aplicado[k] ?? 0) + n }
      const somasAntes = new Map<string, { soma: string | null; n: number }>()

      await montarMapa(tx, meta)
      for (const [chave, regra] of Object.entries(COLUNAS)) {
        if (regra.k === 'pix' || regra.k === 'senha_teste' || !meta.has(chave)) continue
        if (regra.k === 'ruido') {
          const [tab, col] = separa(chave)
          const [{ s, n }] = await tx.unsafe(`select sum(${q(col)})::text as s, count(${q(col)})::int as n from ${tabSql(tab)}`)
          somasAntes.set(chave, { soma: s, n })
        }
        soma(regra.k, await aplicarColuna(tx, chave, regra, meta))
      }
      for (const [chave, acoes] of Object.entries(JSON_COLUNAS)) {
        for (const a of acoes) soma(`json.${a.acao.k}`, await aplicarCaminho(tx, chave, a))
      }
      soma('pix', await aplicarPix(tx))
      // forma_pagamento guarda o nome do cliente em vendas (513 na produção; sem regra no catálogo). Só nome de
      // duas palavras ou mais: 'Pix' e 'Dinheiro' são forma de pagamento, não nome.
      soma('nome_em_coluna_sem_regra', (await tx.unsafe(`update vendas v set forma_pagamento = m.fake from tmp_mapa m where m.tipo = 'nome' and m.orig like '% %' and m.orig = v.forma_pagamento`)).count)

      const [{ h }] = await tx<{ h: string }[]>`select extensions.crypt(${SENHA!}, extensions.gen_salt('bf', 10)) as h`
      const hash = h
      soma('senha_teste', (await tx.unsafe(`update auth.users set encrypted_password = $1`, [hash])).count)

      let linhasAuth = 0
      for (const t of tabelasAuth) linhasAuth += (await tx.unsafe(`select count(*)::int as n from auth.${q(t)}`))[0].n
      if (tabelasAuth.length > 0) await tx.unsafe(`truncate ${tabelasAuth.map(t => `auth.${q(t)}`).join(', ')}`)
      soma('auth_esvaziadas', linhasAuth)

      const criados = await inserirUsuariosTeste(tx, hash)
      console.log(`Usuários de teste criados: ${criados}.`)

      const depois = await contar(tx, tabelas)
      const novasLinhas = new Map<string, number>([
        ['auth.users', criados], ['auth.identities', criados], ['usuarios', criados],
        ['usuarios_dados', USUARIOS_TESTE.filter(u => u.cpf).length],
      ])
      for (const t of tabelas) {
        const esperado = antes.get(t)! + (novasLinhas.get(t) ?? 0)
        conferencia(`contagem igual: ${t}`, depois.get(t) === esperado, depois.get(t) === esperado ? undefined : `antes ${antes.get(t)}, depois ${depois.get(t)}, esperado ${esperado}`)
      }

      await conferirComOriginais(tx, meta, somasAntes)
      await conferirEstadoFinal(tx, meta, hash, tabelasAuth)
      const residuos = await varrerResiduos(tx, meta)
      conferencia('varredura: sem original, sem CPF/telefone com máscara de original, sem e-mail real', residuos.length === 0, residuos.join(' | ') || undefined)

      const falhas = resultados.filter(r => !r.ok)
      console.log(`\nAplicado (linhas por regra): ${JSON.stringify(aplicado)}`)
      console.log(`Regras pendentes de migração (a tabela ainda não existe na cópia): ${pendentes.join(', ') || 'nenhuma'}`)
      console.log(`Colunas com nome suspeito sem regra (mantidas; revisar): ${suspeitas.length}`)
      console.log(suspeitas.join(', '))
      console.log(`\nConferências: ${resultados.length - falhas.length}/${resultados.length} ok`)
      for (const f of falhas) console.log(`  FALHOU: ${f.nome}${f.detalhe ? ` (${f.detalhe})` : ''}`)
      if (falhas.length > 0) throw new Error('conferência falhou: nada foi gravado')
      if (simular) throw new SimulacaoConcluida('simulação')
    })
    console.log('COMMIT feito.')
  } catch (e) {
    if (e instanceof SimulacaoConcluida) console.log('--simular: ROLLBACK, nada gravado.')
    else {
      console.error('FALHOU:', semValores(e instanceof Error ? e.message : String(e)))
      process.exitCode = 1
    }
  } finally {
    await sql.end({ timeout: 5 })
  }
}

executar().catch(e => {
  console.error('FALHOU:', semValores(e instanceof Error ? e.message : String(e)))
  process.exit(1)
})
