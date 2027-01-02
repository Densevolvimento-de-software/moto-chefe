// Consulta da API de vendas de peça (#324, ADR-0021). Lê várias Contas de propósito, sem sessão: o filtro de loja
// (lojasQueSaem) e a regra de pessoa do vendedor (pessoaQueSaiSql) ficam dentro da consulta. Uma linha é um item.
// As colunas saem só pelo mapeamento puro em @/lib/api-leitura-vendas-pecas.
import { and, asc, eq, gte, inArray, lt, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { cargos, clientes, grupos, lojas, usuarios, vendasPecas, vendasPecasItens } from '@/lib/db/schema'
import { inicioDoDiaBrt } from '@/lib/data-venda'
import { addDias } from '@/lib/calendario'
import { cortarPagina, TAMANHO_DA_PAGINA } from '@/lib/api-leitura-pagina'
import type { Periodo } from '@/lib/api-leitura-vendas'
import { cadastroDaContaDaLoja, camposDoCadastro, lojasQueSaem } from '@/lib/queries/api-leitura'
import { pessoaQueSaiCamposSql } from '@/lib/queries/api-leitura-pessoas'
import {
  codificarCursorDaVendaPeca, cursorDaUltimaVendaPeca, linhaDaVendaPeca,
  type CursorVendaPeca, type LinhaVendaPecaBanco, type VendaPecaDaApi,
} from '@/lib/api-leitura-vendas-pecas'

// Data da venda até o milissegundo: a ordem usa este valor e o cursor leva o mesmo (ver #323).
const dataDaOrdem = sql<Date>`date_trunc('milliseconds', ${vendasPecas.dataVenda})`

/** Uma página de itens de venda de peça das lojas que saem, no período (dias de Brasília), depois do cursor. */
export async function listarItensVendaPecaDaApi(
  periodo: Periodo,
  cursor: CursorVendaPeca | null,
): Promise<{ itens: VendaPecaDaApi[]; proximaPagina: string | null }> {
  const depoisDoCursor = cursor
    ? sql`(${dataDaOrdem}, ${vendasPecas.numero}, ${vendasPecasItens.id}) > (${cursor.d}::timestamptz, ${cursor.n}::integer, ${cursor.i}::uuid)`
    : undefined
  const vendedor = pessoaQueSaiCamposSql()
  const linhas: LinhaVendaPecaBanco[] = await db
    .select({
      itemId: vendasPecasItens.id,
      dataVenda: vendasPecas.dataVenda,
      numero: vendasPecas.numero,
      lojaId: lojas.id,
      lojaNome: lojas.nome,
      // Vendedor que não é pessoa que sai (plataforma, loja não marcada, sócio de Conta sem loja marcada) sai nulo: a mesma regra de Pessoas.
      vendedorId: vendedor.id,
      vendedorNome: vendedor.nome,
      peca: vendasPecasItens.descricao,
      quantidade: sql<number>`${vendasPecasItens.quantidade}::float8`,
      valorUnitario: sql<number>`${vendasPecasItens.valorUnitario}::float8`,
      valor: sql<number>`round((${vendasPecasItens.quantidade} * ${vendasPecasItens.valorUnitario})::numeric, 2)::float8`,
      totalCobrado: sql<number>`${vendasPecas.valorTotal}::float8`,
      // Bonificação é um pagamento com o tipo 'bonificacao' (src/app/(dashboard)/pecas/actions.ts). @> não quebra com
      // pagamentos que não é lista (objeto, texto) e dá falso para nulo: uma linha estranha não derruba a página.
      temBonificacao: sql<boolean>`coalesce(${vendasPecas.pagamentos} @> '[{"tipo":"bonificacao"}]'::jsonb, false)`,
      cadastro: camposDoCadastro,
      solto: { nome: vendasPecas.clienteNome, tipoPessoa: vendasPecas.clienteTipoPessoa, documento: vendasPecas.clienteDocumento },
    })
    .from(vendasPecasItens)
    .innerJoin(vendasPecas, eq(vendasPecasItens.vendaPecaId, vendasPecas.id))
    .innerJoin(lojas, eq(vendasPecas.lojaId, lojas.id))
    .innerJoin(grupos, eq(lojas.grupoId, grupos.id))
    .leftJoin(clientes, cadastroDaContaDaLoja(vendasPecas.clienteId, grupos.contaId))
    .leftJoin(usuarios, eq(vendasPecas.vendedorId, usuarios.id))
    .leftJoin(cargos, eq(usuarios.cargoId, cargos.id))
    .where(and(
      inArray(vendasPecas.lojaId, lojasQueSaem()),
      gte(vendasPecas.dataVenda, inicioDoDiaBrt(periodo.de)),
      // Até o último instante do dia: menor que o início do dia seguinte, sem perder microssegundo.
      lt(vendasPecas.dataVenda, inicioDoDiaBrt(addDias(periodo.ate, 1))),
      depoisDoCursor,
    ))
    .orderBy(asc(dataDaOrdem), asc(vendasPecas.numero), asc(vendasPecasItens.id))
    .limit(TAMANHO_DA_PAGINA + 1)

  const pagina = cortarPagina(linhas)
  const ultima = pagina.linhas[pagina.linhas.length - 1]
  return {
    itens: pagina.linhas.map(linhaDaVendaPeca),
    proximaPagina: pagina.temMais && ultima ? codificarCursorDaVendaPeca(cursorDaUltimaVendaPeca(ultima)) : null,
  }
}
