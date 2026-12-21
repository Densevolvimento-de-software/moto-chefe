// Conversão do Open Finance do grupo para as respostas por conta (#634, PR 4b). Casca fina: a regra (o que entra hoje, o que recusa,
// a conferência) está em open-finance-conversao.ts. Aqui entram o banco, o mcp.ai e a transação. O mcp.ai é lido FORA da
// transação (é demorado); dentro, com o grupo trancado, a configuração de hoje é relida e só se grava o que conferiu: a lista,
// as respostas, o marcador e o log. Recusa ou falha não gravam nada, nem a lista.
import { and, eq, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { despesasOfSyncStatus, openFinanceContas, openFinanceConversoes, pixMcpSyncStatus } from '@/lib/db/schema'
import { travarGrupo } from '@/lib/cnpj-da-loja-cadastro'
import { liberadaParaGrupo } from '@/lib/liberacao-gradual'
import { CHAVE_OPEN_FINANCE_POR_CONTA } from '@/lib/liberacao-gradual-lista'
import { registrarAcaoSensivel } from '@/lib/log-acoes'
import { configDeHoje } from '@/lib/open-finance-config-de-hoje'
import { guardarLeitura, lerDaUrl } from '@/lib/open-finance-contas'
import {
  conversaoConfere, liberacoesDasRespostas, respostasDaConversao,
  type Contagens, type ForaDoGrupo, type MotivoDaRecusa,
} from '@/lib/open-finance-conversao'
import type { LinhaLida } from '@/lib/open-finance-leitura'
import { buscaDoSim, grupoConvertido, titularDeOutraRede, travarSimDoPix } from '@/lib/open-finance-respostas'

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

export const FRASE_CONVERSAO_FALHOU = 'Não deu para ler agora. Nada mudou. Tente de novo.'

/** O que a rota devolve: só números e códigos, nunca id, conexão, titular, final ou URL do mcp.ai. */
export type ResultadoDaConversaoNoGrupo =
  | { ok: true; situacao: 'convertido'; contagens: Contagens }
  | { ok: false; situacao: 'recusada'; motivos: (MotivoDaRecusa | 'ja_convertido')[]; contagens: Contagens | null }
  // Outra leitura, ou a troca da URL, passou na frente durante a conversão: nada foi gravado.
  | { ok: false; situacao: 'descartada' }
  // A Liberação deste grupo foi desligada depois de a rota conferir, durante a leitura do mcp.ai: nada foi gravado.
  | { ok: false; situacao: 'desligada' }
  | { ok: false; situacao: 'falhou'; erro: string }

const recusada = (motivos: (MotivoDaRecusa | 'ja_convertido')[], contagens: Contagens | null = null): ResultadoDaConversaoNoGrupo =>
  ({ ok: false, situacao: 'recusada', motivos, contagens })

// Só o nome do tipo do erro vai ao log: a mensagem e a causa de uma falha do mcp.ai ou da cifra podem trazer a URL, que é senha.
function falhou(motivo: string): ResultadoDaConversaoNoGrupo {
  console.error('[open-finance] conversão falhou', motivo)
  return { ok: false, situacao: 'falhou', erro: FRASE_CONVERSAO_FALHOU }
}

// Desfaz a transação já com o resultado que a rota devolve.
class DesfazerConversao extends Error {
  constructor(readonly resultado: ResultadoDaConversaoNoGrupo) { super('conversão desfeita') }
}

const NADA_FORA: ForaDoGrupo = { contasDeOutraRede: new Set(), simEmOutroGrupo: { pix: new Set(), despesa: new Set() } }

/**
 * As contas do grupo cujo titular GUARDADO é CNPJ de loja de outra Rede, pela mesma regra do Salvar e da página (`titularDeOutraRede`).
 * O titular que vale é o que está gravado na lista: o banco que deixa de informá-lo não apaga o guardado (`guardarLeitura`), então
 * a leitura nova sozinha não diz de quem a conta é.
 */
async function contasDeTitularDeOutraRede(tx: Tx, grupo: { id: string; contaId: string }): Promise<Set<string>> {
  const guardadas = await tx.select({ contaMcpai: openFinanceContas.contaMcpai, titular: openFinanceContas.titularDocumento }).from(openFinanceContas)
    .where(and(eq(openFinanceContas.grupoId, grupo.id), eq(openFinanceContas.contaId, grupo.contaId)))
  const deOutraRede = new Set<string>()
  for (const { contaMcpai, titular } of guardadas) {
    if (await titularDeOutraRede(tx, grupo.contaId, titular)) deOutraRede.add(contaMcpai)
  }
  return deOutraRede
}

/**
 * O que há fora do grupo e impede de converter: titular de loja de outra Rede, e conta que já tem "Sim" em outro grupo. Roda depois de a
 * lista ser guardada (o titular é o gravado). A busca do "Sim" olha qualquer outro grupo, da mesma Rede ou não: o legado (a mesma
 * conta em dois grupos da mesma Rede) fica para o 4b-2, e até lá recusa.
 */
async function foraDoGrupo(tx: Tx, grupo: { id: string; contaId: string }, linhas: LinhaLida[]): Promise<ForaDoGrupo> {
  const correntes = linhas.filter(l => l.tipo === 'corrente').map(l => l.contaMcpai)
  const simEmOutroGrupo = { pix: new Set<string>(), despesa: new Set<string>() }
  for (const pergunta of ['pix', 'despesa'] as const) {
    for (const { contaMcpai } of await buscaDoSim(tx, pergunta, grupo.id, correntes)) simEmOutroGrupo[pergunta].add(contaMcpai)
  }
  return { contasDeOutraRede: await contasDeTitularDeOutraRede(tx, grupo), simEmOutroGrupo }
}

/**
 * Converte o grupo: lê a URL dele uma vez e grava, conta a conta, as respostas que dão o mesmo PIX e as mesmas Despesas de hoje. Quem chama já
 * conferiu login, papel (Admin Geral), origem do pedido e a Liberação gradual deste grupo (conferida de novo dentro da transação).
 * Não há "desfazer"; converter de novo recusa.
 */
export async function converterGrupo({ grupoId, usuarioId }: { grupoId: string; usuarioId: string }): Promise<ResultadoDaConversaoNoGrupo> {
  try {
    // Antes de abrir a URL do mcp.ai, sem rede: o grupo que não converte (já convertido, sem URL própria, inativo, custo acima do teto).
    const { hoje, url } = await configDeHoje(grupoId)
    if (await grupoConvertido(db, grupoId)) return recusada(['ja_convertido'])
    // Sem contas, `respostasDaConversao` só recusa pelo grupo; sobrando `sem_contas`, o grupo converte e falta ler a URL.
    const previa = respostasDaConversao({ contas: [], hoje, fora: NADA_FORA, agora: new Date() })
    if (!previa.ok && previa.motivos.some(m => m !== 'sem_contas')) return recusada(previa.motivos, previa.contagens)

    const lido = await lerDaUrl(url)
    if ('motivo' in lido) return falhou(lido.motivo)
    const linhas = lido.leitura.situacao === 'lida' ? lido.leitura.linhas : []

    return await db.transaction(async tx => {
      // A Conta e o grupo saem do banco, nunca do pedido. Daqui em diante o grupo está trancado: a configuração é relida.
      const grupo = await travarGrupo(tx, grupoId)
      // A rota conferiu a Liberação antes da leitura (até 90 s); como o Salvar, confere de novo com o grupo trancado.
      if (!(await liberadaParaGrupo(CHAVE_OPEN_FINANCE_POR_CONTA, grupo.id))) return { ok: false, situacao: 'desligada' }
      if (await grupoConvertido(tx, grupo.id)) return recusada(['ja_convertido'])
      const { hoje: hojeRelido } = await configDeHoje(grupo.id, tx)
      // Quem vai gravar "Sim" no PIX toma a tranca comum com o Editar grupo e o Salvar (`travarSimDoPix`), depois do grupo trancado e antes de ler os "Sim" dos outros:
      // sem ela, o Editar grupo de H com o ID novo confere antes de esta conversão confirmar, passa, e a conta fica na lista de H e em "Sim" aqui. A prévia é a mesma
      // regra pura sem o que há fora do grupo (que só recusa mais, nunca grava mais): a conversão que depois recusa por isso espera à toa, mas nunca deixa de esperar.
      const previaDoPix = respostasDaConversao({ contas: lido.contas, hoje: hojeRelido, fora: NADA_FORA, agora: new Date() })
      if (previaDoPix.ok && previaDoPix.respostas.some(r => r.pix)) await travarSimDoPix(tx)

      // A leitura tem de seguir valendo: URL trocada ou leitura mais nova gravada durante a conversão a descarta. Ela entra antes da
      // proposta porque o titular que vale é o gravado; recusar adiante desfaz a lista junto. Sem lista (resposta sem conta, ou com
      // conta sem id) não há o que guardar, e guardar riscaria todas as contas: quem recusa é a proposta.
      if (lido.leitura.situacao === 'lida' && !(await guardarLeitura({ grupoId: grupo.id, url, linhas, leituraEm: lido.leituraEm }, tx))) return { ok: false, situacao: 'descartada' }
      const proposta = respostasDaConversao({ contas: lido.contas, hoje: hojeRelido, fora: await foraDoGrupo(tx, grupo, linhas), agora: new Date() })
      if (!proposta.ok) throw new DesfazerConversao(recusada(proposta.motivos, proposta.contagens))

      for (const r of proposta.respostas) {
        await tx.update(openFinanceContas).set({
          pix: r.pix, pixCustoTaxa: r.pixCustoTaxa ?? undefined, despesa: r.despesa, despesaDesde: r.despesaDesde,
          respondidoEm: sql`now()`, respondidoPor: usuarioId,
        }).where(and(eq(openFinanceContas.grupoId, grupo.id), eq(openFinanceContas.contaId, grupo.contaId), eq(openFinanceContas.contaMcpai, r.contaMcpai)))
      }

      // As contas que ficam no PIX herdam a marca do grupo (a última leitura completa do PIX de hoje): a 1ª leitura nova começa onde a de hoje começaria,
      // sem buraco. Grupo nunca sincronizado não tem marca, e a conta lê o histórico inteiro, como o 1º sync de hoje leria.
      const [marcaDoGrupo] = await tx.select({ em: pixMcpSyncStatus.ultimaSincronizacao }).from(pixMcpSyncStatus).where(eq(pixMcpSyncStatus.grupoId, grupo.id))
      if (marcaDoGrupo) {
        await tx.update(openFinanceContas).set({ pixLidoEm: marcaDoGrupo.em })
          .where(and(eq(openFinanceContas.grupoId, grupo.id), eq(openFinanceContas.contaId, grupo.contaId), eq(openFinanceContas.pix, true)))
      }

      // O mesmo para Despesas: as contas com "Sim" herdam a marca do grupo (a última leitura completa de hoje), e a 1ª leitura nova não deixa buraco nem repete saída.
      // Sem marca do grupo, a conta lê desde o "Desde" dela.
      const [marcaDeDespesas] = await tx.select({ em: despesasOfSyncStatus.ultimaSincronizacao }).from(despesasOfSyncStatus).where(eq(despesasOfSyncStatus.grupoId, grupo.id))
      if (marcaDeDespesas) {
        await tx.update(openFinanceContas).set({ despesaLidaEm: marcaDeDespesas.em })
          .where(and(eq(openFinanceContas.grupoId, grupo.id), eq(openFinanceContas.contaId, grupo.contaId), eq(openFinanceContas.despesa, true)))
      }

      // A conferência que vale é a das linhas gravadas, relidas: o que as telas da loja vão ler, não as variáveis do cálculo.
      const relidas = await tx.select({
        contaMcpai: openFinanceContas.contaMcpai, banco: openFinanceContas.banco, final: openFinanceContas.final, tipo: openFinanceContas.tipo, pix: openFinanceContas.pix,
        pixCustoTaxa: openFinanceContas.pixCustoTaxa, despesa: openFinanceContas.despesa, despesaDesde: openFinanceContas.despesaDesde, respondidoEm: openFinanceContas.respondidoEm, ausenteDesde: openFinanceContas.ausenteDesde,
      }).from(openFinanceContas).where(and(eq(openFinanceContas.grupoId, grupo.id), eq(openFinanceContas.contaId, grupo.contaId)))
      const custos = { esperado: hojeRelido.custoPixTaxa, gravados: new Map(relidas.map(r => [r.contaMcpai, r.pixCustoTaxa])) }
      const deOutraRede = await contasDeTitularDeOutraRede(tx, grupo)
      const guardadas = relidas.map(r => ({ ...r, titularDeOutraRede: deOutraRede.has(r.contaMcpai) }))
      const { confere, divergentes } = conversaoConfere(proposta.deHoje, liberacoesDasRespostas(guardadas), custos)
      if (!confere) throw new DesfazerConversao(recusada(['diverge'], { ...proposta.contagens, divergentes }))

      await tx.insert(openFinanceConversoes).values({ grupoId: grupo.id, conferencia: proposta.contagens, conferidoPor: usuarioId })
      // O log leva só as contagens: nada que identifique conta, banco ou titular.
      await registrarAcaoSensivel({ tipo: 'opcao_grupo_alterada', usuarioId, grupoId: grupo.id, detalhe: { opcao: 'open_finance_conversao', ...proposta.contagens } }, tx)
      return { ok: true, situacao: 'convertido', contagens: proposta.contagens }
    })
  } catch (e) {
    if (e instanceof DesfazerConversao) return e.resultado
    return falhou(e instanceof Error ? e.name : 'desconhecido')
  }
}
