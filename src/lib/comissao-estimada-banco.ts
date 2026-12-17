// Leitura da comissão estimada da forma 2 (#513): as vendas do vendedor no período, o que a conciliação já cobriu em
// cada uma e as taxas da loja de cada venda (#882). A conta é a de comissao-estimada.ts. Grupo e vendedor vêm da sessão, nunca do pedido.
import { and, eq, inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import { configuracaoTaxasLoja, conciliacoesCartao, lojas, vendas } from '@/lib/db/schema'
import { SEM_TAXAS, taxasDeVenda } from '@/lib/taxas-da-loja'
import { matchPagamentos, type PgtoOS } from '@/lib/conciliacao-status'
import { estimarPeriodo, pendentesDeCartao, type EstimativaDoPeriodo } from '@/lib/comissao-estimada'
import { pixDasVendas, type ExecutorDoAlvo } from '@/lib/alvo-da-conciliacao'
import { vendasDoPeriodoCond, type Filtros } from '@/lib/queries/dashboard'

export async function estimativaDoVendedor(
  grupoId: string,
  usuarioId: string,
  filtros: Filtros,
  exec: ExecutorDoAlvo = db,
): Promise<EstimativaDoPeriodo> {
  // Só as lojas do grupo: a venda de outra Conta não entra, mesmo que o id do vendedor bata.
  const lojasDoGrupo = exec.select({ id: lojas.id }).from(lojas).where(eq(lojas.grupoId, grupoId))
  const vendasDoVendedor = await exec.select({ id: vendas.id, lojaId: vendas.lojaId, pagamentos: vendas.pagamentos })
    .from(vendas)
    .where(and(vendasDoPeriodoCond({ ...filtros, vendedorId: usuarioId }), inArray(vendas.lojaId, lojasDoGrupo)))
  const ids = vendasDoVendedor.map(v => v.id)
  const linhas = ids.length === 0 ? [] : await exec.select({
    vendaId: conciliacoesCartao.vendaId, id: conciliacoesCartao.id, autorizacao: conciliacoesCartao.autorizacao,
    valorBruto: conciliacoesCartao.valorBruto, tipo: conciliacoesCartao.tipo, operadora: conciliacoesCartao.operadora,
  })
    .from(conciliacoesCartao)
    .where(and(eq(conciliacoesCartao.grupoId, grupoId), eq(conciliacoesCartao.conciliado, true), inArray(conciliacoesCartao.vendaId, ids)))
  // As lojas das vendas já são do grupo (filtro acima); a que não tem linha de taxas fica sem taxa, nunca com a de outra loja.
  const lojaIds = [...new Set(vendasDoVendedor.map(v => v.lojaId))]
  const linhasDeTaxas = lojaIds.length === 0 ? [] : await exec.select().from(configuracaoTaxasLoja).where(inArray(configuracaoTaxasLoja.lojaId, lojaIds))
  const taxasPorLoja = new Map(linhasDeTaxas.map(l => [l.lojaId, l]))
  // O PIX ligado à venda entra como na tela: sem ele, o saldo MP cobre o PIX e o cartão fica pendente à toa.
  const pixDoVendedor = await pixDasVendas(ids, grupoId, exec)
  const estimadas = vendasDoVendedor.map(v => {
    const pagamentos = (v.pagamentos ?? []) as PgtoOS[]
    const cobertura = matchPagamentos(pagamentos, linhas.filter(l => l.vendaId === v.id), pixDoVendedor.filter(p => p.vendaId === v.id))
    return { pendentes: pendentesDeCartao(pagamentos, cobertura), taxas: taxasDeVenda(taxasPorLoja.get(v.lojaId)) ?? SEM_TAXAS }
  })
  return estimarPeriodo(estimadas)
}
