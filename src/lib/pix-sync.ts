import { db } from '@/lib/db'
import { openFinanceContas, pixRecebimentosMcp, pixMcpSyncStatus } from '@/lib/db/schema'
import { and, eq, inArray, lte, sql } from 'drizzle-orm'
import { buscarPixRecebidos, type ContaDaUrl } from '@/lib/mcpai'
import { cnpjUnicoAtivoDoGrupo } from '@/lib/grupo'
import { soDigitosDoc } from '@/lib/documento'
import { liberadaParaGrupo } from '@/lib/liberacao-gradual'
import { CHAVE_OPEN_FINANCE_POR_CONTA } from '@/lib/liberacao-gradual-lista'
import { credencialMcpDoGrupoPorId } from '@/lib/mcpai-credencial'
import { linhaParaGuardar } from '@/lib/open-finance-contas'
import { linhasDaLeitura } from '@/lib/open-finance-leitura'
import { janelasDoPix, type ContaDoPix } from '@/lib/open-finance-por-conta'
import { grupoConvertido, titularDeOutraRede } from '@/lib/open-finance-respostas'
import { desdeDoSync, HISTORICO_DESDE, MARGEM_SYNC_DIAS } from '@/lib/sync-incremental'

// Enquanto a última sincronização com o mcp.ai for mais recente que isso, não
// vale sincronizar de novo: o mcp.ai é lento (o force_sync de cada conta leva de 3 a 55 s).
export const JANELA_CACHE_PIX_MS = 10 * 60 * 1000

export function cachePixValido(ultimaSincronizacao: Date | undefined, agora = Date.now()) {
  return !!ultimaSincronizacao && agora - ultimaSincronizacao.getTime() < JANELA_CACHE_PIX_MS
}

const tempo = (etapa: string, desde: number, extra = '') =>
  console.log('[pix-tempo]', `etapa=${etapa} ms=${Math.round(performance.now() - desde)}${extra ? ' ' + extra : ''}`)

export type ResultadoSyncPix = { ok: true; contasPuladas: string[] } | { ok: false; erro: string }

type Grupo = { id: string; contaId: string }

export async function sincronizarPix(grupo: Grupo): Promise<ResultadoSyncPix> {
  const urlPropria = await urlDoPixPorConta(grupo.id)
  if (urlPropria) return sincronizarPixPorConta(grupo, urlPropria)

  // Incremental, como a Despesas: só o que veio depois do último sync completo (a data não avança com
  // conta pulada), com folga para o atraso do banco. Sem sync anterior lê o histórico inteiro: foram
  // 12 páginas e 65 a 75 s só no Sicoob a cada "Atualizar agora".
  const desde = desdeDoSync(await ultimaSincronizacaoPix(grupo.id) ?? null, MARGEM_SYNC_DIAS, HISTORICO_DESDE)
  const tBusca = performance.now()
  const cnpj = await cnpjUnicoAtivoDoGrupo(grupo.contaId, grupo.id)
  const resultado = await buscarPixRecebidos(desde, new Date(), { id: grupo.id, cnpj: cnpj ?? '' })
  tempo('buscar_pix_mcpai', tBusca, `desde=${desde.toISOString().slice(0, 10)} ok=${resultado.ok}${resultado.ok ? ` transacoes=${resultado.transacoes.length}` : ''}`)
  if (!resultado.ok) return { ok: false, erro: resultado.erro }

  const tGrava = performance.now()
  await gravarPix(grupo.id, resultado.transacoes)
  // Conta pulada = leitura incompleta. Grava o que veio, mas não avança a data: senão o
  // cache de 10 min esconderia a conta que faltou, como se o sync tivesse completado.
  if (resultado.contasPuladas.length === 0) await marcarGrupoSincronizado(grupo.id, new Date())
  tempo('gravar_no_banco', tGrava)
  return { ok: true, contasPuladas: resultado.contasPuladas }
}

export async function ultimaSincronizacaoPix(grupoId: string) {
  const [s] = await db.select().from(pixMcpSyncStatus).where(eq(pixMcpSyncStatus.grupoId, grupoId)).limit(1)
  return s?.ultimaSincronizacao
}

async function gravarPix(grupoId: string, transacoes: {
  contaId: string; banco: string; transacaoId: string; data: string; valor: string
  pagadorNome: string | null; descricao: string | null; tipoOperacao: string
}[]) {
  if (transacoes.length === 0) return
  await db.insert(pixRecebimentosMcp)
    .values(transacoes.map(tx => ({
      grupoId,
      contaId: tx.contaId,
      banco: tx.banco,
      transacaoId: tx.transacaoId,
      data: new Date(tx.data),
      valor: tx.valor,
      pagadorNome: tx.pagadorNome,
      descricao: tx.descricao,
      tipoOperacao: tx.tipoOperacao,
    })))
    // Upsert, não DoNothing: a linha que já entrou precisa poder se
    // corrigir. Foi assim que 50 recebimentos ficaram com o pagador
    // gravado como "Transferência Pix" mesmo depois de a leitura da
    // descrição ser consertada. Só os campos descritivos são
    // reescritos — venda_id/os_id/pedido_id/peca_venda_id/lancado_* NÃO
    // são tocados, então nada que já foi conciliado se perde. E o
    // coalesce impede que um sync que venha sem remetente apague um
    // nome que já temos.
    .onConflictDoUpdate({
      target: pixRecebimentosMcp.transacaoId,
      set: {
        // banco também se atualiza: até a v1.34.1 a conta de Londrina gravava agência e conta aqui (#861).
        banco: sql`excluded.banco`,
        pagadorNome: sql`coalesce(excluded.pagador_nome, ${pixRecebimentosMcp.pagadorNome})`,
        descricao: sql`coalesce(excluded.descricao, ${pixRecebimentosMcp.descricao})`,
        tipoOperacao: sql`coalesce(excluded.tipo_operacao, ${pixRecebimentosMcp.tipoOperacao})`,
      },
      // transacao_id é único no sistema todo: a linha de outro grupo nunca é reescrita.
      setWhere: eq(pixRecebimentosMcp.grupoId, grupoId),
    })
}

const marcarGrupoSincronizado = (grupoId: string, quando: Date) => db.insert(pixMcpSyncStatus)
  .values({ grupoId, ultimaSincronizacao: quando })
  .onConflictDoUpdate({ target: pixMcpSyncStatus.grupoId, set: { ultimaSincronizacao: quando } })

// ─── PIX pelas respostas por conta (#634, PR5a) ──────────────────────────────

/**
 * A URL PRÓPRIA do mcp.ai se o PIX deste grupo lê as respostas por conta, senão null. Só com a chave ligada para o grupo, a conversão feita e a URL própria
 * (a global é de outra empresa e não vale). Falta um deles e o grupo segue pelo jeito de hoje, sem mudar nada (L5). A URL é lida aqui, uma vez, e vai até a leitura
 * do extrato: relê-la pelo grupo cairia na global se a do grupo fosse removida no meio.
 */
async function urlDoPixPorConta(grupoId: string): Promise<string | null> {
  if (!await liberadaParaGrupo(CHAVE_OPEN_FINANCE_POR_CONTA, grupoId) || !await grupoConvertido(db, grupoId)) return null
  return (await credencialMcpDoGrupoPorId(grupoId))?.url ?? null
}

/**
 * L1: a conta que a página ainda não leu entra na lista do grupo sem resposta (fora do PIX e de Despesas), para a loja poder ser avisada (PR6). Só insere:
 * a linha que já existe não é reaberta nem reescrita, e a Conta e o grupo vêm do servidor. Id inválido no mcp.ai não anota nada, e não derruba o sync.
 */
async function anotarContasNovas(grupo: Grupo, novas: readonly ContaDaUrl[]) {
  const lida = linhasDaLeitura([...novas])
  if (lida.situacao !== 'lida') return
  const vistaEm = new Date()
  await db.insert(openFinanceContas).values(lida.linhas.map(l => linhaParaGuardar(grupo, l, vistaEm)))
    .onConflictDoNothing({ target: [openFinanceContas.grupoId, openFinanceContas.contaMcpai] })
}

/**
 * As contas que o PIX lê e a janela de cada uma, a partir da lista ao vivo. Só leem-se linhas deste grupo E desta Conta (a mesma conta do mcp.ai pode ter
 * linha em outro grupo). Titular de loja de outra Rede fica fora: o guardado e o que a leitura ao vivo traz agora.
 */
async function contasDoPix(grupo: Grupo, vivas: readonly ContaDaUrl[]): Promise<ReadonlyMap<string, Date>> {
  if (vivas.length === 0) return new Map()
  const guardadas = await db.select().from(openFinanceContas).where(and(
    eq(openFinanceContas.grupoId, grupo.id), eq(openFinanceContas.contaId, grupo.contaId), inArray(openFinanceContas.contaMcpai, vivas.map(v => v.id)),
  ))
  const conhecidas = new Set(guardadas.map(g => g.contaMcpai))
  await anotarContasNovas(grupo, vivas.filter(v => !conhecidas.has(v.id)))

  const aoVivo = new Map(vivas.map(v => [v.id, soDigitosDoc(v.taxNumber) || null]))
  const contas: ContaDoPix[] = []
  for (const g of guardadas) {
    // Só a conta com "Sim" precisa da conferência (uma consulta por titular); as outras já ficam fora.
    const deOutraRede = g.pix && (await titularDeOutraRede(db, grupo.contaId, g.titularDocumento) || await titularDeOutraRede(db, grupo.contaId, aoVivo.get(g.contaMcpai) ?? null))
    // A trava de outro grupo não tira o "Sim" do grupo (contaEntraNoPix): fica falsa.
    contas.push({ ...g, titularDeOutraRede: deOutraRede, travadaPix: false, travadaDespesa: false })
  }
  return janelasDoPix(vivas, contas)
}

/**
 * Erro de banco dentro da leitura do mcp.ai: `listarTransacoesBrutas` devolve a mensagem do erro como `erro`, que a rota manda à tela, e a do Drizzle traz o SQL
 * e os parâmetros (conta, titular, pagador). Daqui sai só a frase; o log leva o nome do erro.
 */
async function semDetalheDoBanco<T>(frase: string, fazer: () => Promise<T>): Promise<T> {
  try {
    return await fazer()
  } catch (e) {
    console.error('[pix-sync]', frase, e instanceof Error ? e.name : 'desconhecido')
    throw new Error(frase)
  }
}

async function sincronizarPixPorConta(grupo: Grupo, url: string): Promise<ResultadoSyncPix> {
  // A marca é o começo da leitura, não o fim: o que o banco postar enquanto as contas são lidas, uma a uma, entra na janela da próxima.
  const inicio = new Date()
  const tBusca = performance.now()
  // O início deste pedido é só o piso: cada conta lê desde a janela dela (`contasDoPix`).
  const resultado = await buscarPixRecebidos(HISTORICO_DESDE, new Date(), { id: grupo.id, cnpj: '' }, {
    url,
    escolher: vivas => semDetalheDoBanco('Erro ao ler as contas do grupo', () => contasDoPix(grupo, vivas)),
    // Cada conta é gravada e marcada assim que termina: se o sync cair ou estourar o tempo na conta seguinte, o que já foi lido não se perde nem se relê.
    aoLer: (contaMcpai, transacoes) => semDetalheDoBanco('Erro ao gravar o PIX do grupo', async () => {
      await gravarPix(grupo.id, transacoes)
      // Marca depois da gravação: se cair no meio, a próxima leitura repete, e o upsert aguenta.
      // `respondido_em <= inicio`: um Salvar durante a leitura (que pode ter zerado a marca de uma conta que voltou a "Sim") não é desfeito por esta gravação.
      await db.update(openFinanceContas).set({ pixLidoEm: inicio }).where(and(
        eq(openFinanceContas.grupoId, grupo.id), eq(openFinanceContas.contaId, grupo.contaId),
        eq(openFinanceContas.contaMcpai, contaMcpai), lte(openFinanceContas.respondidoEm, inicio),
      ))
    }),
  })
  tempo('buscar_pix_mcpai_por_conta', tBusca, `ok=${resultado.ok}${resultado.ok ? ` transacoes=${resultado.transacoes.length}` : ''}`)
  if (!resultado.ok) return { ok: false, erro: resultado.erro }

  // A marca do grupo segue valendo para o cache de 10 minutos da tela e para o jeito de hoje, se a chave for desligada. Conta pulada = leitura incompleta: não avança.
  if (resultado.contasPuladas.length === 0) await marcarGrupoSincronizado(grupo.id, inicio)
  return { ok: true, contasPuladas: resultado.contasPuladas }
}
