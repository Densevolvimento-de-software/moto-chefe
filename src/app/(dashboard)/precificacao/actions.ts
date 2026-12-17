'use server'
import { db } from '@/lib/db'
import { precificacao, configuracaoTaxas, configuracaoTaxasLoja, lojas } from '@/lib/db/schema'
import { getUsuarioLogado } from '@/lib/auth'
import { getGrupoAtivo } from '@/lib/grupo'
import { eq, and, inArray, sql } from 'drizzle-orm'
import { revalidatePath } from 'next/cache'
import { salvarPadraoSimulador, salvarPrecoDoModelo } from '@/lib/precificacao-modelos'
import { ehPadraoSimulador } from '@/lib/simulador-padrao'
import { ehMatrizDePlanilha } from '@/lib/planilha-precos'
import { acao, RecusaUsuario } from '@/lib/resultado-action'
import { gravarImportacao, previaDaImportacao } from '@/lib/importar-precos'
import { CUSTO_PIX_FORA_DA_FAIXA, lerCustoPixTaxa } from '@/lib/custo-pix'
import { lerEntradasMinimas } from '@/lib/entrada-minima-reserva'
import { lojasDaConta } from '@/lib/conta'
import { exigirLojaEditavel } from '@/lib/taxas-da-loja'

const ADMINS = ['admin_geral', 'admin_socio']

async function checarAdmin() {
  const u = await getUsuarioLogado()
  if (!ADMINS.includes(u.papel)) throw new RecusaUsuario('Sem permissão')
  return getGrupoAtivo(u)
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
  /** Custo do PIX em fração (0.002 = 0,20%). É do grupo, não da loja (#634). */
  custoPixTaxa: string
}

/**
 * Taxas, frete e imposto vão para a loja escolhida (#882); o custo do PIX, para o grupo ativo, na mesma transação. A loja precisa ser
 * ativa, do grupo ativo e da Conta dele; qualquer outra recebe "Loja não encontrada".
 */
export async function salvarTaxasAction(lojaId: string, data: TaxasPayload) {
  return acao(async () => {
    const grupo = await checarAdmin()
    const custoPixTaxa = lerCustoPixTaxa(data.custoPixTaxa)
    if (custoPixTaxa === null) throw new RecusaUsuario(CUSTO_PIX_FORA_DA_FAIXA)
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
      await tx
        .insert(configuracaoTaxas)
        .values({ grupoId: grupo.id, custoPixTaxa: String(custoPixTaxa) })
        .onConflictDoUpdate({
          target: configuracaoTaxas.grupoId,
          set: { custoPixTaxa: String(custoPixTaxa), atualizadoEm: sql`NOW()` },
          setWhere: eq(configuracaoTaxas.grupoId, grupo.id),
        })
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

/** Grava o preço de um modelo do grupo ativo; ver salvarPrecoDoModelo. */
export async function salvarPrecoAction(data: {
  precId?: string | null
  nome: string
  valorMinimo: string
  custo?: string
  /** Total em 12x do padrão 'avista_12x': ausente não mexe; vazio ou zero limpa. */
  valor12x?: string
}) {
  return acao(async () => {
    const grupo = await checarAdmin()
    await salvarPrecoDoModelo(grupo, data)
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

export async function toggleAtivoAction(id: string, ativo: boolean) {
  const grupo = await checarAdmin()
  await db.update(precificacao).set({ ativo }).where(and(eq(precificacao.id, id), eq(precificacao.grupoId, grupo.id)))
  revalidatePath('/precificacao')
  revalidatePath('/simulador')
}

export async function excluirModeloAction(id: string) {
  const grupo = await checarAdmin()
  await db.delete(precificacao).where(and(eq(precificacao.id, id), eq(precificacao.grupoId, grupo.id)))
  revalidatePath('/precificacao')
  revalidatePath('/simulador')
}

// Planilha de preço do sócio (#522): a prévia não grava; a gravação lê a planilha de novo
// e recebe do navegador só os modelos cuja troca de preço foi aceita.
export async function previaImportacaoAction(matriz: unknown) {
  const grupo = await checarAdmin()
  if (!ehMatrizDePlanilha(matriz)) return { ok: false as const, erro: 'Planilha ilegível' }
  return previaDaImportacao({ grupoId: grupo.id, contaId: grupo.contaId, matriz })
}

export async function importarPrecosAction(matriz: unknown, trocar: unknown) {
  const grupo = await checarAdmin()
  if (!ehMatrizDePlanilha(matriz) || !Array.isArray(trocar) || !trocar.every(t => typeof t === 'string')) {
    return { ok: false as const, erro: 'Planilha ilegível' }
  }
  const r = await gravarImportacao({ grupoId: grupo.id, contaId: grupo.contaId, matriz, trocar })
  if (r.ok) {
    revalidatePath('/precificacao')
    revalidatePath('/simulador')
  }
  return r
}
