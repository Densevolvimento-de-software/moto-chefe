// Teste de banco: roda contra o Postgres descartável do CI (job `banco` do ci.yml).
// Como montar local: ver o cabeçalho de src/lib/pedido-venda.db.test.ts.
// O DRE usa o db global (sem transação), então os dados são gravados de verdade e
// apagados no after.
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import type { EntradaDre } from '@/lib/dre'
import type { ColunaDre } from '@/lib/queries/dre'
import type { Base } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Dre = typeof import('@/lib/queries/dre')
let db: Db['db']
let execRows: Db['execRows']
let dreDoMes: Dre['dreDoMes']
let dreEvolucao: Dre['dreEvolucao']
let colunasDoMes: Dre['colunasDoMes']
let colunasEvolucao: Dre['colunasEvolucao']
const lojas: Record<'a1' | 'a2' | 'b', string> = { a1: '', a2: '', b: '' }
const grupos: Record<'a' | 'b', string> = { a: '', b: '' }
const contas: string[] = []
const CNPJS = ['00000000048801', '00000000048802']

const linha = async (q: ReturnType<typeof sql>) => (await execRows(q))[0] as { id: string }
const lista = (ids: string[]) => sql.join(ids.map(i => sql`${i}`), sql`, `)

// Taxa = bruto − líquido de cada transação conciliada.
async function os(lojaId: string, usuarioId: string, grupoId: string, taxa: number) {
  const o = await linha(sql`insert into ordens_servico (loja_id, aberta_por, descricao, status, valor_servicos, data_conclusao)
    values (${lojaId}, ${usuarioId}, 'OS 488', 'concluida', 100, '2026-09-15T15:00:00Z'::timestamptz) returning id`)
  await db.execute(sql`insert into conciliacoes_cartao (grupo_id, operadora, data_transacao, valor_bruto, valor_liquido, os_id, conciliado)
    values (${grupoId}, 'stone', '2026-09-15', 100, ${100 - taxa}, ${o.id}, true)`)
}
async function peca(lojaId: string, usuarioId: string, grupoId: string, taxa: number) {
  const p = await linha(sql`insert into vendas_pecas (loja_id, vendedor_id, forma_pagamento, valor_total, data_venda)
    values (${lojaId}, ${usuarioId}, 'cartao', 50, '2026-09-20T15:00:00Z'::timestamptz) returning id`)
  await db.execute(sql`insert into conciliacoes_cartao (grupo_id, operadora, data_transacao, valor_bruto, valor_liquido, peca_venda_id, conciliado)
    values (${grupoId}, 'stone', '2026-09-20', 50, ${50 - taxa}, ${p.id}, true)`)
}

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  ;({ dreDoMes, dreEvolucao, colunasDoMes, colunasEvolucao } = await import('@/lib/queries/dre'))
  for (const [chave, cnpj] of [['a', CNPJS[0]], ['b', CNPJS[1]]] as const) {
    const conta = await linha(sql`insert into contas (nome) values (${'DRE 488 ' + chave}) returning id`)
    contas.push(conta.id)
    grupos[chave] = (await linha(sql`insert into grupos (nome, cnpj, conta_id) values (${'DRE 488 ' + chave}, ${cnpj}, ${conta.id}) returning id`)).id
  }
  for (const [chave, grupo] of [['a1', 'a'], ['a2', 'a'], ['b', 'b']] as const) {
    lojas[chave] = (await linha(sql`insert into lojas (nome, cidade, endereco, grupo_id) values (${'Loja 488 ' + chave}, 'C', 'R', ${grupos[grupo]}) returning id`)).id
  }
  const u = await linha(sql`insert into usuarios (id, nome, email, papel, loja_id) values (gen_random_uuid(), 'Mec 488', 'mec488@teste.invalid', 'mecanico', ${lojas.a1}) returning id`)
  await os(lojas.a1, u.id, grupos.a, 10)
  await peca(lojas.a1, u.id, grupos.a, 5)
  await peca(lojas.a2, u.id, grupos.a, 3)
  await os(lojas.b, u.id, grupos.b, 7)
  await peca(lojas.b, u.id, grupos.b, 4)
})

after(async () => {
  const ids = Object.values(lojas)
  await db.execute(sql`delete from conciliacoes_cartao where grupo_id in (${lista(Object.values(grupos))})`)
  await db.execute(sql`delete from ordens_servico where loja_id in (${lista(ids)})`)
  await db.execute(sql`delete from vendas_pecas where loja_id in (${lista(ids)})`)
  await db.execute(sql`delete from usuarios where email = 'mec488@teste.invalid'`)
  await db.execute(sql`delete from lojas where id in (${lista(ids)})`)
  await db.execute(sql`delete from grupos where cnpj in (${lista(CNPJS)})`)
  await db.execute(sql`delete from contas where id in (${lista(contas)})`)
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const setembroDaA = { grupoId: '', lojaIds: [] as string[], ano: 2026, mes: 9 }

test('DRE do mês: taxa de cartão de OS e peça só das lojas pedidas, e a soma por loja bate com o total', async () => {
  const { colunas } = await dreDoMes({ ...setembroDaA, grupoId: grupos.a, lojaIds: [lojas.a1, lojas.a2] })
  const taxa = new Map(colunas.map(c => [c.chave, c.entrada.taxasCartao]))
  assert.equal(taxa.get(lojas.a1), 15)
  assert.equal(taxa.get(lojas.a2), 3)
  assert.equal(taxa.has(lojas.b), false, 'loja da Conta B não vira coluna')
  assert.equal(colunas.reduce((s, c) => s + c.entrada.taxasCartao, 0), 18, 'sem a taxa da Conta B')

  const soA2 = await dreDoMes({ ...setembroDaA, grupoId: grupos.a, lojaIds: [lojas.a2] })
  assert.deepEqual(soA2.colunas.map(c => [c.chave, c.entrada.taxasCartao]), [[lojas.a2, 3]])
})

test('DRE evolução: a taxa do mês é só das lojas pedidas e bate com a soma do DRE do mês', async () => {
  const evolucao = await dreEvolucao({ grupoId: grupos.a, lojaIds: [lojas.a1, lojas.a2], ano: 2026, mes: 9, meses: 2 })
  assert.deepEqual(evolucao.map(m => [m.mes, m.entrada.taxasCartao]), [[8, 0], [9, 18]])

  const daB = await dreEvolucao({ grupoId: grupos.b, lojaIds: [lojas.b], ano: 2026, mes: 9, meses: 1 })
  assert.equal(daB[0].entrada.taxasCartao, 11, 'a Conta B não vê a taxa da A')
})

// Outubro/2026: grupo G com 3 lojas (a 3 inativa, com OS), Geral, memorando, uma Conta B e um grupo de 1 loja.
// Os valores fixos são da semente abaixo; eles provam que "Todas as lojas" não muda e que a Conta B não entra.
describe('DRE de outubro/2026 com semente completa', () => {
  const OUT = { ano: 2026, mes: 10 }
  const EM = '2026-10-05T15:00:00Z'
  let g: Base
  let u: Base
  let l2 = ''
  let l3 = ''
  let usuarioG = ''
  let usuarioB = ''
  const contaIds: string[] = []

  before(async () => {
    const seed = await import('@/test/semear-conta')
    const alvos = await import('@/test/semear-alvos-conciliacao')
    const despesas = await import('@/test/semear-despesas')
    const prefixo = 'DRE705'

    g = await seed.semearContaBase(db, { prefixo, nome: 'GrupoG', cnpj: seed.cnpjDeTeste() })
    u = await seed.semearContaBase(db, { prefixo, nome: 'GrupoU', cnpj: seed.cnpjDeTeste() })
    contaIds.push(g.contaId, u.contaId)
    l2 = await seed.semearLoja(db, g.grupoId, 'Loja DRE705 2')
    l3 = await seed.semearLoja(db, g.grupoId, 'Loja DRE705 3')
    await db.execute(sql`update lojas set ativa = false where id = ${l3}`)
    usuarioG = await seed.semearUsuario(db, g, { papel: 'aux_adm', rotulo: 'op' })
    usuarioB = await seed.semearUsuario(db, { ...g, grupoId: grupos.b, lojaId: lojas.b, nome: 'GrupoB' }, { papel: 'aux_adm', rotulo: 'op' })
    const modeloId = await seed.semearModelo(db, 'Modelo DRE705')
    await db.execute(sql`insert into categorias_despesa (grupo_id, nome, grupo_dre, conta_como_despesa, motivo_nao_operacional)
      values (${g.grupoId}, 'Aluguel', 'ocupacao', true, null),
             (${g.grupoId}, 'Marketing', 'comerciais', true, null),
             (${g.grupoId}, 'Retirada de sócio', null, false, 'retirada_socio'),
             (${g.grupoId}, 'Consórcio', null, false, 'investimento')`)

    // Loja 1 (G): moto de 5000 com custo 3000; OS de 200 em serviço e 50 em peça, com 6 de taxa de cartão; peça de 100;
    // despesa de 40 (banco 30 + manual 10) em Aluguel; caixa de 10 em Luz (fora do catálogo).
    const l1 = { lojaId: g.lojaId, usuarioId: usuarioG, em: EM }
    const venda = await alvos.semearVendaMoto(db, { ...l1, modeloId }, [{ tipo: 'dinheiro', valor: 5000 }])
    await db.execute(sql`update motos set preco_compra = 3000 where id = (select moto_id from vendas where id = ${venda})`)
    const osL1 = await alvos.semearOs(db, l1, [{ tipo: 'cartao', valor: 250 }],
      [{ tipo: 'servico', valorUnitario: '200' }, { tipo: 'peca', valorUnitario: '50' }])
    await db.execute(sql`insert into conciliacoes_cartao (grupo_id, operadora, data_transacao, valor_bruto, valor_liquido, os_id, conciliado)
      values (${g.grupoId}, 'stone', '2026-10-05', 200, 194, ${osL1}, true)`)
    await alvos.semearVendaPeca(db, l1, [{ tipo: 'dinheiro', valor: 100 }])
    await despesas.semearSaidaDoExtrato(db, { grupoId: g.grupoId, categoria: 'Aluguel', lojaId: g.lojaId, data: '2026-10-06' })
    await despesas.semearDespesa(db, { grupoId: g.grupoId, usuarioId: usuarioG, categoria: 'Aluguel', lojaId: g.lojaId, valor: '10.00', data: '2026-10-07' })
    await despesas.semearLancamentoCaixa(db, { lojaId: g.lojaId, usuarioId: usuarioG, categoria: 'Luz', data: '2026-10-08' })

    // Loja 2 (G): peça de 60; despesa de 70 em Marketing (banco 30 + manual 40); retirada de sócio de 200 e consórcio
    // (investimento) de 300 (só memorando).
    const l2b = { lojaId: l2, usuarioId: usuarioG, em: EM }
    await alvos.semearVendaPeca(db, l2b, [{ tipo: 'dinheiro', valor: 60 }])
    await despesas.semearSaidaDoExtrato(db, { grupoId: g.grupoId, categoria: 'Marketing', lojaId: l2, data: '2026-10-10' })
    await despesas.semearDespesa(db, { grupoId: g.grupoId, usuarioId: usuarioG, categoria: 'Marketing', lojaId: l2, valor: '40.00', data: '2026-10-11' })
    await despesas.semearDespesa(db, { grupoId: g.grupoId, usuarioId: usuarioG, categoria: 'Retirada de sócio', lojaId: l2, valor: '200.00', data: '2026-10-11' })
    await despesas.semearDespesa(db, { grupoId: g.grupoId, usuarioId: usuarioG, categoria: 'Consórcio', lojaId: l2, valor: '300.00', data: '2026-10-11' })

    // Loja 3 (G), inativa, com movimento: OS de serviço de 100.
    await alvos.semearOs(db, { lojaId: l3, usuarioId: usuarioG, em: EM }, [{ tipo: 'dinheiro', valor: 100 }],
      [{ tipo: 'servico', valorUnitario: '100' }])

    // Geral (sem loja): 30 de Internet (fora do catálogo), retirada de sócio de 500 e consórcio de 30 do extrato (só memorando).
    await despesas.semearSaidaDoExtrato(db, { grupoId: g.grupoId, categoria: 'Internet', lojaId: null, data: '2026-10-09' })
    await despesas.semearDespesa(db, { grupoId: g.grupoId, usuarioId: usuarioG, categoria: 'Retirada de sócio', lojaId: null, valor: '500.00', data: '2026-10-12' })
    await despesas.semearSaidaDoExtrato(db, { grupoId: g.grupoId, categoria: 'Consórcio', lojaId: null, data: '2026-10-13' })

    // Conta B: mesmo mês e mesmas categorias, para provar que nada vaza para o grupo G.
    await despesas.semearSaidaDoExtrato(db, { grupoId: grupos.b, categoria: 'Aluguel', lojaId: lojas.b, data: '2026-10-06' })
    await despesas.semearDespesa(db, { grupoId: grupos.b, usuarioId: usuarioB, categoria: 'Aluguel', lojaId: lojas.b, valor: '10.00', data: '2026-10-07' })
    await despesas.semearLancamentoCaixa(db, { lojaId: lojas.b, usuarioId: usuarioB, categoria: 'Luz', data: '2026-10-08' })

    // Grupo de 1 loja, com despesa sem loja (o Geral continua existindo nele).
    await despesas.semearSaidaDoExtrato(db, { grupoId: u.grupoId, categoria: 'Internet', lojaId: null, data: '2026-10-09' })
  })

  after(async () => {
    const seed = await import('@/test/semear-conta')
    const lojasG = [g.lojaId, l2, l3, u.lojaId]
    const gruposSemeados = [g.grupoId, u.grupoId, grupos.b]
    await db.execute(sql`delete from conciliacoes_cartao where grupo_id in (${lista([g.grupoId, u.grupoId])})`)
    await db.execute(sql`delete from lancamentos_caixa where loja_id in (${lista([...lojasG, lojas.b])})`)
    await db.execute(sql`delete from despesas where grupo_id in (${lista(gruposSemeados)})`)
    await db.execute(sql`delete from despesas_open_finance where grupo_id in (${lista(gruposSemeados)})`)
    await db.execute(sql`delete from vendas where loja_id in (${lista(lojasG)})`)
    await db.execute(sql`delete from pedidos_venda where loja_id in (${lista(lojasG)})`)
    await db.execute(sql`delete from motos where loja_id in (${lista(lojasG)})`)
    await db.execute(sql`delete from vendas_pecas where loja_id in (${lista(lojasG)})`)
    await db.execute(sql`delete from os_itens where os_id in (select id from ordens_servico where loja_id in (${lista(lojasG)}))`)
    await db.execute(sql`delete from ordens_servico where loja_id in (${lista(lojasG)})`)
    await db.execute(sql`delete from modelos where modelo = 'Modelo DRE705'`)
    await seed.apagarContasSemeadas(db, { contaIds, prefixo: 'DRE705' })
  })

  const valores = (e: EntradaDre) => ({
    receitaMotos: e.receitaMotos,
    receitaServicos: e.receitaServicos,
    receitaPecas: e.receitaPecas,
    cmvMotos: e.cmvMotos,
    taxasCartao: e.taxasCartao,
    tarifaPix: e.tarifaPix,
    custoPix: e.custoPix,
    despesas: e.despesasPorGrupo,
  })
  const porRotulo = (a: { rotulo: string }, b: { rotulo: string }) => a.rotulo.localeCompare(b.rotulo)
  const todasComGeral = () => colunasDoMes({ grupoId: g.grupoId, lojaIds: [g.lojaId, l2, l3], ...OUT })

  test('Todas as lojas: cada loja, o Geral e o TOTAL saem com os valores de outubro', async () => {
    const { colunas, semGrupo } = await todasComGeral()
    assert.deepEqual(
      colunas.map((c: ColunaDre) => ({ rotulo: c.rotulo, ...valores(c.entrada) })).sort(porRotulo),
      [
        { rotulo: 'Geral (Empresa)', receitaMotos: 0, receitaServicos: 0, receitaPecas: 0, cmvMotos: 0, taxasCartao: 0, tarifaPix: 0, custoPix: 0, despesas: { outras: 30 } },
        { rotulo: 'Loja DRE705 2', receitaMotos: 0, receitaServicos: 0, receitaPecas: 60, cmvMotos: 0, taxasCartao: 0, tarifaPix: 0, custoPix: 0, despesas: { comerciais: 70 } },
        { rotulo: 'Loja DRE705 3', receitaMotos: 0, receitaServicos: 100, receitaPecas: 0, cmvMotos: 0, taxasCartao: 0, tarifaPix: 0, custoPix: 0, despesas: {} },
        { rotulo: 'Loja DRE705 GrupoG', receitaMotos: 5000, receitaServicos: 200, receitaPecas: 150, cmvMotos: 3000, taxasCartao: 6, tarifaPix: 0, custoPix: 0, despesas: { ocupacao: 40, outras: 10 } },
        { rotulo: 'TOTAL', receitaMotos: 5000, receitaServicos: 300, receitaPecas: 210, cmvMotos: 3000, taxasCartao: 6, tarifaPix: 0, custoPix: 0, despesas: { ocupacao: 40, comerciais: 70, outras: 40 } },
      ],
    )
    assert.deepEqual([...semGrupo].sort(), ['Internet', 'Luz'])
  })

  test('Todas as lojas: o TOTAL leva o memorando inteiro do grupo (retiradas de sócio e consórcio, de loja e do Geral)', async () => {
    const { colunas } = await todasComGeral()
    assert.deepEqual(colunas.at(-1)?.entrada.memorando, { retiradasSocios: 700, compraMercadoria: 0, transferenciasInternas: 0, estornosCliente: 0, investimentos: 330 })
  })

  test('Todas as lojas: a soma das lojas e do Geral bate com o TOTAL em cada receita e em cada grupo de despesa', async () => {
    const { colunas } = await todasComGeral()
    const partes = colunas.filter(c => c.chave !== '__total')
    const total = colunas.find(c => c.chave === '__total')?.entrada
    assert.ok(total, 'a visão de Todas tem TOTAL')
    for (const campo of ['receitaMotos', 'receitaServicos', 'receitaPecas', 'cmvMotos', 'taxasCartao'] as const) {
      assert.equal(partes.reduce((s, c) => s + c.entrada[campo], 0), total[campo], campo)
    }
    for (const grupo of ['ocupacao', 'comerciais', 'outras'] as const) {
      assert.equal(partes.reduce((s, c) => s + (c.entrada.despesasPorGrupo[grupo] ?? 0), 0), total.despesasPorGrupo[grupo] ?? 0, grupo)
    }
  })

  test('Todas as lojas, Evolução: o mês de outubro soma as lojas e o Geral, leva o memorando; os meses vizinhos saem zerados', async () => {
    const evolucao = await colunasEvolucao({ grupoId: g.grupoId, lojaIds: [g.lojaId, l2, l3], ...OUT, meses: 12 })
    const outubro = evolucao.at(-1)?.entrada
    assert.ok(outubro)
    assert.deepEqual(valores(outubro), {
      receitaMotos: 5000, receitaServicos: 300, receitaPecas: 210, cmvMotos: 3000, taxasCartao: 6, tarifaPix: 0, custoPix: 0,
      despesas: { ocupacao: 40, comerciais: 70, outras: 40 },
    })
    assert.deepEqual(outubro.memorando, { retiradasSocios: 700, compraMercadoria: 0, transferenciasInternas: 0, estornosCliente: 0, investimentos: 330 })
    assert.ok(evolucao.slice(0, -1).every(c => valores(c.entrada).receitaMotos === 0 && Object.keys(c.entrada.despesasPorGrupo).length === 0))
  })

  test('Todas as lojas, em grupo de 1 loja: o Geral continua como coluna, sem virar uma loja a mais', async () => {
    const { colunas } = await colunasDoMes({ grupoId: u.grupoId, lojaIds: [u.lojaId], ...OUT })
    assert.deepEqual(colunas.map(c => c.chave), ['__geral', '__total'])
  })

  // Uma loja escolhida (#705): a visão é só a loja, sem Geral, sem TOTAL e sem memorando.
  const colunaDe = (c: ColunaDre) => ({ rotulo: c.rotulo, ...valores(c.entrada) })
  const porLojaDaLoja = (lojaId: string) => colunasDoMes({ grupoId: g.grupoId, lojaIds: [g.lojaId, l2, l3], lojaId, ...OUT })

  test('Por loja com uma loja escolhida: a visão tem só a coluna dela, com os valores dela', async () => {
    const { colunas } = await porLojaDaLoja(g.lojaId)
    assert.deepEqual(colunas.map(colunaDe), [
      { rotulo: 'Loja DRE705 GrupoG', receitaMotos: 5000, receitaServicos: 200, receitaPecas: 150, cmvMotos: 3000, taxasCartao: 6, tarifaPix: 0, custoPix: 0, despesas: { ocupacao: 40, outras: 10 } },
    ])
  })

  test('Sem grupo com uma loja escolhida: lista só as categorias da loja, não as do Geral (Internet)', async () => {
    const { semGrupo } = await porLojaDaLoja(g.lojaId)
    assert.deepEqual(semGrupo, ['Luz'])
  })

  test('Por loja com uma loja escolhida inativa: a coluna dela aparece com o movimento dela', async () => {
    const { colunas } = await porLojaDaLoja(l3)
    assert.deepEqual(colunas.map(colunaDe), [
      { rotulo: 'Loja DRE705 3', receitaMotos: 0, receitaServicos: 100, receitaPecas: 0, cmvMotos: 0, taxasCartao: 0, tarifaPix: 0, custoPix: 0, despesas: {} },
    ])
  })

  test('Por loja com uma loja de outra Conta pedida: a visão sai vazia, sem dado da Conta B', async () => {
    const { colunas, semGrupo } = await porLojaDaLoja(lojas.b)
    assert.deepEqual(colunas, [])
    assert.deepEqual(semGrupo, [])
  })

  test('Por loja com uma loja escolhida, num grupo de 1 loja sem movimento: não traz Geral nem TOTAL', async () => {
    const { colunas } = await colunasDoMes({ grupoId: u.grupoId, lojaIds: [u.lojaId], lojaId: u.lojaId, ...OUT })
    assert.deepEqual(colunas, [])
  })

  test('Evolução com uma loja escolhida: o mês traz só as despesas dela, sem Geral nem de outra loja, e sem memorando', async () => {
    const evolucao = await colunasEvolucao({ grupoId: g.grupoId, lojaIds: [g.lojaId, l2, l3], lojaId: g.lojaId, ...OUT, meses: 12 })
    const outubro = evolucao.at(-1)?.entrada
    assert.ok(outubro)
    assert.deepEqual(valores(outubro), {
      receitaMotos: 5000, receitaServicos: 200, receitaPecas: 150, cmvMotos: 3000, taxasCartao: 6, tarifaPix: 0, custoPix: 0,
      despesas: { ocupacao: 40, outras: 10 },
    })
    assert.ok(Object.values(outubro.memorando ?? {}).every(v => !v), 'a visão de uma loja não mostra o memorando')
  })

  test('a Evolução de uma loja no mês bate com a coluna dela no Por loja, em cada receita, taxa, CMV e grupo de despesa', async () => {
    const coluna = (await porLojaDaLoja(g.lojaId)).colunas.find(c => c.chave === g.lojaId)
    const evolucao = await colunasEvolucao({ grupoId: g.grupoId, lojaIds: [g.lojaId, l2, l3], lojaId: g.lojaId, ...OUT, meses: 12 })
    assert.ok(coluna)
    assert.deepEqual(valores(evolucao.at(-1)?.entrada as EntradaDre), valores(coluna.entrada))
  })

  test('a visão da loja 1, com as retiradas da loja 2 e do Geral no mesmo mês, não traz memorando', async () => {
    const porLoja = await porLojaDaLoja(g.lojaId)
    const evolucao = await colunasEvolucao({ grupoId: g.grupoId, lojaIds: [g.lojaId, l2, l3], lojaId: g.lojaId, ...OUT, meses: 12 })
    const memorandos = [...porLoja.colunas, ...evolucao].flatMap(c => Object.values(c.entrada.memorando ?? {}))
    assert.ok(memorandos.every(v => !v))
  })

  // A loja 2 tem a retirada de sócio de 200 e o consórcio de 300: são eles que o corte com loja precisa segurar (P2 = A, #705).
  test('a visão da loja 2, que tem a retirada de 200, sai sem memorando no Por loja e na Evolução', async () => {
    const porLoja = await porLojaDaLoja(l2)
    assert.deepEqual(porLoja.colunas.map(c => c.chave), [l2])
    assert.deepEqual(porLoja.colunas.map(c => c.entrada.memorando ?? {}), [{}])
    const evolucao = await colunasEvolucao({ grupoId: g.grupoId, lojaIds: [g.lojaId, l2, l3], lojaId: l2, ...OUT, meses: 12 })
    assert.deepEqual(evolucao.at(-1)?.entrada.memorando ?? {}, {})
  })
})
