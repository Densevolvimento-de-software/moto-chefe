// Selo "Outro grupo" na linha da moto (#474): a loja está fora do grupo ativo. É só informação; não
// restringe ação, que confere Conta e papel no servidor (#459, #576).
export function estaForaDoGrupoAtivo(lojaIdDaMoto: string, lojaIdsDoGrupoAtivo: readonly string[]): boolean {
  return !lojaIdsDoGrupoAtivo.includes(lojaIdDaMoto)
}
