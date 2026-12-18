import {
  camposMudados, CAMPOS_EDITAVEIS, lerEdicao, ORIGENS, ROTULO_DO_CAMPO, type CampoEditavel, type EdicaoTributacao,
} from '@/lib/notagateway/tributacao-editada'

/** O que a pessoa digitou na tributação, por campo, antes de enviar. Campo ausente = a nota leva o padrão. */
export type RascunhoDaTributacao = Partial<Record<CampoEditavel, string>>

export type MudancaDeCampo = { campo: CampoEditavel; rotulo: string; de: string; para: string }

export type LeituraDoRascunho = {
  /** O que a nota leva de diferente do padrão, já em texto de tela. Só entra campo válido e diferente do padrão. */
  mudados: MudancaDeCampo[]
  /** A frase do servidor para cada campo digitado que a nota não aceita. */
  erros: Partial<Record<CampoEditavel, string>>
  /** O que o envio leva; ausente quando nada muda, para o pedido ser o de hoje. */
  edicao: EdicaoTributacao | undefined
}

/** O valor como a tela o mostra: a origem com o nome e o campo vazio dito por extenso. */
export const valorParaTela = (campo: CampoEditavel, valor: string): string =>
  campo === 'origem' ? (ORIGENS.find(([v]) => v === valor)?.[1] ?? valor) : (valor || 'vazio')

/**
 * Confere o rascunho campo a campo com a mesma função do servidor (`lerEdicao`) e compara com o padrão (`camposMudados`).
 * Cada campo é lido sozinho: um campo com erro não esconde a mudança nem o erro dos outros.
 */
export function lerRascunho(rascunho: RascunhoDaTributacao, padrao: Record<CampoEditavel, string>): LeituraDoRascunho {
  const erros: LeituraDoRascunho['erros'] = {}
  const lidos: EdicaoTributacao = {}
  for (const campo of CAMPOS_EDITAVEIS) {
    const digitado = rascunho[campo]
    if (digitado === undefined) continue
    const lido = lerEdicao({ [campo]: digitado })
    if (lido.ok) Object.assign(lidos, lido.edicao)
    else erros[campo] = lido.erro
  }
  const mudados = camposMudados(padrao, lidos).map(m => ({
    campo: m.campo, rotulo: ROTULO_DO_CAMPO[m.campo], de: valorParaTela(m.campo, m.de), para: valorParaTela(m.campo, m.para),
  }))
  const edicao = mudados.length ? Object.fromEntries(mudados.map(m => [m.campo, lidos[m.campo]])) : undefined
  return { mudados, erros, edicao }
}
