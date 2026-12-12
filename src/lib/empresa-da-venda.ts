import { and, eq } from 'drizzle-orm'
import { alias, type AnyPgColumn } from 'drizzle-orm/pg-core'
import { db } from '@/lib/db'
import { grupos, lojas, vendas } from '@/lib/db/schema'
import { cnpjDaLoja } from '@/lib/grupo'

/** Empresa que assina o documento da venda: a marcada na loja, ou a do CNPJ da loja (cnpjs_grupo). */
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
  /** Empresa do CNPJ da loja (no CD, campos nulos). O logo vem do grupo da loja (#627, D2 = a). */
  loja: CamposDaEmpresa
  marcada: CamposDaEmpresa | null
}

/**
 * Regra pura: a empresa marcada, se o join trouxe uma; senão a do CNPJ da loja.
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

/** Casca fina: um SELECT para a venda, a loja e a marca; depois a empresa do CNPJ da loja. Venda sem loja ou inexistente devolve nulo. */
export async function empresaDaVenda(vendaId: string, exec: Pick<typeof db, 'select'> = db): Promise<EmpresaDaVendaResolvida | null> {
  const gc = alias(grupos, 'gc')
  const [venda] = await exec.select({
    lojaId: lojas.id,
    contaId: grupos.contaId,
    grupoDaLojaId: grupos.id,
    logoContrato: grupos.logoContrato,
    marcadaId: gc.id,
    marcada: colunasDaEmpresa(gc),
  })
    .from(vendas)
    .innerJoin(lojas, eq(lojas.id, vendas.lojaId))
    .innerJoin(grupos, eq(grupos.id, lojas.grupoId))
    .leftJoin(gc, and(eq(gc.id, lojas.grupoContratoId), eq(gc.contaId, grupos.contaId)))
    .where(eq(vendas.id, vendaId))
    .limit(1)
  if (!venda) return null
  const daLoja = await cnpjDaLoja(venda.contaId, venda.lojaId, exec)
  return empresaDaLinha({
    grupoDaLojaId: venda.grupoDaLojaId,
    marcadaId: venda.marcadaId,
    loja: {
      razaoSocial: daLoja?.razaoSocial ?? null, cnpj: daLoja?.cnpj ?? null, enderecoSede: daLoja?.enderecoSede ?? null,
      cidadeSede: daLoja?.cidadeSede ?? null, comarcaForo: daLoja?.comarcaForo ?? null, logoContrato: venda.logoContrato,
    },
    marcada: venda.marcada,
  })
}
