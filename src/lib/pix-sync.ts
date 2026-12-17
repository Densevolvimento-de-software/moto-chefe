import { db } from '@/lib/db'
import { pixRecebimentosMcp, pixMcpSyncStatus } from '@/lib/db/schema'
import { eq, sql } from 'drizzle-orm'
import { buscarPixRecebidos } from '@/lib/mcpai'
import { cnpjUnicoAtivoDoGrupo } from '@/lib/grupo'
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

export async function sincronizarPix(grupo: { id: string; contaId: string }): Promise<ResultadoSyncPix> {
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
  if (resultado.transacoes.length > 0) {
    await db.insert(pixRecebimentosMcp)
      .values(resultado.transacoes.map(tx => ({
        grupoId: grupo.id,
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
        setWhere: eq(pixRecebimentosMcp.grupoId, grupo.id),
      })
  }
  // Conta pulada = leitura incompleta. Grava o que veio, mas não avança a data: senão o
  // cache de 10 min esconderia a conta que faltou, como se o sync tivesse completado.
  if (resultado.contasPuladas.length === 0) await db.insert(pixMcpSyncStatus)
    .values({ grupoId: grupo.id, ultimaSincronizacao: new Date() })
    .onConflictDoUpdate({ target: pixMcpSyncStatus.grupoId, set: { ultimaSincronizacao: new Date() } })
  tempo('gravar_no_banco', tGrava)
  return { ok: true, contasPuladas: resultado.contasPuladas }
}

export async function ultimaSincronizacaoPix(grupoId: string) {
  const [s] = await db.select().from(pixMcpSyncStatus).where(eq(pixMcpSyncStatus.grupoId, grupoId)).limit(1)
  return s?.ultimaSincronizacao
}
