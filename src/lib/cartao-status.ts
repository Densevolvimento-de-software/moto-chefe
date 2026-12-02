import { and, eq, inArray, ne } from 'drizzle-orm'
import { conciliacoesCartao } from '@/lib/db/schema'
import { CARTAO_ESTORNADO, linhasDaBusca, type LinhaProcurada } from '@/lib/conciliacao-cartao'

// Venda devolvida ao cliente (estorno do Mercado Pago). A linha continua ligada à venda/OS/peça e aparece na lista "Todas",
// mas o dinheiro voltou: não é pendência, não é candidata a vínculo e o servidor recusa vinculá-la
// (vincular poria o valor de volta nas somas, que só olham `conciliado = true`). A tela decide por `linhaEstornada`.

/** Condição Drizzle: linha de cartão que não foi estornada. */
export const cartaoNaoEstornado = ne(conciliacoesCartao.status, CARTAO_ESTORNADO)

/** Condição Drizzle: pendência de cartão (sem vínculo conciliado e não estornada). */
export const cartaoPendente = and(eq(conciliacoesCartao.conciliado, false), cartaoNaoEstornado)!

/** Condição Drizzle: linha de cartão (crédito e débito). Saldo MP é PIX para a conciliação (#307). */
export const linhaDeCartao = inArray(conciliacoesCartao.tipo, linhasDaBusca('cartao'))

/** Condição Drizzle: a linha que cobre o pagamento procurado (cartão, ou pix da maquininha e saldo MP). */
export const linhaDoPagamento = (linha: LinhaProcurada) => inArray(conciliacoesCartao.tipo, linhasDaBusca(linha))
