import { comPessoaGravada } from '@/lib/pessoas-gravadas'

type LojaDoSeletor = { id: string; nome: string }

/**
 * Lojas do seletor de um registro que já existe. A lista do seletor não traz o CD (ADR-0030), mas o registro antigo dele guarda
 * a loja: sem uma opção para ela, o select controlado abre na 1ª opção ("Geral") e o envio ainda leva o CD. Mesma regra da pessoa
 * gravada. Sem nome, a loja não é do grupo ativo e o servidor grava "Geral": fica fora, para a tela não prometer outra coisa.
 */
export function lojasComAGravada(
  lojas: LojaDoSeletor[],
  gravada: { lojaId: string | null; lojaNome: string | null } | null | undefined,
): LojaDoSeletor[] {
  return comPessoaGravada(lojas, gravada && { id: gravada.lojaId, nome: gravada.lojaNome })
}
