import { db } from '@/lib/db'
import { filtroDePapeis } from '@/lib/usuarios-do-grupo'
import { nomeDoModeloNaLoja } from '@/lib/modelos-da-conta'
import { lojasDaContaComGrupo } from '@/lib/conta'
import { ordensServico, osItens, motos, lojas, grupos, usuarios, modelos, clientes, cargos } from '@/lib/db/schema'
import { eq, desc, and, or, ilike, inArray, sql, gte, lte } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { inicioDoDiaBrt, fimDoDiaBrt } from '@/lib/data-venda'
import { pixCobertoSql } from '@/lib/queries/pix-coberto'

export type OSComDetalhes  = Awaited<ReturnType<typeof listarTodasOS>>[0]
export type OSDetalhe      = Awaited<ReturnType<typeof buscarOS>>
export type OSItem         = Awaited<ReturnType<typeof listarItensOS>>[0]

function buildSelect(mecanico: ReturnType<typeof alias<typeof usuarios, 'mecanico'>>) {
  return {
    id:                  ordensServico.id,
    numero:              ordensServico.numero,
    status:              ordensServico.status,
    descricao:           ordensServico.descricao,
    diagnostico:         ordensServico.diagnostico,
    observacoesFinais:   ordensServico.observacoesFinais,
    valorTotal:          ordensServico.valorTotal,
    valorServicos:       ordensServico.valorServicos,
    valorPecas:          ordensServico.valorPecas,
    servicosResumo:      sql<string | null>`(
      SELECT string_agg(DISTINCT ${osItens.descricao}, ', ')
      FROM ${osItens}
      WHERE ${osItens.osId} = ${ordensServico.id} AND ${osItens.tipo} = 'servico'
    )`,
    formaPagamento:      ordensServico.formaPagamento,
    pagamentos:          ordensServico.pagamentos,
    conciliadoValor:     sql<number>`COALESCE((
      SELECT SUM(valor_bruto::numeric)
      FROM conciliacoes_cartao
      WHERE os_id = ${ordensServico.id}
      AND conciliado = true
    ), 0)`,
    pixConciliadoValor:  sql<number>`COALESCE((
      SELECT SUM(${pixCobertoSql()})
      FROM pix_recebimentos_mcp
      WHERE os_id = ${ordensServico.id}
    ), 0)`,
    dataPrevisao:        ordensServico.dataPrevisao,
    marcaExterna:        ordensServico.marcaExterna,
    modeloExterno:       ordensServico.modeloExterno,
    placa:               ordensServico.placa,
    km:                  ordensServico.km,
    clienteNomeExterno:  ordensServico.clienteNomeExterno,
    clienteFoneExterno:  ordensServico.clienteFoneExterno,
    clienteDocExterno:   ordensServico.clienteDocumentoExterno,
    clienteTipoExterno:  ordensServico.clienteTipoPessoaExterno,
    dataAbertura:        ordensServico.dataAbertura,
    dataConclusao:       ordensServico.dataConclusao,
    oficinaEm:           ordensServico.oficinaEm,
    emAndamentoEm:       ordensServico.emAndamentoEm,
    finalizadaEm:        ordensServico.finalizadaEm,
    pendentePagamentoEm: ordensServico.pendentePagamentoEm,
    motoId:              ordensServico.motoId,
    lojaId:              ordensServico.lojaId,
    mecanicoId:          ordensServico.mecanicoId,
    clienteId:           ordensServico.clienteId,
    chassiOs:            ordensServico.chassiOs,
    motivoCancelamento:  ordensServico.motivoCancelamento,
    canceladaEm:         ordensServico.canceladaEm,
    canceladaPorNome:    sql<string | null>`(
      SELECT u_canc.nome FROM usuarios u_canc WHERE u_canc.id = ${ordensServico.canceladaPor}
    )`,
    chassi:              motos.chassi,
    cor:                 motos.cor,
    marca:               modelos.marca,
    modelo:              nomeDoModeloNaLoja(ordensServico.lojaId),
    lojaNome:            lojas.nome,
    abertaPorNome:       usuarios.nome,
    mecanicoNome:        mecanico.nome,
    clienteNome:         clientes.nome,
    clienteTelefone:     clientes.celular,
    clienteDoc:          clientes.cpfCnpj,
    clienteTipo:         clientes.tipoPessoa,
  }
}

export async function listarOSPorLoja(lojaId: string) {
  const mecanico = alias(usuarios, 'mecanico')
  return db
    .select(buildSelect(mecanico))
    .from(ordensServico)
    .innerJoin(lojas,    eq(ordensServico.lojaId,    lojas.id))
    .innerJoin(usuarios, eq(ordensServico.abertaPor,  usuarios.id))
    .leftJoin(motos,     eq(ordensServico.motoId,    motos.id))
    .leftJoin(modelos,   eq(motos.modeloId,          modelos.id))
    .leftJoin(mecanico,  eq(ordensServico.mecanicoId, mecanico.id))
    .leftJoin(clientes,  eq(ordensServico.clienteId,  clientes.id))
    .where(eq(ordensServico.lojaId, lojaId))
    .orderBy(desc(ordensServico.dataAbertura))
}

export async function listarTodasOS(filtros?: {
  status?: string[]
  busca?: string
  lojaId?: string[]
  dataInicio?: string
  dataFim?: string
  /** OS atribuídas a estes mecânicos. Vazio/ausente = todos. */
  mecanicoId?: string[]
}) {
  const mecanico = alias(usuarios, 'mecanico')
  return db
    .select(buildSelect(mecanico))
    .from(ordensServico)
    .innerJoin(lojas,    eq(ordensServico.lojaId,    lojas.id))
    .innerJoin(usuarios, eq(ordensServico.abertaPor,  usuarios.id))
    .leftJoin(motos,     eq(ordensServico.motoId,    motos.id))
    .leftJoin(modelos,   eq(motos.modeloId,          modelos.id))
    .leftJoin(mecanico,  eq(ordensServico.mecanicoId, mecanico.id))
    .leftJoin(clientes,  eq(ordensServico.clienteId,  clientes.id))
    .where(and(
      filtros?.status?.length   ? inArray(ordensServico.status, filtros.status as any[]) : undefined,
      filtros?.lojaId !== undefined ? inArray(ordensServico.lojaId, filtros.lojaId) : undefined,
      filtros?.mecanicoId?.length ? inArray(ordensServico.mecanicoId, filtros.mecanicoId) : undefined,
      filtros?.dataInicio       ? gte(ordensServico.dataAbertura, inicioDoDiaBrt(filtros.dataInicio)) : undefined,
      filtros?.dataFim          ? lte(ordensServico.dataAbertura, fimDoDiaBrt(filtros.dataFim)) : undefined,
      filtros?.busca?.trim()    ? or(
        ilike(motos.chassi,             `%${filtros.busca}%`),
        ilike(ordensServico.marcaExterna,  `%${filtros.busca}%`),
        ilike(ordensServico.modeloExterno, `%${filtros.busca}%`),
        ilike(ordensServico.placa,         `%${filtros.busca}%`),
        ilike(clientes.nome,              `%${filtros.busca}%`),
        ilike(ordensServico.clienteNomeExterno, `%${filtros.busca}%`),
        sql`${ordensServico.numero}::text ILIKE ${'%' + filtros.busca + '%'}`,
      ) : undefined,
    ))
    .orderBy(desc(ordensServico.dataAbertura))
}

export async function buscarOS(id: string) {
  const mecanico = alias(usuarios, 'mecanico')
  const [os] = await db
    // grupoNome só aqui: é o impresso que precisa dizer de qual empresa é a OS.
    .select({ ...buildSelect(mecanico), grupoNome: grupos.nome })
    .from(ordensServico)
    .innerJoin(lojas,    eq(ordensServico.lojaId,    lojas.id))
    .innerJoin(grupos,   eq(lojas.grupoId,           grupos.id))
    .innerJoin(usuarios, eq(ordensServico.abertaPor,  usuarios.id))
    .leftJoin(motos,     eq(ordensServico.motoId,    motos.id))
    .leftJoin(modelos,   eq(motos.modeloId,          modelos.id))
    .leftJoin(mecanico,  eq(ordensServico.mecanicoId, mecanico.id))
    .leftJoin(clientes,  eq(ordensServico.clienteId,  clientes.id))
    .where(eq(ordensServico.id, id))
    .limit(1)
  return os ?? null
}

export async function listarItensOS(osId: string) {
  return db
    .select()
    .from(osItens)
    .where(eq(osItens.osId, osId))
    .orderBy(osItens.criadoEm)
}

export async function listarOSPorMoto(motoId: string) {
  const mecanico = alias(usuarios, 'mecanico')
  return db
    .select({
      id:            ordensServico.id,
      numero:        ordensServico.numero,
      status:        ordensServico.status,
      descricao:     ordensServico.descricao,
      dataAbertura:  ordensServico.dataAbertura,
      dataConclusao: ordensServico.dataConclusao,
      valorTotal:    ordensServico.valorTotal,
      abertaPorNome: usuarios.nome,
      mecanicoNome:  mecanico.nome,
    })
    .from(ordensServico)
    .innerJoin(usuarios, eq(ordensServico.abertaPor,  usuarios.id))
    .leftJoin(mecanico,  eq(ordensServico.mecanicoId, mecanico.id))
    .where(eq(ordensServico.motoId, motoId))
    .orderBy(desc(ordensServico.dataAbertura))
}

// Mecânicos atribuídos a OS destas lojas, da Conta, só ativos e com papel de mecânico (a lista de mecânicos da visão
// também é). Traz o grupo do próprio mecânico (pela loja dele): a OS pode ter mecânico de outro
// grupo. Sem loja, ou com loja de outra Conta, cai no grupo da loja da OS. A subconsulta de lojas já vem restrita à
// Conta, então a loja de outra Conta nem entra na junção. O orderBy dá ordem estável à consulta; quem escolhe a linha de um mecânico repetido é listaDeMecanicosDoFiltro.
// Mesma regra de grupo da pessoa em src/lib/usuarios-dos-grupos-visiveis.ts (grupoDaPessoa); lá o fallback é o grupo de grupos_acesso.
export async function mecanicosComOSNasLojas(contaId: string, lojaIds: string[]) {
  if (lojaIds.length === 0) return []
  const grupoDoMecanico = alias(grupos, 'grupo_do_mecanico')
  const lojasDaConta = lojasDaContaComGrupo(contaId).as('lojas_da_conta')
  const grupoIdDoMecanico = sql<string>`coalesce(${grupoDoMecanico.id}, ${grupos.id})`
  const grupoNomeDoMecanico = sql<string>`coalesce(${grupoDoMecanico.nome}, ${grupos.nome})`
  return db
    .selectDistinct({
      id: usuarios.id,
      nome: usuarios.nome,
      grupoId: grupoIdDoMecanico,
      grupoNome: grupoNomeDoMecanico,
    })
    .from(ordensServico)
    .innerJoin(lojas,    eq(ordensServico.lojaId,   lojas.id))
    .innerJoin(grupos,   eq(lojas.grupoId,          grupos.id))
    .innerJoin(usuarios, eq(ordensServico.mecanicoId, usuarios.id))
    .leftJoin(lojasDaConta,    eq(usuarios.lojaId, lojasDaConta.id))
    .leftJoin(grupoDoMecanico, eq(lojasDaConta.grupoId, grupoDoMecanico.id))
    .leftJoin(cargos, eq(cargos.id, usuarios.cargoId))
    .where(and(
      inArray(ordensServico.lojaId, lojaIds),
      eq(grupos.contaId, contaId),
      eq(usuarios.contaId, contaId),
      eq(usuarios.ativo, true),
      filtroDePapeis(['mecanico']),
    ))
    .orderBy(usuarios.nome, grupoNomeDoMecanico, grupoIdDoMecanico)
}
