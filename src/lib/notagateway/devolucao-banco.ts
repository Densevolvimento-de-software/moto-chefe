import { and, desc, eq, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { notasFiscaisDevolucao } from '@/lib/db/schema'
import { indiceDeUnicidade } from '@/lib/erro-pg'
import { notaSaidaDoUsuario } from '@/lib/nota-saida-do-usuario'
import type { NfeConsultada } from '@/lib/notagateway/client'
import { idExternoDevolucao } from '@/lib/notagateway/devolucao'
import { motivoDoStatus, reenviaMesmoNumero } from '@/lib/notagateway/status'

type Executor = Pick<typeof db, 'select' | 'insert' | 'update' | 'delete' | 'transaction'>
type Ambiente = 'Homologacao' | 'Producao'

const INDICE_UMA_VIVA = 'notas_fiscais_devolucao_uma_viva_idx'

export class DevolucaoJaExiste extends Error {
  constructor() {
    super('Já existe uma devolução desta nota')
  }
}

/**
 * Prefixo do id externo da devolução desta venda e ambiente, para achar o maior sufixo já usado.
 * Mesma regra de proximaTentativa (venda.ts): contar linhas repetiria um id que já existe.
 */
function proximaTentativaDaDevolucao(idsExistentes: string[], vendaNumero: number, ambiente: Ambiente): number {
  const prefixo = idExternoDevolucao(vendaNumero, 0, ambiente).slice(0, -1)
  const usados = idsExistentes
    .filter(id => id.startsWith(prefixo))
    .map(id => Number(id.slice(prefixo.length)))
    .filter(n => Number.isInteger(n) && n > 0)
  return (usados.length ? Math.max(...usados) : 0) + 1
}

export type EntradaDevolucao = {
  notaOriginalId: string
  grupoId: string
  vendaId: string | null
  vendaNumero: number
  clienteNome: string
  chassi: string | null
  ambiente: Ambiente
  motivo: string
  emitidaPor: string
  /** Monta o payload com o id externo escolhido aqui (o id novo ou o da tentativa recusada que se reenvia). */
  montar: (idExterno: string) => unknown
}

/**
 * Grava a devolução como "Enviando", antes de qualquer envio à Nota Gateway. Roda na transação de quem chama.
 *
 * O id externo sai do histórico da venda e do ambiente (o id é único no banco inteiro, e uma venda pode ter
 * mais de uma NF original). A última tentativa recusada, e não denegada, da MESMA nota original se reenvia na
 * mesma linha e com o mesmo id (reenviaMesmoNumero, status.ts); nos demais casos, id novo. O reenvio é um
 * UPDATE com o status lido no WHERE: em duas abas ao mesmo tempo só uma vence, e a outra recebe DevolucaoJaExiste.
 *
 * O histórico lido é só o do grupo informado. A violação do índice de devolução viva vira DevolucaoJaExiste;
 * qualquer outro erro sobe. O Postgres aborta a transação inteira numa violação, por isso a escrita roda num
 * savepoint (transação aninhada): a transação de quem chama segue utilizável depois da recusa.
 */
export async function gravarDevolucao(tx: Executor, d: EntradaDevolucao): Promise<{ id: string; idExterno: string; payload: unknown }> {
  const t = notasFiscaisDevolucao
  const historico = await tx.select({ id: t.id, idExterno: t.idExterno, status: t.status, motivoStatus: t.motivoStatus, notaOriginalId: t.notaOriginalId })
    .from(t)
    .where(and(eq(t.grupoId, d.grupoId), eq(t.vendaNumero, d.vendaNumero), eq(t.ambiente, d.ambiente)))
  const proxima = proximaTentativaDaDevolucao(historico.map(h => h.idExterno), d.vendaNumero, d.ambiente)
  const ultima = proxima > 1
    ? historico.find(h => h.idExterno === idExternoDevolucao(d.vendaNumero, proxima - 1, d.ambiente))
    : undefined
  const reenvia = ultima && ultima.notaOriginalId === d.notaOriginalId && reenviaMesmoNumero(ultima) ? ultima : undefined

  try {
    return await tx.transaction(async sp => {
      if (reenvia) {
        const payload = d.montar(reenvia.idExterno)
        const [linha] = await sp.update(t)
          .set({
            status: 'Enviando', motivoStatus: null, motivo: d.motivo, payload, emitidaPor: d.emitidaPor,
            numero: null, serie: null, chave: null, protocolo: null, linkDanfe: null, linkXml: null, dataAutorizacao: null,
            atualizadoEm: sql`now()` as unknown as Date,
          })
          // O status lido vai no WHERE: a outra aba já reenviou, e a linha deixou de ser recusada.
          .where(and(eq(t.id, reenvia.id), eq(t.grupoId, d.grupoId), eq(t.notaOriginalId, d.notaOriginalId), eq(t.status, reenvia.status)))
          .returning({ id: t.id })
        if (!linha) throw new DevolucaoJaExiste()
        return { id: linha.id, idExterno: reenvia.idExterno, payload }
      }
      const idExterno = idExternoDevolucao(d.vendaNumero, proxima, d.ambiente)
      const payload = d.montar(idExterno)
      const [nova] = await sp.insert(t).values({
        notaOriginalId: d.notaOriginalId, grupoId: d.grupoId, vendaId: d.vendaId, vendaNumero: d.vendaNumero,
        clienteNome: d.clienteNome, chassi: d.chassi, idExterno, ambiente: d.ambiente, status: 'Enviando',
        motivo: d.motivo, payload, emitidaPor: d.emitidaPor,
      }).returning({ id: t.id })
      return { id: nova.id, idExterno, payload }
    })
  } catch (err) {
    if (err instanceof DevolucaoJaExiste) throw err
    if (indiceDeUnicidade(err) === INDICE_UMA_VIVA) throw new DevolucaoJaExiste()
    throw err
  }
}

/**
 * Devolução que o usuário pode ver, ou null. A permissão é a da NF de saída original (notaSaidaDoUsuario):
 * Conta no where e grupo da venda. Devolução de outra Conta volta null, igual a id inexistente. A devolução
 * de venda apagada continua achável, porque a nota original guarda o seu próprio grupo.
 */
export async function devolucaoDoUsuario(
  usuario: Parameters<typeof notaSaidaDoUsuario>[0], devolucaoId: string, exec: Pick<typeof db, 'select'> = db,
): Promise<typeof notasFiscaisDevolucao.$inferSelect | null> {
  const [linha] = await exec.select().from(notasFiscaisDevolucao).where(eq(notasFiscaisDevolucao.id, devolucaoId)).limit(1)
  if (!linha) return null
  return (await notaSaidaDoUsuario(usuario, linha.notaOriginalId, exec)) ? linha : null
}

/**
 * Devoluções de uma NF de saída, da mais nova para a mais antiga. Quem chama já provou que a nota é do
 * usuário (notaSaidaDoUsuario); esta função não filtra Conta.
 */
export function devolucoesDaNota(exec: Pick<typeof db, 'select'>, notaOriginalId: string) {
  return exec.select().from(notasFiscaisDevolucao)
    .where(eq(notasFiscaisDevolucao.notaOriginalId, notaOriginalId))
    .orderBy(desc(notasFiscaisDevolucao.criadoEm))
}

/**
 * Grava o retorno da Nota Gateway na devolução, e só nela: venda, moto e pedido ficam como estão.
 * Como o aplicarRetorno da NF de saída, não há trava contra resposta atrasada: o status que chega vale.
 * Resposta sem data não apaga a data de autorização já gravada.
 */
export async function aplicarRetornoDevolucao(exec: Pick<typeof db, 'update'>, devolucaoId: string, n: NfeConsultada): Promise<void> {
  await exec.update(notasFiscaisDevolucao).set({
    status: n.status,
    motivoStatus: motivoDoStatus(n),
    numero: n.numero, serie: n.serie, chave: n.chave, protocolo: n.protocolo,
    linkDanfe: n.linkDanfe, linkXml: n.linkXml,
    ...(n.dataAutorizacao ? { dataAutorizacao: new Date(n.dataAutorizacao) } : {}),
    atualizadoEm: sql`now()` as unknown as Date,
  }).where(eq(notasFiscaisDevolucao.id, devolucaoId))
}
