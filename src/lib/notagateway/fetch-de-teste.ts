// Só para testes do cliente da Nota Gateway: troca o fetch global por uma resposta fixa e
// guarda o que foi pedido. Token e empresa sintéticos, para a asserção de vazamento.

export const cfgDeTeste = { token: 'TOKEN-SECRETO-123', empresaId: 'EMPRESA-SECRETA-456', ambiente: 'Homologacao' as const }

const fetchOriginal = globalThis.fetch

export type PedidoFeito = { url: string; init: RequestInit }

export function responderComFetch(status: number, corpo = ''): PedidoFeito[] {
  const pedidos: PedidoFeito[] = []
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    pedidos.push({ url, init })
    return new Response(corpo, { status })
  }) as typeof fetch
  return pedidos
}

export function restaurarFetch(): void {
  globalThis.fetch = fetchOriginal
}

/** Uma resposta de `responderEmSequencia`: o status com o corpo, uma falha de rede ou um fetch que só termina pelo sinal do pedido. */
export type RespostaDeTeste = { status: number; corpo?: string } | { falha: Error } | 'pendurar'

/**
 * NG que responde uma coisa por pedido, na ordem, e guarda cada pedido (com o corpo enviado). Pedido a mais do que
 * respostas dadas lança, para o teste falhar em vez de a NG falsa inventar uma resposta.
 */
export function responderEmSequencia(respostas: RespostaDeTeste[]): PedidoFeito[] {
  const pedidos: PedidoFeito[] = []
  const fila = [...respostas]
  globalThis.fetch = ((url: string, init: RequestInit) => {
    pedidos.push({ url, init })
    const r = fila.shift()
    if (r === undefined) return Promise.reject(new Error('pedido a mais do que respostas no teste'))
    if (r === 'pendurar') return new Promise<Response>((_, rejeitar) => init.signal?.addEventListener('abort', () => rejeitar(init.signal?.reason)))
    if ('falha' in r) return Promise.reject(r.falha)
    return Promise.resolve(new Response(r.corpo ?? '', { status: r.status }))
  }) as typeof fetch
  return pedidos
}

/** NG que não responde: o fetch só termina quando o sinal do pedido aborta; sem sinal, fica pendurado para sempre. */
export function pendurarFetch(): PedidoFeito[] {
  const pedidos: PedidoFeito[] = []
  globalThis.fetch = ((url: string, init: RequestInit) => {
    pedidos.push({ url, init })
    return new Promise<Response>((_, rejeitar) => init.signal?.addEventListener('abort', () => rejeitar(init.signal?.reason)))
  }) as typeof fetch
  return pedidos
}
