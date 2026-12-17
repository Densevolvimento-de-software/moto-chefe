import { cnpjsDoGrupo } from './grupo'
import { buscarFaturasCartao } from './mcpai'

// Faturas da tela Cartões: os CNPJs do grupo (#634) saem do banco aqui, com a Conta na consulta, no mesmo molde de
// `saldosDaTelaBancos`. A página e o teste de banco chamam esta função.
export async function faturasDaTelaCartoes(grupo: { id: string; contaId: string }) {
  return buscarFaturasCartao({ id: grupo.id, cnpjs: await cnpjsDoGrupo(grupo.contaId, grupo.id) })
}
