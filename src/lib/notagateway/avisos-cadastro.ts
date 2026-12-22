import type { CadastroDaEmpresaNg } from './client'

/**
 * Avisos que os salvares mostram depois de gravar. Nenhum impede salvar. O status da NG é texto que
 * não vai à tela: só os valores documentados viram frase, e qualquer outro cai na frase genérica.
 */

export const FRASE_EM_AVALIACAO = 'A empresa está Em avaliação na Nota Gateway. A emissão pode ser recusada até ela ser habilitada.'
export const FRASE_AGUARDANDO_AVALIACAO = 'A empresa está Aguardando avaliação na Nota Gateway. A emissão pode ser recusada até ela ser habilitada.'
export const FRASE_DESABILITADA = 'A empresa está Desabilitada na Nota Gateway. A emissão pode ser recusada até ela ser habilitada.'
export const FRASE_NAO_HABILITADA = 'A empresa não está habilitada na Nota Gateway. A emissão pode ser recusada até ela ser habilitada.'
export const FRASE_DADOS_FALTANDO = 'Faltam dados obrigatórios no cadastro da empresa na Nota Gateway. A emissão pode ser recusada até eles serem preenchidos.'
/** A NG não respondeu à leitura do cadastro da empresa: a frase fixa da tela, sem o erro (que pode trazer o token ou o empresaId). */
export const FRASE_CADASTRO_NAO_LIDO = 'Não deu para ler o cadastro da empresa na Nota Gateway agora. Tente de novo em alguns minutos.'
export const FRASE_REGIME_SIMPLES = 'A Nota Gateway diz que a empresa é do Simples Nacional, mas o ICMS da regra usa CST de 2 dígitos, e não CSOSN. A SEFAZ pode recusar a nota. Confira com o contador.'
export const FRASE_REGIME_NORMAL = 'A Nota Gateway diz que a empresa não é do Simples Nacional, mas o ICMS da regra usa CSOSN de 3 dígitos, e não CST. A SEFAZ pode recusar a nota. Confira com o contador.'

function fraseDoStatus(status: string): string {
  switch (status) {
    case 'EmAvaliacao': return FRASE_EM_AVALIACAO
    case 'AguardandoAvaliacao': return FRASE_AGUARDANDO_AVALIACAO
    case 'Desabilitada': return FRASE_DESABILITADA
    default: return FRASE_NAO_HABILITADA
  }
}

/** Situação da empresa na NG. Ausente, nula ou Habilitada não tem aviso; dados faltando se soma ao da situação. */
export function avisoDaSituacao(cadastro: Pick<CadastroDaEmpresaNg, 'status' | 'dadosObrigatoriosPreenchidos'>): string | null {
  const frases: string[] = []
  if (cadastro.status && cadastro.status !== 'Habilitada') frases.push(fraseDoStatus(cadastro.status))
  if (cadastro.dadosObrigatoriosPreenchidos === false) frases.push(FRASE_DADOS_FALTANDO)
  return frases.length ? frases.join(' ') : null
}

/** O regime que um código de ICMS é do: `normal` (CST) ou `simples` (CSOSN). */
export type RegimeDoIcms = 'simples' | 'normal'

/** O formato do código decide o que ele é: 2 dígitos é CST (regime normal), 3 é CSOSN (Simples), e outro formato não é nenhum dos dois. */
export function regimeDoCodigo(codigo: string): RegimeDoIcms | null {
  if (/^\d{2}$/.test(codigo)) return 'normal'
  if (/^\d{3}$/.test(codigo)) return 'simples'
  return null
}

/**
 * Regime da NG contra o ICMS da regra. O formato do código decide CST ou CSOSN (`regimeDoCodigo`), e outro formato não avisa.
 * Fonte: MOC 7.0, Anexo I, p. 99 (regra N12-20, CST com CRT 1) e
 * p. 107 (regra N12a-10, CSOSN com CRT diferente de 1), NT 2010/010. As duas são facultativas no MOC.
 * O CRT 2 (excesso de sublimite, p. 13 do MOC, campo C21) também está no Simples, mas `optanteSimplesNacional` não o separa do 1:
 * ele recebe o aviso de CST à toa.
 */
export function avisoDoRegime(regra: { optanteSimplesNacional: boolean | null; cstIcmsInterno: string; cstIcmsInterestadual: string }): string | null {
  const { optanteSimplesNacional: optante } = regra
  if (typeof optante !== 'boolean') return null
  const regimes = [regra.cstIcmsInterno, regra.cstIcmsInterestadual].map(regimeDoCodigo)
  if (optante && regimes.includes('normal')) return FRASE_REGIME_SIMPLES
  if (!optante && regimes.includes('simples')) return FRASE_REGIME_NORMAL
  return null
}
