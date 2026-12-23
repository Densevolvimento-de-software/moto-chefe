// Ligar e soltar um PIX recebido do seu alvo (venda, OS, pedido ou venda de peça). As duas telas que
// fazem isso, a conciliação da venda e a /pix-mcp, gravam por aqui: o PIX só no grupo dado, nunca por cima.
import { and, eq, isNull, ne, or } from 'drizzle-orm'
import type { GrupoComConta } from './acesso-grupo'
import { custoDoPixVinculado, taxaDoPix } from './custo-pix'
import { custosDoPixDoGrupo } from './custo-pix-da-conta'
import { db } from './db'
import { pixRecebimentosMcp } from './db/schema'
import { COMPLETA_FORCADA, type ForcadaQueOPixCompleta } from './conciliacao-status'
import type { AlvoConciliacao } from './conciliacao-alvo'
import { ehTransferenciaInterna } from './pix-internos'
import { forcadasPixComCustoDoPedido } from './alvo-da-conciliacao'
import { RecusaUsuario } from './resultado-action'
import { ehUuid } from './uuid'
import { desfazerForcadaEDesvincular, desvincularNaTrava, forcadaQueOItemCompleta, PIX_NAO_ENCONTRADO, pixDoBanco, pixDoGrupo } from './vinculo-na-trava'

// Decisão do Luis (18/11/2026): trocar o vínculo é desvincular e vincular de novo.
const PIX_JA_VINCULADO = 'Este PIX já está vinculado. Desvincule antes de vincular de novo.'
const PIX_JA_INTERNO = 'Este PIX já é reconhecido como transferência interna'
const PIX_INTERNO = 'Essa transferência é interna (maquininha/conta do próprio grupo) e não pode ser conciliada com uma venda'

/** Um alvo só: os outros ids ficam nulos. */
export type VinculoPix =
  | { tipo: 'venda'; vendaId: string }
  | { tipo: 'os'; osId: string }
  | { tipo: 'pedido'; pedidoId: string }
  | { tipo: 'peca'; pecaVendaId: string }
  // Transferência entre contas do próprio grupo: não é venda, não liga a nenhum alvo e não tem custo de PIX.
  | { tipo: 'interna' }


// `forcadasComCusto`: forçadas de PIX com custo do pedido, cuja parte coberta deixa de contar (#93), para a tela avisar.
export async function vincularPix(pixId: string, grupo: GrupoComConta, vinculo: VinculoPix, porId: string): Promise<{ forcadasComCusto: number }> {
  const grupoId = grupo.id
  const [pix] = ehUuid(pixId)
    ? await db.select({ pagadorNome: pixRecebimentosMcp.pagadorNome, tipo: pixRecebimentosMcp.tipoCorrespondencia, valor: pixRecebimentosMcp.valor, tipoOperacao: pixRecebimentosMcp.tipoOperacao, contaMcpai: pixRecebimentosMcp.contaId })
      .from(pixRecebimentosMcp).where(pixDoGrupo(pixId, grupoId)).limit(1)
    : []
  if (!pix) throw new RecusaUsuario(PIX_NAO_ENCONTRADO)
  if (pix.tipo) throw new RecusaUsuario(PIX_JA_VINCULADO)
  // O reconhecido pelo nome já conta como interno sem vínculo; marcá-lo à mão não muda nada.
  if (ehTransferenciaInterna(pix.pagadorNome)) throw new RecusaUsuario(vinculo.tipo === 'interna' ? PIX_JA_INTERNO : PIX_INTERNO)

  // A taxa é a de agora, a da conta do PIX no fluxo por conta ou a do grupo; o que se grava não muda se ela mudar depois. Interna não é venda: sem custo.
  const custo = vinculo.tipo === 'interna'
    ? { valorBruto: null, custoPix: null, custoPixTaxa: null }
    : custoDoPixVinculado(pix.tipoOperacao, Number(pix.valor), taxaDoPix(await custosDoPixDoGrupo(grupo), pix.contaMcpai))
  const ligados = await db.update(pixRecebimentosMcp)
    .set({
      tipoCorrespondencia: vinculo.tipo,
      vendaId:      vinculo.tipo === 'venda'  ? vinculo.vendaId     : null,
      osId:         vinculo.tipo === 'os'     ? vinculo.osId        : null,
      pedidoId:     vinculo.tipo === 'pedido' ? vinculo.pedidoId    : null,
      pecaVendaId:  vinculo.tipo === 'peca'   ? vinculo.pecaVendaId : null,
      lancadoPorId: porId,
      lancadoEm:    new Date(),
      valorBruto:   custo.valorBruto === null ? null : String(custo.valorBruto),
      custoPix:     custo.custoPix === null ? null : String(custo.custoPix),
      custoPixTaxa: custo.custoPixTaxa === null ? null : String(custo.custoPixTaxa),
    })
    .where(and(pixDoGrupo(pixId, grupoId), isNull(pixRecebimentosMcp.tipoCorrespondencia)))
    .returning({ id: pixRecebimentosMcp.id })
  // Outro clique ligou o PIX entre a leitura e a gravação.
  if (ligados.length === 0) throw new RecusaUsuario(PIX_JA_VINCULADO)
  const comCustoNoPedido = vinculo.tipo === 'pedido' && (custo.custoPix ?? 0) > 0
  return { forcadasComCusto: comCustoNoPedido ? await forcadasPixComCustoDoPedido(vinculo.pedidoId, grupoId) : 0 }
}

/** O PIX, só no grupo, está marcado à mão como transação interna. */
export async function ehPixMarcadoComoInterno(pixId: string, grupoId: string): Promise<boolean> {
  if (!ehUuid(pixId)) return false
  const [pix] = await db.select({ tipo: pixRecebimentosMcp.tipoCorrespondencia }).from(pixRecebimentosMcp).where(pixDoGrupo(pixId, grupoId)).limit(1)
  return pix?.tipo === 'interna'
}

// Interna não tem alvo, então alvo nulo não basta para dizer que o PIX está livre: sem a condição no `where`, quem
// desvincula um PIX livre (com a checagem feita antes) solta a interna que o admin marcou no meio. Sem isto, a
// função recusa a interna mesmo que a action não tenha checado.
const naoInterna = or(isNull(pixRecebimentosMcp.tipoCorrespondencia), ne(pixRecebimentosMcp.tipoCorrespondencia, 'interna'))!

/** Desvincula o PIX do banco com a forçada parcial conferida na trava do alvo (vinculo-na-trava). Interna só sai com `podeDesmarcarInterna`. */
export async function desvincularPix(pixId: string, grupoId: string, fraseSeCompleta = COMPLETA_FORCADA, podeDesmarcarInterna = false): Promise<void> {
  await desvincularNaTrava(pixDoBanco(pixId, grupoId, podeDesmarcarInterna ? undefined : naoInterna), grupoId, fraseSeCompleta)
}

/** Desfaz as forçadas parciais que este PIX completa e o solta (B2 da #92). Devolve o alvo, para revalidar as telas. Interna não tem forçada. */
export const desfazerForcadaEDesvincularPix = (pixId: string, grupoId: string, resumoVisto: unknown): Promise<AlvoConciliacao | null> =>
  desfazerForcadaEDesvincular(pixDoBanco(pixId, grupoId, naoInterna), grupoId, resumoVisto)

/** O que a caixa da /pix-mcp mostra das forçadas parciais que este PIX completa; null se nenhuma (ou outra Conta). */
export const forcadaQueOPixCompleta = (pixId: string, grupoId: string): Promise<ForcadaQueOPixCompleta | null> =>
  forcadaQueOItemCompleta(pixDoBanco(pixId, grupoId), grupoId)
