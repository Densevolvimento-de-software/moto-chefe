import {
  camposMudados, CAMPOS_EDITAVEIS, conferirIbsCbs, conferirIcms, lerEdicao, PARES_DE_CODIGO, ROTULO_DO_CAMPO, valorParaTela,
  type CampoEditavel, type EdicaoTributacao, type PadraoEditavel,
} from '@/lib/notagateway/tributacao-editada'

// Quem já importava daqui segue importando: a função mora na lib, onde o log da NF a lê também.
export { valorParaTela }

/** O que a pessoa digitou na tributação, por campo, antes de enviar. Campo ausente = a nota leva o padrão. */
export type RascunhoDaTributacao = Partial<Record<CampoEditavel, string>>

export type MudancaDeCampo = { campo: CampoEditavel; rotulo: string; de: string; para: string }

export type LeituraDoRascunho = {
  /** O que a nota leva de diferente do padrão, já em texto de tela. Só entra campo válido e diferente do padrão. */
  mudados: MudancaDeCampo[]
  /** A frase do servidor para cada campo digitado que a nota não aceita. */
  erros: Partial<Record<CampoEditavel, string>>
  /** O que o envio leva: o que mudou, mais a alíquota do par de cada código trocado e o CST do IBS/CBS digitado junto da classificação trocada (mesmo iguais ao padrão). Ausente quando nada muda, para o pedido ser o de hoje. */
  edicao: EdicaoTributacao | undefined
  /** As alíquotas que a nota não usa com o código que leva (`PARES_DE_CODIGO`): a tela não mostra o campo, e o que sobrou digitado nele não vale. */
  aliquotasEscondidas: CampoEditavel[]
}

/**
 * Confere o rascunho campo a campo com a mesma função do servidor (`lerEdicao`) e compara com o padrão (`camposMudados`).
 * Cada campo é lido sozinho: um campo com erro não esconde a mudança nem o erro dos outros. Depois confere o ICMS por inteiro
 * (`conferirIcms`) e o CST do IBS/CBS (`conferirIbsCbs`) sobre o que mudou, como o servidor faz: a alíquota que a escolha do código tira
 * e o CST que a troca da classificação esvazia entram na edição.
 */
export function lerRascunho(rascunho: RascunhoDaTributacao, padrao: PadraoEditavel, ctx: { exigeDifal: boolean }): LeituraDoRascunho {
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

  const soMudados: EdicaoTributacao = Object.fromEntries(camposMudados(padrao, lidos).map(m => [m.campo, lidos[m.campo]]))
  // O CST digitado junto da classificação trocada vai como foi digitado, mesmo igual ao da regra: sem ele no pedido, `conferirIbsCbs` o esvaziaria.
  const cstJunto = soMudados.classTribIbsCbs !== undefined ? lidos.cstIbsCbs : undefined
  if (cstJunto !== undefined) soMudados.cstIbsCbs = cstJunto
  const icms = conferirIcms(padrao, soMudados, ctx)
  // O erro do próprio campo (número fora de 0 a 100) fica: é o que a pessoa precisa corrigir primeiro.
  if (!icms.ok) erros[icms.campo] ??= icms.erro
  const edicaoConferida = conferirIbsCbs(padrao, icms.ok ? icms.edicao : soMudados)

  const mudados = camposMudados(padrao, edicaoConferida).map(m => ({
    campo: m.campo, rotulo: ROTULO_DO_CAMPO[m.campo], de: valorParaTela(m.campo, m.de), para: valorParaTela(m.campo, m.para),
  }))
  const edicao: EdicaoTributacao | undefined = mudados.length ? Object.fromEntries(mudados.map(m => [m.campo, edicaoConferida[m.campo]])) : undefined
  // Só o pedido leva a alíquota igual ao padrão e o CST do IBS/CBS igual ao padrão: o cartão ("mudados") continua só com o que mudou.
  if (edicao) {
    for (const { cst, aliquota } of PARES_DE_CODIGO) {
      if (edicao[cst] !== undefined && edicao[aliquota] === undefined) edicao[aliquota] = edicaoConferida[aliquota] ?? lidos[aliquota] ?? padrao[aliquota]
    }
    if (cstJunto !== undefined) edicao.cstIbsCbs = cstJunto
  }
  return { mudados, erros, edicao, aliquotasEscondidas }
}

/** Os rótulos dos campos que o rascunho deixou inválidos: o Emitir e o reenvio da recusa esperam por eles. */
export const rotulosDosErros = (leitura: LeituraDoRascunho): string[] =>
  CAMPOS_EDITAVEIS.filter(campo => leitura.erros[campo]).map(campo => ROTULO_DO_CAMPO[campo])
