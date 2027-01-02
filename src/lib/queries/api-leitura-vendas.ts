// Consulta da API de vendas de moto (#323, ADR-0021). Lê várias Contas de propósito, sem sessão: o filtro de loja
// (lojasQueSaem, o mesmo de /lojas) e o de marca (o do Painel Fábrica) ficam dentro da consulta. As colunas saem só
// pelo mapeamento puro em @/lib/api-leitura-vendas.
import { and, asc, desc, eq, gte, inArray, isNotNull, lt, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { cargos, contas, grupos, lojas, modelos, motos, notasFiscaisSaida, usuarios, vendas } from '@/lib/db/schema'
import { inicioDoDiaBrt } from '@/lib/data-venda'
import { addDias } from '@/lib/calendario'
import { condicoesDeNfVivaDeProducao } from '@/lib/notagateway/nf-viva'
import { custoMotoExpr } from '@/lib/queries/custo-moto'
import { corExibida, marcaDoPainel, modeloExibido, valorDaMoto } from '@/lib/queries/painel-fabrica'
import { custoDaContaExpr, lojasQueSaem } from '@/lib/queries/api-leitura'
import { pessoaQueSaiCamposSql } from '@/lib/queries/api-leitura-pessoas'
import { cortarPagina, TAMANHO_DA_PAGINA } from '@/lib/api-leitura-pagina'
import {
  codificarCursor, cursorDaUltimaLinha, linhaDaVendaMoto, type Cursor,
  type LinhaVendaMotoBanco, type Periodo, type VendaMotoDaApi,
} from '@/lib/api-leitura-vendas'

// Data da venda até o milissegundo: a ordem usa este valor, e o cursor leva o mesmo. Sem o corte, um
// microssegundo do banco faria a página seguinte repetir a última linha.
const dataDaOrdem = sql<Date>`date_trunc('milliseconds', ${vendas.dataVenda})`

// NF de saída de produção viva, com número (a mesma peça da trava da venda, em nf-viva.ts). A subconsulta devolve no
// máximo uma linha, então a venda nunca se duplica mesmo que haja mais de uma nota viva (uma de homologação, por exemplo).
const numeroDaNfViva = () => db
  .select({ numero: notasFiscaisSaida.numero })
  .from(notasFiscaisSaida)
  .where(and(
    eq(notasFiscaisSaida.vendaId, sql.raw('"vendas"."id"')),
    ...condicoesDeNfVivaDeProducao(),
    isNotNull(notasFiscaisSaida.numero),
  ))
  .orderBy(desc(notasFiscaisSaida.criadoEm), desc(notasFiscaisSaida.id))
  .limit(1)

/** Uma página de vendas de moto MotoChefe das lojas que saem, no período (dias de Brasília), depois do cursor. */
export async function listarVendasMotoDaApi(
  periodo: Periodo,
  cursor: Cursor | null,
): Promise<{ vendas: VendaMotoDaApi[]; proximaPagina: string | null }> {
  const depoisDoCursor = cursor
    ? sql`(${dataDaOrdem}, ${vendas.numero}) > (${cursor.d}::timestamptz, ${cursor.n}::integer)`
    : undefined
  const vendedor = pessoaQueSaiCamposSql()
  const linhas: LinhaVendaMotoBanco[] = await db
    .select({
      // A coluna (e não o sql cru): o drizzle entrega Date. O JS corta no milissegundo, como o date_trunc da ordem.
      dataVenda: vendas.dataVenda,
      numero: vendas.numero,
      lojaId: lojas.id,
      lojaNome: lojas.nome,
      vendedorId: vendedor.id,
      vendedorNome: vendedor.nome,
      modelo: modeloExibido,
      cor: corExibida,
      chassi: motos.chassi,
      valor: valorDaMoto,
      contaAutorizada: contas.autorizaCustoDespesaMeta,
      custo: custoDaContaExpr(custoMotoExpr()),
      cepCliente: vendas.clienteCep,
      numeroNf: sql<string | null>`(${numeroDaNfViva()})`,
      // O comprador gravado na venda, não o cadastro: a venda seguinte do mesmo documento sobrescreve o cadastro (#1106).
      comprador: {
        nome: vendas.clienteNome, documento: vendas.clienteCpf, email: vendas.clienteEmail, telefone: vendas.clienteCelular,
        logradouro: vendas.clienteLogradouro, numero: vendas.clienteNumero, complemento: vendas.clienteComplemento,
        bairro: vendas.clienteBairro, cep: vendas.clienteCep, cidade: vendas.clienteCidade, uf: vendas.clienteEstado,
      },
    })
    .from(vendas)
    .innerJoin(motos, eq(vendas.motoId, motos.id))
    .innerJoin(modelos, eq(motos.modeloId, modelos.id))
    .innerJoin(lojas, eq(vendas.lojaId, lojas.id))
    .innerJoin(grupos, eq(lojas.grupoId, grupos.id))
    .innerJoin(contas, eq(grupos.contaId, contas.id))
    .innerJoin(usuarios, eq(vendas.vendedorId, usuarios.id))
    .leftJoin(cargos, eq(usuarios.cargoId, cargos.id))
    .where(and(
      inArray(lojas.id, lojasQueSaem()),
      marcaDoPainel(),
      gte(vendas.dataVenda, inicioDoDiaBrt(periodo.de)),
      // Até o último instante do dia: menor que o início do dia seguinte, sem perder microssegundo.
      lt(vendas.dataVenda, inicioDoDiaBrt(addDias(periodo.ate, 1))),
      depoisDoCursor,
    ))
    .orderBy(asc(dataDaOrdem), asc(vendas.numero))
    .limit(TAMANHO_DA_PAGINA + 1)

  const pagina = cortarPagina(linhas)
  const ultima = pagina.linhas[pagina.linhas.length - 1]
  return {
    vendas: pagina.linhas.map(linhaDaVendaMoto),
    proximaPagina: pagina.temMais && ultima ? codificarCursor(cursorDaUltimaLinha(ultima)) : null,
  }
}
