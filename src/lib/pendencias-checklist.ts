import { itensPendentes, type AssinaturaChecklist } from '@/lib/checklist-pendencia'

type DadosDaVenda = {
  numero: number
  dataVenda: Date
  lojaNome: string
  modelo: string | null
  clienteNome: string
}

export type VendaParaPendencia = DadosDaVenda & { id: string; assinadas: AssinaturaChecklist[] }

export type PendenciaChecklist = DadosDaVenda & { vendaId: string; itens: string[] }

function dadosDaVenda(v: VendaParaPendencia): DadosDaVenda {
  return { numero: v.numero, dataVenda: v.dataVenda, lojaNome: v.lojaNome, modelo: v.modelo, clienteNome: v.clienteNome }
}

/** Vendas com NÃO na checklist que vale. Corte, papel e checklist refeita são as do selo (#448). */
export function pendenciasDasVendas(vendas: readonly VendaParaPendencia[], desde: Date): PendenciaChecklist[] {
  return vendas.flatMap(v => {
    const itens = itensPendentes({ desde, dataVenda: v.dataVenda, assinadas: v.assinadas })
    if (itens.length === 0) return []
    return [{ ...dadosDaVenda(v), vendaId: v.id, itens }]
  })
}

/**
 * Quadro do topo. `comPendencia` e `abertas` são o tamanho da lista: o teste da contagem prova só que tela e lista
 * batem. Quem decide o que entra é itensPendentes. Tratadas fica zero até a #450 (tratar o NÃO): hoje todo NÃO está aberto.
 */
export function metricasDasPendencias(pendencias: readonly PendenciaChecklist[]) {
  return { comPendencia: pendencias.length, abertas: pendencias.length, tratadas: 0 }
}
