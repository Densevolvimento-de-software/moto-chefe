import { and, eq, inArray, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { cnpjsGrupo, contas, grupos, lojas, notagatewayConfig } from '@/lib/db/schema'
import { listarGruposVisiveis } from '@/lib/grupo'
import { ADMINS } from '@/lib/navegacao'
import { ambienteDaNg } from './ambiente'
import { estadosDosCnpjsParaEmitir, faltasDe } from './grupo-emissor'

/**
 * Lista de CNPJs de /admin/notas-fiscais (#628): uma linha por CNPJ ativo dos grupos que o usuário vê, com o que a
 * tela mostra de cada um. Sem `empresaId`, token nem titular do A1: só se existem. O selo "pronto" sai das mesmas
 * faltas que a emissão confere (`faltasDe`), nunca de uma regra repetida na tela.
 */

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
  /** As faltas de "pronto para emitir", como na emissão; vazio = pronto. */
  faltas: string[]
}

export type GrupoDaTela = { grupoId: string; grupoNome: string; contaNome: string; cnpjs: LinhaCnpj[] }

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
    .where(and(inArray(grupos.id, grupoIds), contaDoEscopo === null ? undefined : eq(grupos.contaId, contaDoEscopo)))
    .groupBy(grupos.id, grupos.nome, contas.nome, cnpjsGrupo.id, cnpjsGrupo.cnpj, cnpjsGrupo.razaoSocial, notagatewayConfig.ambiente, notagatewayConfig.logoEnviadaEm)
    .orderBy(grupos.nome, grupos.id, cnpjsGrupo.cnpj)

  const doCnpj = rows.flatMap(r => (r.cnpjGrupoId !== null && r.cnpj !== null ? [{ ...r, cnpjGrupoId: r.cnpjGrupoId, cnpj: r.cnpj }] : []))
  const estados = await estadosDosCnpjsParaEmitir(doCnpj.map(r => ({ grupoId: r.grupoId, cnpjGrupoId: r.cnpjGrupoId })), exec)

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
