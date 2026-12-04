import { and, eq, inArray, sql, type SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { db } from '@/lib/db'
import { contas, grupos, lojas, motos } from '@/lib/db/schema'

type Executor = Pick<typeof db, 'execute'>

const linhas = async <T>(exec: Executor, q: SQL) => ((await exec.execute(q)) as unknown as { rows: T[] }).rows

export type GrupoEmissor = {
  /** Grupo cujo CNPJ emite a NF de saída. */
  grupoId: string
  nome: string
  cnpj: string
  /** Grupo da loja da venda: é nele que a permissão do usuário se confere. */
  grupoDaLojaId: string
  /** A NF sai por um CNPJ diferente do da loja da venda. */
  outroCnpj: boolean
}

type LinhaDoEmissor = {
  grupoDaLojaId: string; nomeLoja: string; cnpjLoja: string
  entradaId: string | null; nomeEntrada: string | null; cnpjEntrada: string | null
}

/**
 * Regra pura: o grupo de entrada, se a consulta trouxe um; senão o grupo da loja.
 * Contrato: o chamador passa só motos da Conta da loja (o join de entrada exige essa Conta).
 */
function grupoEmissorDaLinha(r: LinhaDoEmissor): GrupoEmissor {
  return r.entradaId && r.nomeEntrada != null && r.cnpjEntrada != null
    ? { grupoId: r.entradaId, nome: r.nomeEntrada, cnpj: r.cnpjEntrada, grupoDaLojaId: r.grupoDaLojaId, outroCnpj: r.entradaId !== r.grupoDaLojaId }
    : { grupoId: r.grupoDaLojaId, nome: r.nomeLoja, cnpj: r.cnpjLoja, grupoDaLojaId: r.grupoDaLojaId, outroCnpj: false }
}

/**
 * Grupo emissor de cada moto da lista, na loja da venda: um SELECT para a lista inteira (a tela
 * do vendedor decide o botão venda por venda, #535). Moto que não aparece no retorno não tem emissor.
 */
export async function grupoEmissorDasMotos(lojaIdDaVenda: string, motoIds: string[], exec: Pick<typeof db, 'select'> = db): Promise<Map<string, GrupoEmissor>> {
  if (motoIds.length === 0) return new Map()
  const ge = alias(grupos, 'ge')
  const linhas = await exec.select({
    motoId: motos.id,
    grupoDaLojaId: grupos.id, nomeLoja: grupos.nome, cnpjLoja: grupos.cnpj,
    entradaId: ge.id, nomeEntrada: ge.nome, cnpjEntrada: ge.cnpj,
  })
    .from(motos)
    .innerJoin(lojas, eq(lojas.id, lojaIdDaVenda))
    .innerJoin(grupos, eq(grupos.id, lojas.grupoId))
    .innerJoin(contas, eq(contas.id, grupos.contaId))
    .leftJoin(ge, and(eq(ge.id, motos.grupoEntradaId), eq(ge.contaId, grupos.contaId), eq(contas.transferenciaEntreGrupos, true)))
    .where(inArray(motos.id, motoIds))
  return new Map(linhas.map(r => [r.motoId, grupoEmissorDaLinha(r)]))
}

/**
 * A NF de saída sai pelo CNPJ que comprou a moto (#552): o grupo de entrada, quando a
 * chave de transferência da Conta está ligada e esse grupo é da mesma Conta da loja da
 * venda. Em qualquer outro caso, o grupo da loja, como antes.
 */
export async function grupoEmissorDaVenda(motoId: string, lojaIdDaVenda: string, exec: Pick<typeof db, 'select'> = db): Promise<GrupoEmissor | null> {
  return (await grupoEmissorDasMotos(lojaIdDaVenda, [motoId], exec)).get(motoId) ?? null
}

/** O que falta para o grupo emitir pelo MOVA; vazio = pronto. */
export async function faltasParaEmitir(grupoId: string, exec: Executor = db): Promise<string[]> {
  const [r] = await linhas<{ empresa: boolean; a1: boolean }>(exec, sql`
    select
      exists (select 1 from notagateway_config n where n.grupo_id = ${grupoId} and n.token <> '' and coalesce(n.empresa_id, '') <> '') as empresa,
      exists (select 1 from certificados_digitais d where d.grupo_id = ${grupoId} and d.valido_ate > now()) as a1`)
  const faltas: string[] = []
  if (!r?.a1) faltas.push('sem certificado A1 válido')
  if (!r?.empresa) faltas.push('sem empresa na Nota Gateway')
  return faltas
}
