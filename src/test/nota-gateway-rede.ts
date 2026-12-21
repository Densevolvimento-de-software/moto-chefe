import { mock } from 'node:test'
import assert from 'node:assert/strict'

/**
 * Nota Gateway mockada na fronteira: registra o que o MOVA enviaria; a consulta só acha o id já enviado. As flags da
 * rede valem na chamada seguinte: `caida` (toda chamada falha, sem rede), `enviosCaidos` (só o envio), `achaTudo`
 * (a consulta acha id livre sempre), `semUf` (a empresa volta sem UF), `optante` (a empresa volta com `optanteSimplesNacional`;
 * ausente, ela não o diz). `chamadas` conta o que chegou a ela.
 */
export function network<P = { id: string; cliente?: { inscricaoEstadual?: string }; informacoesAdicionais?: string }>(
  recusa?: { status: number; corpo: string }, aoConsultarIdLivre?: () => Promise<void>,
) {
  const rede = {
    payloads: [] as P[],
    empresas: [] as string[],
    consultas: [] as string[],
    chamadas: 0,
    /** Header Authorization de cada chamada, na ordem: o que o MOVA mandou de credencial. */
    autorizacoes: [] as string[],
    caida: false,
    enviosCaidos: false,
    achaTudo: false,
    semUf: false,
    optante: undefined as boolean | undefined,
    /** Rota própria (a carta de correção, por ex.): devolve a resposta, ou undefined para seguir o padrão. */
    responder: undefined as ((metodo: string, caminho: string) => Response | undefined) | undefined,
  }
  const enviados = new Set<string>()
  // Corrida simulada: roda uma vez, na primeira consulta de id ainda não enviado (a ação confere o número livre antes de gravar).
  let pendente = aoConsultarIdLivre
  mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    rede.chamadas++
    rede.autorizacoes.push(String((init?.headers as Record<string, string> | undefined)?.Authorization ?? ''))
    const endereco = new URL(String(input))
    assert.equal(endereco.origin, 'https://api.notagateway.com.br')
    const method = init?.method ?? 'GET'
    if (rede.caida || (method === 'POST' && rede.enviosCaidos)) throw new TypeError('fetch failed')
    const propria = rede.responder?.(method, endereco.pathname)
    if (propria) return propria
    if (method === 'POST' && /^\/v2\/empresas\/[^/]+\/nf-e$/.test(endereco.pathname)) {
      const corpo = JSON.parse(String(init?.body))
      enviados.add(corpo.id)
      rede.payloads.push(corpo)
      rede.empresas.push(endereco.pathname.split('/')[3])
      if (recusa) return new Response(recusa.corpo, { status: recusa.status })
      return new Response(null, { status: 202 })
    }
    const consulta = /^\/v2\/empresas\/[^/]+\/nf-e\/([^/]+)$/.exec(endereco.pathname)
    if (method === 'GET' && consulta) {
      const id = decodeURIComponent(consulta[1])
      rede.consultas.push(id)
      if (!rede.achaTudo && !enviados.has(id)) {
        if (pendente) { const corrida = pendente; pendente = undefined; await corrida() }
        return Response.json([{ codigo: 'NFe0001' }], { status: 400 })
      }
      return Response.json({ status: 'Autorizada', numero: '9001', serie: '1', motivoStatus: null, dataAutorizacao: '2026-12-04T12:00:00Z', linkDanfe: 'https://exemplo.invalid/danfe.pdf' })
    }
    if (method === 'GET' && /^\/v2\/empresas\/[^/]+$/.test(endereco.pathname)) {
      return Response.json({ endereco: rede.semUf ? {} : { uf: 'MG' }, ...(rede.optante === undefined ? {} : { optanteSimplesNacional: rede.optante }) })
    }
    throw new Error('Requisição externa não prevista no teste')
  })
  return rede
}

export const erroDe = (r: { ok: boolean } & { error?: string }) => (r.ok ? '' : (r.error ?? ''))

export const GENERICA = 'Não foi possível concluir. Tente de novo.'
export const foiAoLog = (erros: unknown[][], causa: string) => erros.some(args => args.some(a => String(a).includes(causa)))
