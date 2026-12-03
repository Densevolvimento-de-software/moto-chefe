/**
 * Texto das "informações complementares" da NF-e de venda de moto: o termo de
 * garantia e a ficha do veículo. Nasceu no rascunho do Bling e é o mesmo na
 * emissão própria pela Nota Gateway — um lugar só, para as duas notas não
 * divergirem enquanto convivem.
 */

import type { AnosDaNota } from './notagateway/veiculo'

export type DadosObservacaoMoto = {
  marca: string | null
  modeloNome: string | null
  chassi: string | null
  /** Número do motor da moto; sem ele, cai no tipo de motor do modelo. */
  motor: string | null
  tipoMotor: string | null
  categoria: string | null
  potencia: string | null
  cor: string | null
}

const REVISAO_PADRAO = '3 MESES OU 2000KM RODADOS'
const REVISAO_PRIMEIRO = `${REVISAO_PADRAO}, O QUE ACONTECER PRIMEIRO`

const garantiaCom = (revisao: string) =>
  'GARANTIA DE 90 DIAS CONFORME CDC + 9 MESES PARA MOTOR, BATERIA E MODULO ' +
  '(TOTALIZANDO 1 ANO) MANTENDO AS REVISÕES EM DIA. AS REVISÕES DEVERÃO SER ' +
  `REALIZADAS NO PERÍODO DE ${revisao}. OS DEMAIS COMPONENTES ` +
  'A GARANTIA É DE 90 DIAS CONFORME CDC. Garantia não cobre danos causados por ' +
  'mau uso da parte do cliente.'

export const TEXTO_GARANTIA = garantiaCom(REVISAO_PADRAO)

/**
 * Opção do grupo (#439): a revisão vale "o que acontecer primeiro" e a ficha traz o ano.
 * Sem a opção (quase todas as Contas, e o rascunho do Bling), o texto é o de sempre.
 */
export type OpcaoAnoRevisao = { anoRevisao: true; anos: AnosDaNota | null }

const anoTexto = (anos: AnosDaNota | null) =>
  anos && anos.anoFabricacao && anos.anoModelo ? `${anos.anoFabricacao}/${anos.anoModelo}` : 'N/I'
const linhaDoAno = (anos: AnosDaNota | null) => `Ano fabricação/modelo: ${anoTexto(anos)}`

/** O texto editado traz a linha do ano que está sendo usado? (a tela avisa, não bloqueia) */
export function textoTemOAno(texto: string, anos: AnosDaNota): boolean {
  return texto.split('\n').includes(linhaDoAno(anos))
}

export function observacoesVendaMoto(d: DadosObservacaoMoto, opcao?: OpcaoAnoRevisao): string {
  const ou = (v: string | null | undefined) => (v && v.trim()) || 'N/I'
  const garantia = opcao ? garantiaCom(REVISAO_PRIMEIRO) : TEXTO_GARANTIA
  const dadosVeiculo = [
    `Marca: ${ou(d.marca)}`,
    `Modelo: ${ou(d.modeloNome)}`,
    ...(opcao ? [linhaDoAno(opcao.anos)] : []),
    `Chassi: ${ou(d.chassi)}`,
    `Motor: ${ou(d.motor || d.tipoMotor)}`,
    `Categoria: ${ou(d.categoria)}`,
    `Potência: ${ou(d.potencia)}`,
    `Cor: ${ou(d.cor)}`,
  ].join('\n')
  return `${garantia}\n\n${dadosVeiculo}`
}

/**
 * O campo infCpl da NF-e aceita 5.000 caracteres, e a Nota Gateway acrescenta
 * nele o "Valor aprox. dos Tributos" (docs/fiscal/ng-informacoes-adicionais.md):
 * a folga é para o texto dela.
 */
export const LIMITE_OBSERVACAO_NF = 4500

/** O texto que sai na nota: o editado na prévia ou, sem ele, o padrão. */
export function observacaoDaNota(
  editada: string | null | undefined,
  padrao: string,
): { ok: true; texto: string } | { ok: false; error: string } {
  const texto = editada?.trim()
  if (!texto) return { ok: true, texto: padrao }
  if (texto.length > LIMITE_OBSERVACAO_NF) {
    return {
      ok: false,
      error: `A observação da nota aceita no máximo ${LIMITE_OBSERVACAO_NF.toLocaleString('pt-BR')} caracteres (tem ${texto.length.toLocaleString('pt-BR')}).`,
    }
  }
  return { ok: true, texto }
}

/** O texto que foi numa tentativa gravada, para o reenvio não perder a edição. */
export function observacaoDoPayload(payload: unknown): string | null {
  const texto = (payload as { informacoesAdicionais?: unknown } | null)?.informacoesAdicionais
  return typeof texto === 'string' ? texto : null
}

const LINHA_DO_ANO = /^Ano fabricação\/modelo: .*\n/m

/**
 * O texto padrão de hoje não conta como edição: a tela só marca o que alguém mudou.
 * Se um dado da moto mudou depois da recusa, o padrão antigo aparece como editado
 * e o reenvio o leva; o operador vê o texto e usa "Voltar ao texto padrão" (aceito na #849).
 * A linha do ano fica de fora da comparação: ela muda com o ano digitado no reenvio.
 */
export function observacaoEditada(anterior: string | null, padrao: string): string | null {
  if (!anterior) return null
  const semAno = (texto: string) => texto.replace(LINHA_DO_ANO, '')
  return semAno(anterior) !== semAno(padrao) ? anterior : null
}

/**
 * A tentativa com a opção (revisão e ano) não é edição só porque a chave saiu do grupo: ela bate com o
 * padrão com a opção que trazia, e o reenvio volta ao texto de hoje. Se a moto mudou depois da recusa,
 * ela difere também desse padrão e segue como edição, como qualquer outro padrão antigo.
 */
export function tentativaEditada(tentativa: string | null, dados: DadosObservacaoMoto, padraoHoje: string): string | null {
  const anos = anosDaObservacao(tentativa)
  if (!anos) return observacaoEditada(tentativa, padraoHoje)
  const editadaDoHoje = observacaoEditada(tentativa, padraoHoje)
  const editadaDaOpcao = observacaoEditada(tentativa, observacoesVendaMoto(dados, { anoRevisao: true, anos }))
  return editadaDoHoje && editadaDaOpcao ? tentativa : null
}

/** O ano que foi numa tentativa gravada, para o reenvio já trazer os campos preenchidos (#439). */
export function anosDaObservacao(texto: string | null): AnosDaNota | null {
  const m = /^Ano fabricação\/modelo: (\d{4})\/(\d{4})$/m.exec(texto ?? '')
  return m ? { anoFabricacao: m[1], anoModelo: m[2] } : null
}
