import { and, eq, inArray, or, sql, type AnyColumn, type SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { db } from '@/lib/db'
import { cnpjsGrupo, contas, grupos, lojas, motos } from '@/lib/db/schema'
import { plural } from '@/lib/texto'
import { classificacaoIbsCbsValida } from './ibscbs'

type Executor = Pick<typeof db, 'execute'>

const linhas = async <T>(exec: Executor, q: SQL) => ((await exec.execute(q)) as unknown as { rows: T[] }).rows

export type GrupoEmissor = {
  /** Grupo cujo CNPJ emite a NF de saída. */
  grupoId: string
  /** CNPJ que emite (`cnpjs_grupo.id`): a config da Nota Gateway é por CNPJ. */
  cnpjGrupoId: string
  cnpj: string
  razaoSocial: string | null
  /** Grupo da loja da venda: é nele que a permissão do usuário se confere. */
  grupoDaLojaId: string
  /** O CNPJ que emite não é o da loja da venda. */
  outroCnpj: boolean
}

type LinhaDoEmissor = {
  grupoDaLojaId: string; cnpjLojaId: string | null; cnpjLoja: string | null; razaoSocialLoja: string | null
  entradaId: string | null; cnpjEntradaId: string | null; cnpjEntrada: string | null; razaoSocialEntrada: string | null
}

/**
 * Regra pura. Com o CNPJ de entrada da moto (no grupo de entrada, ou no da loja), é ele que emite;
 * senão, o CNPJ da loja. Sem nenhum dos dois (CD fora do grupo de entrada), a moto não tem emissor.
 * Contrato: o chamador passa só motos da Conta da loja (os joins exigem essa Conta).
 */
function grupoEmissorDaLinha(r: LinhaDoEmissor): GrupoEmissor | null {
  if (r.cnpjEntradaId && r.cnpjEntrada != null) {
    const grupoId = r.entradaId ?? r.grupoDaLojaId
    return { grupoId, cnpjGrupoId: r.cnpjEntradaId, cnpj: r.cnpjEntrada, razaoSocial: r.razaoSocialEntrada, grupoDaLojaId: r.grupoDaLojaId, outroCnpj: r.cnpjEntradaId !== r.cnpjLojaId }
  }
  if (!r.cnpjLojaId || r.cnpjLoja == null) return null
  return { grupoId: r.grupoDaLojaId, cnpjGrupoId: r.cnpjLojaId, cnpj: r.cnpjLoja, razaoSocial: r.razaoSocialLoja, grupoDaLojaId: r.grupoDaLojaId, outroCnpj: false }
}

/** O grupo de entrada da moto só vale se é da Conta da loja e a Conta liga a transferência entre grupos. A consulta junta `motos` e `contas` sem alias. */
export const grupoDeEntradaQueVale = (entrada: { id: AnyColumn; contaId: AnyColumn }, daLoja: { contaId: AnyColumn }) =>
  and(eq(entrada.id, motos.grupoEntradaId), eq(entrada.contaId, daLoja.contaId), eq(contas.transferenciaEntreGrupos, true))

/** O CNPJ de entrada da moto só vale se é do grupo de entrada ou do grupo da loja: nunca de outra Conta (R-f), se `entrada` foi juntada por `grupoDeEntradaQueVale`. `motos` sem alias. */
export const cnpjDeEntradaQueVale = (cnpj: { id: AnyColumn; grupoId: AnyColumn }, entrada: { id: AnyColumn }, daLoja: { id: AnyColumn }) =>
  and(eq(cnpj.id, motos.cnpjEntradaId), or(eq(cnpj.grupoId, entrada.id), eq(cnpj.grupoId, daLoja.id)))

/** O id do CNPJ que emite a moto, a forma em SQL de `grupoEmissorDaLinha`: o de entrada, se vale; senão, o da loja (`lojas` sem alias). */
export const cnpjEmissorDaMoto = (cnpjDeEntrada: { id: AnyColumn }) => sql`coalesce(${cnpjDeEntrada.id}, ${lojas.cnpjGrupoId})`

/**
 * Grupo emissor de cada moto da lista, na loja da venda: um SELECT para a lista inteira (a tela
 * do vendedor decide o botão venda por venda, #535). Moto que não aparece no retorno não tem emissor.
 */
export async function grupoEmissorDasMotos(lojaIdDaVenda: string, motoIds: string[], exec: Pick<typeof db, 'select'> = db): Promise<Map<string, GrupoEmissor>> {
  if (motoIds.length === 0) return new Map()
  const ge = alias(grupos, 'ge')
  const ce = alias(cnpjsGrupo, 'ce')
  const cl = alias(cnpjsGrupo, 'cl')
  const linhas = await exec.select({
    motoId: motos.id,
    grupoDaLojaId: grupos.id, cnpjLojaId: cl.id, cnpjLoja: cl.cnpj, razaoSocialLoja: cl.razaoSocial,
    entradaId: ge.id, cnpjEntradaId: ce.id, cnpjEntrada: ce.cnpj, razaoSocialEntrada: ce.razaoSocial,
  })
    .from(motos)
    .innerJoin(lojas, eq(lojas.id, lojaIdDaVenda))
    .innerJoin(grupos, eq(grupos.id, lojas.grupoId))
    .innerJoin(contas, eq(contas.id, grupos.contaId))
    .leftJoin(ge, grupoDeEntradaQueVale(ge, grupos))
    .leftJoin(ce, cnpjDeEntradaQueVale(ce, ge, grupos))
    .leftJoin(cl, eq(cl.id, lojas.cnpjGrupoId))
    .where(inArray(motos.id, motoIds))
  return new Map(linhas.flatMap(r => {
    const e = grupoEmissorDaLinha(r)
    return e ? [[r.motoId, e] as const] : []
  }))
}

/**
 * A NF de saída sai pelo CNPJ que comprou a moto (#552): o CNPJ de entrada da moto, quando ele é do
 * grupo da loja ou, com a chave de transferência da Conta ligada, do grupo de entrada da mesma Conta.
 * Em qualquer outro caso, o CNPJ da loja, como antes.
 */
export async function grupoEmissorDaVenda(motoId: string, lojaIdDaVenda: string, exec: Pick<typeof db, 'select'> = db): Promise<GrupoEmissor | null> {
  return (await grupoEmissorDasMotos(lojaIdDaVenda, [motoId], exec)).get(motoId) ?? null
}

/** Faltas de "pronto para emitir": a frase da recusa, a guarda de corrida e a lista de Notas fiscais usam estes textos, sem repeti-los. */
export const SEM_CERTIFICADO_A1 = 'sem certificado A1 válido'
export const SEM_EMPRESA_NOTA_GATEWAY = 'sem empresa na Nota Gateway'
export const SEM_REGRA_FISCAL = 'sem regra fiscal'
export const SEM_CLASSIFICACAO_IBSCBS = 'sem classificação tributária do IBS/CBS na regra fiscal'

/**
 * O que a emissão e o checklist "O que falta" leem do CNPJ emissor, numa consulta só. `a1` é nulo quando
 * o CNPJ não tem linha de A1 (o grupo pode ter o A1 de outro CNPJ).
 */
export type EstadoDoCnpjParaEmitir = {
  /** `validoAte` é o dia (AAAA-MM-DD, em Brasília): o do aviso de vencimento e o da recusa do A1 vencido no envio. */
  a1: { titular: string; validoAte: string; valido: boolean } | null
  empresa: boolean
  regra: boolean
  /** A regra existe com a classificação do IBS/CBS válida; sem regra, é falso. */
  classificacaoIbsCbs: boolean
}

/** Um CNPJ do grupo: o par que a config, a regra e o A1 amarram (FK composta com o grupo). */
export type ParDoCnpj = { grupoId: string; cnpjGrupoId: string }

/**
 * O estado de vários CNPJs numa consulta só, na ordem dos pares: um estado por par, mesmo sem A1.
 * A lista de Notas fiscais lê o selo por aqui; a emissão e o checklist, pela versão de um CNPJ só, que é
 * esta com um par. Os ids entram por `sql.param`: um array solto no `sql` viraria `($1,$2)` e quebraria o cast.
 */
export async function estadosDosCnpjsParaEmitir(pares: ParDoCnpj[], exec: Executor = db): Promise<EstadoDoCnpjParaEmitir[]> {
  if (pares.length === 0) return []
  const rows = await linhas<{ temA1: boolean; titular: string; validoAte: string; valido: boolean; empresa: boolean; regra: boolean; classTribIbsCbs: string | null }>(exec, sql`
    select
      d.grupo_id is not null as "temA1", d.titular, to_char(d.valido_ate at time zone 'America/Sao_Paulo', 'YYYY-MM-DD') as "validoAte", d.valido_ate > now() as valido,
      exists (select 1 from notagateway_config n where n.grupo_id = p.grupo_id and n.cnpj_grupo_id = p.cnpj_grupo_id and coalesce(n.empresa_id, '') <> '') as empresa,
      exists (select 1 from regras_fiscais_saida r where r.grupo_id = p.grupo_id and r.cnpj_grupo_id = p.cnpj_grupo_id) as regra,
      (select r.class_trib_ibscbs from regras_fiscais_saida r where r.grupo_id = p.grupo_id and r.cnpj_grupo_id = p.cnpj_grupo_id) as "classTribIbsCbs"
    from unnest(${sql.param(pares.map(p => p.grupoId))}::uuid[], ${sql.param(pares.map(p => p.cnpjGrupoId))}::uuid[]) with ordinality as p(grupo_id, cnpj_grupo_id, ordem)
    left join certificados_digitais d on d.grupo_id = p.grupo_id and d.cnpj_grupo_id = p.cnpj_grupo_id
    order by p.ordem`)
  // Estado e CNPJ casam pela posição: uma linha a mais (dois A1 no mesmo CNPJ, se o unique do A1 por CNPJ cair)
  // deslocaria o estado de todos os CNPJs seguintes, e a lista mostraria "pronto" para quem não está.
  if (rows.length !== pares.length) {
    throw new Error(`Estados dos CNPJs: a consulta devolveu ${plural(rows.length, 'linha', 'linhas')} para ${plural(pares.length, 'CNPJ', 'CNPJs')}; o lote casa linha e CNPJ pela posição e precisa de uma por CNPJ (dois A1 no mesmo CNPJ?)`)
  }
  return rows.map(r => ({
    a1: r.temA1 ? { titular: r.titular, validoAte: r.validoAte, valido: r.valido } : null,
    empresa: !!r.empresa,
    regra: !!r.regra,
    classificacaoIbsCbs: classificacaoIbsCbsValida(r.classTribIbsCbs),
  }))
}

export async function estadoDoCnpjParaEmitir(grupoId: string, cnpjGrupoId: string, exec: Executor = db): Promise<EstadoDoCnpjParaEmitir> {
  return (await estadosDosCnpjsParaEmitir([{ grupoId, cnpjGrupoId }], exec))[0]
}

// Regra pura: as faltas do estado, na ordem de sempre; vazio = pronto para emitir.
export function faltasDe(e: EstadoDoCnpjParaEmitir): string[] {
  const faltas: string[] = []
  if (!e.a1?.valido) faltas.push(SEM_CERTIFICADO_A1)
  if (!e.empresa) faltas.push(SEM_EMPRESA_NOTA_GATEWAY)
  if (!e.regra) faltas.push(SEM_REGRA_FISCAL)
  else if (!e.classificacaoIbsCbs) faltas.push(SEM_CLASSIFICACAO_IBSCBS)
  return faltas
}

/**
 * Faltas para "pronto para emitir" (A1, empresa na Nota Gateway, regra fiscal com a classificação do IBS/CBS); vazio = pronto.
 * Todos são do CNPJ emissor: o A1 de outro CNPJ do grupo não conta para este.
 */
export async function faltasParaEmitir(grupoId: string, cnpjGrupoId: string, exec: Executor = db): Promise<string[]> {
  return faltasDe(await estadoDoCnpjParaEmitir(grupoId, cnpjGrupoId, exec))
}
