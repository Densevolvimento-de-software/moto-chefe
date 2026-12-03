import type { RespostaItem, RespostasChecklist } from '@/lib/assinatura/documento'

export type ModoAssinatura = 'digital' | 'papel'

const NAO: RespostaItem = 'nao'

/** Uma checklist de entrega já assinada. `respostas` é o respostas_json cru do banco. */
export type AssinaturaChecklist = {
  modo: ModoAssinatura
  respostas: unknown
  assinadoEm: Date
}

export type SinalChecklist =
  | { tipo: 'pendencia'; itensNao: number }
  | { tipo: 'papel' }
  | { tipo: 'naoAssinada' }
  | null

// Formato inesperado conta zero: o dado vem de jsonb e não pode derrubar a lista de vendas.
function itensNaoMarcados(respostas: unknown): number {
  if (typeof respostas !== 'object' || respostas === null) return 0
  const { itens } = respostas as Partial<RespostasChecklist>
  if (typeof itens !== 'object' || itens === null) return 0
  return Object.values(itens).filter(valor => valor === NAO).length
}

const tempo = (data: Date) => data.getTime()

// A ordem da lista não importa: vale a assinada com a data mais nova.
function checklistVigente(assinadas: readonly AssinaturaChecklist[]): AssinaturaChecklist | null {
  return assinadas.reduce<AssinaturaChecklist | null>(
    (maisRecente, atual) =>
      maisRecente === null || tempo(atual.assinadoEm) > tempo(maisRecente.assinadoEm) ? atual : maisRecente,
    null,
  )
}

/**
 * O que a lista mostra sobre a checklist da venda. A regra vale só a partir de `desde`, pela data da venda.
 * Pendência é só NÃO numa checklist digital; NA e observação não contam. Checklist em papel não tem resposta.
 */
export function sinalDoChecklist({ desde, dataVenda, assinadas, naoAssinada }: {
  desde: Date
  dataVenda: Date
  assinadas: readonly AssinaturaChecklist[]
  naoAssinada: boolean
}): SinalChecklist {
  if (tempo(dataVenda) < tempo(desde)) return null
  const vigente = checklistVigente(assinadas)
  if (vigente === null) return naoAssinada ? { tipo: 'naoAssinada' } : null
  if (vigente.modo === 'papel') return { tipo: 'papel' }
  const itensNao = itensNaoMarcados(vigente.respostas)
  return itensNao > 0 ? { tipo: 'pendencia', itensNao } : null
}

/** Quem vê o sinal: sem liberação, ninguém; vendedor só o da própria venda. */
export function sinalVisivel({ sinal, papel, usuarioId, vendedorId, liberada }: {
  sinal: SinalChecklist
  papel: string
  usuarioId: string
  vendedorId: string
  liberada: boolean
}): SinalChecklist {
  if (!liberada || sinal === null) return null
  if (papel === 'vendedor' && vendedorId !== usuarioId) return null
  return sinal
}
