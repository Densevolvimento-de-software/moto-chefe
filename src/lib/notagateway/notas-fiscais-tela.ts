import { and, eq, inArray, sql, type AnyColumn } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { db } from '@/lib/db'
import { cnpjsGrupo, contas, grupos, lojas, motos, motosFiscal, notagatewayConfig } from '@/lib/db/schema'
import { listarGruposVisiveis } from '@/lib/grupo'
import { motoNaoArquivada } from '@/lib/queries/showroom'
import { ADMINS } from '@/lib/navegacao'
import { ambienteDaNg } from './ambiente'
import { estadosDosCnpjsParaEmitir, faltasDe } from './grupo-emissor'

// Lista de CNPJs de /admin/notas-fiscais (#628): uma linha por CNPJ ativo dos grupos que o usuário vê. Sem `empresaId`,
// token nem titular do A1: a tela só sabe se existem. O selo "pronto" sai das mesmas faltas que a emissão confere
// (`faltasDe`), nunca de uma regra repetida na tela.

type Executor = Pick<typeof db, 'select' | 'execute'>

export type LinhaCnpj = {
  cnpjGrupoId: string
  cnpj: string
  razaoSocial: string | null
  /** Só as lojas ativas que usam o CNPJ. */
  lojas: string[]
  /** Nulo quando o CNPJ não tem A1: o A1 de outro CNPJ do grupo não conta para este. */
  a1: { validoAte: string; valido: boolean } | null
  /** Nulo quando o CNPJ não tem empresa na Nota Gateway. */
  ng: { ambiente: 'Homologacao' | 'Producao' } | null
  regra: boolean
  logoEnviadaEm: string | null
  fichas: { total: number; comFicha: number }
  /** As faltas de "pronto para emitir", como na emissão; vazio = pronto. */
  faltas: string[]
}

export type GrupoDaTela = { grupoId: string; grupoNome: string; contaNome: string; cnpjs: LinhaCnpj[] }

/** A Conta do escopo no `where`; nula é só do admin_geral, que vê todas. */
const daContaDoEscopo = (contaDoGrupo: AnyColumn, contaDoEscopo: string | null) => (contaDoEscopo === null ? undefined : eq(contaDoGrupo, contaDoEscopo))

/**
 * Motos em estoque (disponíveis e não arquivadas) de cada CNPJ e quantas já têm ficha fiscal, numa consulta só. Conta o CNPJ
 * que emite a moto: o de entrada e, sem ele, o da loja (a regra de `grupoEmissorDaLinha`, repetida aqui porque ela não agrega).
 * A Conta entra no `where`: a loja e o CNPJ são da mesma Conta, e a do escopo; moto com CNPJ de entrada de outra Conta não conta.
 */
async function fichasDosCnpjs(cnpjIds: string[], contaDoEscopo: string | null, exec: Executor) {
  if (cnpjIds.length === 0) return new Map<string, { total: number; comFicha: number }>()
  const grupoDaLoja = alias(grupos, 'grupo_da_loja')
  const grupoDoCnpj = alias(grupos, 'grupo_do_cnpj')
  const rows = await exec
    .select({ cnpjGrupoId: cnpjsGrupo.id, total: sql<number>`count(*)::int`, comFicha: sql<number>`count(${motosFiscal.motoId})::int` })
    .from(motos)
    .innerJoin(lojas, eq(lojas.id, motos.lojaId))
    .innerJoin(grupoDaLoja, eq(grupoDaLoja.id, lojas.grupoId))
    .innerJoin(cnpjsGrupo, eq(cnpjsGrupo.id, sql`coalesce(${motos.cnpjEntradaId}, ${lojas.cnpjGrupoId})`))
    .innerJoin(grupoDoCnpj, eq(grupoDoCnpj.id, cnpjsGrupo.grupoId))
    .leftJoin(motosFiscal, eq(motosFiscal.motoId, motos.id))
    .where(and(
      eq(motos.disponibilidade, 'disponivel'), motoNaoArquivada(), inArray(cnpjsGrupo.id, cnpjIds),
      eq(grupoDaLoja.contaId, grupoDoCnpj.contaId), daContaDoEscopo(grupoDoCnpj.contaId, contaDoEscopo),
    ))
    .groupBy(cnpjsGrupo.id)
  return new Map(rows.map(r => [r.cnpjGrupoId, { total: r.total, comFicha: r.comFicha }]))
}

/**
 * Os grupos dados, cada um com os seus CNPJs ativos, em 2 consultas (os dados e o estado de prontidão), qualquer
 * que seja o número de grupos. `contaDoEscopo` é a Conta do usuário; nulo é só o admin_geral, que vê todas. Grupo de
 * outra Conta que venha nos ids não volta: a Conta está na consulta, não depende de quem montou a lista de ids.
 * Grupo sem CNPJ ativo volta com `cnpjs` vazio.
 */
export async function linhasDosGrupos(grupoIds: string[], contaDoEscopo: string | null, exec: Executor = db): Promise<GrupoDaTela[]> {
  if (grupoIds.length === 0) return []
  const rows = await exec
    .select({
      grupoId: grupos.id,
      grupoNome: grupos.nome,
      contaNome: contas.nome,
      cnpjGrupoId: cnpjsGrupo.id,
      cnpj: cnpjsGrupo.cnpj,
      razaoSocial: cnpjsGrupo.razaoSocial,
      ambiente: notagatewayConfig.ambiente,
      logoEnviadaEm: notagatewayConfig.logoEnviadaEm,
      lojas: sql<string[]>`coalesce(array_agg(${lojas.nome} order by ${lojas.nome}) filter (where ${lojas.id} is not null), '{}')`,
    })
    .from(grupos)
    .innerJoin(contas, eq(contas.id, grupos.contaId))
    .leftJoin(cnpjsGrupo, and(eq(cnpjsGrupo.grupoId, grupos.id), eq(cnpjsGrupo.ativo, true)))
    .leftJoin(notagatewayConfig, and(eq(notagatewayConfig.grupoId, cnpjsGrupo.grupoId), eq(notagatewayConfig.cnpjGrupoId, cnpjsGrupo.id)))
    .leftJoin(lojas, and(eq(lojas.grupoId, cnpjsGrupo.grupoId), eq(lojas.cnpjGrupoId, cnpjsGrupo.id), eq(lojas.ativa, true)))
    .where(and(inArray(grupos.id, grupoIds), daContaDoEscopo(grupos.contaId, contaDoEscopo)))
    .groupBy(grupos.id, grupos.nome, contas.nome, cnpjsGrupo.id, cnpjsGrupo.cnpj, cnpjsGrupo.razaoSocial, notagatewayConfig.ambiente, notagatewayConfig.logoEnviadaEm)
    .orderBy(grupos.nome, grupos.id, cnpjsGrupo.cnpj)

  const doCnpj = rows.flatMap(r => (r.cnpjGrupoId !== null && r.cnpj !== null ? [{ ...r, cnpjGrupoId: r.cnpjGrupoId, cnpj: r.cnpj }] : []))
  const estados = await estadosDosCnpjsParaEmitir(doCnpj.map(r => ({ grupoId: r.grupoId, cnpjGrupoId: r.cnpjGrupoId })), exec)
  const fichas = await fichasDosCnpjs(doCnpj.map(r => r.cnpjGrupoId), contaDoEscopo, exec)

  const porGrupo = new Map<string, GrupoDaTela>()
  for (const r of rows) {
    if (!porGrupo.has(r.grupoId)) porGrupo.set(r.grupoId, { grupoId: r.grupoId, grupoNome: r.grupoNome, contaNome: r.contaNome, cnpjs: [] })
  }
  doCnpj.forEach((r, i) => {
    const e = estados[i]
    porGrupo.get(r.grupoId)!.cnpjs.push({
      cnpjGrupoId: r.cnpjGrupoId,
      cnpj: r.cnpj,
      razaoSocial: r.razaoSocial,
      lojas: r.lojas,
      a1: e.a1 ? { validoAte: e.a1.validoAte, valido: e.a1.valido } : null,
      ng: e.empresa ? { ambiente: ambienteDaNg(r.ambiente ?? '') } : null,
      regra: e.regra,
      logoEnviadaEm: r.logoEnviadaEm?.toISOString() ?? null,
      fichas: fichas.get(r.cnpjGrupoId) ?? { total: 0, comFicha: 0 },
      faltas: faltasDe(e),
    })
  })
  return [...porGrupo.values()]
}

/**
 * A lista de CNPJs que o usuário vê: os grupos de `listarGruposVisiveis` (a mesma regra de acesso das telas de admin).
 * Quem não é admin_geral nem sócio, e o sócio sem Conta, recebem lista vazia: a rota já os barra, aqui é a segunda trava.
 */
export async function linhasPorCnpj(usuario: Parameters<typeof listarGruposVisiveis>[0], exec: Executor = db): Promise<GrupoDaTela[]> {
  if (!ADMINS.some(p => p === usuario.papel)) return []
  const todasAsContas = usuario.papel === 'admin_geral'
  if (!todasAsContas && !usuario.contaId) return []
  const visiveis = await listarGruposVisiveis(usuario, undefined, exec)
  return linhasDosGrupos(visiveis.map(g => g.id), todasAsContas ? null : usuario.contaId, exec)
}
