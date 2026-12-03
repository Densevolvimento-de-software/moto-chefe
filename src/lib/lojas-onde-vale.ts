/**
 * Ids das lojas em que `vale` dá sim, uma consulta por loja distinta. Quem chama decide a regra
 * (permissão, liberação); aqui só se junta o resultado.
 */
export async function lojasOndeVale(
  lojaIds: readonly string[],
  vale: (lojaId: string) => Promise<boolean>,
): Promise<Set<string>> {
  const distintas = [...new Set(lojaIds)]
  const resultado = await Promise.all(distintas.map(async id => ((await vale(id)) ? id : null)))
  return new Set(resultado.filter((id): id is string => id !== null))
}
