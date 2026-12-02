/** Linha por banco (`contaId` nulo) ou por conta (`contaId` e início obrigatório, conta de outro CNPJ; ADR-0023). */
export type ContaLiberadaDespesa = { banco: string; contaId: string | null; inicioEm: Date | null }

export type SaidaDaConta = { banco: string; contaId: string; doCnpjDoGrupo: boolean; data: Date }

const aPartirDe = (inicioEm: Date | null, data: Date) => inicioEm === null || data.getTime() >= inicioEm.getTime()

/**
 * A saída entra na despesa? Pela linha da própria conta, com o início dela. Ou, só para conta do CNPJ do
 * grupo, pela linha do banco: a linha por banco nunca alcança conta de outro CNPJ, que só entra conta a conta.
 */
export function saidaEntraNaDespesa(saida: SaidaDaConta, liberadas: ContaLiberadaDespesa[]): boolean {
  const pelaConta = liberadas.some(l => l.contaId === saida.contaId && aPartirDe(l.inicioEm, saida.data))
  const peloBanco = saida.doCnpjDoGrupo
    && liberadas.some(l => l.contaId === null && l.banco === saida.banco && aPartirDe(l.inicioEm, saida.data))
  return pelaConta || peloBanco
}

/** Ids das contas liberadas uma a uma: o que, além das contas do CNPJ do grupo, o extrato pode ler. */
export function idsContasLiberadas(liberadas: ContaLiberadaDespesa[]): string[] {
  return [...new Set(liberadas.flatMap(l => (l.contaId === null ? [] : [l.contaId])))]
}

/**
 * Chave da Liberação gradual desligada: a linha por conta (outro CNPJ) é ignorada e sobra só a linha por banco,
 * como antes da funcionalidade. Ligada: todas as linhas valem.
 */
export function linhasEmVigor(liberadas: ContaLiberadaDespesa[], chaveLigada: boolean): ContaLiberadaDespesa[] {
  return chaveLigada ? liberadas : liberadas.filter(l => l.contaId === null)
}
