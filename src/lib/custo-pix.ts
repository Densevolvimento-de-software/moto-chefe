// Custo do PIX (CONTEXT.md): o banco credita o valor do PIX menos uma porcentagem do grupo.
// A conta é a mesma da taxa de cartão (preco-minimo.ts); aqui ela ganha os nomes do PIX.
import { centavos } from './centavos'
import { brl } from './dashboard-painel'
import { PAGAMENTO_PIX, type PgtoOS } from './conciliacao-status'
import { parseNumeroBR } from './numero-br'
import { brutoParaReceber, liquidoDoBruto } from './preco-minimo'

/** O que se grava de um PIX: o valor do PIX, o custo e a taxa (fração), no vínculo (#90) e na forçada (#92). */
export type CustoDoPix = { valorBruto: number; custoPix: number; custoPixTaxa: number }

// As 6 casas da coluna custo_pix_taxa: o banco arredonda assim ao gravar.
const seisCasas = (n: number) => Math.round(n * 1e6) / 1e6

/** Do crédito do banco: o valor do PIX (bruto) e o custo. Taxa de 100% ou mais não tem bruto que pague: fica sem custo. */
export function custoDoPixRecebido(credito: number, taxa: number): { bruto: number; custo: number } {
  const bruto = brutoParaReceber(credito, taxa) ?? credito
  return { bruto, custo: centavos(bruto - credito) }
}

/** Do valor do PIX ao crédito: quanto o banco cobra e quanto entra na conta (o esperado líquido). */
export function creditoDoPix(valor: number, taxa: number): { custo: number; entra: number } {
  const entra = liquidoDoBruto(valor, taxa)
  return { custo: centavos(valor - entra), entra }
}

/** Recusa da tela e do servidor quando o custo do PIX sai da faixa de lerCustoPixTaxa. */
export const CUSTO_PIX_FORA_DA_FAIXA = 'O custo do PIX precisa ser de 0 até menos de 100%'

/** No grupo que lê o Open Finance por conta o custo é de cada conta (#634, PR10a): a aba PIX da Precificação mostra esta frase, e o servidor a devolve se o pedido ainda traz o custo do grupo. */
export const CUSTO_PIX_POR_CONTA = 'O custo do PIX agora é por conta, na página do Open Finance do grupo, em Admin > Grupos.'

/**
 * Custo do PIX vindo da tela, em fração (0.002 = 0,20%), já nas 6 casas da coluna: de 0 até menos
 * de 1. Fora disso, null. Arredonda antes de conferir porque o banco arredonda ao gravar.
 */
export function lerCustoPixTaxa(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  const naColuna = seisCasas(n)
  return Number.isFinite(naColuna) && naColuna >= 0 && naColuna < 1 ? naColuna : null
}

/** Texto do campo da Precificação, em % no padrão brasileiro ("0,20"), como fração; vazio vale 0. Ilegível ou fora da faixa, null. */
export function custoPixDoCampo(texto: string): number | null {
  if (texto.trim() === '') return 0
  const percentual = parseNumeroBR(texto)
  return percentual === null ? null : lerCustoPixTaxa(percentual / 100)
}

/** Só o PIX tem custo (#86): TED e linha antiga sem tipo entram inteiras. Usado no TS e, como parâmetro, no SQL da busca. */
export const OPERACAO_COM_CUSTO = 'PIX'

/**
 * O que se grava no PIX recebido ao vinculá-lo (#90): o valor do PIX, o custo e a taxa da época.
 * Só PIX tem custo; TED e linha antiga sem tipo entram inteiras (custo 0, taxa 0).
 */
export function custoDoPixVinculado(tipoOperacao: string | null, credito: number, taxa: number): CustoDoPix {
  if (tipoOperacao !== OPERACAO_COM_CUSTO || taxa <= 0) return { valorBruto: credito, custoPix: 0, custoPixTaxa: 0 }
  const { bruto, custo } = custoDoPixRecebido(credito, taxa)
  return { valorBruto: bruto, custoPix: custo, custoPixTaxa: taxa }
}

/** A conta com "Sim" no PIX que ainda vem na lista do banco: o banco e o final para a pessoa reconhecer (nunca o número inteiro) e o custo que ela guarda. */
export type ContaComPix = { banco: string; final: string | null; taxa: number }

/**
 * Os custos do PIX de um grupo (#634): o do grupo e, no fluxo por conta, o de cada conta do mcp.ai. `porConta` é null fora do fluxo,
 * onde só vale o do grupo; no fluxo traz toda linha guardada (Sim, Não ou sumida), cada uma com o custo que guarda, e `comPix` as
 * contas que `contaEntraNoPix` aceita (corrente com "Sim", presente na lista do banco, respondida e de titular que não é de outra Rede), as que recebem PIX hoje (vazio fora do fluxo). A busca e o Simulador olham só essas: a conta com "Não" guarda 0
 * por padrão, e a que sumiu da lista não traz mais PIX novo, mesmo que ainda guarde "Sim".
 */
export type CustosDoPix = { doGrupo: number; porConta: ReadonlyMap<string, number> | null; comPix: readonly ContaComPix[] }

/** O custo de um PIX da conta `contaMcpai`: o da linha dela no fluxo por conta; sem linha (ou fora do fluxo), o do grupo. */
export const taxaDoPix = (custos: CustosDoPix, contaMcpai: string): number => custos.porConta?.get(contaMcpai) ?? custos.doGrupo

/** Quanto um PIX de `valor` deve creditar no banco com o custo `taxa`; null se não há custo. */
export function esperadoComTaxa(valor: number, taxa: number): number | null {
  return taxa > 0 ? creditoDoPix(valor, taxa).entra : null
}

/**
 * O que a busca de PIX do alvo devolve do custo (#634, PR8b): `esperado` é o crédito de um PIX de `valor` com o custo único das contas com PIX
 * (null sem custo); com custos diferentes não há um esperado só, e `taxa` é o maior (o que a tela compara no aviso de custo alto).
 * `taxaDasContas` diz de onde a `taxa` veio: das contas com "Sim" (que podem ter custo diferente do grupo) ou do grupo (fora do fluxo, ou sem conta com "Sim").
 */
export type CustoDaBusca = { esperado: number | null; taxa: number; custosDiferentes: boolean; taxaDasContas: boolean }

/**
 * Os custos que valem para o PIX de um grupo (#634): os das contas com "Sim" ou, sem nenhuma (ou fora do fluxo), o do grupo. `diferentes` diz que não há um custo só.
 * É a decisão de "custos diferentes" da busca da Conciliação e do Simulador, para as duas telas nunca divergirem.
 */
export function taxasQueValem(custos: CustosDoPix): { taxas: readonly number[]; dasContas: boolean; diferentes: boolean } {
  const dasContas = custos.comPix.length > 0
  const taxas = dasContas ? custos.comPix.map(c => c.taxa) : [custos.doGrupo]
  return { taxas, dasContas, diferentes: new Set(taxas).size > 1 }
}

export function custoDaBuscaDePix(valor: number, custos: CustosDoPix): CustoDaBusca {
  const { taxas, dasContas: taxaDasContas, diferentes: custosDiferentes } = taxasQueValem(custos)
  const taxa = Math.max(...taxas)
  return { esperado: custosDiferentes ? null : esperadoComTaxa(valor, taxa), taxa, custosDiferentes, taxaDasContas }
}

/** O "final 1234" da conta guardada, ou null sem final (nula ou vazia): o aviso da loja e o rótulo do Simulador montam o nome da conta com ele, sem inventar o pedaço que falta. */
export const finalDaConta = (c: { final: string | null }): string | null => (c.final ? `final ${c.final}` : null)

/** O que o Simulador mostra do custo do PIX (#634, PR9): um custo só (sem pergunta) ou, com custos diferentes, as contas para a loja dizer em qual o PIX vai cair. */
export type PixDoSimulador = { taxa: number } | { contas: readonly { rotulo: string; taxa: number }[] }

const porBanco = (a: ContaComPix, b: ContaComPix) =>
  a.banco.localeCompare(b.banco, 'pt-BR') || (a.final ?? '').localeCompare(b.final ?? '') || a.taxa - b.taxa

/**
 * Fora do fluxo, sem conta com "Sim" ou com um custo só (mesmo diferente do grupo): esse custo, sem pergunta. Com custos diferentes: uma opção por conta, pelo banco, com o final e o custo
 * primeiro e o banco por último (o campo fechado corta o fim). Nunca o custo do grupo, o número inteiro da conta ou o id dela no mcp.ai.
 */
export function pixDoSimulador(custos: CustosDoPix): PixDoSimulador {
  const { taxas, diferentes } = taxasQueValem(custos)
  if (!diferentes) return { taxa: taxas[0] }
  const contas = [...custos.comPix].sort(porBanco).map(c => ({
    rotulo: [finalDaConta(c), `custo ${percentualDoPix(c.taxa)}`, c.banco].filter(Boolean).join(' · '),
    taxa: c.taxa,
  }))
  return { contas }
}

/**
 * O crédito esperado de um PIX de `valor` em cada conta (PIX sem custo entra inteiro), para a busca no SQL: `doGrupo` vale para as contas sem linha e
 * `porConta` traz só as que diferem dele, em ordem de linha.
 */
export function esperadosDoPix(valor: number, custos: CustosDoPix): { doGrupo: number; porConta: [string, number][] } {
  const esperado = (taxa: number) => esperadoComTaxa(valor, taxa) ?? valor
  const doGrupo = esperado(custos.doGrupo)
  const porConta = [...(custos.porConta ?? [])].map(([conta, taxa]): [string, number] => [conta, esperado(taxa)]).filter(([, e]) => e !== doGrupo)
  return { doGrupo, porConta }
}

/** Recusa do forçar de PIX sem um valor que entrou na conta que se possa ler (#92). */
export const VALOR_RECEBIDO_INVALIDO = 'Informe o valor que entrou na conta'

/** Valor que entrou na conta, digitado no forçar de PIX: só número, em centavos, maior que zero. */
export function lerValorRecebido(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null
  const emCentavos = centavos(v)
  return emCentavos > 0 ? emCentavos : null
}

/**
 * O que se grava na marca da forçada de um PIX (#92), a partir do que o pagamento esperava (`base`: o valor
 * do pagamento, ou o que faltava) e do que entrou. Decisão do Luis registrada na #92: custo = base − recebido,
 * nunca negativo. A taxa gravada é a efetiva (custo ÷ base), escolha da implementação; a do grupo não entra aqui.
 */
export function custoDoPixForcado(base: number, recebido: number): CustoDoPix {
  const custoPix = Math.max(0, centavos(base - recebido))
  return { valorBruto: base, custoPix, custoPixTaxa: base > 0 ? seisCasas(custoPix / base) : 0 }
}

/** Custo do PIX em porcentagem, como a tela mostra: "0,20%", "0,2998%". */
export const percentualDoPix = (taxa: number) =>
  `${(taxa * 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}%`

/** Quanto uma dedução é do faturamento bruto, nos cards do Financeiro (#94): "2,47%", "0,08%". */
export const percentualDoBruto = (valor: number, bruto: number) =>
  `${((valor / bruto) * 100).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 2 })}%`

// Acima disso o custo da forçada costuma ser erro de digitação no valor que entrou (decisão do Luis registrada na #92).
const CUSTO_ALTO_NA_FORCADA = 0.01

/** Aviso (não bloqueia) quando o custo da forçada de PIX passa de 1% do que o pagamento esperava. `busca` diz de onde veio a taxa: o maior custo das contas, o das contas (iguais entre si) ou o do grupo, a referência que o aviso nomeia. */
export function avisoDeCustoAlto(custo: CustoDoPix, taxa: number, busca: Pick<CustoDaBusca, 'custosDiferentes' | 'taxaDasContas'> = { custosDiferentes: false, taxaDasContas: false }): string | null {
  if (custo.custoPixTaxa <= CUSTO_ALTO_NA_FORCADA) return null
  const referencia = busca.custosDiferentes ? 'maior custo do PIX das contas' : busca.taxaDasContas ? 'custo do PIX das contas' : 'custo do PIX do grupo'
  return `Custo de ${percentualDoPix(custo.custoPixTaxa)} bem acima do ${referencia} (${percentualDoPix(taxa)}). Confira o valor que entrou.`
}

/**
 * O pedido da venda: valor bruto dos PIX com custo ligados a ele (do grupo da loja) e a soma dos pagamentos PIX de
 * todas as vendas dele, forçados ou não (decisão 13 do Luis, #93). O SQL do líquido (`queries/valor-liquido.ts`) faz a
 * mesma conta.
 */
export type CoberturaDoPedido = { pixDoPedido: number; pixDasVendas: number }

/**
 * Quanto do custo gravado na forçada de PIX conta no líquido (decisão 10 do Luis, #93): a parte que o PIX do pedido
 * cobre já leva o custo dele e não conta de novo. Desvinculado o PIX, volta a contar inteiro.
 */
export function custoDaForcadaQueConta(custoGravado: number, c: CoberturaDoPedido): { conta: number; coberto: number } {
  const [custo, p, f] = [custoGravado, c.pixDoPedido, c.pixDasVendas].map(v => Math.round(v * 100))
  // custo × (1 − p/f) em centavos inteiros, meio centavo para cima: a mesma conta do SQL, sem resto de ponto flutuante.
  const conta = p <= 0 || f <= 0 ? custo : p >= f ? 0 : Math.floor((2 * custo * (f - p) + f) / (2 * f))
  return { conta: conta / 100, coberto: (custo - conta) / 100 }
}

/** A linha da forçada na aba Pagamento (decisão 11 do Luis, #93): o custo que conta e a parte do PIX do pedido. */
export function textoDoCustoDaForcada({ conta, coberto }: { conta: number; coberto: number }): string | null {
  if (conta === 0 && coberto === 0) return null
  if (conta === 0) return 'Custo já entra pelo PIX do pedido'
  if (coberto === 0) return `Custo do PIX ${brl(conta)}`
  return `Custo do PIX ${brl(conta)} (${brl(coberto)} já entra pelo PIX do pedido)`
}

/**
 * O que o servidor manda à tela sobre o pedido da venda (decisão 11 do Luis, #93): o P e a soma dos pagamentos PIX
 * das OUTRAS vendas dele. Os da própria venda a tela tem atualizados.
 */
export type CoberturaDaVenda = { pixDoPedido: number; pixDasOutras: number }

/** A cobertura do pedido vista da venda: os pagamentos PIX das outras vendas + os desta, forçados ou não. */
export function coberturaComEstaVenda(c: CoberturaDaVenda | null, pagamentos: readonly Pick<PgtoOS, 'tipo' | 'valor'>[]): CoberturaDoPedido {
  const destaVenda = pagamentos.filter(p => PAGAMENTO_PIX.has(p.tipo)).reduce((s, p) => s + (Number(p.valor) || 0), 0)
  return { pixDoPedido: c?.pixDoPedido ?? 0, pixDasVendas: (c?.pixDasOutras ?? 0) + destaVenda }
}
