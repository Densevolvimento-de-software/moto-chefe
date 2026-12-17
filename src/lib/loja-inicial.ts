/**
 * Loja com que abre o formulário de lançamento. Quem escolhe a loja (sócio, admin) e tem no cadastro uma loja que a lista não
 * oferece, como o CD (ADR-0030), abre sem ela (`null`): o formulário não pode mandar ao servidor uma loja que o seletor não mostra.
 * Quem é preso à loja fica com a dele, como sempre.
 */
export function lojaInicialDoFormulario(
  lojaIdDoCadastro: string | null,
  lojasDaLista: readonly { id: string }[],
  escolheLoja: boolean,
): string | null {
  if (!escolheLoja || lojaIdDoCadastro === null) return lojaIdDoCadastro
  return lojasDaLista.some(l => l.id === lojaIdDoCadastro) ? lojaIdDoCadastro : null
}
