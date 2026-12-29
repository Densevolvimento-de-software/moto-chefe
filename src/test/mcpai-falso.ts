// mcp.ai falso só na fronteira de fora (fetch): responde em SSE como o mcp.ai real e simula cada etapa
// (initialize, openfinance_list_accounts por tipo, saldo, force_sync). A URL vai só em `chamadas`, para o teste
// distinguir as conexões; nada vai para o console. Use só URL de teste: um `deepEqual` que falhe imprime `chamadas`.

export type RespostaLista =
  | 'ok' | 'sem-conteudo' | 'json-invalido' | 'sem-sse'
  | { recusa: string } | { http: number } | { texto: string }

export type CenarioMcpai = {
  contas?: { BANK?: unknown[]; CREDIT?: unknown[] }
  saldos?: { account_id: string; balance?: unknown; realtime?: boolean; updatedAt?: string }[]
  initialize?: 'ok' | 'sem-sessao' | { recusa: string } | { http: number }
  lista?: { BANK?: RespostaLista; CREDIT?: RespostaLista }
  /** Não responde até o AbortSignal do chamador disparar (o tempo limite dele). */
  demora?: 'initialize' | 'lista' | 'saldo'
  /** Contas cujo saldo não responde: o pedido que leva qualquer uma delas fica preso até o sinal de cancelamento. */
  saldoNaoResponde?: string[]
  /** Contas cujo saldo falha: o pedido que leva qualquer uma delas volta com erro JSON-RPC, com o texto dado como conteúdo ou sem a linha `data:`. */
  saldoFalha?: Record<string, { recusa: string } | { texto: string } | 'sem-sse'>
  /** Contas cujo saldo volta trocado: pedida a conta da chave, vem a entrada dada (com o `account_id` dela). */
  saldoTrocado?: Record<string, NonNullable<CenarioMcpai['saldos']>[number]>
  /** Faturas e lançamentos dos cartões (openfinance_list_credit_card_bills e list_transactions). */
  cartoes?: { faturas?: unknown[]; lancamentos?: unknown[] }
  /** Extrato por conta (list_transactions); a conta que não está aqui cai nos lançamentos de `cartoes`. */
  extratos?: Record<string, unknown[]>
  /** Contas cujo extrato volta vazio e com aviso do provedor na página 1: o mcp.ai não respondeu, e o sync a pula. */
  extratoPulado?: string[]
  /** Contas cuja leitura do extrato cai: o pedido chega ao falso (e fica em `chamadas`), mas a resposta nunca volta (a rede caiu). */
  extratoCai?: string[]
}

/** `from`: o início do período pedido no extrato (list_transactions), como o sync o mandou. `sessao`: no initialize, a que o falso dá ao abrir; nos outros, a do cabeçalho do pedido. */
export type ChamadaMcpai = { metodo: string; ferramenta?: string; tipo?: string; url: string; contaIds?: string[]; from?: string; sessao?: string }

const sse = (corpo: unknown, sessao?: string) => new Response(
  `event: message\ndata: ${JSON.stringify(corpo)}\n\n`,
  { headers: sessao ? { 'mcp-session-id': sessao } : {} },
)

const semSse = (texto: string, status = 200) => new Response(texto, { status })

const resultado = (id: number, payload: unknown) => sse({ jsonrpc: '2.0', id, result: { content: [{ text: JSON.stringify(payload) }] } })

// Como o mcp.ai lento: só responde quando o sinal de cancelamento (o tempo limite de quem chama) dispara.
function naoResponde(req?: RequestInit): Promise<Response> {
  return new Promise<Response>((_, rejeitar) => {
    if (!req?.signal) return rejeitar(new Error('demora sem tempo limite no teste'))
    req.signal.addEventListener('abort', () => rejeitar(req.signal?.reason), { once: true })
  })
}

export function instalarMcpaiFalso(cenario: CenarioMcpai = {}): { chamadas: ChamadaMcpai[]; restaurar(): void } {
  const original = globalThis.fetch
  const chamadas: ChamadaMcpai[] = []
  let sessoes = 0

  globalThis.fetch = (async (alvo: string | URL | Request, req?: RequestInit) => {
    // Como o fetch real: com o sinal já cancelado, o pedido nem sai.
    req?.signal?.throwIfAborted()
    const corpo = JSON.parse(String(req?.body ?? '{}')) as {
      id: number
      method: string
      params?: { name?: string; arguments?: { type?: 'BANK' | 'CREDIT'; account_id?: string; account_ids?: string[]; from?: string } }
    }
    const ferramenta = corpo.params?.name
    const argumentos = corpo.params?.arguments
    const contaIds = argumentos?.account_ids ?? (argumentos?.account_id ? [argumentos.account_id] : undefined)
    const sessao = corpo.method === 'initialize' ? `s${++sessoes}` : new Headers(req?.headers).get('mcp-session-id') ?? undefined
    chamadas.push({ metodo: corpo.method, ferramenta, tipo: argumentos?.type, url: String(alvo), contaIds, sessao, ...(argumentos?.from ? { from: argumentos.from } : {}) })

    if (corpo.method === 'initialize') {
      if (cenario.demora === 'initialize') return naoResponde(req)
      const init = cenario.initialize ?? 'ok'
      if (init === 'ok') return sse({ jsonrpc: '2.0', id: corpo.id, result: {} }, sessao)
      if (init === 'sem-sessao') return sse({ jsonrpc: '2.0', id: corpo.id, result: {} })
      if ('recusa' in init) return sse({ jsonrpc: '2.0', id: corpo.id, error: { message: init.recusa } })
      return semSse('erro do servidor', init.http)
    }

    if (ferramenta === 'openfinance_list_accounts') {
      if (cenario.demora === 'lista') return naoResponde(req)
      const tipo = corpo.params?.arguments?.type ?? 'BANK'
      const resposta: RespostaLista = cenario.lista?.[tipo] ?? 'ok'
      const contas = cenario.contas?.[tipo] ?? []
      if (resposta === 'ok') return resultado(corpo.id, { results: contas })
      if (resposta === 'sem-conteudo') return sse({ jsonrpc: '2.0', id: corpo.id, result: {} })
      if (resposta === 'json-invalido') {
        return sse({ jsonrpc: '2.0', id: corpo.id, result: { content: [{ text: 'resposta fora do formato' }] } })
      }
      if (resposta === 'sem-sse') return semSse('sem linha de dados')
      if ('recusa' in resposta) return sse({ jsonrpc: '2.0', id: corpo.id, error: { message: resposta.recusa } })
      if ('texto' in resposta) return sse({ jsonrpc: '2.0', id: corpo.id, result: { content: [{ text: resposta.texto }] } })
      return semSse('erro do servidor', resposta.http)
    }

    if (ferramenta === 'openfinance_get_account_balance') {
      if (cenario.demora === 'saldo') return naoResponde(req)
      const ids = corpo.params?.arguments?.account_ids ?? []
      if (ids.some(id => cenario.saldoNaoResponde?.includes(id))) return naoResponde(req)
      const falha = ids.map(id => cenario.saldoFalha?.[id]).find(f => f !== undefined)
      if (falha === 'sem-sse') return semSse('sem linha de dados')
      if (falha && 'texto' in falha) return sse({ jsonrpc: '2.0', id: corpo.id, result: { content: [{ text: falha.texto }] } })
      if (falha) return sse({ jsonrpc: '2.0', id: corpo.id, error: { message: falha.recusa } })
      const proprias = (cenario.saldos ?? []).filter(s => ids.includes(s.account_id) && !cenario.saldoTrocado?.[s.account_id])
      return resultado(corpo.id, { results: [...proprias, ...ids.flatMap(id => cenario.saldoTrocado?.[id] ?? [])] })
    }

    if (ferramenta === 'openfinance_list_credit_card_bills') return resultado(corpo.id, { results: cenario.cartoes?.faturas ?? [] })
    if (ferramenta === 'openfinance_list_transactions') {
      const conta = argumentos?.account_id ?? ''
      if (cenario.extratoCai?.includes(conta)) throw new Error('a rede caiu')
      if (cenario.extratoPulado?.includes(conta)) return resultado(corpo.id, { total: 0, totalPages: 1, results: [], warning: 'incidente do provedor' })
      const lancamentos = cenario.extratos?.[conta] ?? cenario.cartoes?.lancamentos ?? []
      return resultado(corpo.id, { total: lancamentos.length, totalPages: 1, results: lancamentos })
    }

    if (ferramenta === 'openfinance_force_sync') return sse({ jsonrpc: '2.0', id: corpo.id, result: {} })

    throw new Error(`chamada inesperada ao mcp.ai falso: ${ferramenta ?? corpo.method}`)
  }) as typeof fetch

  return { chamadas, restaurar: () => { globalThis.fetch = original } }
}
