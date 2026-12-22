/** Linha por banco (`contaId` nulo) ou por conta (`contaId` e início obrigatório, conta de outro CNPJ; ADR-0023). */
export type ContaLiberadaDespesa = { banco: string; contaId: string | null; inicioEm: Date | null }

export type SaidaDaConta = { banco: string; contaId: string; doCnpjDoGrupo: boolean; data: Date }

const aPartirDe = (inicioEm: Date | null, data: Date) => inicioEm === null || data.getTime() >= inicioEm.getTime()

/** Desde quando a conta entra em Despesas: `entra: false` fora das linhas; `inicioEm` nulo = desde o começo. */
export type InicioNaDespesa = { entra: false } | { entra: true; inicioEm: Date | null }

/**
 * A conta entra em Despesas, e desde quando? Pela linha da própria conta, com o início dela. Ou, só para conta do CNPJ do
 * grupo, pela linha do banco: a linha por banco nunca alcança conta de outro CNPJ, que só entra conta a conta. Com mais de
 * uma linha valendo, o início é o menor, e uma linha sem início libera desde o começo.
 */
export function inicioDaContaNaDespesa(conta: Omit<SaidaDaConta, 'data'>, liberadas: ContaLiberadaDespesa[]): InicioNaDespesa {
  const valem = liberadas.filter(l => l.contaId === conta.contaId || (conta.doCnpjDoGrupo && l.contaId === null && l.banco === conta.banco))
  if (valem.length === 0) return { entra: false }
  const inicios = valem.flatMap(l => (l.inicioEm === null ? [] : [l.inicioEm]))
  if (inicios.length < valem.length) return { entra: true, inicioEm: null }
  return { entra: true, inicioEm: inicios.reduce((menor, i) => (i.getTime() < menor.getTime() ? i : menor)) }
}

/** A saída entra na despesa? Quando a conta dela entra e a saída é do início em diante. */
export function saidaEntraNaDespesa({ data, ...conta }: SaidaDaConta, liberadas: ContaLiberadaDespesa[]): boolean {
  const inicio = inicioDaContaNaDespesa(conta, liberadas)
  return inicio.entra && aPartirDe(inicio.inicioEm, data)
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
