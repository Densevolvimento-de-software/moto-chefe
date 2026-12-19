import { db } from '@/lib/db'
import { despesasOpenFinance, despesasOfSyncStatus, despesas, lojas, openFinanceContas } from '@/lib/db/schema'
import { buscarSaidasOpenFinance, type TransacaoSaida } from '@/lib/mcpai'
import type { GrupoComConta } from '@/lib/acesso-grupo'
import { cnpjUnicoAtivoDoGrupo } from '@/lib/grupo'
import { contasLiberadasDespesa } from '@/lib/queries/despesa-contas-liberadas'
import { linhasEmVigor } from '@/lib/despesa-contas-liberadas'
import { liberadaParaGrupo } from '@/lib/liberacao-gradual'
import { contaEntraEmDespesas, diaDaSaida, janelasDeDespesas, type ContaDeDespesas } from '@/lib/open-finance-por-conta'
import { contasGuardadasDoSync, semDetalheDoBanco, urlDoSyncPorConta } from '@/lib/open-finance-sync-por-conta'
import { LOJA_GALPAO_MATRIZ_ID } from '@/lib/loja-galpao'
import { parearReemissoes } from '@/lib/reemissao-saida'
import { eq, and, gte, lte, desc, inArray, isNull } from 'drizzle-orm'
import { criarMedidor } from '@/lib/db-diag'
import { rotulosDasSaidas } from '@/lib/saidas-banco'
import type { GrupoDoRegistro } from '@/lib/rotulos-alvo'
import { desdeDoSync, selecionarSumidas, dividirEmLotes, dataAposSync, cacheSaidasValido, MARGEM_SYNC_DIAS, HISTORICO_DESDE } from '@/lib/sync-incremental'

// 9 parâmetros por linha: 1000 linhas ficam bem abaixo do limite de 65.535 do Postgres.
const LOTE_INSERT = 1000

// ─── Regra automática: pedágio Sicoob TAG → categoria "Pedágio", sem loja ────────────
// O pedágio é da operação toda (motos rodando entre as lojas), não do Galpão. Ele
// ficava carimbado lá e enchia o Galpão de 1.298 linhas de poucos reais, distorcendo
// a despesa daquela unidade. Agora entra como despesa Geral (Empresa).
// Comparação sem acentos/case pra não depender de como o banco formata a descrição.
function normalizarTexto(txt: string): string {
  return txt.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()
}
const PADRAO_PEDAGIO_SICOOB = normalizarTexto('DÉBITO PEDÁGIO SICOOB TAG')
function ehPedagioSicoobTag(descricao: string | null): boolean {
  return !!descricao && normalizarTexto(descricao).includes(PADRAO_PEDAGIO_SICOOB)
}

// Lança automaticamente (cria a despesa e marca a saída como categorizada) todas as
// saídas pendentes do grupo cuja descrição bate com a regra acima. O Galpão Matriz
// segue sendo consultado só para identificar o grupo — a TAG do Sicoob é do Sul de
// Minas —, mas a despesa em si não é atribuída a ele.
// lancadoPorId fica null de propósito — não foi uma pessoa que categorizou, e o
// usuário logado no momento da sincronização não tem relação com a transação em si.
// A UI mostra "Automático" quando lancadoPorId é null e a saída já está lançada.
async function autoCategorizarPedagioSicoob(grupoId: string, usuarioSistemaId: string) {
  const [galpaoNoGrupo] = await db.select({ id: lojas.id }).from(lojas)
    .where(and(eq(lojas.id, LOJA_GALPAO_MATRIZ_ID), eq(lojas.grupoId, grupoId)))
    .limit(1)
  if (!galpaoNoGrupo) return

  const pendentes = await db.select().from(despesasOpenFinance)
    .where(and(eq(despesasOpenFinance.grupoId, grupoId), isNull(despesasOpenFinance.despesaId)))
  const candidatos = pendentes.filter(p => ehPedagioSicoobTag(p.descricao))

  for (const c of candidatos) {
    await db.transaction(async (tx) => {
      const [despesaCriada] = await tx.insert(despesas).values({
        grupoId,
        lojaId: null, // despesa da operação, não de uma loja
        usuarioId: usuarioSistemaId,
        categoria: 'Pedágio',
        descricao: c.descricao,
        valor: c.valor,
        data: c.data.toISOString().split('T')[0],
        formaPagamento: c.tipoOperacao ?? 'Outro',
        banco: c.banco,
      }).returning({ id: despesas.id })

      await tx.update(despesasOpenFinance).set({
        categoria: 'Pedágio',
        lojaId: null,
        despesaId: despesaCriada.id,
        lancadoPorId: null,
        lancadoEm: new Date(),
      }).where(and(
        eq(despesasOpenFinance.id, c.id),
        isNull(despesasOpenFinance.despesaId),
      ))
    })
  }
}

// Linha recém-inserida que é só o banco reemitindo uma saída já gravada com ID novo
// (ver reemissao-saida.ts). A linha antiga fica — é ela que carrega a categoria e a
// despesa lançada — e assume o ID, a data e a descrição atuais; a nova é descartada.
// Roda antes do auto-categorizador de pedágio, senão ele lançaria a cópia.
async function absorverReemissoes(
  grupoId: string,
  inseridas: (typeof despesasOpenFinance.$inferSelect)[],
  idsNoBanco: Set<string>,
  desde: Date,
) {
  if (inseridas.length === 0) return

  const UM_DIA_MS = 24 * 60 * 60 * 1000
  const tempos = inseridas.map(i => i.data.getTime())
  const idsInseridas = new Set(inseridas.map(i => i.id))
  const vizinhas = await db.select().from(despesasOpenFinance).where(and(
    eq(despesasOpenFinance.grupoId, grupoId),
    inArray(despesasOpenFinance.contaId, [...new Set(inseridas.map(i => i.contaId))]),
    gte(despesasOpenFinance.data, new Date(Math.min(...tempos) - UM_DIA_MS)),
    lte(despesasOpenFinance.data, new Date(Math.max(...tempos) + UM_DIA_MS)),
  ))
  const sumidas = selecionarSumidas(vizinhas, idsInseridas, idsNoBanco, desde)

  const porId = new Map(inseridas.map(i => [i.id, i]))
  for (const { nova, antiga } of parearReemissoes(inseridas, sumidas)) {
    const n = porId.get(nova.id)!
    await db.transaction(async (tx) => {
      await tx.delete(despesasOpenFinance).where(eq(despesasOpenFinance.id, n.id))
      await tx.update(despesasOpenFinance).set({
        transacaoId: n.transacaoId,
        data: n.data,
        descricao: n.descricao,
        favorecidoNome: n.favorecidoNome,
        tipoOperacao: n.tipoOperacao,
      }).where(eq(despesasOpenFinance.id, antiga.id))
    })
  }
}

// Grava as saídas e devolve as que entraram agora (a que já estava gravada não volta, onConflictDoNothing).
// Numa transação: se um lote falha, nenhum fica gravado. Sem isso o retry não devolveria as linhas
// dos lotes que já entraram (onConflictDoNothing), e o absorverReemissoes nunca olharia para elas.
async function gravarSaidas(grupoId: string, transacoes: TransacaoSaida[]) {
  const linhasParaGravar = transacoes.map(tx => ({
    grupoId,
    contaId: tx.contaId,
    banco: tx.banco,
    transacaoId: tx.transacaoId,
    data: new Date(tx.data),
    valor: tx.valor,
    favorecidoNome: tx.favorecidoNome,
    descricao: tx.descricao,
    tipoOperacao: tx.tipoOperacao,
  }))
  return db.transaction(async (tx) => {
    const gravadas: (typeof despesasOpenFinance.$inferSelect)[] = []
    for (const lote of dividirEmLotes(linhasParaGravar, LOTE_INSERT)) {
      gravadas.push(...await tx.insert(despesasOpenFinance)
        .values(lote)
        .onConflictDoNothing({ target: despesasOpenFinance.transacaoId })
        .returning())
    }
    return gravadas
  })
}

export type SaidaComDetalhes = typeof despesasOpenFinance.$inferSelect & {
  lojaNome: string | null
  lancadoPorNome: string | null
  /** A quem se destinou, lido da despesa que esta saída gerou. Null enquanto ela
   *  não foi categorizada, ou quando a categoria não pede beneficiário. */
  beneficiario: string | null
}

/** normal: respeita o cache de 10 min; forcado: ignora o cache (incremental); completo: histórico inteiro. */
export type ModoSync = 'normal' | 'forcado' | 'completo'

export type ResultadoSyncSaidas = { ok: true; contasPuladas: string[] } | { ok: false; erro: string }

/**
 * Lê o extrato no mcp.ai e grava no banco. Não roda no render da página (chamada de minutos): quem chama é o
 * Route Handler /api/despesas/sincronizar, a partir do navegador, depois que a tela já abriu com o que está
 * salvo. Com o cache de 10 min válido (modo normal) não faz nada. Grupo convertido, com a chave ligada e URL própria, lê as respostas por conta (`sincronizarSaidasPorConta`);
 * os demais seguem pelo CNPJ do grupo e pelas linhas por banco e por conta.
 */
export async function sincronizarSaidas(
  grupo: { id: string; contaId: string },
  modoSync: ModoSync,
): Promise<ResultadoSyncSaidas> {
  // Diagnóstico de lentidão (#129): um log por etapa, assim que ela termina. Sem valores, nomes nem ids.
  const medir = criarMedidor('despesas-tempo')
  const [syncStatus] = await db.select().from(despesasOfSyncStatus).where(eq(despesasOfSyncStatus.grupoId, grupo.id)).limit(1)
  const cacheValido = modoSync === 'normal' && cacheSaidasValido(syncStatus?.ultimaSincronizacao)

  let contasPuladas: string[] = []
  const desde = modoSync === 'completo' ? HISTORICO_DESDE : desdeDoSync(syncStatus?.ultimaSincronizacao ?? null, MARGEM_SYNC_DIAS, HISTORICO_DESDE)
  console.log('[despesas-tempo]', `etapa=cache valido=${Boolean(cacheValido)} modo_sync=${modoSync} desde=${desde.toISOString().slice(0, 10)}`)
  if (cacheValido) return { ok: true, contasPuladas }

  // Grupo convertido, com a chave ligada e a URL própria: Despesas leem as respostas por conta (#634, PR6a). Fora disso, o jeito de hoje, abaixo, sem mudar nada.
  const urlPropria = await urlDoSyncPorConta(grupo.id)
  if (urlPropria) return sincronizarSaidasPorConta(grupo, modoSync, urlPropria)

  const tBusca = performance.now()
  // Liberação gradual (ADR-0022) pelo grupo que a rota já resolveu: desligada, a linha por conta é ignorada e o sync fica como era.
  const chaveLigada = await liberadaParaGrupo('despesas_conta_outro_cnpj', grupo.id)
  const liberadas = linhasEmVigor(await contasLiberadasDespesa(grupo.id), chaveLigada)
  const cnpj = await cnpjUnicoAtivoDoGrupo(grupo.contaId, grupo.id)
  const resultado = await buscarSaidasOpenFinance(desde, new Date(), { id: grupo.id, cnpj: cnpj ?? '' }, liberadas)
  medir('buscar_mcpai', tBusca)
  if (!resultado.ok) return { ok: false, erro: resultado.erro }

  const tGrava = performance.now()
  if (resultado.transacoes.length > 0) {
    const inseridas = await gravarSaidas(grupo.id, resultado.transacoes)
    medir('inserir_saidas', tGrava)
    const tReemissoes = performance.now()
    await absorverReemissoes(grupo.id, inseridas, new Set(resultado.transacoes.map(t => t.transacaoId)), desde)
    medir('absorver_reemissoes', tReemissoes)
  }
  contasPuladas = resultado.contasPuladas
  // Conta pulada = o que ela trouxe de novo ficou de fora. Não avança a data do sync (o próximo
  // sync relê a mesma janela e recupera a lacuna). Passados 10 min do último sync bom, o cache deixa
  // de valer e toda visita tenta de novo até a conta voltar. Dentro desses 10 min a visita comum
  // não sincroniza e, por isso, não mostra o aviso (contasPuladas só existe quando o sync roda).
  const novaData = dataAposSync(new Date(), contasPuladas)
  if (novaData) {
    await db.insert(despesasOfSyncStatus)
      .values({ grupoId: grupo.id, ultimaSincronizacao: novaData })
      .onConflictDoUpdate({ target: despesasOfSyncStatus.grupoId, set: { ultimaSincronizacao: novaData } })
  }
  medir('gravar_no_banco', tGrava)
  return { ok: true, contasPuladas }
}

// ─── Despesas pelas respostas por conta (#634, PR6a) ─────────────────────────

const ETIQUETA_DO_LOG = '[despesas-sync]'

/**
 * Lê as saídas das contas com "Sim" em Despesas, cada uma desde a janela dela (a marca `despesa_lida_em` e o "Desde"; `completo` ignora a marca), e grava cada conta assim
 * que ela termina: se o sync cair ou estourar o tempo na conta seguinte, o que já foi lido não se perde nem se relê. Só entra a saída de DÉBITO cujo dia (em Brasília) é o
 * do "Desde" em diante. Não olha o CNPJ do grupo nem as linhas por banco ou por conta de hoje: a resposta da conta é a única regra.
 */
async function sincronizarSaidasPorConta(grupo: GrupoComConta, modoSync: ModoSync, url: string): Promise<ResultadoSyncSaidas> {
  const medir = criarMedidor('despesas-tempo')
  // A marca é o começo da leitura, não o fim: o que o banco postar enquanto as contas são lidas, uma a uma, entra na janela da próxima.
  const inicio = new Date()
  const tBusca = performance.now()
  const lidas = new Map<string, { conta: ContaDeDespesas; desde: Date }>()
  // O início deste pedido é só o piso: cada conta lê desde a janela dela.
  const resultado = await buscarSaidasOpenFinance(HISTORICO_DESDE, new Date(), { id: grupo.id, cnpj: '' }, [], {
    url,
    escolher: vivas => semDetalheDoBanco(ETIQUETA_DO_LOG, 'Erro ao ler as contas do grupo', async () => {
      const guardadas = await contasGuardadasDoSync(grupo, vivas, 'despesa')
      const janelas = janelasDeDespesas(vivas, guardadas, modoSync === 'completo')
      for (const conta of guardadas) {
        const desde = janelas.get(conta.contaMcpai)
        if (desde) lidas.set(conta.contaMcpai, { conta, desde })
      }
      return janelas
    }),
    aoLer: (contaMcpai, saidas) => semDetalheDoBanco(ETIQUETA_DO_LOG, 'Erro ao gravar as saídas do grupo', async () => {
      const { conta, desde } = lidas.get(contaMcpai)! // só chegam aqui as contas que `escolher` devolveu
      // O extrato inteiro da conta diz o que o banco ainda traz (para a reemissão); só as saídas do "Desde" em diante entram.
      const entram = saidas.filter(s => contaEntraEmDespesas(conta, diaDaSaida(s.data)))
      if (entram.length > 0) {
        const inseridas = await gravarSaidas(grupo.id, entram)
        await absorverReemissoes(grupo.id, inseridas, new Set(saidas.map(s => s.transacaoId)), desde)
      }
      // Marca depois da gravação: se cair no meio, a próxima leitura repete, e o onConflictDoNothing aguenta.
      // `respondido_em <= inicio`: um Salvar durante a leitura (que pode ter zerado a marca de uma conta que voltou a "Sim") não é desfeito por esta gravação.
      await db.update(openFinanceContas).set({ despesaLidaEm: inicio }).where(and(
        eq(openFinanceContas.grupoId, grupo.id), eq(openFinanceContas.contaId, grupo.contaId),
        eq(openFinanceContas.contaMcpai, contaMcpai), lte(openFinanceContas.respondidoEm, inicio),
      ))
    }),
  })
  medir('buscar_mcpai_por_conta', tBusca)
  if (!resultado.ok) return { ok: false, erro: resultado.erro }

  // A marca do grupo segue valendo para o cache de 10 minutos da tela e para o jeito de hoje, se a chave for desligada. Conta pulada = leitura incompleta: não avança.
  const marcaDoGrupo = dataAposSync(inicio, resultado.contasPuladas)
  if (marcaDoGrupo) {
    await db.insert(despesasOfSyncStatus)
      .values({ grupoId: grupo.id, ultimaSincronizacao: marcaDoGrupo })
      .onConflictDoUpdate({ target: despesasOfSyncStatus.grupoId, set: { ultimaSincronizacao: marcaDoGrupo } })
  }
  return { ok: true, contasPuladas: resultado.contasPuladas }
}

/**
 * O que a tela mostra: só consultas ao nosso banco (milissegundos), sem esperar o mcp.ai. A regra do pedágio roda
 * em toda visita para também pegar saídas que já estavam pendentes antes dela existir.
 */
export async function buscarSaidasDoBanco(
  grupo: GrupoDoRegistro,
  fromDate: Date,
  toDate: Date,
  usuarioId: string,
): Promise<{ linhas: SaidaComDetalhes[]; syncStatusAtual: { ultimaSincronizacao: Date } | null }> {
  const medir = criarMedidor('despesas-tempo')
  const tPedagio = performance.now()
  await autoCategorizarPedagioSicoob(grupo.id, usuarioId)
  medir('auto_pedagio', tPedagio)

  const [syncStatusAtual] = await db.select().from(despesasOfSyncStatus).where(eq(despesasOfSyncStatus.grupoId, grupo.id)).limit(1)

  const tLinhas = performance.now()
  const linhasRaw = await db
    .select()
    .from(despesasOpenFinance)
    .where(and(
      eq(despesasOpenFinance.grupoId, grupo.id),
      gte(despesasOpenFinance.data, fromDate),
      lte(despesasOpenFinance.data, toDate),
    ))
    .orderBy(desc(despesasOpenFinance.data))
  medir('consultar_linhas', tLinhas)

  const idsDe = (k: 'lojaId' | 'despesaId' | 'lancadoPorId') => linhasRaw.flatMap(l => l[k] ? [l[k]] : [])
  const rotulos = await rotulosDasSaidas(grupo, { lojaIds: idsDe('lojaId'), despesaIds: idsDe('despesaId'), lancadoPorIds: idsDe('lancadoPorId') })

  const linhas: SaidaComDetalhes[] = linhasRaw.map(l => ({
    ...l,
    lojaNome: l.lojaId ? rotulos.lojaNome.get(l.lojaId) ?? null : null,
    lancadoPorNome: l.lancadoPorId ? rotulos.lancadoPorNome.get(l.lancadoPorId) ?? null : null,
    beneficiario: l.despesaId ? rotulos.beneficiario.get(l.despesaId) ?? null : null,
  }))

  return { linhas, syncStatusAtual: syncStatusAtual ?? null }
}
