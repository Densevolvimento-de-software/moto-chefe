import { ITENS_CHECKLIST, type RespostaItem, type RespostasChecklist } from '@/lib/assinatura/documento'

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

// Texto que saiu da checklist atual vai ao fim, como foi gravado: não some da lista.
const posicaoNaChecklist = (texto: string): number => {
  const posicao = ITENS_CHECKLIST.indexOf(texto)
  return posicao === -1 ? ITENS_CHECKLIST.length : posicao
}

// Formato inesperado vira lista vazia: o dado vem de jsonb e não pode derrubar a lista de vendas.
export function itensMarcadosNao(respostas: unknown): string[] {
  if (typeof respostas !== 'object' || respostas === null) return []
  const { itens } = respostas as Partial<RespostasChecklist>
  if (typeof itens !== 'object' || itens === null || Array.isArray(itens)) return []
  return Object.entries(itens)
    .filter(([, resposta]) => resposta === NAO)
    .map(([texto]) => texto)
    .sort((a, b) => posicaoNaChecklist(a) - posicaoNaChecklist(b))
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
  return sinalDaVigente({ desde, dataVenda, vigente: checklistVigente(assinadas), naoAssinada })
}

function sinalDaVigente({ desde, dataVenda, vigente, naoAssinada }: {
  desde: Date
  dataVenda: Date
  vigente: AssinaturaChecklist | null
  naoAssinada: boolean
}): SinalChecklist {
  if (tempo(dataVenda) < tempo(desde)) return null
  if (vigente === null) return naoAssinada ? { tipo: 'naoAssinada' } : null
  if (vigente.modo === 'papel') return { tipo: 'papel' }
  const itensNao = itensMarcadosNao(vigente.respostas).length
  return itensNao > 0 ? { tipo: 'pendencia', itensNao } : null
}

/** Textos dos NÃO da checklist que vale para a venda. Vazio quando não há pendência: mesma decisão do sinal. */
export function itensPendentes({ desde, dataVenda, assinadas }: {
  desde: Date
  dataVenda: Date
  assinadas: readonly AssinaturaChecklist[]
}): string[] {
  const vigente = checklistVigente(assinadas)
  if (sinalDaVigente({ desde, dataVenda, vigente, naoAssinada: false })?.tipo !== 'pendencia') return []
  return itensMarcadosNao(vigente?.respostas)
}

/** A subconsulta traz `assinadoEm` como texto (json); a regra compara datas. */
export function assinadasComData(assinadas: { modo: ModoAssinatura; respostas: unknown; assinadoEm: string }[] | null): AssinaturaChecklist[] {
  return (assinadas ?? []).map(a => ({ ...a, assinadoEm: new Date(a.assinadoEm) }))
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
