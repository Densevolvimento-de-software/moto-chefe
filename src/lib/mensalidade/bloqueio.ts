import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { grupos, lojas, mensalidades } from '@/lib/db/schema'
import { hojeBrt } from '@/lib/data-venda'
import { deveCairNaTela, lojasBloqueadas, valorAtualizado, veFaixaDaMensalidade, type TipoCobranca } from './regras'
import { lojaQuePaga } from './regime'

type Executor = Pick<typeof db, 'select'>

// Qualificado à mão: sem join, ${mensalidades.grupoId} sairia "grupo_id" e casaria com
// a coluna da subconsulta (AGENTS.md, armadilhas do Drizzle).
const naoIsento = sql`not exists (
  select 1 from mensalidade_config c where c.grupo_id = ${sql.raw('"mensalidades"."grupo_id"')} and c.isento
)`

// Ids das lojas do grupo da cobrança que pagam (#704): ativas, com a ficha ligada e o valor mensal, como em `lojasCobraveis`
// (gerar.ts). Vêm na mesma consulta das abertas: o layout roda em toda página.
const pagantesDoGrupo = sql<string[]>`coalesce((
  select array_agg(l.id::text) from lojas l join adesoes_mova a on a.loja_id = l.id
  where l.grupo_id = ${sql.raw('"mensalidades"."grupo_id"')} and ${lojaQuePaga} and a.valor_mensal is not null
), '{}')`

/**
 * Mensalidades em aberto que contam para cobrança e bloqueio: grupo isento fica de
 * fora. É o único lugar da regra; layout, /mensalidade e o botão Pagar passam por aqui. Cada linha traz o nome da
 * loja da cobrança e as lojas que pagam no grupo dela (`pagantes`), do que a regra de quem cai na tela precisa.
 */
export async function abertasCobraveis(
  filtro: { grupoIds: string[]; mensalidadeId?: string },
  exec: Executor = db,
) {
  if (filtro.grupoIds.length === 0) return []
  return exec.select({ m: mensalidades, grupoNome: grupos.nome, lojaNome: lojas.nome, pagantes: pagantesDoGrupo })
    .from(mensalidades)
    .innerJoin(grupos, eq(grupos.id, mensalidades.grupoId))
    .innerJoin(lojas, and(eq(lojas.id, mensalidades.lojaId), eq(lojas.grupoId, mensalidades.grupoId)))
    .where(and(
      inArray(mensalidades.grupoId, filtro.grupoIds),
      eq(mensalidades.status, 'aberta'),
      filtro.mensalidadeId ? eq(mensalidades.id, filtro.mensalidadeId) : undefined,
      naoIsento,
    ))
    .orderBy(asc(mensalidades.vencimento), asc(grupos.nome), asc(lojas.nome))
}

export type AbertaCobravel = Awaited<ReturnType<typeof abertasCobraveis>>[number]

/** Uma loja do grupo ativo com cobrança em aberto, para a faixa do topo: a cobrança mais antiga dela, com o valor do dia. */
export type LojaEmAberto = { lojaId: string; nome: string; tipo: TipoCobranca; vencimento: string; total: number; bloqueada: boolean }

export type SituacaoMensalidade = {
  /** ESTE usuário cai na /mensalidade (`deveCairNaTela`): o sócio, só se nenhuma loja que paga está em dia; os demais, se a própria loja está bloqueada. */
  bloqueado: boolean
  /** Lojas do grupo ativo com cobrança em aberto: as bloqueadas primeiro, depois a mais antiga. Vazio para quem não vê a faixa. */
  lojas: LojaEmAberto[]
  /** Grupo de uma loja só: as lojas que pagam e as com cobrança em aberto, juntas, são uma. A faixa e o topo da /mensalidade citam o grupo, como antes de ser por loja. */
  unico: boolean
  /** Outros grupos que o usuário enxerga com mensalidade em aberto (variante B, 19/10/2026); "bloqueado" é o sócio cair neles. */
  outros: { nome: string; bloqueado: boolean }[]
}

export const SEM_MENSALIDADE: SituacaoMensalidade = { bloqueado: false, lojas: [], unico: false, outros: [] }

type UsuarioDaMensalidade = { papel: string; papelReal: string; lojaId: string | null }

/**
 * O sócio cairia na /mensalidade deste grupo? As `linhas` são só as dele. Vale para o "(bloqueado)" dos outros grupos da faixa e
 * para o acesso liberado do admin_rede (grupos-liberados.ts).
 */
export function socioCaiNoGrupo(linhas: AbertaCobravel[], hoje: string): boolean {
  return deveCairNaTela({ papel: 'admin_socio', lojaId: null }, { abertas: linhas.map(l => l.m), pagantes: linhas[0]?.pagantes ?? [] }, hoje)
}

/**
 * A situação do usuário a partir das cobranças em aberto do grupo ativo e dos outros grupos que ele enxerga. Layout e /mensalidade
 * decidem por esta função, que usa a regra de quem cai na tela.
 */
export function situacaoDasAbertas(linhas: AbertaCobravel[], grupoAtivoId: string, usuario: UsuarioDaMensalidade, hoje: string): SituacaoMensalidade {
  const porGrupo = Map.groupBy(linhas, l => l.m.grupoId)
  const doAtivo = porGrupo.get(grupoAtivoId) ?? []
  const abertas = doAtivo.map(l => l.m)
  const pagantes = doAtivo[0]?.pagantes ?? []
  const situacao = {
    bloqueado: deveCairNaTela(usuario, { abertas, pagantes }, hoje),
    unico: new Set([...pagantes, ...abertas.map(a => a.lojaId)]).size === 1,
  }
  if (!veFaixaDaMensalidade(usuario)) return { ...situacao, lojas: [], outros: [] }

  const bloqueadas = lojasBloqueadas(abertas, hoje)
  const lojasEmAberto = [...Map.groupBy(doAtivo, l => l.m.lojaId)].map(([lojaId, daLoja]): LojaEmAberto => {
    const [maisAntiga] = daLoja // a leitura vem por vencimento: a primeira de cada loja é a mais antiga
    return {
      lojaId, nome: maisAntiga.lojaNome, tipo: maisAntiga.m.tipo, vencimento: maisAntiga.m.vencimento,
      total: valorAtualizado(maisAntiga.m, hoje).total, bloqueada: bloqueadas.has(lojaId),
    }
  }).sort((a, b) => Number(b.bloqueada) - Number(a.bloqueada)) // estável: as bloqueadas primeiro, e a loja com a cobrança mais antiga na frente
  const outros = [...porGrupo].filter(([id]) => id !== grupoAtivoId).map(([, g]) => ({ nome: g[0].grupoNome, bloqueado: socioCaiNoGrupo(g, hoje) }))
  return { ...situacao, lojas: lojasEmAberto, outros }
}

/**
 * Mensalidades em aberto do grupo ativo e dos outros grupos visíveis, numa consulta só:
 * roda no layout em toda página.
 */
export async function situacaoMensalidade(
  grupoAtivoId: string, gruposVisiveis: string[], usuario: UsuarioDaMensalidade, agora: Date = new Date(), exec: Executor = db,
): Promise<SituacaoMensalidade> {
  const ids = gruposVisiveis.includes(grupoAtivoId) ? gruposVisiveis : [grupoAtivoId, ...gruposVisiveis]
  return situacaoDasAbertas(await abertasCobraveis({ grupoIds: ids }, exec), grupoAtivoId, usuario, hojeBrt(agora))
}
