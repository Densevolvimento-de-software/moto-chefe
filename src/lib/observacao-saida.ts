/**
 * Tamanho máximo da observação do operador na saída do banco (#761), depois do trim.
 * Vale no servidor (lançar e editar a saída) e no campo da tela. Sem limite, um texto gigante
 * iria no payload da aba Importar do Banco para o grupo todo e seria normalizado a cada tecla da busca.
 */
export const LIMITE_OBSERVACAO_SAIDA = 500
