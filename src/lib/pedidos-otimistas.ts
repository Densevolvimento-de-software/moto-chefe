// Pedido de um interruptor gravando (Lojas MotoChefe e Liberação gradual): o valor que se tentou gravar e se a action
// ainda roda. Depois de dar certo o pedido fica até a página trazer o valor novo; assim o interruptor não volta ao valor
// antigo por um instante. Funções puras: devolvem um objeto novo, nunca mudam o recebido.
export type Pedido = { valor: boolean; enviando: boolean }

/** A página nova chegou: o que já terminou cede ao valor do servidor; o que ainda envia continua. */
export const soEnviando = <T extends { enviando: boolean }>(pedidos: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(pedidos).filter(([, v]) => v.enviando))

export const semChave = <T,>(registro: Record<string, T>, chave: string): Record<string, T> =>
  Object.fromEntries(Object.entries(registro).filter(([k]) => k !== chave))
