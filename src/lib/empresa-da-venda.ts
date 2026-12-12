import { and, eq } from 'drizzle-orm'
import { alias, type AnyPgColumn } from 'drizzle-orm/pg-core'
import { db } from '@/lib/db'
import { grupos, lojas, vendas } from '@/lib/db/schema'

/** Empresa que assina o documento da venda: a marcada na loja, ou a própria loja. */
export type EmpresaDaVenda = {
  grupoId: string
  razaoSocial: string | null
  cnpj: string | null
  enderecoSede: string | null
  cidadeSede: string | null
  comarcaForo: string | null
  logoContrato: string | null
}

export type EmpresaDaVendaResolvida = {
  /** Grupo da loja da venda: é nele que o modelo do contrato e o `grupo_id` do documento se conferem. */
  grupoDaLojaId: string
  empresa: EmpresaDaVenda
}

export type CamposDaEmpresa = Omit<EmpresaDaVenda, 'grupoId'>

export type LinhaEmpresaDaVenda = {
  grupoDaLojaId: string
  /** Id do grupo marcado na loja; nulo quando não há marca ou o join não achou (outra Conta). */
  marcadaId: string | null
  loja: CamposDaEmpresa
  marcada: CamposDaEmpresa | null
}

/**
 * Regra pura: a empresa marcada, se o join trouxe uma; senão o grupo da loja.
 * Contrato: o join da marca já vem limitado à Conta da loja (`eq(gc.contaId, grupos.contaId)`).
 */
export function empresaDaLinha(r: LinhaEmpresaDaVenda): EmpresaDaVendaResolvida {
  return r.marcadaId && r.marcada
    ? { grupoDaLojaId: r.grupoDaLojaId, empresa: { grupoId: r.marcadaId, ...r.marcada } }
    : { grupoDaLojaId: r.grupoDaLojaId, empresa: { grupoId: r.grupoDaLojaId, ...r.loja } }
}

/** Campos que o documento recebe da vendedora. Vazio vira texto vazio: `dadosVendedoraCompletos` recusa. */
export function vendedoraDoDocumento(e: EmpresaDaVenda) {
  return {
    vendedoraRazaoSocial: e.razaoSocial ?? '',
    vendedoraCnpj: e.cnpj ?? '',
    vendedoraEndereco: e.enderecoSede ?? '',
    cidadeSede: e.cidadeSede ?? '',
    comarcaForo: e.comarcaForo ?? '',
    vendedoraLogo: e.logoContrato,
  }
}

type ColunasEmpresa = 'razaoSocial' | 'cnpj' | 'enderecoSede' | 'cidadeSede' | 'comarcaForo' | 'logoContrato'

// Genérico: a tabela `grupos` e o alias `gc` têm nomes diferentes, e um parâmetro `typeof grupos` não aceita o alias.
const colunasDaEmpresa = <T extends Record<ColunasEmpresa, AnyPgColumn>>(g: T): Pick<T, ColunasEmpresa> => ({
  razaoSocial: g.razaoSocial, cnpj: g.cnpj, enderecoSede: g.enderecoSede,
  cidadeSede: g.cidadeSede, comarcaForo: g.comarcaForo, logoContrato: g.logoContrato,
})

/** Casca fina: um SELECT. Venda sem loja ou inexistente devolve nulo. */
export async function empresaDaVenda(vendaId: string, exec: Pick<typeof db, 'select'> = db): Promise<EmpresaDaVendaResolvida | null> {
  const gc = alias(grupos, 'gc')
  const [linha] = await exec.select({
    grupoDaLojaId: grupos.id,
    marcadaId: gc.id,
    loja: colunasDaEmpresa(grupos),
    marcada: colunasDaEmpresa(gc),
  })
    .from(vendas)
    .innerJoin(lojas, eq(lojas.id, vendas.lojaId))
    .innerJoin(grupos, eq(grupos.id, lojas.grupoId))
    .leftJoin(gc, and(eq(gc.id, lojas.grupoContratoId), eq(gc.contaId, grupos.contaId)))
    .where(eq(vendas.id, vendaId))
    .limit(1)
  return linha ? empresaDaLinha(linha) : null
}
