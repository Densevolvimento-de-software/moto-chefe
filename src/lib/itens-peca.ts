import { gerarId } from '@/lib/id-de-linha'

/** Peça como a linha de item a enxerga: só o que o preço e o aviso de estoque usam. */
export type PecaDaLinha = { valor: string; quantidadeEstoque: number }

/** `valor` vazio = usa o preço do catálogo; preenchido = preço ajustado pelo gestor. */
export type ItemLinha = { id: string; pecaId: string; quantidade: string; valor: string }

export function novaLinha(id: string = gerarId()): ItemLinha {
  return { id, pecaId: '', quantidade: '1', valor: '' }
}

/**
 * Valor digitado na tela em reais ("1.234,50" ou "1234.5") como número; texto ilegível vira 0.
 * Não é o `parseBRL` do CSV do banco (`conciliacao-infinitepay-csv.ts`): aquele tira todo ponto, e aqui "1234.5" é decimal.
 */
export function lerReaisDigitados(v: string): number {
  if (!v) return 0
  if (v.includes(',')) return parseFloat(v.replace(/\./g, '').replace(',', '.')) || 0
  return parseFloat(v) || 0
}

/** Preço que vale na linha: o ajustado, se houver; senão o do catálogo. */
export function precoDaLinha(item: ItemLinha, peca: PecaDaLinha | undefined): number {
  if (item.valor.trim()) return lerReaisDigitados(item.valor)
  return peca ? parseFloat(peca.valor) : 0
}

export function quantidadeDaLinha(item: ItemLinha): number {
  return parseFloat(item.quantidade) || 0
}

export function subtotalDaLinha(item: ItemLinha, peca: PecaDaLinha | undefined): number {
  return precoDaLinha(item, peca) * quantidadeDaLinha(item)
}

export function totalDosItens<P extends PecaDaLinha>(itens: readonly ItemLinha[], pecaPorId: ReadonlyMap<string, P>): number {
  return itens.reduce((soma, i) => soma + subtotalDaLinha(i, pecaPorId.get(i.pecaId)), 0)
}

/** A quantidade pedida passa do saldo da peça. Só avisa: estoque não barra a venda. */
export function estoqueInsuficiente(item: ItemLinha, peca: PecaDaLinha | undefined): boolean {
  return Boolean(peca) && quantidadeDaLinha(item) > peca!.quantidadeEstoque
}

/** O valor digitado difere do preço do catálogo (diferença de meio centavo para baixo não conta). */
export function precoAjustado(item: ItemLinha, peca: PecaDaLinha | undefined): boolean {
  if (!peca || !item.valor.trim()) return false
  return Math.abs(precoDaLinha(item, peca) - parseFloat(peca.valor)) > 0.005
}

/** Linhas com peça escolhida e quantidade positiva: as que entram na venda. */
export function linhasValidas(itens: readonly ItemLinha[]): ItemLinha[] {
  return itens.filter(i => i.pecaId && quantidadeDaLinha(i) > 0)
}

/** Saldo de uma peça numa loja (linha de `pecas_estoque_loja`). Sem linha, o saldo é zero. */
export type SaldoDaLoja = { lojaId: string; pecaId: string; quantidade: number }

/**
 * Peças com o saldo da loja da venda, que é a loja escolhida no diálogo e não a do filtro da página.
 * A mesma peça vem uma vez só: a cadastrada no diálogo pode chegar também pela lista da página.
 */
export function pecasComSaldoDaLoja<P extends { id: string }>(
  pecas: readonly P[],
  saldos: readonly SaldoDaLoja[],
  lojaId: string,
): (P & { quantidadeEstoque: number })[] {
  const daVenda = new Map(saldos.filter(s => s.lojaId === lojaId).map(s => [s.pecaId, s.quantidade]))
  const vistas = new Set<string>()
  return pecas.flatMap(p => {
    if (vistas.has(p.id)) return []
    vistas.add(p.id)
    return [{ ...p, quantidadeEstoque: daVenda.get(p.id) ?? 0 }]
  })
}
