type LojaDoSeletor = { id: string; nome: string }

/**
 * Lojas do seletor de um registro que já existe. A lista do seletor não traz o CD (ADR-0030), mas o registro antigo dele guarda
 * a loja: sem uma opção para ela, o select controlado abre na 1ª opção ("Geral") e o envio ainda leva o CD. A loja gravada entra
 * no fim só quando a lista não a tem, para a tela mostrar de verdade o que está gravado.
 * Sem nome, a loja não é do grupo ativo e o servidor grava "Geral": fica fora, para a tela não prometer outra coisa.
 */
export function lojasComAGravada(
  lojas: LojaDoSeletor[],
  gravada: { lojaId: string | null; lojaNome: string | null } | null | undefined,
): LojaDoSeletor[] {
  if (!gravada?.lojaId || !gravada.lojaNome || lojas.some(l => l.id === gravada.lojaId)) return lojas
  return [...lojas, { id: gravada.lojaId, nome: gravada.lojaNome }]
}
