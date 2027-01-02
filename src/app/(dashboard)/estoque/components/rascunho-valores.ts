import { moeda } from '@/lib/moeda'
import type { AlteracaoDaNota } from '@/lib/notagateway/tributacao-editada'
import { emCentavos, lerValores, mudancasDosValores, type ValoresDaNota } from '@/lib/notagateway/valores-da-nota'
import { ehFormaDaNota } from '@/lib/notagateway/venda'
import { LABEL_MEIO_PAGAMENTO, somaPagamentos } from '@/lib/pagamentos-entrada'

/** O valor e os pagamentos da nota como a tela os digita: o texto do `CurrencyInput` ("800.00", vazio). */
export type RascunhoDosValores = { valor: string; pagamentos: { tipo: string; valor: string }[] }

export type LeituraDosValores = {
  /** O que os campos mostram: o digitado ou, sem nada digitado, o da venda. */
  tela: RascunhoDosValores
  venda: ValoresDaNota
  /** Com que valor a nota sai (0 = campo vazio): o botão, o IBPT e a base do ICMS leem daqui. */
  valor: number
  /** O que a nota leva diferente da venda (a mesma conta do servidor); vazio, não é edição. */
  mudancas: AlteracaoDaNota[]
  /** Valor da nota menos a soma dos pagamentos, em centavos: positivo falta, negativo sobra. */
  falta: number
  /** O que impede de emitir; nulo sem mudança ou com o par que o servidor aceita (`lerValores`). */
  erro: string | null
  /** O que vai no pedido; ausente quando a nota leva o da venda ou o par não vale. */
  envio: ValoresDaNota | undefined
}

/** As formas que a nota aceita, na ordem e com os nomes do app. */
export const FORMAS_DA_NOTA = Object.keys(LABEL_MEIO_PAGAMENTO).filter(ehFormaDaNota)

/** Forma antiga que o app não conhece aparece com o nome que o projeto já usa, não com o código gravado. */
export const nomeDaForma = (tipo: string) => LABEL_MEIO_PAGAMENTO[tipo] ?? 'Não informado'

/** Para as frases do que mudou. A troca é feita dos dois lados, então a comparação entre venda e nota não muda. */
const comNomes = (v: ValoresDaNota): ValoresDaNota => ({
  ...v, pagamentos: v.pagamentos.map(p => (ehFormaDaNota(p.tipo) ? p : { ...p, tipo: nomeDaForma(p.tipo) })),
})

const emTexto = (v: number) => v.toFixed(2)

export const rascunhoDosValores = (v: ValoresDaNota): RascunhoDosValores => ({
  valor: emTexto(v.valor), pagamentos: v.pagamentos.map(p => ({ tipo: p.tipo, valor: emTexto(p.valor) })),
})

export function lerRascunhoDosValores(digitado: RascunhoDosValores | null, venda: ValoresDaNota): LeituraDosValores {
  const tela = digitado ?? rascunhoDosValores(venda)
  const nota: ValoresDaNota = { valor: Number(tela.valor), pagamentos: tela.pagamentos.map(p => ({ tipo: p.tipo, valor: Number(p.valor) })) }
  const mudancas = mudancasDosValores(comNomes(venda), comNomes(nota))
  const falta = emCentavos(nota.valor) - emCentavos(somaPagamentos(nota.pagamentos))
  // Sem mudança o pedido não leva valores: a venda que já sai hoje (forma antiga, soma a um centavo) não passa a bloquear.
  const lido = mudancas.length ? lerValores(nota) : null
  const erro = !lido || lido.ok ? null : motivo(nota, falta, lido.erro)
  return { tela, venda, valor: nota.valor, mudancas, falta, erro, envio: (lido?.ok && lido.valores) || undefined }
}

/** A frase do rodapé para o que `lerValores` recusou: diz onde mexer. */
function motivo(nota: ValoresDaNota, falta: number, doServidor: string): string {
  if (!(nota.valor > 0)) return 'Informe o valor da nota na aba Venda.'
  if (nota.pagamentos.some(p => !(p.valor > 0))) return 'Informe o valor de cada pagamento na aba Venda.'
  if (nota.pagamentos.some(p => !ehFormaDaNota(p.tipo))) return 'Troque a forma de pagamento na aba Venda: a nota não aceita uma das formas.'
  if (falta) return `Acerte os pagamentos na aba Venda: ${falta > 0 ? 'faltam' : 'sobram'} ${moeda(Math.abs(falta) / 100)}.`
  return `${doServidor}.`
}

/** Com uma forma só, o pagamento acompanha o valor. */
const acompanhar = (r: RascunhoDosValores): RascunhoDosValores =>
  r.pagamentos.length === 1 ? { ...r, pagamentos: [{ ...r.pagamentos[0], valor: r.valor }] } : r

export const comValor = (r: RascunhoDosValores, valor: string) => acompanhar({ ...r, valor })

export const comPagamento = (r: RascunhoDosValores, indice: number, patch: Partial<RascunhoDosValores['pagamentos'][number]>) =>
  acompanhar({ ...r, pagamentos: r.pagamentos.map((p, i) => (i === indice ? { ...p, ...patch } : p)) })

export const semPagamento = (r: RascunhoDosValores, indice: number) => acompanhar({ ...r, pagamentos: r.pagamentos.filter((_, i) => i !== indice) })

/** A linha nova entra na primeira forma ainda sem linha, já com o que falta para fechar. */
export const comMaisUmPagamento = (r: RascunhoDosValores, falta: number): RascunhoDosValores => {
  const tipo = FORMAS_DA_NOTA.find(t => !r.pagamentos.some(p => p.tipo === t)) ?? FORMAS_DA_NOTA[0]
  return { ...r, pagamentos: [...r.pagamentos, { tipo, valor: falta > 0 ? emTexto(falta / 100) : '' }] }
}
