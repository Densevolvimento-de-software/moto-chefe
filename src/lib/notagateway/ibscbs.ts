// Puro, sem banco: a regra de saída, a prontidão do CNPJ e o diálogo da devolução (navegador) leem daqui.
const SEIS_NUMEROS = /^\d{6}$/

export const NOME_CLASSIFICACAO_IBSCBS = 'Classificação tributária do IBS/CBS'
export const FRASE_CLASSIFICACAO_IBSCBS_FORMATO = `${NOME_CLASSIFICACAO_IBSCBS}: use 6 números`

/** Classificação tributária do IBS/CBS: o código de 6 números que o contador informa na regra de saída. */
export const classificacaoIbsCbsValida = (v: string | null | undefined): boolean => SEIS_NUMEROS.test((v ?? '').trim())
