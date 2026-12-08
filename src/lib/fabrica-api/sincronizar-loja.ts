/**
 * Grava no MOVA a leitura da API da fábrica de UMA loja. O grupo de toda linha sai de lojas.grupo_id,
 * lido aqui no servidor; o upsert e a troca de itens só tocam a loja (e o grupo) sincronizada.
 * Quem chama (cron, botão) decide a quem a loja pertence; este módulo não confia em grupo recebido.
 */
import { and, eq } from 'drizzle-orm'
import type { db } from '../db'
import { fabricaApiSyncLoja, fabricaDocumentoItens, fabricaDocumentos, lojas } from '../db/schema'
import { ErroFabricaApi, type ClienteFabricaApi } from './cliente'
import {
  cancelado, chegou, docDeGarantia, docDePedido, itensDeGarantia, itensDePedido,
  type DocumentoFabrica, type ItemDocumentoFabrica,
} from './normalizar'

export type ResultadoSyncLoja = { status: 'ok' | 'erro'; documentos: number; detalhesLidos: number; linhaDeBase: boolean; erro?: string }
type Exec = Pick<typeof db, 'select' | 'insert' | 'update' | 'execute' | 'transaction'>

const ERRO_LOJA = 'Loja não encontrada'
const ERRO_GRAVAR = 'Erro ao gravar a leitura da fábrica'

export type EstadoGravado = { status: string; anteriorAIntegracao: boolean; detalheLidoEm: Date | null }

/**
 * Decide, para um documento lido da listagem, se ele é anterior à integração e se o detalhe (itens)
 * precisa ser lido. `gravado` é o que já está no banco (null se o documento é novo).
 * - Anterior fica anterior para sempre e nunca relê o detalhe.
 * - Na linha de base, documento novo que já chegou ou foi cancelado vira anterior, sem detalhe.
 * - Fora isso, lê o detalhe se o documento é novo, mudou de status, ainda não teve o detalhe lido ou segue
 *   aberto (nem chegou nem foi cancelado: os itens podem mudar). Chegou/cancelado sem mudança e com o
 *   detalhe já lido não é relido.
 */
export function decidirLeitura(gravado: EstadoGravado | null, status: string, linhaDeBase: boolean): { anteriorAIntegracao: boolean; lerDetalhe: boolean } {
  if (gravado?.anteriorAIntegracao) return { anteriorAIntegracao: true, lerDetalhe: false }
  if (!gravado) {
    if (linhaDeBase && (chegou(status) || cancelado(status))) return { anteriorAIntegracao: true, lerDetalhe: false }
    return { anteriorAIntegracao: false, lerDetalhe: true }
  }
  const aberto = !chegou(status) && !cancelado(status)
  return { anteriorAIntegracao: false, lerDetalhe: gravado.status !== status || gravado.detalheLidoEm === null || aberto }
}

/** Só a mensagem do ErroFabricaApi (já sem chave nem texto do driver); qualquer outro erro vira texto fixo. */
export function mensagemDeErroSync(e: unknown): string {
  return e instanceof ErroFabricaApi ? e.message : ERRO_GRAVAR
}

const chave = (tipo: string, numero: number) => `${tipo}:${numero}`
const dinheiro = (v: number | null) => (v === null || v === undefined ? null : String(v))

// A API devolve "YYYY-MM-DD HH:MM:SS" em Brasília; a coluna é timestamp sem fuso, então guardamos o
// relógio como veio (lido como UTC só para não deslocar).
function criadoNaFabrica(s: string): Date | null {
  const d = new Date(`${s.trim().replace(' ', 'T')}Z`)
  return Number.isNaN(d.getTime()) ? null : d
}

// Devolve o id só se a linha entrou ou foi atualizada; se o setWhere a barrou (linha da loja com outro
// grupo), devolve null e nada mais é gravado nem contado. Quando o detalhe vai ser relido, zera
// detalhe_lido_em: se a leitura do detalhe falhar, a próxima volta relê (o status novo já estaria gravado).
async function gravarDocumento(
  exec: Exec, grupoId: string, lojaId: string, doc: DocumentoFabrica, anteriorAIntegracao: boolean, lerDetalhe: boolean,
): Promise<string | null> {
  const [linha] = await exec.insert(fabricaDocumentos).values({
    grupoId, lojaId, tipo: doc.tipo, numero: doc.numero, status: doc.status,
    statusPagamento: doc.statusPagamento, tipoEntrega: doc.tipoEntrega, codigoRastreio: doc.codigoRastreio,
    valorTotal: dinheiro(doc.valorTotal), criadoNaFabrica: criadoNaFabrica(doc.criadoNaFabrica), anteriorAIntegracao,
  }).onConflictDoUpdate({
    target: [fabricaDocumentos.lojaId, fabricaDocumentos.tipo, fabricaDocumentos.numero],
    // Nunca reescreve visto_em nem anterior_a_integracao.
    set: {
      status: doc.status, statusPagamento: doc.statusPagamento, codigoRastreio: doc.codigoRastreio,
      valorTotal: dinheiro(doc.valorTotal), atualizadoEm: new Date(),
      ...(lerDetalhe ? { detalheLidoEm: null } : {}),
    },
    setWhere: and(eq(fabricaDocumentos.lojaId, lojaId), eq(fabricaDocumentos.grupoId, grupoId)),
  }).returning({ id: fabricaDocumentos.id })
  return linha?.id ?? null
}

async function substituirItens(exec: Exec, grupoId: string, lojaId: string, documentoId: string, itens: ItemDocumentoFabrica[]) {
  await exec.transaction(async tx => {
    await tx.delete(fabricaDocumentoItens).where(eq(fabricaDocumentoItens.documentoId, documentoId))
    if (itens.length > 0) {
      await tx.insert(fabricaDocumentoItens).values(itens.map(i => ({
        documentoId, posicao: i.posicao, produtoId: i.produtoId, produtoNome: i.produtoNome,
        quantidade: i.quantidade, precoUnitario: dinheiro(i.precoUnitario), status: i.status,
        chassi: i.chassi, notaFiscal: i.notaFiscal, descricao: i.descricao,
      })))
    }
    await tx.update(fabricaDocumentos).set({ detalheLidoEm: new Date() }).where(and(
      eq(fabricaDocumentos.id, documentoId), eq(fabricaDocumentos.lojaId, lojaId), eq(fabricaDocumentos.grupoId, grupoId),
    ))
  })
}

async function registrarResultado(
  exec: Exec, grupoId: string, lojaId: string,
  r: { status: 'ok' | 'erro'; erro: string | null; documentos: number; gravaLinhaDeBase: boolean },
) {
  const agora = new Date()
  await exec.insert(fabricaApiSyncLoja).values({
    lojaId, grupoId, status: r.status, erro: r.erro, documentos: r.documentos, executadoEm: agora,
    linhaDeBaseEm: r.gravaLinhaDeBase ? agora : null,
  }).onConflictDoUpdate({
    target: fabricaApiSyncLoja.lojaId,
    // linha_de_base_em só entra quando esta leitura fechou a linha de base; erro não a apaga.
    set: { status: r.status, erro: r.erro, documentos: r.documentos, executadoEm: agora, ...(r.gravaLinhaDeBase ? { linhaDeBaseEm: agora } : {}) },
    setWhere: and(eq(fabricaApiSyncLoja.lojaId, lojaId), eq(fabricaApiSyncLoja.grupoId, grupoId)),
  })
}

/**
 * Lê pedidos e garantias da loja na fábrica e grava. Erro de leitura ou de gravação não lança: fica em
 * fabrica_api_sync_loja (só a mensagem do ErroFabricaApi; qualquer outro erro vira texto fixo) e o que já
 * foi gravado permanece. Erro num documento não interrompe os demais. Só lança se nem o registro do erro puder ser gravado.
 */
export async function sincronizarLojaFabricaApi(exec: Exec, lojaId: string, cliente: ClienteFabricaApi): Promise<ResultadoSyncLoja> {
  const [loja] = await exec.select({ grupoId: lojas.grupoId }).from(lojas).where(eq(lojas.id, lojaId))
  if (!loja) return { status: 'erro', documentos: 0, detalhesLidos: 0, linhaDeBase: false, erro: ERRO_LOJA }
  const grupoId = loja.grupoId

  const [anterior] = await exec.select({ linhaDeBaseEm: fabricaApiSyncLoja.linhaDeBaseEm }).from(fabricaApiSyncLoja)
    .where(and(eq(fabricaApiSyncLoja.lojaId, lojaId), eq(fabricaApiSyncLoja.grupoId, grupoId)))
  const linhaDeBase = !anterior?.linhaDeBaseEm

  let documentos = 0
  let detalhesLidos = 0
  let primeiroErro: string | null = null
  let upsertsCompletos = true
  let lidos: { doc: DocumentoFabrica; id: number }[]
  let gravados: Map<string, EstadoGravado>
  try {
    gravados = new Map((await exec.select({
      tipo: fabricaDocumentos.tipo, numero: fabricaDocumentos.numero, status: fabricaDocumentos.status,
      anteriorAIntegracao: fabricaDocumentos.anteriorAIntegracao, detalheLidoEm: fabricaDocumentos.detalheLidoEm,
    }).from(fabricaDocumentos).where(and(eq(fabricaDocumentos.lojaId, lojaId), eq(fabricaDocumentos.grupoId, grupoId))))
      .map(g => [chave(g.tipo, g.numero), g]))
    const pedidos = await cliente.listarPedidos()
    const garantias = await cliente.listarGarantias()
    lidos = [
      ...pedidos.map(p => ({ doc: docDePedido(p), id: p.id })),
      ...garantias.map(g => ({ doc: docDeGarantia(g), id: g.id })),
    ]
  } catch (e) {
    // Sem as duas listagens nada pôde ser classificado: a linha de base continua aberta.
    const erro = mensagemDeErroSync(e)
    await registrarResultado(exec, grupoId, lojaId, { status: 'erro', erro, documentos, gravaLinhaDeBase: false })
    return { status: 'erro', documentos, detalhesLidos, linhaDeBase, erro }
  }

  // Cada documento tem o seu try/catch: um detalhe que falha (404, 500, resposta inesperada) ou uma
  // gravação que falha não impede os demais. O primeiro erro fica registrado.
  for (const { doc, id } of lidos) {
    let gravouDocumento = false
    try {
      const decisao = decidirLeitura(gravados.get(chave(doc.tipo, doc.numero)) ?? null, doc.status, linhaDeBase)
      const documentoId = await gravarDocumento(exec, grupoId, lojaId, doc, decisao.anteriorAIntegracao, decisao.lerDetalhe)
      gravouDocumento = true
      if (!documentoId) continue
      documentos++
      if (decisao.lerDetalhe) {
        const itens = doc.tipo === 'compra' ? itensDePedido(await cliente.detalhePedido(id)) : itensDeGarantia(await cliente.detalheGarantia(id))
        await substituirItens(exec, grupoId, lojaId, documentoId, itens)
        detalhesLidos++
      }
    } catch (e) {
      if (!gravouDocumento) upsertsCompletos = false
      primeiroErro ??= mensagemDeErroSync(e)
    }
  }

  // A linha de base fecha quando as duas listagens foram lidas e todo documento listado foi gravado
  // (já classificado como anterior ou não), mesmo que algum detalhe tenha falhado: a releitura cuida dele.
  const fechouLinhaDeBase = linhaDeBase && upsertsCompletos
  const status = primeiroErro ? 'erro' : 'ok'
  await registrarResultado(exec, grupoId, lojaId, { status, erro: primeiroErro, documentos, gravaLinhaDeBase: fechouLinhaDeBase })
  return primeiroErro
    ? { status, documentos, detalhesLidos, linhaDeBase, erro: primeiroErro }
    : { status, documentos, detalhesLidos, linhaDeBase }
}
