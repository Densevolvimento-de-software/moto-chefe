// Tipos e regras comuns aos coletores das três operadoras. Ficam aqui, e não
// dentro do route handler, porque os scripts de coleta precisam importá-los
// sem arrastar next/server e a conexão de banco junto.

export const LINHA_PIX = 'pix'
export const MP_BALANCE_LINE_TYPE = 'saldo_mp'

export type TransacaoCartao = {
  nsu?: string
  autorizacao?: string
  dataTransacao: string   // YYYY-MM-DD
  valorBruto: number
  valorLiquido?: number
  parcelas: number
  // 'pix' (LINHA_PIX) é separado de cartões e do saldo Mercado Pago; a própria linha continua em conciliacoes_cartao.
  tipo: 'credito' | 'debito' | typeof LINHA_PIX | typeof MP_BALANCE_LINE_TYPE
  status: string
  rawData?: Record<string, unknown>
}

// Venda lida de relatório baixado do portal (Cielo, Rede): sempre com chave e os dois valores.
export type TransacaoDoRelatorio = TransacaoCartao & {
  tipo: 'credito' | 'debito'
  nsu: string
  valorLiquido: number
  rawData: { bandeira: string; portador: string | null; serial: string | null }
}

// "Crédito à vista", "Débito"...: "dito" e "bito" são ASCII e sobrevivem a qualquer codificação
// do acento. O que não é nenhum dos dois (Pix, saque) devolve null.
export function tipoDoCartao(texto: string): 'credito' | 'debito' | null {
  const t = texto.toLowerCase()
  if (t.includes('bito')) return 'debito'
  if (t.includes('dito')) return 'credito'
  return null
}

export type Operadora = 'infinitypay' | 'stone' | 'pagueveloz' | 'mercadopago'

export type PayloadConciliacao = {
  operadora: Operadora
  // CNPJ do grupo dono das maquininhas, com pontuação, como em grupos.cnpj.
  grupoCnpj: string
  transacoes: TransacaoCartao[]
}

const TRES_HORAS_MS = 3 * 60 * 60 * 1000

/**
 * Instante (com Z ou com offset) → dia do calendário em Brasília.
 *
 * Uma venda às 01:20Z do dia 04 aconteceu às 22:20 do dia 03 em Brasília.
 * Cortar a string ISO no "T" gravaria dia 04, e o casamento com a venda no
 * MOVA (janela de ±1 dia) passaria a depender de sorte. BRT é UTC−3 fixo desde
 * o fim do horário de verão em 2019. Funciona tanto para "…Z" (InfinitePay,
 * Stone) quanto para "…-03:00" (PagueVeloz), porque o Date já normaliza.
 */
export function dataBrt(iso: string): string {
  const instante = new Date(iso)
  if (Number.isNaN(instante.getTime())) throw new Error(`Data inválida: ${iso}`)
  return new Date(instante.getTime() - TRES_HORAS_MS).toISOString().slice(0, 10)
}

/**
 * Chave de deduplicação. O NSU é a chave natural, mas a Stone não manda NSU —
 * nesse caso o id da operadora (guardado em rawData) evita reinserir a mesma
 * venda a cada rodada.
 */
export function chaveDedup(t: TransacaoCartao): { campo: 'nsu' | 'id'; valor: string } | null {
  if (t.nsu) return { campo: 'nsu', valor: t.nsu }
  const id = t.rawData?.id
  if (id != null && id !== '') return { campo: 'id', valor: String(id) }
  return null
}

// Rótulos da linha da conciliação: a lista (curto) e a sugestão do painel de pagamentos.
// O Pix e o saldo Mercado Pago têm rótulos próprios, sem aparecer como débito ou crédito.
export function rotuloCurtoDaLinha(tipo: string, parcelas: number): string {
  if (tipo === 'credito') return `Cré ${parcelas}x`
  if (tipo === MP_BALANCE_LINE_TYPE) return 'Saldo MP'
  return tipo === LINHA_PIX ? 'PIX' : 'Déb'
}

export function rotuloDaLinha(tipo: string): string {
  if (tipo === 'debito') return 'Débito'
  if (tipo === MP_BALANCE_LINE_TYPE) return 'Saldo Mercado Pago'
  return tipo === LINHA_PIX ? 'PIX' : 'Crédito'
}

// Venda devolvida ao cliente (estorno do Mercado Pago, #51). Mora aqui (sem banco) para a tela e o servidor
// decidirem pela mesma regra: cartao-status.ts monta o SQL a partir desta constante.
export const CARTAO_ESTORNADO = 'estornado'

/** Que linha o painel da venda procura para um pagamento: a de cartão ou a pix da maquininha (#51). */
export const LINHAS_PROCURADAS = ['cartao', 'pix'] as const
export type LinhaProcurada = (typeof LINHAS_PROCURADAS)[number]
// O valor vem do navegador: o servidor confere antes de usar.
export const ehLinhaProcurada = (v: unknown): v is LinhaProcurada => (LINHAS_PROCURADAS as readonly unknown[]).includes(v)
export const linhaEstornada = (status: string) => status === CARTAO_ESTORNADO

// #307: regra única de quem cobre o quê. O painel da venda, o "Vincular venda", o casamento automático, a busca de
// cartão e o servidor usam estas funções. O saldo Mercado Pago é PIX para a conciliação (decisão do Cesar, 26/11).
export const PAGAMENTOS_CARTAO: readonly string[] = ['cartao_credito', 'cartao_debito', 'link_pagamento']
export const PAGAMENTOS_PIX: readonly string[] = ['pix']
const PAGAMENTOS_DA_LINHA: Readonly<Record<string, readonly string[]>> = {
  credito: PAGAMENTOS_CARTAO,
  debito: PAGAMENTOS_CARTAO,
  [LINHA_PIX]: PAGAMENTOS_PIX,
  [MP_BALANCE_LINE_TYPE]: PAGAMENTOS_PIX,
}

/** Tipos de pagamento que a linha cobre. Linha sem tipo conhecido cobre cartão, como antes. */
export function tiposDePagamentoDaLinha(tipoLinha: string | undefined): ReadonlySet<string> {
  return new Set(PAGAMENTOS_DA_LINHA[tipoLinha ?? ''] ?? PAGAMENTOS_CARTAO)
}

export const linhaServePagamento = (tipoLinha: string | undefined, tipoPagamento: string): boolean =>
  tiposDePagamentoDaLinha(tipoLinha).has(tipoPagamento)

/** Tipos de linha que a busca procura: `cartao` = crédito e débito; `pix` = a pix da maquininha e o saldo MP. */
export function linhasDaBusca(linha: LinhaProcurada): string[] {
  const pagamento = linha === 'pix' ? 'pix' : 'cartao_credito'
  return Object.keys(PAGAMENTOS_DA_LINHA).filter(tipo => linhaServePagamento(tipo, pagamento))
}

// #307: recusa da linha de saldo MP quando a venda não tem PIX. A tela e o teste leem esta frase.
export const VENDA_SEM_PIX_PARA_SALDO = 'Esta venda não tem pagamento PIX para o saldo do Mercado Pago.'
