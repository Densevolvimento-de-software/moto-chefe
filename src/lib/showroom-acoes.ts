// Ações da linha da moto no Showroom (#474): só a moto de loja do grupo ativo tem ações; a de outro
// grupo visível só tem "Ver moto". Quem chama passa as lojas do grupo ativo (sem banco aqui).
export function podeAgirNaMoto(lojaIdDaMoto: string, lojaIdsDoGrupoAtivo: readonly string[]): boolean {
  return lojaIdsDoGrupoAtivo.includes(lojaIdDaMoto)
}
