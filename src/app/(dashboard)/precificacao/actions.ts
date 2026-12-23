'use server'
import { db } from '@/lib/db'
import { precificacaoLoja, configuracaoTaxas, configuracaoTaxasLoja, lojas } from '@/lib/db/schema'
import { getUsuarioLogado } from '@/lib/auth'
import { getGrupoAtivo } from '@/lib/grupo'
import { eq, and, inArray, sql } from 'drizzle-orm'
import { revalidatePath } from 'next/cache'
import { PRECO_NAO_ENCONTRADO, salvarPadraoSimulador, salvarPrecoDoModelo } from '@/lib/precificacao-modelos'
import { ehPadraoSimulador } from '@/lib/simulador-padrao'
import { ehMatrizDePlanilha } from '@/lib/planilha-precos'
import { acao, RecusaUsuario } from '@/lib/resultado-action'
import { gravarImportacao, previaDaImportacao } from '@/lib/importar-precos'
import { CUSTO_PIX_FORA_DA_FAIXA, CUSTO_PIX_POR_CONTA, lerCustoPixTaxa } from '@/lib/custo-pix'
import { grupoNoFluxoPorConta } from '@/lib/open-finance-sync-por-conta'
import { lerEntradasMinimas } from '@/lib/entrada-minima-reserva'
import { lojasDaConta } from '@/lib/conta'
import { exigirLojaEditavel } from '@/lib/taxas-da-loja'
import { travarPrecificacaoDaLoja } from '@/lib/tabela-preco-padrao'
import { ehUuid } from '@/lib/uuid'
import { copiarPrecos, previaDaCopia } from '@/lib/copiar-precos-loja'
import { CHAVE_COPIAR_PRECOS_LOJAS } from '@/lib/liberacao-gradual-lista'
import { exigirLiberacaoAcao } from '@/lib/liberacao-gradual-uso'

const ADMINS = ['admin_geral', 'admin_socio']

async function adminLogado() {
  const u = await getUsuarioLogado()
  if (!ADMINS.includes(u.papel)) throw new RecusaUsuario('Sem permissão')
  return u
}

async function checarAdmin() {
  return getGrupoAtivo(await adminLogado())
}

/** Sócio no grupo ativo e a loja onde a ação grava, conferida no servidor; a recusa é `RecusaUsuario`. */
async function adminDaLoja(lojaId: unknown) {
  const grupo = await checarAdmin()
  return { grupo, lojaId: await exigirLojaEditavel(db, grupo, lojaId) }
}

export type TaxasPayload = {
  taxasCartao: Record<string, number>
  taxasDebito: Record<string, number>
  taxasLink: Record<string, number>
  taxasFinanciamento: Record<string, number>
  freteValorKm: string
  freteKmGratis: number
  freteValorFixo: string
  imposto: string
  /**
   * Custo do PIX em fração (0.002 = 0,20%). É do grupo, não da loja (#634). Ausente não mexe no custo do grupo; no grupo que lê o
   * Open Finance por conta (`grupoNoFluxoPorConta`) o custo é de cada conta e o servidor recusa o campo (PR10a).
   */
  custoPixTaxa?: string
}

/** O que a tela recebe: igual ao pedido, mas o custo do PIX é `null` no grupo no fluxo por conta, onde a aba PIX só avisa e o Salvar não o manda. */
export type TaxasDaTela = Omit<TaxasPayload, 'custoPixTaxa'> & { custoPixTaxa: string | null }

/**
 * O custo do PIX do pedido, na faixa: `undefined` se o campo não veio (o custo do grupo não muda). No grupo no fluxo por conta o campo
 * é recusado, mesmo válido: quem o manda tem a tela de antes da conversão aberta, e a recusa diz por que nada foi gravado.
 */
async function lerCustoPixDoPedido(grupoId: string, campo: unknown): Promise<number | undefined> {
  if (campo === undefined) return undefined
  if (await grupoNoFluxoPorConta(grupoId)) throw new RecusaUsuario(CUSTO_PIX_POR_CONTA)
  const custoPixTaxa = lerCustoPixTaxa(campo)
  if (custoPixTaxa === null) throw new RecusaUsuario(CUSTO_PIX_FORA_DA_FAIXA)
  return custoPixTaxa
}

/**
 * Taxas, frete e imposto vão para a loja escolhida (#882); o custo do PIX, se veio, para o grupo ativo, na mesma transação. A loja precisa ser
 * ativa, do grupo ativo e da Conta dele; qualquer outra recebe "Loja não encontrada".
 */
export async function salvarTaxasAction(lojaId: string, data: TaxasPayload) {
  return acao(async () => {
    const grupo = await checarAdmin()
    const custoPixTaxa = await lerCustoPixDoPedido(grupo.id, data.custoPixTaxa)
    // Só os campos do formulário; a loja é a conferida na transação e o grupo é sempre o ativo do servidor.
    const taxas = {
      taxasCartao: data.taxasCartao,
      taxasDebito: data.taxasDebito,
      taxasLink: data.taxasLink,
      taxasFinanciamento: data.taxasFinanciamento,
      freteValorKm: data.freteValorKm,
      freteKmGratis: data.freteKmGratis,
      freteValorFixo: data.freteValorFixo,
      imposto: data.imposto,
    } satisfies Omit<typeof configuracaoTaxasLoja.$inferInsert, 'lojaId' | 'padraoSimulador' | 'atualizadoEm'>
    await db.transaction(async tx => {
      const loja = await exigirLojaEditavel(tx, grupo, lojaId)
      await tx
        .insert(configuracaoTaxasLoja)
        .values({ lojaId: loja, ...taxas })
        .onConflictDoUpdate({
          target: configuracaoTaxasLoja.lojaId,
          set: { ...taxas, atualizadoEm: sql`NOW()` },
          setWhere: eq(configuracaoTaxasLoja.lojaId, loja),
        })
      if (custoPixTaxa !== undefined) {
        await tx
          .insert(configuracaoTaxas)
          .values({ grupoId: grupo.id, custoPixTaxa: String(custoPixTaxa) })
          .onConflictDoUpdate({
            target: configuracaoTaxas.grupoId,
            set: { custoPixTaxa: String(custoPixTaxa), atualizadoEm: sql`NOW()` },
            setWhere: eq(configuracaoTaxas.grupoId, grupo.id),
          })
      }
    })
    revalidatePath('/precificacao')
    revalidatePath('/simulador')
    revalidatePath('/financeiro')
  })
}

/**
 * Entrada mínima da reserva (#283): grava a porcentagem de cada loja do pedido, tudo ou nada. A loja
 * precisa ser ativa, do grupo ativo e da Conta dele (a tela só lista as ativas); loja de outra Conta, desativada
 * e id que não existe recebem a mesma frase.
 */
export async function salvarEntradaMinimaReservaAction(entradas: unknown) {
  return acao(async () => {
    const grupo = await checarAdmin()
    const lidas = lerEntradasMinimas(entradas)
    if (!lidas) throw new RecusaUsuario('Informe a entrada mínima de cada loja como número inteiro de 0 a 100')
    await db.transaction(async tx => {
      for (const { lojaId, pct } of lidas) {
        const campos = { entradaMinimaReservaPct: pct } satisfies Pick<typeof lojas.$inferInsert, 'entradaMinimaReservaPct'>
        const gravadas = await tx.update(lojas).set(campos)
          .where(and(eq(lojas.id, lojaId), eq(lojas.grupoId, grupo.id), eq(lojas.ativa, true), inArray(lojas.id, lojasDaConta(grupo.contaId))))
          .returning({ id: lojas.id })
        if (gravadas.length === 0) throw new RecusaUsuario('Loja não encontrada')
      }
    })
    revalidatePath('/precificacao')
  })
}

/** Grava o preço de um modelo na loja escolhida (#882); ver salvarPrecoDoModelo. */
export async function salvarPrecoAction(lojaId: string, data: {
  precId?: string | null
  nome: string
  valorMinimo: string
  custo?: string
  /** Total em 12x do padrão 'avista_12x': ausente não mexe; vazio ou zero limpa. */
  valor12x?: string
}) {
  return acao(async () => {
    const { grupo, lojaId: loja } = await adminDaLoja(lojaId)
    await salvarPrecoDoModelo({ id: loja, contaId: grupo.contaId }, data)
    revalidatePath('/precificacao')
    revalidatePath('/simulador')
  })
}

/** Padrão do Simulador da loja escolhida (#882); a loja é conferida como em salvarTaxasAction. */
export async function salvarPadraoSimuladorAction(lojaId: string, padrao: string) {
  return acao(async () => {
    const grupo = await checarAdmin()
    if (!ehPadraoSimulador(padrao)) throw new RecusaUsuario('Padrão inválido')
    await db.transaction(async tx => {
      const loja = await exigirLojaEditavel(tx, grupo, lojaId)
      await salvarPadraoSimulador(loja, padrao, tx)
    })
    revalidatePath('/precificacao')
    revalidatePath('/simulador')
  })
}

/**
 * Muda o preço (a linha) da loja; id de outra loja, de outra Conta ou inexistente recebe a mesma frase. Segura a trava de preços da loja,
 * a mesma da importação e da cópia entre lojas (#932): a mudança não entra no meio de uma cópia.
 */
async function mudarPrecoDaLoja(lojaId: unknown, id: string, mudar: (tx: Pick<typeof db, 'update' | 'delete'>, loja: string) => Promise<{ id: string }[]>) {
  const { lojaId: loja } = await adminDaLoja(lojaId)
  const mudadas = ehUuid(id)
    ? await db.transaction(async tx => {
      await travarPrecificacaoDaLoja(tx, loja)
      return mudar(tx, loja)
    })
    : []
  if (mudadas.length === 0) throw new RecusaUsuario(PRECO_NAO_ENCONTRADO)
  revalidatePath('/precificacao')
  revalidatePath('/simulador')
}

export async function toggleAtivoAction(lojaId: string, id: string, ativo: boolean) {
  return acao(() => mudarPrecoDaLoja(lojaId, id, (tx, loja) => tx.update(precificacaoLoja).set({ ativo })
    .where(and(eq(precificacaoLoja.id, id), eq(precificacaoLoja.lojaId, loja))).returning({ id: precificacaoLoja.id })))
}

export async function excluirModeloAction(lojaId: string, id: string) {
  return acao(() => mudarPrecoDaLoja(lojaId, id, (tx, loja) => tx.delete(precificacaoLoja)
    .where(and(eq(precificacaoLoja.id, id), eq(precificacaoLoja.lojaId, loja))).returning({ id: precificacaoLoja.id })))
}

// Planilha de preço do sócio (#522) na loja escolhida (#882): a prévia não grava; a gravação lê a planilha de novo
// e recebe do navegador só os modelos cuja troca de preço foi aceita. A recusa volta como `{ ok: false, erro }`, como a prévia.
export async function previaImportacaoAction(lojaId: string, matriz: unknown) {
  const alvo = await acao(() => adminDaLoja(lojaId))
  if (!alvo.ok) return alvo
  if (!ehMatrizDePlanilha(matriz)) return { ok: false as const, erro: 'Planilha ilegível' }
  return previaDaImportacao({ lojaId: alvo.dados.lojaId, contaId: alvo.dados.grupo.contaId, matriz })
}

export async function importarPrecosAction(lojaId: string, matriz: unknown, trocar: unknown) {
  const alvo = await acao(() => adminDaLoja(lojaId))
  if (!alvo.ok) return alvo
  if (!ehMatrizDePlanilha(matriz) || !Array.isArray(trocar) || !trocar.every(t => typeof t === 'string')) {
    return { ok: false as const, erro: 'Planilha ilegível' }
  }
  const r = await gravarImportacao({ lojaId: alvo.dados.lojaId, contaId: alvo.dados.grupo.contaId, matriz, trocar })
  if (r.ok) {
    revalidatePath('/precificacao')
    revalidatePath('/simulador')
  }
  return r
}

/**
 * Copiar preços de uma loja para outras (#932). Depois do papel e antes de ler qualquer loja, a chave `copiar_precos_lojas` decide pelo
 * grupo ativo, que é o da loja de origem: o servidor só aceita origem e destinos desse grupo. Origem e destinos são pedido do navegador
 * e passam por `exigirLojasEditaveis`; a gravação não recebe preço nenhum.
 */
async function adminDaCopia() {
  const u = await adminLogado()
  await exigirLiberacaoAcao(u, CHAVE_COPIAR_PRECOS_LOJAS)
  return { usuarioId: u.id, grupo: await getGrupoAtivo(u) }
}

/** O que a cópia faria em cada loja marcada; não grava. */
export async function previaCopiaPrecosAction(origemId: unknown, destinos: unknown) {
  return acao(async () => previaDaCopia(db, (await adminDaCopia()).grupo, origemId, destinos))
}

/** Copia para as lojas marcadas, tudo ou nada, e devolve o que gravou em cada uma. */
export async function copiarPrecosAction(origemId: unknown, destinos: unknown) {
  return acao(async () => {
    const { usuarioId, grupo } = await adminDaCopia()
    const gravado = await copiarPrecos({ usuarioId, grupo, origemId, pedidas: destinos })
    revalidatePath('/precificacao')
    revalidatePath('/simulador')
    return gravado
  })
}
