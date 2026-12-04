// Filtros do Showroom (/estoque) a partir da URL. A tela e a impressão (#512) usam os
// mesmos, para o papel sair igual ao que está filtrado na tela.

import { ehAdminDeLojas } from '@/lib/vendas-relatorio'

export type ParamsShowroom = {
  status?: string; disponibilidade?: string; loja?: string; modelo?: string; cor?: string
  ord?: string; dir?: string; q?: string; transf?: string
}

const ORDENS = ['modelo', 'cor', 'loja', 'status', 'disponibilidade'] as const
type Ord = typeof ORDENS[number]

function parseParam(v?: string): string[] {
  if (!v) return []
  return v.split(',').filter(Boolean)
}

// Escolha de lojas da tela (lojasDaTelaDoShowroom): o escopo que a pessoa vê e a escolha da URL, já validada
// por filtroDeLoja (só lojas ativas do escopo). Quem chama não passa o parâmetro cru.
export type EscolhaDeLojas = { escopo: string[]; escolhidas: string[] }

export function filtrosDoShowroom(params: ParamsShowroom, quem: { papel: string; lojaId: string | null }, escolha: EscolhaDeLojas) {
  const isAdmin = ehAdminDeLojas(quem.papel)
  const dispValues = parseParam(params.disponibilidade)

  // Escolha válida vale para admin e não-admin: vendedor, mecânico e aux_adm consultam outra loja da MESMA rede.
  // Sem escolha: admin vê o escopo inteiro; não-admin, a própria loja.
  const lojaId = escolha.escolhidas.length > 0 ? escolha.escolhidas : isAdmin ? escolha.escopo : (quem.lojaId ? [quem.lojaId] : [])

  return {
    status:          parseParam(params.status),
    // Vendidas nunca aparecem no estoque — sempre excluídas
    disponibilidade: dispValues.length ? dispValues : undefined,
    excluirVendidas: true,
    chassiBusca:     params.q,
    lojaId,
    modeloId:        parseParam(params.modelo),
    cor:             parseParam(params.cor),
    apenasTransferencia: params.transf === '1',
    ord: ORDENS.includes(params.ord as Ord) ? (params.ord as Ord) : 'modelo',
    dir: params.dir === 'desc' ? 'desc' as const : 'asc' as const,
  }
}

// Filtros que os links de ordenação da tabela repassam.
export function paramsDoShowroom(params: ParamsShowroom): string {
  const p = new URLSearchParams()
  if (params.q)               p.set('q', params.q)
  if (params.status)          p.set('status', params.status)
  if (params.disponibilidade) p.set('disponibilidade', params.disponibilidade)
  if (params.loja)            p.set('loja', params.loja)
  if (params.modelo)          p.set('modelo', params.modelo)
  if (params.cor)             p.set('cor', params.cor)
  return p.toString()
}
