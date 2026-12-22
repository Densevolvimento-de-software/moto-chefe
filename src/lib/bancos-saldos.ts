import { cnpjsDoGrupo } from './grupo'
import { liberadaNaSessao } from './liberacao-gradual-uso'
import { buscarSaldosBancarios } from './mcpai'
import { telaPorConta } from './open-finance-sync-por-conta'

type UsuarioDaSessao = Parameters<typeof liberadaNaSessao>[0]
type Agendar = Parameters<typeof buscarSaldosBancarios>[1]

// Saldos da tela Bancos: a Liberação gradual (#577) decide, no grupo ativo da sessão, se as contas de outro CNPJ
// entram. A página e o teste de banco chamam esta função, para a liberação não ser decidida em dois lugares.
// Os CNPJs do grupo (#634) saem do banco aqui, com a Conta na consulta, e não de `grupos.cnpj`: o grupo junto não tem um.
// No fluxo por conta (PR7) a tela lê a lista ao vivo da URL própria do grupo e a liberação acima não vale (`telaPorConta` decide; fora dele tudo segue como era).
export async function saldosDaTelaBancos(usuario: UsuarioDaSessao, grupo: { id: string; contaId: string }, agendar: Agendar) {
  const comOutroCnpj = await liberadaNaSessao(usuario, 'bancos_conta_outro_cnpj')
  return buscarSaldosBancarios({ id: grupo.id, cnpjs: await cnpjsDoGrupo(grupo.contaId, grupo.id) }, agendar, comOutroCnpj, () => telaPorConta(grupo, '[bancos]'))
}
