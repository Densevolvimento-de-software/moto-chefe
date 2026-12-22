import { and, eq, inArray, sql, type AnyColumn } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { db } from '@/lib/db'
import { certificadosDigitais, cnpjsGrupo, contas, grupos, lojas, motos, motosFiscal, notagatewayConfig, regrasFiscaisSaida, usuarios } from '@/lib/db/schema'
import { listarGruposVisiveis } from '@/lib/grupo'
import { liberadaParaGrupo } from '@/lib/liberacao-gradual'
import { CHAVE_NF_TRIBUTACAO_EDITAVEL } from '@/lib/liberacao-gradual-lista'
import { caminhosDaLogo } from '@/lib/logo-danfe'
import { motoNaoArquivada } from '@/lib/queries/showroom'
import { ADMINS } from '@/lib/navegacao'
import { ambienteDaNg } from './ambiente'
import { cnpjDeEntradaQueVale, cnpjEmissorDaMoto, estadosDosCnpjsParaEmitir, faltasDe, grupoDeEntradaQueVale } from './grupo-emissor'

// Lista de CNPJs de /admin/notas-fiscais (#628): uma linha por CNPJ ativo dos grupos que o usuário vê, com o que o painel do CNPJ
// mostra. Sem `empresaId` nem token: a tela só sabe se a empresa existe. O selo "pronto" sai das mesmas faltas que a emissão confere
// (`faltasDe`), nunca de uma regra repetida na tela.

type Executor = Pick<typeof db, 'select' | 'execute'>

/** Os campos da regra como o formulário os mostra: texto, e vazio no lugar de nulo. O `crt` fica de fora: o regime vem da NG (Q6a). */
const regraParaTela = (r: typeof regrasFiscaisSaida.$inferSelect) => ({
  naturezaOperacao: r.naturezaOperacao, cfopInterno: r.cfopInterno, cstIcmsInterno: r.cstIcmsInterno,
  cfopInterestadual: r.cfopInterestadual, cstIcmsInterestadual: r.cstIcmsInterestadual, aliquotaIcmsInterestadual: r.aliquotaIcmsInterestadual ?? '',
  cstPis: r.cstPis, aliquotaPis: r.aliquotaPis ?? '', cstCofins: r.cstCofins, aliquotaCofins: r.aliquotaCofins ?? '',
  cstIpi: r.cstIpi ?? '', cstIbsCbs: r.cstIbsCbs ?? '', classTribIbsCbs: r.classTribIbsCbs ?? '',
  origemFixa: r.origemFixa ?? '', ibptFederal: r.ibptFederal ?? '', ibptEstadual: r.ibptEstadual ?? '',
})
export type RegraDoCnpj = ReturnType<typeof regraParaTela>

export type LinhaCnpj = {
  cnpjGrupoId: string
  cnpj: string
  razaoSocial: string | null
  /** Só as lojas ativas que usam o CNPJ. */
  lojas: string[]
  /** Nulo quando o CNPJ não tem A1: o A1 de outro CNPJ do grupo não conta para este. O `cnpj` é o do certificado, que pode ser outro da mesma raiz. */
  a1: { titular: string; cnpj: string; uf: string; validoAte: string; valido: boolean } | null
  /** Nulo quando o CNPJ não tem empresa na Nota Gateway. */
  ng: { ambiente: 'Homologacao' | 'Producao' } | null
  /** O gravado, também sem empresa: o formulário parte dele, senão cadastrar a empresa trocaria Produção por Homologação sem avisar. */
  ambienteGravado: 'Homologacao' | 'Producao' | null
  regra: boolean
  /** A regra tem a classificação do IBS/CBS: sem ela o CNPJ não emite, e a coluna da regra diz "Incompleta". */
  classificacaoIbsCbs: boolean
  /** A edição da tributação por nota está ligada no grupo do CNPJ: sem regra fiscal, quem edita ainda emite (#848). */
  tributacaoEditavel: boolean
  /** Os valores da regra como o formulário do painel os mostra; nulo sem regra. */
  valoresDaRegra: RegraDoCnpj | null
  siteDanfe: string | null
  logoEnviadaEm: string | null
  logoEnviadaPor: string | null
  /** Onde procurar a cópia da logo no Storage, na ordem; vazio sem logo enviada. */
  caminhosDaLogo: string[]
  /** Motos em estoque que o CNPJ emite e quantas têm ficha fiscal. */
  fichas: { total: number; comFicha: number }
  /** As faltas de "pronto para emitir", como na emissão; vazio = pronto. */
  faltas: string[]
}

export type GrupoDaTela = { grupoId: string; grupoNome: string; contaNome: string; cnpjs: LinhaCnpj[] }

/** A Conta do escopo no `where`; nula é só do admin_geral, que vê todas. */
const daContaDoEscopo = (contaDoGrupo: AnyColumn, contaDoEscopo: string | null) => (contaDoEscopo === null ? undefined : eq(contaDoGrupo, contaDoEscopo))

/**
 * Motos em estoque (disponíveis, não arquivadas) de cada CNPJ e quantas têm ficha fiscal, numa consulta só. Conta no CNPJ que emite a moto, pelos
 * mesmos predicados de `grupoEmissorDasMotos` (em `grupo-emissor.ts`; ele não agrega): o de entrada, se vale; senão, o da loja onde ela está (o CD não tem: não conta).
 */
async function fichasDosCnpjs(cnpjIds: string[], contaDoEscopo: string | null, exec: Executor) {
  if (cnpjIds.length === 0) return new Map<string, { total: number; comFicha: number }>()
  const grupoDaLoja = alias(grupos, 'grupo_da_loja')
  const grupoDeEntrada = alias(grupos, 'grupo_de_entrada')
  const cnpjDeEntrada = alias(cnpjsGrupo, 'cnpj_de_entrada')
  const rows = await exec
    .select({ cnpjGrupoId: cnpjsGrupo.id, total: sql<number>`count(*)::int`, comFicha: sql<number>`count(${motosFiscal.motoId})::int` })
    .from(motos)
    .innerJoin(lojas, eq(lojas.id, motos.lojaId))
    .innerJoin(grupoDaLoja, eq(grupoDaLoja.id, lojas.grupoId))
    .innerJoin(contas, eq(contas.id, grupoDaLoja.contaId))
    .leftJoin(grupoDeEntrada, grupoDeEntradaQueVale(grupoDeEntrada, grupoDaLoja))
    .leftJoin(cnpjDeEntrada, cnpjDeEntradaQueVale(cnpjDeEntrada, grupoDeEntrada, grupoDaLoja))
    .innerJoin(cnpjsGrupo, eq(cnpjsGrupo.id, cnpjEmissorDaMoto(cnpjDeEntrada)))
    .leftJoin(motosFiscal, eq(motosFiscal.motoId, motos.id))
    .where(and(eq(motos.disponibilidade, 'disponivel'), motoNaoArquivada(), inArray(cnpjsGrupo.id, cnpjIds), daContaDoEscopo(grupoDaLoja.contaId, contaDoEscopo)))
    .groupBy(cnpjsGrupo.id)
  return new Map(rows.map(r => [r.cnpjGrupoId, { total: r.total, comFicha: r.comFicha }]))
}

/** A regra de cada CNPJ da lista, com a Conta no `where`: sem regra, o CNPJ não entra no mapa. */
async function regrasDosCnpjs(cnpjIds: string[], contaDoEscopo: string | null, exec: Executor) {
  if (cnpjIds.length === 0) return new Map<string, RegraDoCnpj>()
  const rows = await exec
    .select({ cnpjGrupoId: regrasFiscaisSaida.cnpjGrupoId, regra: regrasFiscaisSaida })
    .from(regrasFiscaisSaida)
    .innerJoin(grupos, eq(grupos.id, regrasFiscaisSaida.grupoId))
    .where(and(inArray(regrasFiscaisSaida.cnpjGrupoId, cnpjIds), daContaDoEscopo(grupos.contaId, contaDoEscopo)))
  return new Map(rows.map(r => [r.cnpjGrupoId, regraParaTela(r.regra)]))
}

/**
 * Os grupos dados, cada um com os seus CNPJs ativos, em poucas consultas (os dados, o estado de prontidão, a regra e as fichas),
 * qualquer que seja o número de grupos. `contaDoEscopo` é a Conta do usuário; nulo é só o admin_geral, que vê todas. Grupo de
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
      siteDanfe: notagatewayConfig.siteDanfe,
      logoEnviadaEm: notagatewayConfig.logoEnviadaEm,
      logoEnviadaPor: usuarios.nome,
      ufDoA1: certificadosDigitais.uf,
      cnpjDoA1: certificadosDigitais.cnpj,
      // Todas as linhas do grupo, ativas ou não: é o que diz se a cópia da logo por grupo, de antes do #628, é deste CNPJ.
      totalDeCnpjs: sql<number>`(select count(*)::int from cnpjs_grupo todos where todos.grupo_id = ${grupos.id})`,
      lojas: sql<string[]>`coalesce(array_agg(${lojas.nome} order by ${lojas.nome}) filter (where ${lojas.id} is not null), '{}')`,
    })
    .from(grupos)
    .innerJoin(contas, eq(contas.id, grupos.contaId))
    .leftJoin(cnpjsGrupo, and(eq(cnpjsGrupo.grupoId, grupos.id), eq(cnpjsGrupo.ativo, true)))
    .leftJoin(notagatewayConfig, and(eq(notagatewayConfig.grupoId, cnpjsGrupo.grupoId), eq(notagatewayConfig.cnpjGrupoId, cnpjsGrupo.id)))
    .leftJoin(usuarios, eq(usuarios.id, notagatewayConfig.logoEnviadaPor))
    .leftJoin(certificadosDigitais, and(eq(certificadosDigitais.grupoId, cnpjsGrupo.grupoId), eq(certificadosDigitais.cnpjGrupoId, cnpjsGrupo.id)))
    .leftJoin(lojas, and(eq(lojas.grupoId, cnpjsGrupo.grupoId), eq(lojas.cnpjGrupoId, cnpjsGrupo.id), eq(lojas.ativa, true)))
    .where(and(inArray(grupos.id, grupoIds), daContaDoEscopo(grupos.contaId, contaDoEscopo)))
    .groupBy(grupos.id, grupos.nome, contas.nome, cnpjsGrupo.id, cnpjsGrupo.cnpj, cnpjsGrupo.razaoSocial, notagatewayConfig.ambiente, notagatewayConfig.siteDanfe, notagatewayConfig.logoEnviadaEm, usuarios.nome, certificadosDigitais.uf, certificadosDigitais.cnpj)
    .orderBy(grupos.nome, grupos.id, cnpjsGrupo.cnpj)

  const doCnpj = rows.flatMap(r => (r.cnpjGrupoId !== null && r.cnpj !== null ? [{ ...r, cnpjGrupoId: r.cnpjGrupoId, cnpj: r.cnpj }] : []))
  const cnpjIds = doCnpj.map(r => r.cnpjGrupoId)
  // Em sequência: numa transação (a dos testes de banco) o `pg` avisa de consulta que começa com outra em andamento.
  const estados = await estadosDosCnpjsParaEmitir(doCnpj.map(r => ({ grupoId: r.grupoId, cnpjGrupoId: r.cnpjGrupoId })), exec)
  const regras = await regrasDosCnpjs(cnpjIds, contaDoEscopo, exec)
  const fichas = await fichasDosCnpjs(cnpjIds, contaDoEscopo, exec)
  // A chave decide pelo grupo do CNPJ, o que emite a NF (ADR-0022); a leitura vem da memória das liberações, não do banco a cada grupo.
  const comChave = new Map<string, boolean>()
  for (const grupoId of new Set(doCnpj.map(r => r.grupoId))) comChave.set(grupoId, await liberadaParaGrupo(CHAVE_NF_TRIBUTACAO_EDITAVEL, grupoId))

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
      a1: e.a1 && r.ufDoA1 !== null && r.cnpjDoA1 !== null ? { ...e.a1, uf: r.ufDoA1, cnpj: r.cnpjDoA1 } : null,
      ng: e.empresa ? { ambiente: ambienteDaNg(r.ambiente ?? '') } : null,
      ambienteGravado: r.ambiente === null ? null : ambienteDaNg(r.ambiente),
      regra: e.regra,
      classificacaoIbsCbs: e.classificacaoIbsCbs,
      tributacaoEditavel: comChave.get(r.grupoId) ?? false,
      valoresDaRegra: regras.get(r.cnpjGrupoId) ?? null,
      siteDanfe: r.siteDanfe,
      logoEnviadaEm: r.logoEnviadaEm?.toISOString() ?? null,
      logoEnviadaPor: r.logoEnviadaPor,
      caminhosDaLogo: caminhosDaLogo({ cnpjGrupoId: r.cnpjGrupoId, grupoId: r.grupoId, totalDeCnpjsDoGrupo: r.totalDeCnpjs, logoEnviadaEm: r.logoEnviadaEm }),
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
