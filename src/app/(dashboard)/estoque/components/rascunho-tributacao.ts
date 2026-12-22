import {
  camposMudados, CAMPOS_EDITAVEIS, conferirEdicaoDaNota, edicaoParaGuardar, ehPercentual, faltasDaNotaSemRegra, lerEdicao, PARES_DE_CODIGO, percentualParaDigitar,
  ROTULO_DO_CAMPO, valorParaTela,
  type CampoEditavel, type EdicaoTributacao, type PadraoEditavel,
} from '@/lib/notagateway/tributacao-editada'

// Quem já importava daqui segue importando: a função mora na lib, onde o log da NF a lê também.
export { valorParaTela }

/** O que a pessoa digitou na tributação, por campo, antes de enviar. Campo ausente = a nota leva o padrão. */
export type RascunhoDaTributacao = Partial<Record<CampoEditavel, string>>

/**
 * A edição que a NF guardou, como rascunho da tela: o percentual do banco ("1.65", "32.5") entra como se digita ("1,65", "32,5"), igual ao da
 * sessão que o digitou. `lerRascunho` e o servidor leem os dois formatos, então o reenvio leva o mesmo valor.
 */
export function rascunhoDaEdicao(edicao: EdicaoTributacao): RascunhoDaTributacao {
  const rascunho: RascunhoDaTributacao = {}
  for (const campo of CAMPOS_EDITAVEIS) {
    const valor = edicao[campo]
    if (valor !== undefined) rascunho[campo] = ehPercentual(campo) ? percentualParaDigitar(valor) : valor
  }
  return rascunho
}

/** `preenchido`: o CNPJ não tem regra e o padrão do campo é vazio, então o cartão diz "preenchido nesta nota" e não "de → para". */
export type MudancaDeCampo = { campo: CampoEditavel; rotulo: string; de: string; para: string; preenchido?: boolean }

export type LeituraDoRascunho = {
  /** O que a nota leva de diferente do padrão, já em texto de tela. Só entra campo válido e diferente do padrão. */
  mudados: MudancaDeCampo[]
  /** A frase do servidor para cada campo digitado que a nota não aceita. */
  erros: Partial<Record<CampoEditavel, string>>
  /** O que o envio leva: o que mudou, mais a alíquota do par de cada código trocado e o CST do IBS/CBS digitado junto da classificação trocada (mesmo iguais ao padrão). Ausente quando nada muda, para o pedido ser o de hoje. */
  edicao: EdicaoTributacao | undefined
  /** O que a nota leva por cima do padrão, com o que o servidor deriva (o CST do IBS/CBS vazio da classificação trocada, a alíquota vazia do código que não a usa), que o pedido não leva. A tela mostra o campo daqui, nunca do pedido. */
  conferida: EdicaoTributacao
  /** As alíquotas que a nota não usa com o código que leva (`PARES_DE_CODIGO`): a tela não mostra o campo, e o que sobrou digitado nele não vale. */
  aliquotasEscondidas: CampoEditavel[]
  /** Nota de CNPJ sem regra fiscal: os obrigatórios que a nota ainda não leva, pela mesma função do servidor (`faltasDaNotaSemRegra`). Vazio com regra. Campo com erro não entra: é para corrigir, não para preencher. */
  aPreencher: CampoEditavel[]
}

/**
 * Confere o rascunho campo a campo com a mesma função do servidor (`lerEdicao`) e compara com o padrão (`camposMudados`).
 * Cada campo é lido sozinho: um campo com erro não esconde a mudança nem o erro dos outros. Depois monta a edição e a confere como o
 * servidor (`conferirEdicaoDaNota`): a alíquota que a escolha do código tira e o CST que a troca da classificação esvazia entram na edição,
 * e o cartão os mostra.
 */
export function lerRascunho(rascunho: RascunhoDaTributacao, padrao: PadraoEditavel, ctx: { exigeDifal: boolean; semRegra?: boolean }): LeituraDoRascunho {
  const erros: LeituraDoRascunho['erros'] = {}
  const lidos: EdicaoTributacao = {}
  for (const campo of CAMPOS_EDITAVEIS) {
    const digitado = rascunho[campo]
    if (digitado === undefined) continue
    const lido = lerEdicao({ [campo]: digitado })
    if (lido.ok) Object.assign(lidos, lido.edicao)
    else erros[campo] = lido.erro
  }
  // A alíquota que a nota não usa não vale: o campo some da tela, e um valor que sobrou digitado nele não pode travar o Emitir.
  const aliquotasEscondidas = PARES_DE_CODIGO.filter(p => !p.usa(lidos[p.cst] ?? padrao[p.cst], ctx)).map(p => p.aliquota)
  for (const campo of aliquotasEscondidas) { delete lidos[campo]; delete erros[campo] }

  // A entrada de `edicaoParaGuardar` é só o digitado, nunca o padrão misturado (contrato da função): com o padrão junto, "não digitado" e
  // "digitado igual ao padrão" ficam indistinguíveis e o CST do IBS/CBS da regra iria sempre explícito, mesmo com a classificação trocada.
  // A alíquota do padrão entra só nos pares em que o código foi digitado e ela não: o servidor recusa o código trocado sem a alíquota.
  const entrada: EdicaoTributacao = { ...lidos }
  for (const { cst, aliquota } of PARES_DE_CODIGO) {
    if (lidos[cst] !== undefined && lidos[aliquota] === undefined) entrada[aliquota] = padrao[aliquota]
  }
  const edicaoDoPedido = edicaoParaGuardar(padrao, entrada, ctx)
  const conferida = conferirEdicaoDaNota(padrao, edicaoDoPedido, ctx)
  // O erro do próprio campo (número fora de 0 a 100) fica: é o que a pessoa precisa corrigir primeiro.
  if (!conferida.ok) erros[conferida.campo] ??= conferida.erro
  const edicaoConferida = conferida.ok ? conferida.edicao : edicaoDoPedido

  const mudados = camposMudados(padrao, edicaoConferida).map(m => ({
    campo: m.campo, rotulo: ROTULO_DO_CAMPO[m.campo], de: valorParaTela(m.campo, m.de), para: valorParaTela(m.campo, m.para),
    ...(ctx.semRegra && m.de === '' ? { preenchido: true } : {}),
  }))
  const aPreencher = ctx.semRegra ? faltasDaNotaSemRegra({ ...padrao, ...edicaoConferida }).filter(campo => !erros[campo]) : []
  // Só o pedido leva a alíquota igual ao padrão e o CST do IBS/CBS digitado junto da classificação trocada: o cartão ("mudados") continua só com o que mudou.
  // O que o servidor deriva de novo na releitura fica fora do pedido (`edicaoParaGuardar`) e dentro da `conferida`, de onde a tela lê o que a nota leva.
  return { mudados, erros, edicao: mudados.length ? edicaoParaGuardar(padrao, edicaoConferida, ctx) : undefined, conferida: edicaoConferida, aliquotasEscondidas, aPreencher }
}

/** Os rótulos dos campos que o rascunho deixou inválidos: o Emitir e o reenvio da recusa esperam por eles. */
export const rotulosDosErros = (leitura: LeituraDoRascunho): string[] =>
  CAMPOS_EDITAVEIS.filter(campo => leitura.erros[campo]).map(campo => ROTULO_DO_CAMPO[campo])

/** Os rótulos dos obrigatórios que a nota sem regra ainda não tem: o Emitir e o reenvio esperam por eles. */
export const rotulosAPreencher = (leitura: LeituraDoRascunho): string[] => leitura.aPreencher.map(campo => ROTULO_DO_CAMPO[campo])
