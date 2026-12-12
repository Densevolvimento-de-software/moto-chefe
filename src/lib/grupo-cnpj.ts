import { indiceDeUnicidade } from '@/lib/erro-pg'

// Um CNPJ que chega de fora pode vir com pontuação diferente da que está em
// `grupos.cnpj`. Comparar como string exata faz a busca falhar sem aviso se o
// cadastro tiver sido digitado com máscara diferente (só dígitos, espaço
// sobrando, ponto a menos). Por isso a comparação é sempre pelos 14 dígitos,
// dos dois lados.

/** Tira tudo que não é dígito — "57.113.017/0001-72" → "57113017000172". */
export function somenteDigitos(cnpj: string): string {
  return cnpj.replace(/\D/g, '')
}

// Confere só a quantidade: o dígito verificador não entra aqui, porque cadastro antigo pode
// ter número errado e o banco também não confere (mesma regra do CHECK de `cnpjs_grupo`).
export function cnpjTem14Digitos(cnpj: string): boolean {
  return somenteDigitos(cnpj).length === 14
}

// Busca na Conta com dois candidatos é ambígua: sem dono certo, devolve nada.
export function unicoOuNada<T>(linhas: readonly T[]): T | null {
  return linhas.length === 1 ? linhas[0] : null
}

// CNPJ fora do grupo (de outra Conta, de grupo inexistente ou de grupo sem CNPJ): a mesma frase, sem dizer de qual Conta é.
export const FRASE_CNPJ_NAO_ENCONTRADO = 'CNPJ não encontrado neste grupo.'

// Frase da tela quando o banco recusa o CNPJ (0232). Não diz qual grupo já tem o CNPJ, mas confirma que ele existe:
// serve às actions do admin_geral, que vê todas as Contas. Tela de quem é de uma Conta só não pode reusá-la.
export const FRASE_CNPJ_EM_OUTRO_GRUPO = 'Este CNPJ já está em outro grupo. Cada CNPJ fica em um grupo só.'

const INDICE_CNPJ_UNICO = 'cnpjs_grupo_cnpj_unico'

export function ehCnpjEmOutroGrupo(e: unknown): boolean {
  return indiceDeUnicidade(e) === INDICE_CNPJ_UNICO
}
