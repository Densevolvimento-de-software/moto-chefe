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

const RESPOSTA_INESPERADA = 'Resposta inesperada da fábrica'

// Só a lista documentada da API chega ao operador (#607); fora dela, HTTP <status>. O 422 traz a
// mensagem da API, que a doc manda mostrar, mascarada com a chave e cortada.
function mensagemDoErro(status: number, corpo: Record<string, unknown> | null): string {
  if (status === 401) return 'Chave recusada pela fábrica (401)'
  if (status === 403) return 'Chave sem acesso ou loja bloqueada na fábrica (403)'
  if (status === 404) return 'Não encontrado na fábrica (404)'
  if (status === 429) return 'Limite de chamadas da fábrica (429)'
  if (status === 422 && typeof corpo?.message === 'string' && corpo.message.trim()) return corpo.message
  return `HTTP ${status}`
}

export function criarClienteFabricaApi(chave: string, opcoes: Opcoes = {}): ClienteFabricaApi {
  const buscar = opcoes.fetch ?? fetch
  const esperar = opcoes.esperar ?? esperaPadrao

  async function pedir(caminho: string): Promise<Record<string, unknown>> {
    let resposta: Response | null = null
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      try {
        resposta = await buscar(`${BASE}${caminho}`, { headers: { 'X-API-KEY': chave, Accept: 'application/json' } })
      } catch {
        // Texto cru do erro de rede pode ecoar URL ou cabeçalho: não passa.
        throw new ErroFabricaApi(0, 'Sem conexão com a fábrica')
      }
      if (resposta.status !== 429 || tentativa === 1) break
      await esperar(esperaDoRetryAfter(resposta.headers.get('Retry-After')))
    }
    const r = resposta as Response
    let corpo: unknown = null
    try { corpo = await r.json() } catch { /* corpo não é JSON */ }
    const obj = corpo && typeof corpo === 'object' ? (corpo as Record<string, unknown>) : null
    if (!r.ok || !obj || obj.status === 'error') {
      throw new ErroFabricaApi(r.status, mascararTexto(mensagemDoErro(r.status, obj), [chave]).slice(0, LIMITE_MENSAGEM))
    }
    return obj
  }

  const lista = async <T>(caminho: string, campo: string): Promise<T[]> => {
    const v = (await pedir(caminho))[campo]
    if (!Array.isArray(v)) throw new ErroFabricaApi(200, RESPOSTA_INESPERADA)
    return v as T[]
  }
  const detalhe = async <T>(caminho: string, campo: string): Promise<T> => {
    const v = (await pedir(caminho))[campo]
    if (!v || typeof v !== 'object' || !Array.isArray((v as { itens?: unknown }).itens)) {
      throw new ErroFabricaApi(200, RESPOSTA_INESPERADA)
    }
    return v as T
  }

  return {
    listarPedidos: () => lista<PedidoResumoApi>('/pedidos', 'pedidos'),
    detalhePedido: id => detalhe<PedidoApi>(`/pedidos/${id}`, 'pedido'),
    listarGarantias: () => lista<GarantiaResumoApi>('/garantias', 'garantias'),
    detalheGarantia: id => detalhe<GarantiaApi>(`/garantias/${id}`, 'garantia'),
  }
}
