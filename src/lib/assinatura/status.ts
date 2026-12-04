// Documento enviado e ainda não assinado: o cliente tem que agir (pendente, ou aberto e sem assinar).
export const STATUS_AGUARDANDO_CLIENTE = ['pendente', 'visualizado'] as const

export function aguardandoCliente(status: string | null | undefined): boolean {
  return (STATUS_AGUARDANDO_CLIENTE as readonly string[]).includes(status ?? '')
}
