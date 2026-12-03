import { itensPendentes, type AssinaturaChecklist } from '@/lib/checklist-pendencia'

export type VendaParaPendencia = {
  id: string
  numero: number
  dataVenda: Date
  lojaNome: string
  modelo: string | null
  clienteNome: string
  assinadas: AssinaturaChecklist[]
}

export type PendenciaChecklist = {
  vendaId: string
  numero: number
  dataVenda: Date
  lojaNome: string
  modelo: string | null
  clienteNome: string
  itens: string[]
}

/** Lojas do módulo: o aux_adm vê só a própria loja; admin, as do grupo ativo. */
export function lojasDoModulo(usuario: { papel: string; lojaId: string | null }, lojasDoGrupo: readonly string[]): string[] {
  if (usuario.papel === 'aux_adm') return usuario.lojaId ? [usuario.lojaId] : []
  return [...lojasDoGrupo]
}

/** Vendas com NÃO na checklist que vale. Corte, papel e checklist refeita são as do selo (#448). */
export function pendenciasDasVendas(vendas: readonly VendaParaPendencia[], desde: Date): PendenciaChecklist[] {
  return vendas.flatMap(v => {
    const itens = itensPendentes({ desde, dataVenda: v.dataVenda, assinadas: v.assinadas })
    if (itens.length === 0) return []
    return [{ vendaId: v.id, numero: v.numero, dataVenda: v.dataVenda, lojaNome: v.lojaNome, modelo: v.modelo, clienteNome: v.clienteNome, itens }]
  })
}

/** Quadro do topo. Tratadas fica zero até a #450 (tratar o NÃO): hoje todo NÃO está aberto. */
export function metricasDasPendencias(pendencias: readonly PendenciaChecklist[]) {
  return { comPendencia: pendencias.length, abertas: pendencias.length, tratadas: 0 }
}
