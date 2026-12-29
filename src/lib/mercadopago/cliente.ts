// Cliente mínimo da API do Mercado Pago (#208). A mensalidade usa a credencial do MOVA (conta da
// Infinity Fit, env MP_ACCESS_TOKEN); a maquininha usa a do grupo, por chamarComToken (point.ts).
// Nunca logar o corpo da requisição nem o header de autorização (spec, seção 8).

const API = 'https://api.mercadopago.com'

export class ErroMercadoPago extends Error {
  constructor(mensagem: string, readonly status?: number) { super(mensagem) }
}

/** O Mercado Pago recusou o token (401 ou 403): credencial errada ou revogada, não instabilidade. */
export const credencialRecusada = (e: unknown): e is ErroMercadoPago =>
  e instanceof ErroMercadoPago && (e.status === 401 || e.status === 403)

function token(): string {
  const t = process.env.MP_ACCESS_TOKEN
  if (!t) throw new ErroMercadoPago('MP_ACCESS_TOKEN não configurada')
  return t
}

/** Chamada com o token recebido (mensalidade usa o do MOVA; a maquininha usa o do grupo). */
export async function chamarComToken<T>(token: string, caminho: string, init: RequestInit & { idempotencia?: string }): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  }
  if (init.idempotencia) headers['X-Idempotency-Key'] = init.idempotencia
  const r = await fetch(`${API}${caminho}`, { ...init, headers, signal: AbortSignal.timeout(15_000) })
  // Só o status vai para o erro: o corpo pode ecoar dados da requisição.
  if (!r.ok) throw new ErroMercadoPago(`Mercado Pago respondeu ${r.status} em ${caminho.split('?')[0]}`, r.status)
  return r.json() as Promise<T>
}

async function chamar<T>(caminho: string, init: RequestInit & { idempotencia?: string }): Promise<T> {
  return chamarComToken<T>(token(), caminho, init)
}

import type { Pagamento } from './webhook'

export type Preferencia = { id: string; init_point: string }

/**
 * Link de pagamento (Checkout Pro) para uma mensalidade ou adesão. A chave de idempotência leva a
 * cobrança, o valor e o dia: sem o dia, o acréscimo que volta a zero pediria o link com a mesma chave
 * do 1º, já encerrado.
 */
export function criarPreferencia(p: {
  mensalidadeId: string
  titulo: string
  valor: number
  /** Dia de Brasília ('AAAA-MM-DD') em que o valor foi calculado. */
  dia: string
  emailPagador: string | null
  urlNotificacao: string
  /** Para onde o pagador volta depois do Mercado Pago. */
  urlRetorno: string
}): Promise<Preferencia> {
  return chamar<Preferencia>('/checkout/preferences', {
    method: 'POST',
    idempotencia: `${p.mensalidadeId}-${p.valor.toFixed(2)}-${p.dia}`,
    body: JSON.stringify({
      items: [{ title: p.titulo, quantity: 1, unit_price: p.valor, currency_id: 'BRL' }],
      external_reference: p.mensalidadeId,
      // Só PIX e boleto (Cesar, 17/10/2026): cartões fora. O saldo da conta Mercado
      // Pago continua: a API recusa excluir account_money ("cannot be excluded").
      payment_methods: {
        excluded_payment_types: [{ id: 'credit_card' }, { id: 'debit_card' }, { id: 'prepaid_card' }],
      },
      notification_url: p.urlNotificacao,
      // O Mercado Pago exige https e não aceita localhost: sem https o link sai sem a volta.
      ...(p.urlRetorno.startsWith('https://')
        ? { back_urls: { success: p.urlRetorno, pending: p.urlRetorno, failure: p.urlRetorno }, auto_return: 'approved' }
        : {}),
      ...(p.emailPagador ? { payer: { email: p.emailPagador } } : {}),
    }),
  })
}

export function consultarPagamento(id: string): Promise<Pagamento> {
  return chamar<Pagamento>(`/v1/payments/${encodeURIComponent(id)}`, { method: 'GET' })
}

/** Encerra um link antigo: depois de refeito no valor do dia, o valor velho não pode mais ser pago. */
export async function expirarPreferencia(id: string): Promise<void> {
  await chamar(`/checkout/preferences/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify({ expires: true, expiration_date_to: new Date().toISOString() }),
  })
}

/** Pagamentos de uma mensalidade, pelo external_reference: o "conferir agora" quando o webhook não chegou. */
export async function buscarPagamentos(externalReference: string): Promise<Pagamento[]> {
  const r = await chamar<{ results: Pagamento[] }>(
    `/v1/payments/search?external_reference=${encodeURIComponent(externalReference)}&sort=date_created&criteria=desc`,
    { method: 'GET' },
  )
  return r.results ?? []
}
