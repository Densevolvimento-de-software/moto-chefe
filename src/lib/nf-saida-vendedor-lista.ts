import { liberadaParaGrupo, liberadaParaLoja } from '@/lib/liberacao-gradual'
import { CHAVE_NF_SAIDA_VENDEDOR } from '@/lib/liberacao-gradual-lista'
import { grupoEmissorDasMotos } from '@/lib/notagateway/grupo-emissor'
import { podeReceberPermissaoNfSaida, vendasComNfDoVendedor } from '@/lib/nf-saida-vendedor'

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

async function idsLiberados(ids: string[], liberada: (id: string) => Promise<boolean>): Promise<Set<string>> {
  const marcados = await Promise.all(ids.map(async id => ((await liberada(id)) ? id : null)))
  return new Set(marcados.filter((id): id is string => id !== null))
}

/**
 * Ids das vendas da lista em que o vendedor com a permissão vê e emite a NF (#535). Quem não é
 * vendedor com a permissão não faz consulta nenhuma e recebe lista vazia.
 */
export async function vendasComNfDoUsuario(usuario: UsuarioDaLista, vendas: VendaDaLista[]): Promise<string[]> {
  if (!podeReceberPermissaoNfSaida(usuario.papel) || !usuario.emiteNfSaida || vendas.length === 0) return []
  const emissorPorVenda = await grupoQueEmitePorVenda(vendas)
  const naLoja = await idsLiberados([...new Set(vendas.map(v => v.lojaId))], l => liberadaParaLoja(CHAVE_NF_SAIDA_VENDEDOR, l))
  const emissores = [...new Set(emissorPorVenda.values())].filter((g): g is string => g !== null)
  const noGrupo = await idsLiberados(emissores, g => liberadaParaGrupo(CHAVE_NF_SAIDA_VENDEDOR, g))
  return [...vendasComNfDoVendedor({
    papel: usuario.papel,
    emiteNfSaida: usuario.emiteNfSaida,
    lojaDoUsuario: usuario.lojaId,
    vendas: vendas.map(v => ({ id: v.id, lojaId: v.lojaId, grupoEmissorId: emissorPorVenda.get(v.id) ?? null })),
    liberadaNaLoja: l => naLoja.has(l),
    liberadaNoGrupo: g => noGrupo.has(g),
  })]
}
