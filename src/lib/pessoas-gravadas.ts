// Pessoa já gravada num registro (vendedor da venda, mecânico da OS, responsável da moto) continua na lista de
// escolha mesmo desativada. Sem isso o select mostra UUID ou fica em branco. Só entra a pessoa que o registro tem.

export type PessoaOpcao = { id: string; nome: string }
export type PessoaGravada = { id: string | null; nome: string | null }

/** Devolve a lista com a pessoa gravada, se ela ainda não estiver nela. Não altera a lista recebida. */
export function comPessoaGravada(opcoes: readonly PessoaOpcao[], gravada: PessoaGravada | null | undefined): PessoaOpcao[] {
  if (!gravada?.id || !gravada.nome || opcoes.some(o => o.id === gravada.id)) return [...opcoes]
  return [...opcoes, { id: gravada.id, nome: gravada.nome }].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
}

/** Várias pessoas gravadas (os vendedores das vendas da tela), cada uma uma vez. */
export function comPessoasGravadas(opcoes: readonly PessoaOpcao[], gravadas: readonly (PessoaGravada | null)[]): PessoaOpcao[] {
  return gravadas.reduce<PessoaOpcao[]>((lista, gravada) => comPessoaGravada(lista, gravada), [...opcoes])
}
