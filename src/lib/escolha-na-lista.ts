// Escolha de um filtro de lista (loja, mecânico): tudo ou nada. Se alguma escolha não está na lista do filtro
// (inativa, de outra Conta, de grupo não visível), a escolha inteira cai no padrão, que é nenhuma.
export function escolhidasDaLista(pedidas: string[], idsDaLista: string[]): string[] {
  if (pedidas.length === 0) return []
  return pedidas.every(id => idsDaLista.includes(id)) ? pedidas : []
}
