import { db } from '@/lib/db'
import { nomeDoModeloNaLoja } from '@/lib/modelos-da-conta'
import { pedidosVenda, vendas, motos, lojas, grupos, usuarios, modelos, origensVenda, notasFiscaisSaida } from '@/lib/db/schema'
import { condicoesDeNfVivaDeProducao } from '@/lib/notagateway/nf-viva'
import { eq, and, ilike, inArray, desc, ne, sql, gte, lte } from 'drizzle-orm'
import { inicioDoDiaBrt, fimDoDiaBrt } from '@/lib/data-venda'
import { pixCobertoSql } from '@/lib/queries/pix-coberto'
import { motoNaoArquivada } from '@/lib/queries/showroom'
import { TIPO_CD } from '@/lib/loja-cd'
import { podeAgirNaLoja, podeLerNaLoja } from '@/lib/acesso-registro'
import { vendasComCertificadoBateria } from '@/lib/queries/certificado-bateria'
import { assinadasComData, sinalDoChecklist } from '@/lib/checklist-pendencia'
import { checklistAssinadasDaVenda } from '@/lib/queries/checklist-assinadas'
import type { VendaComChecklist } from '@/lib/checklist-vendas'
import { INICIO_REGRA_DOCUMENTOS } from '@/lib/pendencias-venda'
import { aguardandoCliente } from '@/lib/assinatura/status'

export type PedidoComDetalhes = Awaited<ReturnType<typeof listarPedidosPorLoja>>[0]
// A tela recebe a saída da casca: o sinal bruto não está no tipo.
export type VendaComDetalhes = VendaComChecklist<Awaited<ReturnType<typeof listarVendas>>[number]>

export async function listarVendas(filtros?: {
  lojaId?: string[]
  modeloId?: string[]
  vendedorId?: string[]
  chassiBusca?: string
  notaFiscal?: string
  dataInicio?: string
  dataFim?: string
}) {
  const linhas = await db
    .select({
      id:               vendas.id,
      numero:           vendas.numero,
      motoId:           vendas.motoId,
      lojaId:           vendas.lojaId,
      vendedorId:       vendas.vendedorId,
      dataVenda:        vendas.dataVenda,
      valor:            vendas.valor,
      formaPagamento:   vendas.formaPagamento,
      pagamentos:       vendas.pagamentos,
      clienteNome:      vendas.clienteNome,
      clienteCpf:       vendas.clienteCpf,
      clienteCelular:   vendas.clienteCelular,
      clienteEmail:     vendas.clienteEmail,
      clienteCep:       vendas.clienteCep,
      clienteLogradouro: vendas.clienteLogradouro,
      clienteNumero:    vendas.clienteNumero,
      clienteComplemento: vendas.clienteComplemento,
      clienteBairro:    vendas.clienteBairro,
      clienteCidade:    vendas.clienteCidade,
      clienteEstado:    vendas.clienteEstado,
      representanteNome: vendas.representanteNome,
      representanteCpf:  vendas.representanteCpf,
      clienteIndicadorIe:       vendas.clienteIndicadorIe,
      clienteInscricaoEstadual: vendas.clienteInscricaoEstadual,
      notaFiscalSaida:     vendas.notaFiscalSaida,
      // Só o sim ou não: o Editar venda trava o número da NF por ela (#746). Vale para qualquer Conta, como a trava do cancelamento.
      nfVivaDeProducao:    sql<boolean>`exists (select 1 from ${notasFiscaisSaida} where ${and(eq(notasFiscaisSaida.vendaId, vendas.id), ...condicoesDeNfVivaDeProducao())})`,
      blingNfeId:          vendas.blingNfeId,
      statusConciliacao:   vendas.statusConciliacao,
      conciliadoValor:  sql<number>`COALESCE((
        SELECT SUM(valor_bruto::numeric)
        FROM conciliacoes_cartao
        WHERE venda_id = ${vendas.id}
        AND conciliado = true
      ), 0)`,
      // Fonte única de PIX desde 15/09/2026 (o ValidaPix saiu). Venda anterior a
      // julho/2026, cujo pagamento só existia na tabela antiga, aparece com PIX
      // zerado — histórico em backups/pix_recebimentos_validapix_20260915.json.
      pixConciliadoValor: sql<number>`COALESCE((SELECT SUM(${pixCobertoSql()}) FROM pix_recebimentos_mcp WHERE venda_id = ${vendas.id}), 0)`,
      // Status de assinatura por tipo, para os ícones da lista. O ORDER BY
      // prioriza o assinado: se houve um cancelado antes e o seguinte foi
      // assinado, o que vale é o assinado.
      contratoStatus: sql<string | null>`(
        SELECT status FROM documentos_assinatura
        WHERE venda_id = ${vendas.id} AND tipo = 'contrato_venda'
        ORDER BY (status = 'assinado') DESC, criado_em DESC LIMIT 1
      )`,
      checklistStatus: sql<string | null>`(
        SELECT status FROM documentos_assinatura
        WHERE venda_id = ${vendas.id} AND tipo = 'checklist_entrega'
        ORDER BY (status = 'assinado') DESC, criado_em DESC LIMIT 1
      )`,
      // Respostas ficam aqui: a linha que sai leva só o sinal (checklistSinal), nunca as respostas.
      checklistAssinadas: checklistAssinadasDaVenda(vendas.id),
      nfLiberadaEm:     vendas.nfLiberadaEm,
      origemId:         vendas.origemId,
      origemDetalhe:    vendas.origemDetalhe,
      // LEFT JOIN: venda anterior ao deploy da origem não tem linha em origens_venda,
      // e um INNER aqui a apagaria da listagem.
      origemNome:       origensVenda.nome,
      chassi:           motos.chassi,
      cor:              motos.cor,
      modeloId:         motos.modeloId,
      modelo:           nomeDoModeloNaLoja(vendas.lojaId),
      marca:            modelos.marca,
      lojaNome:         lojas.nome,
      vendedorNome:     usuarios.nome,
    })
    .from(vendas)
    .innerJoin(motos,    eq(vendas.motoId,     motos.id))
    .innerJoin(modelos,  eq(motos.modeloId,    modelos.id))
    .innerJoin(lojas,    eq(vendas.lojaId,     lojas.id))
    .innerJoin(usuarios, eq(vendas.vendedorId, usuarios.id))
    .leftJoin(origensVenda, eq(vendas.origemId, origensVenda.id))
    .where(
      and(
        filtros?.lojaId !== undefined ? inArray(vendas.lojaId,      filtros.lojaId)                         : undefined,
        filtros?.modeloId?.length    ? inArray(motos.modeloId,      filtros.modeloId)                       : undefined,
        filtros?.vendedorId?.length  ? inArray(vendas.vendedorId,   filtros.vendedorId)                     : undefined,
        filtros?.chassiBusca?.trim() ? ilike(motos.chassi,          `%${filtros.chassiBusca.trim()}%`)      : undefined,
        filtros?.notaFiscal?.trim()  ? ilike(vendas.notaFiscalSaida, `%${filtros.notaFiscal.trim()}%`)     : undefined,
        filtros?.dataInicio           ? gte(vendas.dataVenda, inicioDoDiaBrt(filtros.dataInicio))           : undefined,
        filtros?.dataFim              ? lte(vendas.dataVenda, fimDoDiaBrt(filtros.dataFim))                 : undefined,
      )
    )
    .orderBy(desc(vendas.dataVenda))
  // O e-mail da fábrica fica na consulta: a linha leva só o sim ou não (a lista vai para o navegador).
  const comCertificado = await vendasComCertificadoBateria(linhas.map(l => l.id))
  const desde = inicioDoDiaBrt(INICIO_REGRA_DOCUMENTOS)
  return linhas.map(({ checklistAssinadas, ...l }) => ({
    ...l,
    certificadoBateria: comCertificado.has(l.id),
    checklistSinalBruto: sinalDoChecklist({
      desde,
      dataVenda: l.dataVenda,
      assinadas: assinadasComData(checklistAssinadas),
      naoAssinada: aguardandoCliente(l.checklistStatus),
    }),
  }))
}

export async function listarPedidosPorLoja(lojaId: string) {
  return db
    .select({
      id: pedidosVenda.id,
      numero: pedidosVenda.numero,
      status: pedidosVenda.status,
      dataPedido: pedidosVenda.dataPedido,
      observacao: pedidosVenda.observacao,
      motoId: pedidosVenda.motoId,
      lojaId: pedidosVenda.lojaId,
      chassi: motos.chassi,
      cor: motos.cor,
      marca: modelos.marca,
      modelo: nomeDoModeloNaLoja(pedidosVenda.lojaId),
      lojaNome: lojas.nome,
      vendedorId: pedidosVenda.vendedorId,
      vendedorNome: usuarios.nome,
    })
    .from(pedidosVenda)
    .innerJoin(motos, eq(pedidosVenda.motoId, motos.id))
    .innerJoin(modelos, eq(motos.modeloId, modelos.id))
    .innerJoin(lojas, eq(pedidosVenda.lojaId, lojas.id))
    .innerJoin(usuarios, eq(pedidosVenda.vendedorId, usuarios.id))
    .where(eq(pedidosVenda.lojaId, lojaId))
    .orderBy(pedidosVenda.dataPedido)
}

export async function listarTodosPedidos(lojaIds?: string[]) {
  return db
    .select({
      id: pedidosVenda.id,
      numero: pedidosVenda.numero,
      status: pedidosVenda.status,
      dataPedido: pedidosVenda.dataPedido,
      observacao: pedidosVenda.observacao,
      motoId: pedidosVenda.motoId,
      lojaId: pedidosVenda.lojaId,
      chassi: motos.chassi,
      cor: motos.cor,
      marca: modelos.marca,
      modelo: nomeDoModeloNaLoja(pedidosVenda.lojaId),
      lojaNome: lojas.nome,
      vendedorId: pedidosVenda.vendedorId,
      vendedorNome: usuarios.nome,
    })
    .from(pedidosVenda)
    .innerJoin(motos, eq(pedidosVenda.motoId, motos.id))
    .innerJoin(modelos, eq(motos.modeloId, modelos.id))
    .innerJoin(lojas, eq(pedidosVenda.lojaId, lojas.id))
    .innerJoin(usuarios, eq(pedidosVenda.vendedorId, usuarios.id))
    .where(lojaIds !== undefined ? inArray(pedidosVenda.lojaId, lojaIds) : undefined)
    .orderBy(pedidosVenda.dataPedido)
}

/** Motos que o "Criar pedido" oferece nas lojas pedidas: as disponíveis e não arquivadas, e nunca as do CD, que não vende (ADR-0030). */
export async function listarMotosParaPedido(lojaIds: string[]) {
  return db
    .select({
      id:       motos.id,
      chassi:   motos.chassi,
      cor:      motos.cor,
      marca:    modelos.marca,
      modelo:   nomeDoModeloNaLoja(motos.lojaId),
      lojaNome: lojas.nome,
      lojaId:   motos.lojaId,
    })
    .from(motos)
    .innerJoin(modelos, eq(motos.modeloId, modelos.id))
    .innerJoin(lojas,   eq(motos.lojaId,   lojas.id))
    .where(and(eq(motos.disponibilidade, 'disponivel'), motoNaoArquivada(), ne(lojas.tipo, TIPO_CD), inArray(motos.lojaId, lojaIds)))
}

export async function buscarPedido(id: string) {
  const [pedido] = await db
    .select({
      id: pedidosVenda.id,
      numero: pedidosVenda.numero,
      status: pedidosVenda.status,
      dataPedido: pedidosVenda.dataPedido,
      observacao: pedidosVenda.observacao,
      motoId: pedidosVenda.motoId,
      lojaId: pedidosVenda.lojaId,
      chassi: motos.chassi,
      cor: motos.cor,
      motoStatus: motos.status,
      motoLojaId: motos.lojaId,
      marca: modelos.marca,
      modelo: nomeDoModeloNaLoja(pedidosVenda.lojaId),
      lojaNome: lojas.nome,
      vendedorId: pedidosVenda.vendedorId,
      vendedorNome: usuarios.nome,
    })
    .from(pedidosVenda)
    .innerJoin(motos, eq(pedidosVenda.motoId, motos.id))
    .innerJoin(modelos, eq(motos.modeloId, modelos.id))
    .innerJoin(lojas, eq(pedidosVenda.lojaId, lojas.id))
    .innerJoin(usuarios, eq(pedidosVenda.vendedorId, usuarios.id))
    .where(eq(pedidosVenda.id, id))
    .limit(1)
  return pedido ?? null
}

export type VendaComDocumento = Awaited<ReturnType<typeof buscarVenda>>

export async function buscarVenda(id: string) {
  const [venda] = await db
    .select({
      id: vendas.id,
      dataVenda: vendas.dataVenda,
      notaFiscalSaida: vendas.notaFiscalSaida,
      motoId: vendas.motoId,
      lojaId: vendas.lojaId,
      lojaNome: lojas.nome,
      lojaCidade: lojas.cidade,
      grupoNome: grupos.nome,
      marca: modelos.marca,
      modelo: nomeDoModeloNaLoja(vendas.lojaId),
      chassi: motos.chassi,
      cor: motos.cor,
      motor: sql<string>`COALESCE(${motos.motor}, ${modelos.motor})`.as('motor'),
      clienteNome: vendas.clienteNome,
      clienteCpf: vendas.clienteCpf,
      representanteNome: vendas.representanteNome,
      representanteCpf: vendas.representanteCpf,
      clienteLogradouro: vendas.clienteLogradouro,
      clienteNumero: vendas.clienteNumero,
      clienteComplemento: vendas.clienteComplemento,
      clienteBairro: vendas.clienteBairro,
      clienteCidade: vendas.clienteCidade,
      clienteEstado: vendas.clienteEstado,
    })
    .from(vendas)
    .innerJoin(motos, eq(vendas.motoId, motos.id))
    .innerJoin(modelos, eq(motos.modeloId, modelos.id))
    .innerJoin(lojas, eq(vendas.lojaId, lojas.id))
    .innerJoin(grupos, eq(lojas.grupoId, grupos.id))
    .where(eq(vendas.id, id))
    .limit(1)
  return venda ?? null
}

type UsuarioDoCertificado = Parameters<typeof podeAgirNaLoja>[0]

/** A venda do certificado de bateria, ou null: de outra Conta, de outra loja, fora da regra e inexistente dão o mesmo null. */
export async function buscarVendaDoCertificado(id: string, usuario: UsuarioDoCertificado) {
  const venda = await buscarVenda(id)
  if (!venda || !(await podeLerNaLoja(usuario, venda.lojaId))) return null
  return (await vendasComCertificadoBateria([id])).has(id) ? venda : null
}
