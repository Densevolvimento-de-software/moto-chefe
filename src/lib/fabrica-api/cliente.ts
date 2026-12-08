/**
 * Cliente HTTP da API da fábrica (Motochefe). Recebe a chave já decifrada; nunca a põe em URL,
 * log ou mensagem de erro (docs/agents/review.md, #607).
 */
import { mascararTexto } from '../mascarar-segredo'

const BASE = 'https://motochefebrasil.store/api/v1'
const LIMITE_MENSAGEM = 200
const ESPERA_PADRAO_MS = 1000

// A listagem traz `itens` como contagem; só o detalhe traz o array, por isso o resumo não o declara.
export type PedidoResumoApi = {
  id: number; numero: number; status: string; payment_status: string | null
  tipo_entrega: string | null; valor_total: number | null; codigo_rastreio: string | null; criado_em: string
}
export type ItemPedidoApi = { produto_id: number; produto_nome: string; quantidade: number; preco_unitario: number; status: string | null }
export type PedidoApi = PedidoResumoApi & { itens: ItemPedidoApi[] }
export type GarantiaResumoApi = {
  id: number; numero: number; status: string; tipo_entrega: string | null
  criado_em: string; codigo_rastreio: string | null
}
export type ItemGarantiaApi = {
  produto_id: number; produto_nome: string; quantidade: number; nota_fiscal: string | null
  chassi: string | null; descricao: string | null; status: string | null
}
export type GarantiaApi = GarantiaResumoApi & { itens: ItemGarantiaApi[] }

export class ErroFabricaApi extends Error {
  constructor(readonly status: number, mensagem: string) {
    super(mensagem)
    this.name = 'ErroFabricaApi'
  }
}

export type ClienteFabricaApi = {
  listarPedidos(): Promise<PedidoResumoApi[]>
  detalhePedido(id: number): Promise<PedidoApi>
  listarGarantias(): Promise<GarantiaResumoApi[]>
  detalheGarantia(id: number): Promise<GarantiaApi>
}

type Opcoes = { fetch?: typeof fetch; esperar?: (ms: number) => Promise<void> }

const esperaPadrao = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

function esperaDoRetryAfter(valor: string | null): number {
  const s = Number(valor)
  return valor !== null && Number.isFinite(s) && s >= 0 ? s * 1000 : ESPERA_PADRAO_MS
}

export function criarClienteFabricaApi(chave: string, opcoes: Opcoes = {}): ClienteFabricaApi {
  const buscar = opcoes.fetch ?? fetch
  const esperar = opcoes.esperar ?? esperaPadrao

  async function pedir(caminho: string): Promise<Record<string, unknown>> {
    let resposta: Response | null = null
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      resposta = await buscar(`${BASE}${caminho}`, { headers: { 'X-API-KEY': chave, Accept: 'application/json' } })
      if (resposta.status !== 429 || tentativa === 1) break
      await esperar(esperaDoRetryAfter(resposta.headers.get('Retry-After')))
    }
    const r = resposta as Response
    if (r.status === 401) throw new ErroFabricaApi(401, 'Chave recusada pela fábrica (401)')
    let corpo: unknown = null
    try { corpo = await r.json() } catch { /* corpo não é JSON */ }
    const obj = corpo && typeof corpo === 'object' ? (corpo as Record<string, unknown>) : null
    if (!r.ok || !obj || obj.status === 'error') {
      const msg = typeof obj?.message === 'string' && obj.message.trim() ? obj.message : `HTTP ${r.status}`
      throw new ErroFabricaApi(r.status, mascararTexto(msg, [chave]).slice(0, LIMITE_MENSAGEM))
    }
    return obj
  }

  return {
    listarPedidos: async () => (await pedir('/pedidos')).pedidos as PedidoResumoApi[],
    detalhePedido: async id => (await pedir(`/pedidos/${id}`)).pedido as PedidoApi,
    listarGarantias: async () => (await pedir('/garantias')).garantias as GarantiaResumoApi[],
    detalheGarantia: async id => (await pedir(`/garantias/${id}`)).garantia as GarantiaApi,
  }
}
