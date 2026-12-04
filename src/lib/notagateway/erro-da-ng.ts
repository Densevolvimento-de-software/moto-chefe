/**
 * Erro da Nota Gateway com dois textos: o de quem administra (como a dev sempre mostrou) e o de quem só opera
 * a venda, que leva só a lista da API ou o status (#607). Sem import: o client e o ambiente o usam.
 */
/** Começo do texto de recusa da NG. Quem o lê depois pode ter gravado o corpo cru (motivo-vendedor.ts). */
export const PREFIXO_RECUSA_DA_NG = 'Nota Gateway recusou a nota: '

export class ErroDaNg extends Error {
  readonly paraVendedor: string

  constructor(message: string, paraVendedor: string) {
    super(message)
    this.paraVendedor = paraVendedor
  }
}
