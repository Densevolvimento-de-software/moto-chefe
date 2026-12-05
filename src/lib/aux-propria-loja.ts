// Regra do aux_adm: só age na própria loja (garantia, cancelar, emitir NF, pedido). É a única função dela: a tela
// (botões da lista de Vendas) e o servidor (acesso-registro, cancelar venda, cancelar pedido) chamam esta mesma.
// Para quem não é aux_adm devolve true: a regra só restringe o aux; sócio e admin seguem a regra deles. Sem banco.
export function auxRespeitaALoja(usuario: { papel: string; lojaId: string | null }, lojaIdDoRegistro: string): boolean {
  return usuario.papel !== 'aux_adm' || usuario.lojaId === lojaIdDoRegistro
}
