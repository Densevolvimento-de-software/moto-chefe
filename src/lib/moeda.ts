// Valor em reais no formato do app: "R$ 1.234,56". Aceita o numeric do banco (texto) ou número.
export function moeda(v: string | number) {
  return Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}
