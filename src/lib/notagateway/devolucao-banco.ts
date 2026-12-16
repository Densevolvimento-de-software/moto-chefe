import { and, desc, eq, getTableColumns, inArray, sql, type SQL } from 'drizzle-orm'
import { db } from '@/lib/db'
import { notasFiscaisDevolucao, notasFiscaisSaida } from '@/lib/db/schema'
import { indiceDeUnicidade } from '@/lib/erro-pg'
import { notaSaidaDoUsuario } from '@/lib/nota-saida-do-usuario'
import type { NfeConsultada } from '@/lib/notagateway/client'
import { idExternoDevolucao } from '@/lib/notagateway/devolucao'
import { SEM_CNPJ_GRAVADO } from '@/lib/notagateway/emissor-da-nota'
import { filtroDeNfDaConta, grupoDaMesmaConta } from '@/lib/notagateway/nf-viva'
import { emCancelamento, motivoDoStatus, reenviaMesmoNumero } from '@/lib/notagateway/status'
import { proximoSufixo } from '@/lib/notagateway/venda'
import { RecusaUsuario } from '@/lib/resultado-action'

type Executor = Pick<typeof db, 'select' | 'insert' | 'update' | 'delete' | 'transaction'>
type Ambiente = 'Homologacao' | 'Producao'

const INDICE_UMA_VIVA = 'notas_fiscais_devolucao_uma_viva_idx'

export class DevolucaoJaExiste extends Error {
  constructor() {
    super('Já existe uma devolução desta nota')
  }
}

export type ResultadoGravacao = {
  id: string
  idExterno: string
  payload: unknown
  /** Dados da tentativa recusada que o reenvio apagou (para o log de quem chama); null na linha nova. */
  anterior: { status: string; motivoStatus: string | null; numero: string | null } | null
}

type LinhaDoHistorico = { id: string; idExterno: string; status: string; motivoStatus: string | null; numero: string | null; notaOriginalId: string }

/** O id do próximo envio: `reenvia` preenchido quando a última tentativa recusada da MESMA nota se reenvia na mesma linha. */
export type EscolhaDevolucao = { idExterno: string; sufixo: number; reenvia: LinhaDoHistorico | null }

type ChaveDaEscolha = { grupoId: string; vendaNumero: number; ambiente: Ambiente; notaOriginalId: string }

/**
 * A escolha pura, sobre o histórico lido: reenvia a última tentativa recusada (e não denegada) da mesma nota original, ou
 * pega o próximo sufixo livre. `aPartirDe` empurra o sufixo de um id novo (quem chama descobriu que a Nota Gateway já conhece
 * o id); no reenvio ele não vale.
 */
export function escolherDeHistorico(historico: LinhaDoHistorico[], d: Omit<ChaveDaEscolha, 'grupoId'>, aPartirDe = 1): EscolhaDevolucao {
  const proxima = proximoSufixo(historico.map(h => h.idExterno), idExternoDevolucao(d.vendaNumero, 0, d.ambiente))
  const ultima = proxima > 1
    ? historico.find(h => h.idExterno === idExternoDevolucao(d.vendaNumero, proxima - 1, d.ambiente))
    : undefined
  if (ultima && ultima.notaOriginalId === d.notaOriginalId && reenviaMesmoNumero(ultima)) {
    return { idExterno: ultima.idExterno, sufixo: proxima - 1, reenvia: ultima }
  }
  const sufixo = Math.max(proxima, aPartirDe)
  return { idExterno: idExternoDevolucao(d.vendaNumero, sufixo, d.ambiente), sufixo, reenvia: null }
}

function lerHistorico(exec: Pick<typeof db, 'select'>, d: ChaveDaEscolha): Promise<LinhaDoHistorico[]> {
  const t = notasFiscaisDevolucao
  return exec.select({ id: t.id, idExterno: t.idExterno, status: t.status, motivoStatus: t.motivoStatus, numero: t.numero, notaOriginalId: t.notaOriginalId })
    .from(t)
    .where(and(grupoDaMesmaConta(t.grupoId, d.grupoId), eq(t.vendaNumero, d.vendaNumero), eq(t.ambiente, d.ambiente)))
}

/**
 * Qual id o próximo envio usaria, sem gravar nada: serve para perguntar à Nota Gateway pelo id ANTES da transação.
 * O histórico lido é o das devoluções dos grupos da Conta do grupo informado.
 */
export async function escolherDevolucao(exec: Pick<typeof db, 'select'>, d: ChaveDaEscolha, aPartirDe = 1): Promise<EscolhaDevolucao> {
  return escolherDeHistorico(await lerHistorico(exec, d), d, aPartirDe)
}

/**
 * A NF tem cancelamento pedido (a marca, ou o que a Nota Gateway já diz). A devolução que chega sob a trava recusa aqui,
 * em vez de enviar uma segunda venda desfeita à Nota Gateway (#720).
 */
export class CancelamentoEmAndamento extends Error {
  constructor() {
    super('Esta NF tem um cancelamento em andamento. Consulte o resultado antes de emitir a devolução.')
  }
}

/** A escolha feita antes da transação já não vale: outra aba gravou ou reenviou no meio. Nada foi gravado. */
export class DevolucaoMudou extends Error {
  constructor() {
    super('Esta devolução mudou enquanto era preparada. Atualize a tela e tente de novo.')
  }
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
  /** Empurra o sufixo de um id novo (a Nota Gateway já conhece o anterior); ver escolherDeHistorico. */
  aPartirDe?: number
  /** A Conta de quem devolve, no where da trava: a NF de outra Conta não entra (#720). */
  filtroDaConta: SQL | undefined
  /**
   * A escolha que quem chama já conferiu na Nota Gateway. Depois da trava da nota, se a escolha de agora for outra,
   * lança DevolucaoMudou e não grava nada.
   */
  esperado?: { idExterno: string; reenviaId: string | null }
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
 * O histórico lido é o da Conta do grupo informado (o id não leva o grupo). Precisa rodar numa transação de verdade: o FOR UPDATE da nota original só
 * segura a outra aba até o commit. O motivo da recusa anterior se perde no UPDATE: quem chama o registra no log a partir de `anterior`
 * (como gravarEnvio, #347). Número e série da tentativa anterior ficam, como no reenvio da NF de saída.
 *
 * A violação do índice de devolução viva vira DevolucaoJaExiste;
 * qualquer outro erro sobe. O Postgres aborta a transação inteira numa violação, por isso a escrita roda num
 * savepoint (transação aninhada): a transação de quem chama segue utilizável depois da recusa.
 */
export async function gravarDevolucao(tx: Executor, d: EntradaDevolucao): Promise<ResultadoGravacao> {
  const t = notasFiscaisDevolucao
  // Trava a NF original: duas abas na mesma nota se enfileiram aqui, e a segunda relê o histórico já com a primeira
  // linha, esbarrando no índice de devolução viva (e não no id_externo único, que daria erro cru).
  const [original] = await tx.select({ id: notasFiscaisSaida.id, status: notasFiscaisSaida.status, cnpjGrupoId: notasFiscaisSaida.cnpjGrupoId }).from(notasFiscaisSaida)
    .where(and(eq(notasFiscaisSaida.id, d.notaOriginalId), eq(notasFiscaisSaida.grupoId, d.grupoId), d.filtroDaConta)).for('update')
  if (!original) throw new Error('Nota não encontrada')
  // Sem CNPJ, o insert cairia no trigger, que deixa nulo com 2 CNPJs: a devolução não sai sem o emissor da original.
  if (!original.cnpjGrupoId) throw new RecusaUsuario(SEM_CNPJ_GRAVADO)
  // Lido na mesma linha travada: o cancelamento que gravou a marca antes desta devolução a recusa aqui (#720).
  if (emCancelamento(original.status)) throw new CancelamentoEmAndamento()
  const escolha = escolherDeHistorico(await lerHistorico(tx, d), d, d.aPartirDe)
  if (d.esperado && (escolha.idExterno !== d.esperado.idExterno || (escolha.reenvia?.id ?? null) !== d.esperado.reenviaId)) {
    throw new DevolucaoMudou()
  }
  const reenvia = escolha.reenvia

  try {
    return await tx.transaction(async sp => {
      if (reenvia) {
        const payload = d.montar(reenvia.idExterno)
        const [linha] = await sp.update(t)
          .set({
            status: 'Enviando', motivoStatus: null, motivo: d.motivo, payload, emitidaPor: d.emitidaPor,
            chave: null, protocolo: null, linkDanfe: null, linkXml: null, dataAutorizacao: null,
            atualizadoEm: sql`now()` as unknown as Date,
          })
          // O status lido vai no WHERE: a outra aba já reenviou, e a linha deixou de ser recusada.
          .where(and(eq(t.id, reenvia.id), eq(t.grupoId, d.grupoId), eq(t.notaOriginalId, d.notaOriginalId), eq(t.status, reenvia.status)))
          .returning({ id: t.id })
        if (!linha) throw new DevolucaoJaExiste()
        return { id: linha.id, idExterno: reenvia.idExterno, payload, anterior: { status: reenvia.status, motivoStatus: reenvia.motivoStatus, numero: reenvia.numero } }
      }
      const idExterno = escolha.idExterno
      const payload = d.montar(idExterno)
      const [nova] = await sp.insert(t).values({
        notaOriginalId: d.notaOriginalId, grupoId: d.grupoId, cnpjGrupoId: original.cnpjGrupoId, vendaId: d.vendaId, vendaNumero: d.vendaNumero,
        clienteNome: d.clienteNome, chassi: d.chassi, idExterno, ambiente: d.ambiente, status: 'Enviando',
        motivo: d.motivo, payload, emitidaPor: d.emitidaPor,
      }).returning({ id: t.id })
      return { id: nova.id, idExterno, payload, anterior: null }
    })
  } catch (err) {
    if (err instanceof DevolucaoJaExiste || err instanceof DevolucaoMudou) throw err
    if (indiceDeUnicidade(err) === INDICE_UMA_VIVA) throw new DevolucaoJaExiste()
    throw err
  }
}

/**
 * Devoluções com a NF original no join e a Conta de quem pergunta no where (filtroDeNfDaConta): a devolução
 * de NF de outra Conta nem entra, como NF inexistente. É o único lugar com esse join; as leituras abaixo usam este.
 */
function devolucoesDaContaOnde(exec: Pick<typeof db, 'select'>, usuario: Parameters<typeof filtroDeNfDaConta>[0], ...condicoes: SQL[]) {
  return exec.select(getTableColumns(notasFiscaisDevolucao)).from(notasFiscaisDevolucao)
    .innerJoin(notasFiscaisSaida, eq(notasFiscaisSaida.id, notasFiscaisDevolucao.notaOriginalId))
    .where(and(filtroDeNfDaConta(usuario), ...condicoes))
}

/**
 * Devolução que o usuário pode ver, ou null. A Conta da NF original entra já no where desta leitura
 * (a linha de outra Conta nem é carregada); o grupo da venda vem depois, em notaSaidaDoUsuario.
 * Devolução de outra Conta volta null, igual a id inexistente. A devolução
 * de venda apagada continua achável, porque a nota original guarda o seu próprio grupo.
 */
export async function devolucaoDoUsuario(
  usuario: Parameters<typeof notaSaidaDoUsuario>[0], devolucaoId: string, exec: Pick<typeof db, 'select'> = db,
): Promise<typeof notasFiscaisDevolucao.$inferSelect | null> {
  const [devolucao] = await devolucoesDaContaOnde(exec, usuario, eq(notasFiscaisDevolucao.id, devolucaoId)).limit(1)
  if (!devolucao) return null
  return (await notaSaidaDoUsuario(usuario, devolucao.notaOriginalId, exec)) ? devolucao : null
}

/**
 * NF de devolução do CNPJ e do ambiente que cumprem as condições (o número, na consulta de inutilização e de faixa).
 * A série fica com a regra pura de quem chama: a mesma que vale para as notas de saída.
 */
export function devolucoesDoCnpj(exec: Pick<typeof db, 'select'>, cnpjGrupoId: string, ambiente: string, ...condicoes: SQL[]) {
  const t = notasFiscaisDevolucao
  return exec.select({ id: t.id, numero: t.numero, serie: t.serie, status: t.status, motivoStatus: t.motivoStatus }).from(t)
    .where(and(eq(t.cnpjGrupoId, cnpjGrupoId), eq(t.ambiente, ambiente), ...condicoes))
}

/**
 * Devoluções de uma NF de saída, da mais nova para a mais antiga. A Conta da nota original entra no where
 * (o mesmo filtro de devolucaoDoUsuario): nota de outra Conta volta vazia, como nota inexistente.
 */
export function devolucoesDaNota(exec: Pick<typeof db, 'select'>, usuario: Parameters<typeof filtroDeNfDaConta>[0], notaOriginalId: string) {
  return devolucoesDaContaOnde(exec, usuario, eq(notasFiscaisDevolucao.notaOriginalId, notaOriginalId))
    .orderBy(desc(notasFiscaisDevolucao.criadoEm))
}

/**
 * Devoluções das NFs dadas, da Conta de quem pergunta: a NF de outra Conta volta sem nenhuma, como NF inexistente.
 * Só o que a trava do "Cancelar venda" lê (#713).
 */
export async function devolucoesDasNotas(exec: Pick<typeof db, 'select'>, usuario: Parameters<typeof filtroDeNfDaConta>[0], notaIds: string[]) {
  if (!notaIds.length) return []
  const linhas = await devolucoesDaContaOnde(exec, usuario, inArray(notasFiscaisDevolucao.notaOriginalId, notaIds))
  return linhas.map(({ id, notaOriginalId, status, numero, ambiente }) => ({ id, notaOriginalId, status, numero, ambiente }))
}

/** Devoluções que a trava do "Cancelar venda" lê (#713). Desligada a liberação, nenhuma entra: a trava fica como era antes. */
export async function devolucoesDaTravaDaVenda(exec: Pick<typeof db, 'select'>, usuario: Parameters<typeof filtroDeNfDaConta>[0], notaIds: string[], ligada: boolean) {
  return ligada ? devolucoesDasNotas(exec, usuario, notaIds) : []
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
