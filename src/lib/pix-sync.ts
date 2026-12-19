import { db } from '@/lib/db'
import { openFinanceContas, pixRecebimentosMcp, pixMcpSyncStatus } from '@/lib/db/schema'
import { and, eq, lte, sql } from 'drizzle-orm'
import type { GrupoComConta } from '@/lib/acesso-grupo'
import { buscarPixRecebidos } from '@/lib/mcpai'
import { cnpjUnicoAtivoDoGrupo } from '@/lib/grupo'
import { janelasDoPix } from '@/lib/open-finance-por-conta'
import { contasGuardadasDoSync, semDetalheDoBanco, urlDoSyncPorConta } from '@/lib/open-finance-sync-por-conta'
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

export async function sincronizarPix(grupo: GrupoComConta): Promise<ResultadoSyncPix> {
  const urlPropria = await urlDoSyncPorConta(grupo.id)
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

const ETIQUETA_DO_LOG = '[pix-sync]'

async function sincronizarPixPorConta(grupo: GrupoComConta, url: string): Promise<ResultadoSyncPix> {
  // A marca é o começo da leitura, não o fim: o que o banco postar enquanto as contas são lidas, uma a uma, entra na janela da próxima.
  const inicio = new Date()
  const tBusca = performance.now()
  // O início deste pedido é só o piso: cada conta lê desde a janela dela (`janelasDoPix`).
  const resultado = await buscarPixRecebidos(HISTORICO_DESDE, new Date(), { id: grupo.id, cnpj: '' }, {
    url,
    escolher: vivas => semDetalheDoBanco(ETIQUETA_DO_LOG, 'Erro ao ler as contas do grupo', async () => janelasDoPix(vivas, await contasGuardadasDoSync(grupo, vivas, 'pix'))),
    // Cada conta é gravada e marcada assim que termina: se o sync cair ou estourar o tempo na conta seguinte, o que já foi lido não se perde nem se relê.
    aoLer: (contaMcpai, transacoes) => semDetalheDoBanco(ETIQUETA_DO_LOG, 'Erro ao gravar o PIX do grupo', async () => {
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
