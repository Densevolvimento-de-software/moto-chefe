/**
 * Erro da Nota Gateway com dois textos: o de quem administra (como a dev sempre mostrou) e o de quem só opera
 * a venda, que leva só a lista da API ou o status (#607). Sem import: o client e o ambiente o usam.
 */
export class ErroDaNg extends Error {
  readonly paraVendedor: string

  constructor(message: string, paraVendedor: string) {
    super(message)
    this.paraVendedor = paraVendedor
  }
}
