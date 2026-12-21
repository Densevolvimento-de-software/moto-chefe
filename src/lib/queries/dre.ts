import { db, execRows } from '@/lib/db'
import {
  vendas, lojas, motos, ordensServico, vendasPecas, conciliacoesCartao,
  despesas, despesasOpenFinance,
  lancamentosCaixa,
} from '@/lib/db/schema'
import { and, eq, gte, inArray, isNull, lt, ne, or, sql, type AnyColumn } from 'drizzle-orm'
import { rotuloMesCurtoAA } from '@/lib/data-venda'
import { custoPixDaVendaExpr, pixDaOs, pixDaPeca, tarifaPixDaVendaExpr, valorLiquidoExpr } from './valor-liquido'
import { LINHA_PIX } from '@/lib/conciliacao-cartao'
import { taxaDaLinhaOutras } from './taxas-receita'
import { somaCustoMotoExpr } from './custo-moto'
import { chaveCategoria, somarDespesas, type TotalDespesas } from '@/lib/despesas-operacionais'
import { configDespesas } from './config-despesas'
import { categoriasDespesaDoGrupo } from '@/lib/categorias-do-grupo'
import { grupoOuOutras, somarEntradas, taxasDaReceita, type EntradaDre, type GrupoDre, ENTRADA_VAZIA } from '@/lib/dre'

/**
 * Os números do DRE. Nada de regra nova aqui: as mesmas consultas do /financeiro,
 * agrupadas por grupo do DRE em vez de por categoria. O DRE quebra por loja; uma
 * loja escolhida (`lojaId`) restringe a consulta a ela, sem Geral nem memorando.
 *
 * A visão de 12 meses NÃO repete a consulta doze vezes: busca o período inteiro
 * e agrupa em memória. Doze rodadas de meia dúzia de consultas cada derrubam o
 * pooler — ver [[feedback_entregar_rapido]].
 */

const bordas = (ano: number, mes: number) => ({
  inicio: new Date(Date.UTC(ano, mes - 1, 1)),
  fim: new Date(Date.UTC(ano, mes, 1)),
})

/**
 * Categoria → grupo do DRE, comparando por nome normalizado.
 *
 * Nome é a única chave disponível: a despesa do extrato e o lançamento de caixa
 * guardam a categoria como texto, não por id. Categoria de caixa que não existe
 * no catálogo de despesa (hoje "Luz" e "Material escritório") não tem grupo e cai
 * em Outras — a tela lista quem caiu lá, para não virar buraco silencioso.
 */
export async function mapaGrupoPorCategoria(grupoId: string) {
  const linhas = await categoriasDespesaDoGrupo(db, grupoId)
  return new Map(linhas.map(l => [chaveCategoria(l.nome), grupoOuOutras(l.grupoDre)]))
}

function agruparDespesas(
  porCategoria: { categoria: string; total: number }[],
  mapa: Map<string, GrupoDre>,
) {
  const porGrupo: Partial<Record<GrupoDre, number>> = {}
  const semGrupo: string[] = []
  for (const c of porCategoria) {
    const chave = chaveCategoria(c.categoria)
    const grupo = mapa.get(chave)
    if (grupo === undefined) semGrupo.push(c.categoria)
    const destino = grupo ?? 'outras'
    porGrupo[destino] = (porGrupo[destino] ?? 0) + c.total
  }
  return { porGrupo, semGrupo }
}

function memorandoDe(resumo: TotalDespesas) {
  return {
    retiradasSocios:        resumo.foraDoCalculo.retirada_socio,
    compraMercadoria:       resumo.foraDoCalculo.compra_moto,
    transferenciasInternas: resumo.foraDoCalculo.transferencia_interna,
    estornosCliente:        resumo.foraDoCalculo.estorno_cliente,
    investimentos:          resumo.foraDoCalculo.investimento,
  }
}

// ─── Visão por loja, de um mês ───────────────────────────────────────────────

export type ColunaDre = { chave: string; rotulo: string; entrada: EntradaDre }

/**
 * Uma loja escolhida (`lojaId`) restringe a consulta a ela, desde que seja da lista do grupo; nulo ou ausente
 * são todas. A decisão vem do `lojaId`, nunca do tamanho da lista (um grupo de 1 loja também tem Geral).
 */
function lojasDaConsulta(lojaIds: string[], lojaId?: string | null): string[] {
  return lojaId != null ? lojaIds.filter(id => id === lojaId) : lojaIds
}

export async function dreDoMes(opts: {
  grupoId: string
  lojaIds: string[]
  lojaId?: string | null
  ano: number
  mes: number
}): Promise<{ colunas: ColunaDre[]; semGrupo: string[] }> {
  const { grupoId, ano, mes, lojaId } = opts
  const umaLoja = lojaId != null
  const lojaIds = lojasDaConsulta(opts.lojaIds, lojaId)
  if (lojaIds.length === 0) return { colunas: [], semGrupo: [] }
  const { inicio, fim } = bordas(ano, mes)

  const [nomes, porLojaVendas, porLojaOS, porLojaPecas, taxaOutras, resumo, mapa] = await Promise.all([
    db.select({ id: lojas.id, nome: lojas.nome }).from(lojas).where(inArray(lojas.id, lojaIds)),

    db.select({
        lojaId: vendas.lojaId,
        bruto:   sql<string>`COALESCE(SUM(${vendas.valor}::numeric), 0)`,
        liquido: sql<string>`COALESCE(SUM(${valorLiquidoExpr()}), 0)`,
        tarifaPix: sql<string>`COALESCE(SUM(${tarifaPixDaVendaExpr()}), 0)`,
        custoPix: sql<string>`COALESCE(SUM(${custoPixDaVendaExpr()}), 0)`,
        // Mesmo custo do /financeiro, com a queda para a precificação: o
        // resultado operacional do DRE tem que bater com o Lucro Líquido de lá.
        custo:   sql<string>`${somaCustoMotoExpr()}`,
      })
      .from(vendas)
      .innerJoin(motos, eq(vendas.motoId, motos.id))
      .where(and(inArray(vendas.lojaId, lojaIds), gte(vendas.dataVenda, inicio), lt(vendas.dataVenda, fim)))
      .groupBy(vendas.lojaId),

    db.select({
        lojaId:    ordensServico.lojaId,
        servicos:  sql<string>`COALESCE(SUM(${ordensServico.valorServicos}::numeric), 0)`,
        pecas:     sql<string>`COALESCE(SUM(${ordensServico.valorPecas}::numeric), 0)`,
        custoPix:  sql<string>`COALESCE(SUM(${pixDaOs().custo}), 0)`,
      })
      .from(ordensServico)
      .where(and(
        eq(ordensServico.status, 'concluida'),
        inArray(ordensServico.lojaId, lojaIds),
        gte(ordensServico.dataConclusao, inicio),
        lt(ordensServico.dataConclusao, fim),
      ))
      .groupBy(ordensServico.lojaId),

    db.select({
        lojaId: vendasPecas.lojaId,
        total:  sql<string>`COALESCE(SUM(${vendasPecas.valorTotal}::numeric), 0)`,
        custoPix: sql<string>`COALESCE(SUM(${pixDaPeca().custo}), 0)`,
      })
      .from(vendasPecas)
      .where(and(
        inArray(vendasPecas.lojaId, lojaIds),
        gte(vendasPecas.dataVenda, inicio),
        lt(vendasPecas.dataVenda, fim),
      ))
      .groupBy(vendasPecas.lojaId),

    // Taxa de cartão de OS e peça, por loja. A de moto sai de bruto − líquido.
    // O filtro de loja fica no SQL: sem ele a consulta lê a taxa de todas as Contas.
    execRows(sql`
      SELECT loja_id,
             COALESCE(SUM(taxa) FILTER (WHERE tipo <> ${LINHA_PIX}), 0)::text AS taxa,
             COALESCE(SUM(taxa) FILTER (WHERE tipo = ${LINHA_PIX}), 0)::text AS tarifa_pix
        FROM (
          SELECT o.loja_id,
                 ${taxaDaLinhaOutras} AS taxa, c.tipo
            FROM ${conciliacoesCartao} c
            JOIN ${ordensServico} o ON o.id = c.os_id
           WHERE c.conciliado = true
             AND o.status = 'concluida'
             AND o.loja_id = ANY(${sql.param(lojaIds)}::uuid[])
             AND o.data_conclusao >= ${inicio.toISOString()} AND o.data_conclusao < ${fim.toISOString()}
          UNION ALL
          SELECT p.loja_id,
                 ${taxaDaLinhaOutras} AS taxa, c.tipo
            FROM ${conciliacoesCartao} c
            JOIN ${vendasPecas} p ON p.id = c.peca_venda_id
           WHERE c.conciliado = true
             AND p.loja_id = ANY(${sql.param(lojaIds)}::uuid[])
             AND p.data_venda >= ${inicio.toISOString()} AND p.data_venda < ${fim.toISOString()}
        ) t
       GROUP BY loja_id
    `),

    resumoDespesasDoPeriodo(grupoId, lojaIds, inicio, fim, { semGeral: umaLoja }),
    mapaGrupoPorCategoria(grupoId),
  ])

  const num = (v: unknown) => Number(v ?? 0)
  const idx = <T extends { lojaId: string }>(linhas: T[]) => new Map(linhas.map(l => [l.lojaId, l]))
  const vendasPorLoja = idx(porLojaVendas)
  const osPorLoja = idx(porLojaOS)
  const pecasPorLoja = idx(porLojaPecas)
  const taxaPorLoja = new Map(
    (taxaOutras as { loja_id: string; taxa: string; tarifa_pix: string }[]).map(r => [r.loja_id, r]),
  )

  const semGrupo = new Set<string>()
  const colunas: ColunaDre[] = []

  for (const loja of nomes) {
    const v = vendasPorLoja.get(loja.id)
    const os = osPorLoja.get(loja.id)
    const pecas = pecasPorLoja.get(loja.id)
    const despesasDaLoja = resumo.porCategoriaPorLoja.get(loja.id) ?? []
    const { porGrupo, semGrupo: faltando } = agruparDespesas(despesasDaLoja, mapa)
    faltando.forEach(c => semGrupo.add(c))

    const bruto = num(v?.bruto)
    const outras = taxaPorLoja.get(loja.id)
    const entrada: EntradaDre = {
      receitaMotos: bruto,
      receitaServicos: num(os?.servicos),
      receitaPecas: num(pecas?.total) + num(os?.pecas),
      ...taxasDaReceita({
        brutoMotos: bruto, liquidoMotos: num(v?.liquido), tarifaPixMotos: num(v?.tarifaPix),
        taxaCartaoOutras: num(outras?.taxa), tarifaPixOutras: num(outras?.tarifa_pix), custoPixMotos: num(v?.custoPix),
        custoPixOutras: num(os?.custoPix) + num(pecas?.custoPix),
      }),
      cmvMotos: num(v?.custo),
      despesasPorGrupo: porGrupo,
    }
    // Loja sem nada no mês não vira coluna vazia na tabela.
    const temMovimento = entrada.receitaMotos > 0 || entrada.receitaServicos > 0
      || entrada.receitaPecas > 0 || Object.keys(porGrupo).length > 0
    if (temMovimento) colunas.push({ chave: loja.id, rotulo: loja.nome, entrada })
  }

  // Geral (Empresa): despesa sem loja atribuída. Não tem receita — venda, OS e
  // peça pertencem sempre a uma loja. Com uma loja escolhida, fica de fora.
  if (!umaLoja) {
    const { porGrupo: grupoGeral, semGrupo: faltandoGeral } = agruparDespesas(resumo.porCategoriaGeral, mapa)
    faltandoGeral.forEach(c => semGrupo.add(c))
    if (Object.keys(grupoGeral).length > 0) {
      colunas.push({
        chave: '__geral',
        rotulo: 'Geral (Empresa)',
        entrada: { ...ENTRADA_VAZIA, despesasPorGrupo: grupoGeral },
      })
    }
  }

  return { colunas, semGrupo: [...semGrupo] }
}

/** Memorando do mês inteiro, para a coluna TOTAL. */
export async function memorandoDoMes(grupoId: string, lojaIds: string[], ano: number, mes: number) {
  const { inicio, fim } = bordas(ano, mes)
  return memorandoDe(await resumoDespesasDoPeriodo(grupoId, lojaIds, inicio, fim))
}

// ─── Visão de evolução: N meses, consolidado do grupo ────────────────────────

export type MesDre = { ano: number; mes: number; entrada: EntradaDre }

export async function dreEvolucao(opts: {
  grupoId: string
  lojaIds: string[]
  /** Uma loja escolhida: só as despesas e receitas dela, sem Geral nem memorando. Nulo ou ausente = todas. */
  lojaId?: string | null
  /** Mês final (inclusive). */
  ano: number
  mes: number
  meses: number
}): Promise<MesDre[]> {
  const { grupoId, ano, mes, meses, lojaId } = opts
  const umaLoja = lojaId != null
  const lojaIds = lojasDaConsulta(opts.lojaIds, lojaId)
  if (lojaIds.length === 0) return []

  const inicio = new Date(Date.UTC(ano, mes - meses, 1))
  const fim = new Date(Date.UTC(ano, mes, 1))
  const chaveDe = (d: Date) => `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}`

  const [vendasMes, osMes, pecasMes, taxaMes, linhasDespesa, mapa] = await Promise.all([
    db.select({
        mes:     sql<string>`to_char(${vendas.dataVenda} AT TIME ZONE 'UTC', 'YYYY-FMMM')`,
        bruto:   sql<string>`COALESCE(SUM(${vendas.valor}::numeric), 0)`,
        liquido: sql<string>`COALESCE(SUM(${valorLiquidoExpr()}), 0)`,
        tarifaPix: sql<string>`COALESCE(SUM(${tarifaPixDaVendaExpr()}), 0)`,
        custoPix: sql<string>`COALESCE(SUM(${custoPixDaVendaExpr()}), 0)`,
        custo:   sql<string>`${somaCustoMotoExpr()}`,
      })
      .from(vendas)
      .innerJoin(motos, eq(vendas.motoId, motos.id))
      .where(and(inArray(vendas.lojaId, lojaIds), gte(vendas.dataVenda, inicio), lt(vendas.dataVenda, fim)))
      .groupBy(sql`1`),

    db.select({
        mes:      sql<string>`to_char(${ordensServico.dataConclusao} AT TIME ZONE 'UTC', 'YYYY-FMMM')`,
        servicos: sql<string>`COALESCE(SUM(${ordensServico.valorServicos}::numeric), 0)`,
        pecas:    sql<string>`COALESCE(SUM(${ordensServico.valorPecas}::numeric), 0)`,
        custoPix: sql<string>`COALESCE(SUM(${pixDaOs().custo}), 0)`,
      })
      .from(ordensServico)
      .where(and(
        eq(ordensServico.status, 'concluida'),
        inArray(ordensServico.lojaId, lojaIds),
        gte(ordensServico.dataConclusao, inicio),
        lt(ordensServico.dataConclusao, fim),
      ))
      .groupBy(sql`1`),

    db.select({
        mes:   sql<string>`to_char(${vendasPecas.dataVenda} AT TIME ZONE 'UTC', 'YYYY-FMMM')`,
        total: sql<string>`COALESCE(SUM(${vendasPecas.valorTotal}::numeric), 0)`,
        custoPix: sql<string>`COALESCE(SUM(${pixDaPeca().custo}), 0)`,
      })
      .from(vendasPecas)
      .where(and(
        inArray(vendasPecas.lojaId, lojaIds),
        gte(vendasPecas.dataVenda, inicio),
        lt(vendasPecas.dataVenda, fim),
      ))
      .groupBy(sql`1`),

    // O filtro de loja fica no SQL: sem ele a consulta lê a taxa de todas as Contas.
    execRows(sql`
      SELECT to_char(data AT TIME ZONE 'UTC', 'YYYY-FMMM') AS mes,
             COALESCE(SUM(taxa) FILTER (WHERE tipo <> ${LINHA_PIX}), 0)::text AS taxa,
             COALESCE(SUM(taxa) FILTER (WHERE tipo = ${LINHA_PIX}), 0)::text AS tarifa_pix
        FROM (
          SELECT o.data_conclusao AS data,
                 ${taxaDaLinhaOutras} AS taxa, c.tipo
            FROM ${conciliacoesCartao} c
            JOIN ${ordensServico} o ON o.id = c.os_id
           WHERE c.conciliado = true AND o.status = 'concluida'
             AND o.loja_id = ANY(${sql.param(lojaIds)}::uuid[])
             AND o.data_conclusao >= ${inicio.toISOString()} AND o.data_conclusao < ${fim.toISOString()}
          UNION ALL
          SELECT p.data_venda AS data,
                 ${taxaDaLinhaOutras} AS taxa, c.tipo
            FROM ${conciliacoesCartao} c
            JOIN ${vendasPecas} p ON p.id = c.peca_venda_id
           WHERE c.conciliado = true
             AND p.loja_id = ANY(${sql.param(lojaIds)}::uuid[])
             AND p.data_venda >= ${inicio.toISOString()} AND p.data_venda < ${fim.toISOString()}
        ) t
       GROUP BY 1
    `),

    despesasPorMes(grupoId, lojaIds, inicio, fim, { semGeral: umaLoja }),
    mapaGrupoPorCategoria(grupoId),
  ])

  const num = (v: unknown) => Number(v ?? 0)
  const porChave = <T extends { mes: string }>(linhas: T[]) => new Map(linhas.map(l => [l.mes, l]))
  const v = porChave(vendasMes)
  const os = porChave(osMes)
  const pc = porChave(pecasMes)
  const tx = new Map((taxaMes as { mes: string; taxa: string; tarifa_pix: string }[]).map(r => [r.mes, r]))

  const saida: MesDre[] = []
  for (let i = 0; i < meses; i++) {
    const d = new Date(Date.UTC(ano, mes - meses + i, 1))
    const chave = chaveDe(d)
    const bruto = num(v.get(chave)?.bruto)
    const resumo = linhasDespesa.get(chave)
    const { porGrupo } = resumo
      ? agruparDespesas(resumo.porCategoria, mapa)
      : { porGrupo: {} as Partial<Record<GrupoDre, number>> }

    saida.push({
      ano: d.getUTCFullYear(),
      mes: d.getUTCMonth() + 1,
      entrada: {
        receitaMotos: bruto,
        receitaServicos: num(os.get(chave)?.servicos),
        receitaPecas: num(pc.get(chave)?.total) + num(os.get(chave)?.pecas),
        ...taxasDaReceita({
          brutoMotos: bruto, liquidoMotos: num(v.get(chave)?.liquido), tarifaPixMotos: num(v.get(chave)?.tarifaPix),
          taxaCartaoOutras: num(tx.get(chave)?.taxa), tarifaPixOutras: num(tx.get(chave)?.tarifa_pix), custoPixMotos: num(v.get(chave)?.custoPix),
          custoPixOutras: num(os.get(chave)?.custoPix) + num(pc.get(chave)?.custoPix),
        }),
        cmvMotos: num(v.get(chave)?.custo),
        despesasPorGrupo: porGrupo,
        memorando: resumo && !umaLoja ? memorandoDe(resumo) : {},
      },
    })
  }
  return saida
}

// ─── Despesas ────────────────────────────────────────────────────────────────

/** As três fontes de despesa do período, já passadas pelo somarDespesas. */
/**
 * As três fontes de despesa do período, cruas — extrato, lançamento manual e
 * gaveta —, com a configuração de exclusão junto.
 *
 * É o único lugar que lê essas três tabelas para efeito de despesa. O DRE soma,
 * a exportação contábil lista linha a linha, e as duas veem exatamente as
 * mesmas linhas: um relatório que o contador confere e que não bate com o DRE
 * da tela não serve para nada.
 *
 * As colunas descritivas (data, banco, descrição) não são usadas pelo
 * `somarDespesas` — vão junto porque a exportação precisa delas e uma segunda
 * consulta só para elas abriria a porta para as duas divergirem.
 */
export async function fontesDespesaDoPeriodo(
  grupoId: string, lojaIds: string[], inicio: Date, fim: Date, opcoes: { soLojas?: boolean; semGeral?: boolean } = {},
) {
  const config = await configDespesas(grupoId)
  // A API (#326) pede só as lojas dela e a empresa geral (loja nula). Sem a opção o filtro some e o DRE lê o grupo todo.
  // `semGeral` é a visão de uma loja (#705): só as lojas pedidas, sem a linha de loja nula.
  const filtroLojas = (coluna: AnyColumn) => {
    if (opcoes.semGeral) return inArray(coluna, lojaIds)
    return opcoes.soLojas ? or(isNull(coluna), inArray(coluna, lojaIds)) : undefined
  }
  const [banco, manuais, caixa] = await Promise.all([
    db.select({
        data: despesasOpenFinance.data,
        banco: despesasOpenFinance.banco,
        valor: despesasOpenFinance.valor,
        categoria: despesasOpenFinance.categoria,
        favorecidoNome: despesasOpenFinance.favorecidoNome,
        descricao: despesasOpenFinance.descricao,
        lojaId: despesasOpenFinance.lojaId,
      })
      .from(despesasOpenFinance)
      .where(and(
        eq(despesasOpenFinance.grupoId, grupoId),
        filtroLojas(despesasOpenFinance.lojaId),
        gte(despesasOpenFinance.data, inicio),
        lt(despesasOpenFinance.data, fim),
      )),

    // Sem o NOT EXISTS, toda despesa lançada pelo botão do Importar do Banco
    // entraria duas vezes.
    db.select({
        data: despesas.data,
        valor: despesas.valor,
        categoria: despesas.categoria,
        descricao: despesas.descricao,
        beneficiario: despesas.beneficiario,
        banco: despesas.banco,
        formaPagamento: despesas.formaPagamento,
        lojaId: despesas.lojaId,
      })
      .from(despesas)
      .where(and(
        eq(despesas.grupoId, grupoId),
        filtroLojas(despesas.lojaId),
        gte(despesas.data, inicio.toISOString().slice(0, 10)),
        lt(despesas.data, fim.toISOString().slice(0, 10)),
        sql`NOT EXISTS (SELECT 1 FROM ${despesasOpenFinance} o WHERE o.despesa_id = ${despesas.id})`,
      )),

    db.select({
        data: lancamentosCaixa.data,
        valor: lancamentosCaixa.valor,
        categoria: lancamentosCaixa.categoria,
        descricao: lancamentosCaixa.descricao,
        lojaId: lancamentosCaixa.lojaId,
      })
      .from(lancamentosCaixa)
      .where(and(
        eq(lancamentosCaixa.tipo, 'saida'),
        ne(lancamentosCaixa.statusAprovacao, 'reprovado'),
        // lancamentos_caixa nao tem grupo_id: o recorte por bandeira vem das
        // lojas, como o /financeiro tambem faz. Sem isto, a gaveta de BH entraria
        // na despesa do Sul de Minas.
        inArray(lancamentosCaixa.lojaId, lojaIds),
        gte(lancamentosCaixa.data, inicio.toISOString().slice(0, 10)),
        lt(lancamentosCaixa.data, fim.toISOString().slice(0, 10)),
      )),
  ])

  return { config, banco, manuais, caixa }
}

async function resumoDespesasDoPeriodo(
  grupoId: string, lojaIds: string[], inicio: Date, fim: Date, opcoes: { semGeral?: boolean } = {},
) {
  const { config, banco, manuais, caixa } = await fontesDespesaDoPeriodo(grupoId, lojaIds, inicio, fim, opcoes)
  return somarDespesas(banco, manuais, config, caixa)
}

/**
 * O mesmo, mas para N meses de uma vez: busca o período inteiro e chama o
 * somarDespesas mês a mês em memória. Repetir as consultas por mês é o que
 * derrubaria o pooler.
 */
async function despesasPorMes(
  grupoId: string, lojaIds: string[], inicio: Date, fim: Date, opcoes: { semGeral?: boolean } = {},
) {
  const { config, banco, manuais, caixa } = await fontesDespesaDoPeriodo(grupoId, lojaIds, inicio, fim, opcoes)
  const chave = (d: Date | string) => {
    const dt = typeof d === 'string' ? new Date(`${d}T12:00:00Z`) : d
    return `${dt.getUTCFullYear()}-${dt.getUTCMonth() + 1}`
  }

  const meses = new Set<string>([
    ...banco.map(b => chave(b.data)),
    ...manuais.map(m => chave(m.data)),
    ...caixa.map(c => chave(c.data)),
  ])

  const saida = new Map<string, TotalDespesas>()
  for (const m of meses) {
    saida.set(m, somarDespesas(
      banco.filter(b => chave(b.data) === m),
      manuais.filter(x => chave(x.data) === m),
      config,
      caixa.filter(c => chave(c.data) === m),
    ))
  }
  return saida
}

// ─── Colunas prontas para a tabela ───────────────────────────────────────────
// A tela de navegar e a de imprimir chamam estes dois: um demonstrativo que
// muda de número conforme a página que o mostra não serve pra conferir nada.

/**
 * Colunas da visão por loja: cada loja, o Geral (Empresa) e o TOTAL. Com uma loja escolhida, só a coluna dela:
 * sem Geral, sem TOTAL e sem memorando.
 */
export async function colunasDoMes(opts: {
  grupoId: string; lojaIds: string[]; lojaId?: string | null; ano: number; mes: number
}) {
  const { colunas, semGrupo } = await dreDoMes(opts)
  if (colunas.length === 0 || opts.lojaId != null) return { colunas, semGrupo }

  const total = colunas.reduce((a, c) => somarEntradas(a, c.entrada), ENTRADA_VAZIA)
  // O memorando só aparece no TOTAL (#705). As linhas guardam a loja, mas uma coluna de loja o mostraria
  // zerado, como se ela não tivesse tido retirada.
  total.memorando = await memorandoDoMes(opts.grupoId, opts.lojaIds, opts.ano, opts.mes)

  return { colunas: [...colunas, { chave: '__total', rotulo: 'TOTAL', entrada: total }], semGrupo }
}

/** Colunas da visão de evolução: um mês por coluna, consolidado do grupo ou só a loja escolhida. */
export async function colunasEvolucao(opts: {
  grupoId: string; lojaIds: string[]; lojaId?: string | null; ano: number; mes: number; meses: number
}) {
  const linhas = await dreEvolucao(opts)
  return linhas.map(m => ({
    chave: `${m.ano}-${m.mes}`,
    rotulo: rotuloMesCurtoAA(m.ano, m.mes),
    entrada: m.entrada,
  }))
}
