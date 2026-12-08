// O agente local manda o CNPJ do grupo com a pontuação que está escrita no
// próprio script ("57.113.017/0001-72"). Comparar isso como string exata com
// `grupos.cnpj` faz o grupo inteiro deixar de funcionar se o cadastro tiver sido
// digitado com máscara diferente (só dígitos, espaço sobrando, ponto a menos) —
// e o sintoma seria um 400 mudo do lado do PC. Por isso a comparação é sempre
// pelos 14 dígitos, dos dois lados.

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
