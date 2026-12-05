import { liberadaNaSessao } from './liberacao-gradual-uso'
import { buscarSaldosBancarios } from './mcpai'

type UsuarioDaSessao = Parameters<typeof liberadaNaSessao>[0]
type Agendar = Parameters<typeof buscarSaldosBancarios>[1]

// Saldos da tela Bancos: a Liberação gradual (#577) decide, no grupo ativo da sessão, se as contas de outro CNPJ
// entram. A página e o teste de banco chamam esta função, para a liberação não ser decidida em dois lugares.
export async function saldosDaTelaBancos(usuario: UsuarioDaSessao, grupo: { id: string; cnpj: string }, agendar: Agendar) {
  const comOutroCnpj = await liberadaNaSessao(usuario, 'bancos_conta_outro_cnpj')
  return buscarSaldosBancarios(grupo, agendar, comOutroCnpj)
}
