// Leitura da comissão estimada da forma 2 (#513): as vendas do vendedor no período, o que a conciliação já cobriu em
// cada uma e as taxas do grupo. A conta é a de comissao-estimada.ts. Grupo e vendedor vêm da sessão, nunca do pedido.
import { and, eq, inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import { configuracaoTaxas, conciliacoesCartao, lojas, vendas } from '@/lib/db/schema'
import { matchPagamentos, type PgtoOS } from '@/lib/conciliacao-status'
import { estimarPeriodo, pendentesDeCartao, type EstimativaDoPeriodo } from '@/lib/comissao-estimada'
import { pixDoAlvo, type ExecutorDoAlvo } from '@/lib/alvo-da-conciliacao'
import { vendasDoPeriodoCond, type Filtros } from '@/lib/queries/dashboard'
import type { TaxasVenda } from '@/lib/preco-minimo'

export async function estimativaDoVendedor(
  grupoId: string,
  usuarioId: string,
  filtros: Filtros,
  exec: ExecutorDoAlvo = db,
): Promise<EstimativaDoPeriodo> {
  // Só as lojas do grupo: a venda de outra Conta não entra, mesmo que o id do vendedor bata.
  const lojasDoGrupo = exec.select({ id: lojas.id }).from(lojas).where(eq(lojas.grupoId, grupoId))
  const vendasDoVendedor = await exec.select({ id: vendas.id, pagamentos: vendas.pagamentos })
    .from(vendas)
    .where(and(vendasDoPeriodoCond({ ...filtros, vendedorId: usuarioId }), inArray(vendas.lojaId, lojasDoGrupo)))
  const ids = vendasDoVendedor.map(v => v.id)
  const linhas = ids.length === 0 ? [] : await exec.select({
    vendaId: conciliacoesCartao.vendaId, id: conciliacoesCartao.id, autorizacao: conciliacoesCartao.autorizacao,
    valorBruto: conciliacoesCartao.valorBruto, tipo: conciliacoesCartao.tipo, operadora: conciliacoesCartao.operadora,
  })
    .from(conciliacoesCartao)
    .where(and(eq(conciliacoesCartao.grupoId, grupoId), eq(conciliacoesCartao.conciliado, true), inArray(conciliacoesCartao.vendaId, ids)))
  const [cfg] = await exec.select({ taxasCartao: configuracaoTaxas.taxasCartao, taxasDebito: configuracaoTaxas.taxasDebito, taxasLink: configuracaoTaxas.taxasLink })
    .from(configuracaoTaxas)
    .where(eq(configuracaoTaxas.grupoId, grupoId))
    .limit(1)
  const taxas: TaxasVenda = {
    taxasCartao: cfg?.taxasCartao ?? {}, taxasDebito: cfg?.taxasDebito ?? {}, taxasLink: cfg?.taxasLink ?? {}, taxasFinanciamento: {},
  }
  // O PIX ligado à venda entra como na tela: sem ele, o saldo MP cobre o PIX e o cartão fica pendente à toa.
  const pixDasVendas = await Promise.all(ids.map(id => pixDoAlvo({ tipo: 'moto', id }, exec, grupoId)))
  const pixPorVenda = new Map(ids.map((id, i) => [id, pixDasVendas[i]] as const))
  const pendentesPorVenda = vendasDoVendedor.map(v => {
    const pagamentos = (v.pagamentos ?? []) as PgtoOS[]
    const cobertura = matchPagamentos(pagamentos, linhas.filter(l => l.vendaId === v.id), pixPorVenda.get(v.id) ?? [])
    return pendentesDeCartao(pagamentos, cobertura)
  })
  return estimarPeriodo(pendentesPorVenda, taxas)
}
