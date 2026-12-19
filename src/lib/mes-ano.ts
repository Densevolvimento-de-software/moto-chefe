// Mês em 'YYYY-MM' (ou a parte do mês de 'YYYY-MM-DD'), texto que ordena como data. Puro: quem chama passa o mês.
// Aritmética em string, sem Date: `new Date('2026-01-31')` mais um mês cai em março; aqui o dia não importa.
// `delta` negativo volta meses; a volta de ano sai da mesma conta.
export function somarMeses(mes: string, delta: number): string {
  const [ano, m] = mes.split('-').map(Number)
  const indice = ano * 12 + (m - 1) + delta
  return `${Math.floor(indice / 12)}-${String((indice % 12) + 1).padStart(2, '0')}`
}

/** Quantos meses há de `de` até `ate` (negativo se `ate` vem antes). Só o mês e o ano contam: o dia não muda a conta. */
export function diferencaEmMeses(de: string, ate: string): number {
  const indice = (mes: string) => Number(mes.slice(0, 4)) * 12 + Number(mes.slice(5, 7))
  return indice(ate) - indice(de)
}
