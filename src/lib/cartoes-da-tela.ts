import { cnpjsDoGrupo } from './grupo'
import { buscarFaturasCartao } from './mcpai'
import { telaPorConta } from './open-finance-sync-por-conta'

// Faturas da tela Cartões: os CNPJs do grupo (#634) saem do banco aqui, com a Conta na consulta, no mesmo molde de
// `saldosDaTelaBancos`. A página e o teste de banco chamam esta função. No fluxo por conta (PR7) a tela lê a lista ao vivo da URL própria do grupo.
export async function faturasDaTelaCartoes(grupo: { id: string; contaId: string }) {
  return buscarFaturasCartao({ id: grupo.id, cnpjs: await cnpjsDoGrupo(grupo.contaId, grupo.id) }, () => telaPorConta(grupo, '[cartoes]'))
}
