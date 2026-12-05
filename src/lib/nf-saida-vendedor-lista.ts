import { liberadaParaGrupo, lojasOndeChaveVale } from '@/lib/liberacao-gradual'
import { CHAVE_NF_SAIDA_VENDEDOR } from '@/lib/liberacao-gradual-lista'
import { lojasOndeVale } from '@/lib/lojas-onde-vale'
import { grupoEmissorDasMotos } from '@/lib/notagateway/grupo-emissor'
import { temPermissaoDeNfSaida, vendasComNfDoVendedor } from '@/lib/nf-saida-vendedor'
import { db } from '@/lib/db'
import { notasFiscaisSaida } from '@/lib/db/schema'
import { condicoesDeNfVivaDeProducao, notaDaConta } from '@/lib/notagateway/nf-viva'
import { and, inArray } from 'drizzle-orm'

type UsuarioDaLista = { papel: string; emiteNfSaida: boolean; lojaId: string | null }
type VendaDaLista = { id: string; lojaId: string; motoId: string }

/** Grupo que emite a NF de cada venda da lista (o mesmo de `grupoEmissorDaVenda`, em lote por loja). */
async function grupoQueEmitePorVenda(vendas: VendaDaLista[]): Promise<Map<string, string | null>> {
  const lojaIds = [...new Set(vendas.map(v => v.lojaId))]
  const pares = await Promise.all(lojaIds.map(async lojaId => {
    const daLoja = vendas.filter(v => v.lojaId === lojaId)
    const emissores = await grupoEmissorDasMotos(lojaId, daLoja.map(v => v.motoId))
    return daLoja.map(v => [v.id, emissores.get(v.motoId)?.grupoId ?? null] as const)
  }))
  return new Map(pares.flat())
}

/**
 * Ids das vendas da lista com NF viva de produção da Conta do usuário (#536). Uma consulta para a
 * lista inteira. Quem não é vendedor com a permissão não consulta nada.
 */
export async function vendasComNfVivaDoUsuario(usuario: UsuarioDaLista & { contaId: string | null }, vendas: VendaDaLista[]): Promise<string[]> {
  if (!temPermissaoDeNfSaida(usuario) || vendas.length === 0 || !usuario.contaId) return []
  const linhas = await db.select({ vendaId: notasFiscaisSaida.vendaId }).from(notasFiscaisSaida).where(and(
    inArray(notasFiscaisSaida.vendaId, vendas.map(v => v.id)),
    notaDaConta(usuario.contaId),
    ...condicoesDeNfVivaDeProducao(),
  ))
  return [...new Set(linhas.map(l => l.vendaId).filter((id): id is string => id !== null))]
}

/** Lojas em que a liberação de NF de saída do vendedor vale (#535). */
export function lojasComNfLiberada(lojaIds: string[]): Promise<Set<string>> {
  return lojasOndeChaveVale(CHAVE_NF_SAIDA_VENDEDOR, lojaIds)
}

/** Lojas em que o usuário pode concluir pedido pela liberação de NF: vazio para quem não é vendedor com a permissão (#545). */
export async function lojasLiberadasParaConcluir(usuario: UsuarioDaLista, lojaIds: string[]): Promise<Set<string>> {
  return temPermissaoDeNfSaida(usuario) ? lojasComNfLiberada(lojaIds) : new Set()
}

/**
 * Ids das vendas da lista em que o vendedor com a permissão vê e emite a NF (#535). Quem não é
 * vendedor com a permissão não faz consulta nenhuma e recebe lista vazia.
 */
export async function vendasComNfDoUsuario(usuario: UsuarioDaLista, vendas: VendaDaLista[]): Promise<string[]> {
  if (!temPermissaoDeNfSaida(usuario) || vendas.length === 0) return []
  const emissorPorVenda = await grupoQueEmitePorVenda(vendas)
  const naLoja = await lojasComNfLiberada(vendas.map(v => v.lojaId))
  const emissores = [...new Set(emissorPorVenda.values())].filter((g): g is string => g !== null)
  const noGrupo = await lojasOndeVale(emissores, g => liberadaParaGrupo(CHAVE_NF_SAIDA_VENDEDOR, g))
  return [...vendasComNfDoVendedor({
    papel: usuario.papel,
    emiteNfSaida: usuario.emiteNfSaida,
    lojaDoUsuario: usuario.lojaId,
    vendas: vendas.map(v => ({ id: v.id, lojaId: v.lojaId, grupoEmissorId: emissorPorVenda.get(v.id) ?? null })),
    liberadaNaLoja: l => naLoja.has(l),
    liberadaNoGrupo: g => noGrupo.has(g),
  })]
}
