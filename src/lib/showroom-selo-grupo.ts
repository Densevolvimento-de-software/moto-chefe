// Selo "Outro grupo" na linha da moto (#474): a loja está fora do grupo ativo. É só informação; não
// restringe ação, que segue a regra de papel e o grupo da loja do registro (#459, #576).
export function estaForaDoGrupoAtivo(lojaIdDaMoto: string, lojaIdsDoGrupoAtivo: readonly string[]): boolean {
  return !lojaIdsDoGrupoAtivo.includes(lojaIdDaMoto)
}
