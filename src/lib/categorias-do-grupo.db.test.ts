// Teste de banco: Postgres descartável, como src/lib/maquininhas-admin.db.test.ts.
// Categorias de despesa e de caixa por grupo (#834): a Conta B não vê, não edita, não apaga e não
// usa na classificação as categorias da Conta A.
// Os casos de cadastro rodam numa transação desfeita; configDespesas, o DRE e os casos de falha forçada usam o
// db global, então esses gravam de verdade e o after apaga pelo prefixo CAT834 e pelos CNPJs do teste.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { semearContaBase, semearGrupo, semearUsuario } from '@/test/semear-conta'
import { falharUpdateQuando, MENSAGEM_DA_FALHA } from '@/test/falhar-insert'
import { semearDespesa, semearLancamentoCaixa, semearSaidaDoExtrato } from '@/test/semear-despesas'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
let db: Db['db']
let admin: typeof import('@/lib/categorias-admin')
let leitura: typeof import('@/lib/categorias-do-grupo')
let configDespesas: typeof import('@/lib/queries/config-despesas')['configDespesas']
let dreDoMes: typeof import('@/lib/queries/dre')['dreDoMes']
let memorandoDoMes: typeof import('@/lib/queries/dre')['memorandoDoMes']
let fontesDespesaDoPeriodo: typeof import('@/lib/queries/dre')['fontesDespesaDoPeriodo']
let somarDespesas: typeof import('@/lib/despesas-operacionais')['somarDespesas']

const CNPJS_GLOBAIS = [
  '83400000000101', '83400000000202', '83400000000303', '83400000000404',
  '83400000000505', '83400000000606', '83400000000707',
]
const NAO_ENCONTRADA = { message: 'Categoria não encontrada' }
const REPETIDA = { message: 'Já existe uma categoria com esse nome' }

before(async () => {
  ;({ db } = await import('@/lib/db'))
  admin = await import('@/lib/categorias-admin')
  leitura = await import('@/lib/categorias-do-grupo')
  ;({ configDespesas } = await import('@/lib/queries/config-despesas'))
  ;({ dreDoMes, memorandoDoMes, fontesDespesaDoPeriodo } = await import('@/lib/queries/dre'))
  ;({ somarDespesas } = await import('@/lib/despesas-operacionais'))
})

after(async () => {
  const gruposGlobais = sql`(select id from grupos where cnpj in (${sql.join(CNPJS_GLOBAIS.map(c => sql`${c}`), sql`, `)}))`
  await db.execute(sql`delete from despesas_open_finance where grupo_id in ${gruposGlobais}`)
  await db.execute(sql`delete from lancamentos_caixa where loja_id in (select id from lojas where grupo_id in ${gruposGlobais})`)
  await db.execute(sql`delete from despesas where grupo_id in ${gruposGlobais}`)
  await db.execute(sql`delete from despesas where categoria like 'CAT834 %'`)
  await db.execute(sql`delete from categorias_despesa where nome like 'CAT834 %'`)
  await db.execute(sql`delete from categorias_caixa where nome like 'CAT834 %'`)
  await db.execute(sql`delete from usuarios where email like '%-cat834-%@teste.invalid'`)
  await db.execute(sql`delete from lojas where grupo_id in (select id from grupos where cnpj in (${sql.join(CNPJS_GLOBAIS.map(c => sql`${c}`), sql`, `)}))`)
  await db.execute(sql`delete from grupos where cnpj in (${sql.join(CNPJS_GLOBAIS.map(c => sql`${c}`), sql`, `)})`)
  await db.execute(sql`delete from contas where nome like 'CAT834 %'`)
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}

async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await fn(tx); throw new Desfazer() }), Desfazer)
}

type Exec = Pick<Db['db'], 'execute'>

/** Conta + grupo + loja + sócio: o mínimo para gravar despesa e lançamento de caixa. */
async function semearGrupoComSocio(exec: Exec, nome: string, cnpj: string) {
  const base = await semearContaBase(exec, { prefixo: 'CAT834', nome, cnpj })
  return { ...base, usuarioId: await semearUsuario(exec, base, { papel: 'admin_socio' }) }
}

async function despesa(exec: Exec, g: { grupoId: string; lojaId: string; usuarioId: string }, categoria: string, data = '2026-09-10') {
  await semearDespesa(exec, { grupoId: g.grupoId, lojaId: g.lojaId, usuarioId: g.usuarioId, categoria, valor: '100.00', data })
}

const OPERACIONAL = { contaComoDespesa: true, motivoNaoOperacional: null, grupoDre: null }
const nomesDespesa = async (exec: Tx, grupoId: string) => (await leitura.categoriasDespesaDoGrupo(exec, grupoId)).map(c => c.nome)
const nomesCaixa = async (exec: Tx, grupoId: string) => (await leitura.categoriasCaixaDoGrupo(exec, grupoId)).map(c => c.nome)

test('categoria criada no grupo A aparece só no A (despesa e caixa) (#834)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearGrupoComSocio(tx, 'Cria A', '83400000001001')
    const b = await semearGrupoComSocio(tx, 'Cria B', '83400000001002')
    await admin.criarCategoriaDespesa(tx, a.grupoId, { nome: 'CAT834 Aluguel', ...OPERACIONAL })
    await admin.criarCategoriaCaixa(tx, a.grupoId, { nome: 'CAT834 Troco', tipo: 'saida' })

    assert.ok((await nomesDespesa(tx, a.grupoId)).includes('CAT834 Aluguel'))
    assert.ok((await nomesCaixa(tx, a.grupoId)).includes('CAT834 Troco'))
    assert.ok(!(await nomesDespesa(tx, b.grupoId)).includes('CAT834 Aluguel'), 'B não vê a despesa do A')
    assert.ok(!(await nomesCaixa(tx, b.grupoId)).includes('CAT834 Troco'), 'B não vê o caixa do A')
  })
})

test('grupo B não edita, não exclui nem liga/desliga categoria do A; mesma frase do id inexistente (#834)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearGrupoComSocio(tx, 'Edita A', '83400000002001')
    const b = await semearGrupoComSocio(tx, 'Edita B', '83400000002002')
    await admin.criarCategoriaDespesa(tx, a.grupoId, { nome: 'CAT834 Frete', ...OPERACIONAL })
    await admin.criarCategoriaCaixa(tx, a.grupoId, { nome: 'CAT834 Deposito', tipo: 'saida' })
    const [despA] = (await leitura.categoriasDespesaDoGrupo(tx, a.grupoId)).filter(c => c.nome === 'CAT834 Frete')
    const [caixaA] = (await leitura.categoriasCaixaDoGrupo(tx, a.grupoId)).filter(c => c.nome === 'CAT834 Deposito')
    const inexistente = '00000000-0000-4000-8000-000000000834'

    for (const id of [despA.id, inexistente]) {
      await assert.rejects(admin.editarCategoriaDespesa(tx, b.grupoId, id, { nome: 'CAT834 Invadida', ...OPERACIONAL }), NAO_ENCONTRADA)
      await assert.rejects(admin.definirCategoriaDespesaAtiva(tx, b.grupoId, id, false), NAO_ENCONTRADA)
      await assert.rejects(admin.excluirCategoriaDespesa(tx, b.grupoId, id), NAO_ENCONTRADA)
    }
    for (const id of [caixaA.id, inexistente]) {
      await assert.rejects(admin.editarCategoriaCaixa(tx, b.grupoId, id, { nome: 'CAT834 Invadida', tipo: 'entrada' }), NAO_ENCONTRADA)
      await assert.rejects(admin.definirCategoriaCaixaAtiva(tx, b.grupoId, id, false), NAO_ENCONTRADA)
      await assert.rejects(admin.definirContaComoDespesaCaixa(tx, b.grupoId, id, false), NAO_ENCONTRADA)
      await assert.rejects(admin.excluirCategoriaCaixa(tx, b.grupoId, id), NAO_ENCONTRADA)
    }

    const [despDepois] = (await leitura.categoriasDespesaDoGrupo(tx, a.grupoId)).filter(c => c.id === despA.id)
    assert.deepEqual([despDepois?.nome, despDepois?.ativo], ['CAT834 Frete', true], 'despesa do A intacta')
    const [caixaDepois] = (await leitura.categoriasCaixaDoGrupo(tx, a.grupoId)).filter(c => c.id === caixaA.id)
    assert.deepEqual([caixaDepois?.nome, caixaDepois?.tipo, caixaDepois?.ativo, caixaDepois?.contaComoDespesa],
      ['CAT834 Deposito', 'saida', true, true], 'caixa do A intacto')
  })
})

test('mesmo nome em A e B pode; repetido no mesmo grupo não, nem com caixa e espaço diferentes (#834)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearGrupoComSocio(tx, 'Nome A', '83400000003001')
    const b = await semearGrupoComSocio(tx, 'Nome B', '83400000003002')
    await admin.criarCategoriaDespesa(tx, a.grupoId, { nome: 'CAT834 Energia', ...OPERACIONAL })
    await admin.criarCategoriaDespesa(tx, b.grupoId, { nome: 'CAT834 Energia', ...OPERACIONAL })
    await assert.rejects(admin.criarCategoriaDespesa(tx, a.grupoId, { nome: ' cat834 energia ', ...OPERACIONAL }), REPETIDA)

    await admin.criarCategoriaDespesa(tx, a.grupoId, { nome: 'CAT834 Agua', ...OPERACIONAL })
    const [agua] = (await leitura.categoriasDespesaDoGrupo(tx, a.grupoId)).filter(c => c.nome === 'CAT834 Agua')
    await assert.rejects(admin.editarCategoriaDespesa(tx, a.grupoId, agua.id, { nome: 'CAT834 ENERGIA', ...OPERACIONAL }), REPETIDA)
    // Renomear para o próprio nome não é repetição.
    await admin.editarCategoriaDespesa(tx, a.grupoId, agua.id, { nome: 'CAT834 Agua', ...OPERACIONAL })

    assert.equal((await nomesDespesa(tx, a.grupoId)).filter(n => n.toLowerCase() === 'cat834 energia').length, 1)
  })
})

test('caixa: o mesmo nome vale uma vez por tipo no grupo (#834)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearGrupoComSocio(tx, 'Tipo A', '83400000004001')
    await admin.criarCategoriaCaixa(tx, a.grupoId, { nome: 'CAT834 Ajuste', tipo: 'entrada' })
    await admin.criarCategoriaCaixa(tx, a.grupoId, { nome: 'CAT834 Ajuste', tipo: 'saida' })
    await assert.rejects(admin.criarCategoriaCaixa(tx, a.grupoId, { nome: 'cat834 ajuste', tipo: 'saida' }), REPETIDA)

    const [entrada] = (await leitura.categoriasCaixaDoGrupo(tx, a.grupoId)).filter(c => c.tipo === 'entrada' && c.nome === 'CAT834 Ajuste')
    await assert.rejects(admin.editarCategoriaCaixa(tx, a.grupoId, entrada.id, { nome: 'CAT834 Ajuste', tipo: 'saida' }), REPETIDA)
    assert.equal((await nomesCaixa(tx, a.grupoId)).filter(n => n === 'CAT834 Ajuste').length, 2)
  })
})

test('excluir categoria com lançamento no grupo recusa e orienta desativar; sem lançamento no grupo exclui (#834)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearGrupoComSocio(tx, 'Exclui A', '83400000005001')
    const b = await semearGrupoComSocio(tx, 'Exclui B', '83400000005002')
    await admin.criarCategoriaDespesa(tx, a.grupoId, { nome: 'CAT834 Usada', ...OPERACIONAL })
    await admin.criarCategoriaDespesa(tx, a.grupoId, { nome: 'CAT834 SoNoB', ...OPERACIONAL })
    await admin.criarCategoriaCaixa(tx, a.grupoId, { nome: 'CAT834 Gaveta', tipo: 'saida' })
    await admin.criarCategoriaCaixa(tx, a.grupoId, { nome: 'CAT834 Gaveta', tipo: 'entrada' })
    await despesa(tx, a, 'cat834 usada')
    await despesa(tx, b, 'CAT834 SoNoB')
    await semearLancamentoCaixa(tx, { lojaId: a.lojaId, usuarioId: a.usuarioId, categoria: 'CAT834 Gaveta' })
    const doA = await leitura.categoriasDespesaDoGrupo(tx, a.grupoId)
    const usada = doA.find(c => c.nome === 'CAT834 Usada')!
    const soNoB = doA.find(c => c.nome === 'CAT834 SoNoB')!
    const caixaDoA = await leitura.categoriasCaixaDoGrupo(tx, a.grupoId)
    const gaveta = caixaDoA.find(c => c.nome === 'CAT834 Gaveta' && c.tipo === 'saida')!
    const gavetaEntrada = caixaDoA.find(c => c.nome === 'CAT834 Gaveta' && c.tipo === 'entrada')!

    const recusa = { message: 'Esta categoria já tem lançamentos. Desative em vez de excluir.' }
    await assert.rejects(admin.excluirCategoriaDespesa(tx, a.grupoId, usada.id), recusa)
    await assert.rejects(admin.excluirCategoriaCaixa(tx, a.grupoId, gaveta.id), recusa)
    assert.ok((await nomesDespesa(tx, a.grupoId)).includes('CAT834 Usada'))
    assert.ok((await nomesCaixa(tx, a.grupoId)).includes('CAT834 Gaveta'))

    // O lançamento com o mesmo nome é do B: no A a categoria não tem uso e sai.
    await admin.excluirCategoriaDespesa(tx, a.grupoId, soNoB.id)
    assert.ok(!(await nomesDespesa(tx, a.grupoId)).includes('CAT834 SoNoB'))
    // O lançamento é de saída: a "Gaveta" de entrada não tem uso e sai.
    await admin.excluirCategoriaCaixa(tx, a.grupoId, gavetaEntrada.id)
    assert.deepEqual((await leitura.categoriasCaixaDoGrupo(tx, a.grupoId)).filter(c => c.nome === 'CAT834 Gaveta').map(c => c.tipo), ['saida'])
  })
})

test('contagem de lançamentos da categoria só vê o próprio grupo (#834)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearGrupoComSocio(tx, 'Conta A', '83400000006001')
    const b = await semearGrupoComSocio(tx, 'Conta B', '83400000006002')
    await despesa(tx, a, 'CAT834 Contada')
    await despesa(tx, b, 'CAT834 Contada')
    await despesa(tx, b, 'CAT834 Contada')
    assert.equal(await admin.contarLancamentosDaCategoriaDespesa(tx, a.grupoId, 'CAT834 Contada'), 1)
    assert.equal(await admin.contarLancamentosDaCategoriaDespesa(tx, b.grupoId, 'CAT834 Contada'), 2)
  })
})

test('gravar lançamento confere a categoria no grupo: a do A é "não encontrada" no B (#834)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearGrupoComSocio(tx, 'Grava A', '83400000007001')
    const b = await semearGrupoComSocio(tx, 'Grava B', '83400000007002')
    await admin.criarCategoriaDespesa(tx, a.grupoId, { nome: 'CAT834 SoDoA', ...OPERACIONAL })
    await admin.criarCategoriaCaixa(tx, a.grupoId, { nome: 'CAT834 CaixaDoA', tipo: 'saida' })

    await assert.rejects(leitura.conferirCategoriaDespesa(tx, b.grupoId, 'CAT834 SoDoA'), NAO_ENCONTRADA)
    await assert.rejects(leitura.conferirCategoriaCaixaDaLoja(tx, b.lojaId, 'CAT834 CaixaDoA', 'saida'), NAO_ENCONTRADA)
    assert.deepEqual(await leitura.conferirCategoriaDespesa(tx, a.grupoId, 'CAT834 SoDoA'), { exigeBeneficiario: false })
    await leitura.conferirCategoriaCaixaDaLoja(tx, a.lojaId, 'CAT834 CaixaDoA', 'saida')

    // Inativa continua valendo: a despesa antiga segue editável.
    const [soDoA] = (await leitura.categoriasDespesaDoGrupo(tx, a.grupoId)).filter(c => c.nome === 'CAT834 SoDoA')
    await admin.definirCategoriaDespesaAtiva(tx, a.grupoId, soDoA.id, false)
    assert.deepEqual(await leitura.conferirCategoriaDespesa(tx, a.grupoId, 'CAT834 SoDoA'), { exigeBeneficiario: false })
  })
})

test('configDespesas e DRE do B não usam a classificação que o A deu à categoria (#834)', async () => {
  const a = await semearGrupoComSocio(db, 'Global A', CNPJS_GLOBAIS[0])
  const b = await semearGrupoComSocio(db, 'Global B', CNPJS_GLOBAIS[1])
  await admin.criarCategoriaDespesa(db, a.grupoId, { nome: 'CAT834 Retirada', contaComoDespesa: false, motivoNaoOperacional: 'retirada_socio', grupoDre: null })
  await admin.criarCategoriaCaixa(db, a.grupoId, { nome: 'CAT834 Sangria', tipo: 'saida' })
  const [sangria] = (await leitura.categoriasCaixaDoGrupo(db, a.grupoId)).filter(c => c.nome === 'CAT834 Sangria')
  await admin.definirContaComoDespesaCaixa(db, a.grupoId, sangria.id, false)
  await admin.criarCategoriaDespesa(db, a.grupoId, { nome: 'CAT834 Folha', contaComoDespesa: true, motivoNaoOperacional: null, grupoDre: 'pessoal' })

  const configA = await configDespesas(a.grupoId)
  assert.ok(configA.categoriasForaDoCalculo.has('CAT834 Retirada'), 'no A a categoria fica fora')
  assert.ok(configA.categoriasCaixaForaDoCalculo?.has('CAT834 Sangria'))

  const configB = await configDespesas(b.grupoId)
  assert.ok(!configB.categoriasForaDoCalculo.has('CAT834 Retirada'), 'B não herda a despesa fora do cálculo do A')
  assert.ok(!configB.motivoPorCategoria?.has('CAT834 Retirada'))
  assert.ok(!configB.categoriasCaixaForaDoCalculo?.has('CAT834 Sangria'), 'B não herda o caixa fora do cálculo do A')

  // B lança com o mesmo nome que o A classificou como "pessoal": no B ela não tem linha do DRE.
  await despesa(db, b, 'CAT834 Folha')
  const dreB = await dreDoMes({ grupoId: b.grupoId, lojaIds: [b.lojaId], ano: 2026, mes: 9 })
  assert.deepEqual(dreB.semGrupo, ['CAT834 Folha'])
  assert.deepEqual(dreB.colunas.map(c => c.entrada.despesasPorGrupo), [{ outras: 100 }])
})

test('mesma categoria com outra grafia (caixa e espaços): confere, conta e casa com o catálogo (#834)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearGrupoComSocio(tx, 'Grafia A', '83400000008001')
    await admin.criarCategoriaDespesa(tx, a.grupoId, { nome: 'CAT834 Estorno', ...OPERACIONAL })
    await admin.criarCategoriaCaixa(tx, a.grupoId, { nome: 'CAT834 Sangria', tipo: 'saida' })
    await despesa(tx, a, 'CAT834 ESTORNO')
    await despesa(tx, a, ' cat834 estorno ')

    assert.deepEqual(await leitura.conferirCategoriaDespesa(tx, a.grupoId, 'cat834 ESTORNO '), { exigeBeneficiario: false })
    await leitura.conferirCategoriaCaixaDaLoja(tx, a.lojaId, ' CAT834 sangria', 'saida')
    assert.equal(await admin.contarLancamentosDaCategoriaDespesa(tx, a.grupoId, 'CAT834 Estorno'), 2)
  })
})

test('editar registro que mantém a categoria antiga fora do catálogo grava; trocar para uma fora do catálogo recusa (#834)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearGrupoComSocio(tx, 'Legado A', '83400000009001')
    await admin.criarCategoriaDespesa(tx, a.grupoId, { nome: 'CAT834 Atual', ...OPERACIONAL })

    // "Pedágio" do Open Finance num grupo sem catálogo, ou nome renomeado: aceito sem reconferir (#399).
    assert.deepEqual(await leitura.conferirCategoriaDespesa(tx, a.grupoId, 'CAT834 Legada', ' cat834 legada'), { exigeBeneficiario: false })
    await assert.rejects(leitura.conferirCategoriaDespesa(tx, a.grupoId, 'CAT834 Outra', 'CAT834 Legada'), NAO_ENCONTRADA)
    assert.deepEqual(await leitura.conferirCategoriaDespesa(tx, a.grupoId, 'CAT834 Atual', 'CAT834 Legada'), { exigeBeneficiario: false })
  })
})

test('excluir categoria usada só no extrato do banco (Open Finance) do grupo também recusa (#834)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearGrupoComSocio(tx, 'Extrato A', '83400000010001')
    await admin.criarCategoriaDespesa(tx, a.grupoId, { nome: 'CAT834 Extrato', ...OPERACIONAL })
    const [cat] = (await leitura.categoriasDespesaDoGrupo(tx, a.grupoId)).filter(c => c.nome === 'CAT834 Extrato')
    await semearSaidaDoExtrato(tx, { grupoId: a.grupoId, categoria: 'CAT834 Extrato', data: '2026-09-10' })

    await assert.rejects(admin.excluirCategoriaDespesa(tx, a.grupoId, cat.id),
      { message: 'Esta categoria já tem lançamentos. Desative em vez de excluir.' })
    assert.ok((await nomesDespesa(tx, a.grupoId)).includes('CAT834 Extrato'))
  })
})

test('caixa: "ambos" repete entrada e saída do mesmo nome, e o lançamento confere o tipo (#834)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearGrupoComSocio(tx, 'Ambos A', '83400000011001')
    await admin.criarCategoriaCaixa(tx, a.grupoId, { nome: 'CAT834 Troca', tipo: 'ambos' })
    await assert.rejects(admin.criarCategoriaCaixa(tx, a.grupoId, { nome: 'CAT834 Troca', tipo: 'entrada' }), REPETIDA)
    await admin.criarCategoriaCaixa(tx, a.grupoId, { nome: 'CAT834 Aporte', tipo: 'entrada' })
    await assert.rejects(admin.criarCategoriaCaixa(tx, a.grupoId, { nome: 'CAT834 Aporte', tipo: 'ambos' }), REPETIDA)

    await leitura.conferirCategoriaCaixaDaLoja(tx, a.lojaId, 'CAT834 Troca', 'saida')
    await leitura.conferirCategoriaCaixaDaLoja(tx, a.lojaId, 'CAT834 Aporte', 'entrada')
    await assert.rejects(leitura.conferirCategoriaCaixaDaLoja(tx, a.lojaId, 'CAT834 Aporte', 'saida'), NAO_ENCONTRADA)
  })
})

test('categoria de investimento: cria e edita gravando o motivo e sem grupo do DRE (#1006)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearGrupoComSocio(tx, 'Invest A', '83400000010001')
    await admin.criarCategoriaDespesa(tx, a.grupoId, { nome: 'CAT834 Consorcio', contaComoDespesa: false, motivoNaoOperacional: 'investimento', grupoDre: null })
    await admin.criarCategoriaDespesa(tx, a.grupoId, { nome: 'CAT834 Aplicacao', contaComoDespesa: true, motivoNaoOperacional: null, grupoDre: 'administrativas' })

    const doGrupo = async (nome: string) => (await leitura.categoriasDespesaDoGrupo(tx, a.grupoId)).find(c => c.nome === nome)!
    const consorcio = await doGrupo('CAT834 Consorcio')
    assert.deepEqual(
      [consorcio.contaComoDespesa, consorcio.motivoNaoOperacional, consorcio.grupoDre],
      [false, 'investimento', null],
    )

    // Editar uma operacional para investimento troca o grupo do DRE pelo motivo.
    const aplicacao = await doGrupo('CAT834 Aplicacao')
    await admin.editarCategoriaDespesa(tx, a.grupoId, aplicacao.id, { nome: 'CAT834 Aplicacao', contaComoDespesa: false, motivoNaoOperacional: 'investimento', grupoDre: 'administrativas' })
    const depois = await doGrupo('CAT834 Aplicacao')
    assert.deepEqual(
      [depois.contaComoDespesa, depois.motivoNaoOperacional, depois.grupoDre],
      [false, 'investimento', null],
    )

    // Motivo inventado não grava nada.
    await assert.rejects(
      admin.criarCategoriaDespesa(tx, a.grupoId, { nome: 'CAT834 Inventada', contaComoDespesa: false, motivoNaoOperacional: 'consorcio', grupoDre: null }),
      { message: 'Motivo inválido' },
    )
    assert.ok(!(await nomesDespesa(tx, a.grupoId)).includes('CAT834 Inventada'))
  })
})

test('investimento do A não muda o DRE do B, que tem categoria de mesmo nome operacional (#1006)', async () => {
  const a = await semearGrupoComSocio(db, 'Invest Global A', CNPJS_GLOBAIS[2])
  const b = await semearGrupoComSocio(db, 'Invest Global B', CNPJS_GLOBAIS[3])
  await admin.criarCategoriaDespesa(db, a.grupoId, { nome: 'CAT834 Consorcio Global', contaComoDespesa: false, motivoNaoOperacional: 'investimento', grupoDre: null })
  await admin.criarCategoriaDespesa(db, b.grupoId, { nome: 'CAT834 Consorcio Global', contaComoDespesa: true, motivoNaoOperacional: null, grupoDre: 'administrativas' })
  await despesa(db, a, 'CAT834 Consorcio Global')
  await despesa(db, b, 'CAT834 Consorcio Global')

  const configB = await configDespesas(b.grupoId)
  assert.ok(!configB.categoriasForaDoCalculo.has('CAT834 Consorcio Global'), 'no B a categoria segue operacional')
  assert.ok(!configB.motivoPorCategoria?.has('CAT834 Consorcio Global'))

  const memoA = await memorandoDoMes(a.grupoId, [a.lojaId], 2026, 9)
  assert.equal(memoA.investimentos, 100, 'no A o valor é investimento')
  const dreA = await dreDoMes({ grupoId: a.grupoId, lojaIds: [a.lojaId], ano: 2026, mes: 9 })
  assert.deepEqual(dreA.colunas.flatMap(c => Object.values(c.entrada.despesasPorGrupo)), [], 'e não entra nas despesas do A')
  assert.deepEqual(dreA.semGrupo, [], 'nem vira categoria sem grupo')

  const memoB = await memorandoDoMes(b.grupoId, [b.lojaId], 2026, 9)
  assert.equal(memoB.investimentos, 0, 'o B não ganha investimento')
  const dreB = await dreDoMes({ grupoId: b.grupoId, lojaIds: [b.lojaId], ano: 2026, mes: 9 })
  assert.deepEqual(dreB.colunas.map(c => c.entrada.despesasPorGrupo), [{ administrativas: 100 }], 'o valor do B entra nas despesas dele')
})

// ─── Renomear leva os lançamentos junto (#1085) ──────────────────────────────

type Grupo = { grupoId: string; lojaId: string; usuarioId: string }

async function linhas<T>(exec: Exec, consulta: ReturnType<typeof sql>): Promise<T[]> {
  return ((await exec.execute(consulta)) as unknown as { rows: T[] }).rows
}
const gravadas = async (exec: Exec, tabela: 'despesas' | 'despesas_open_finance', g: Grupo) =>
  (await linhas<{ categoria: string }>(exec, sql`select categoria from ${sql.raw(tabela)} where grupo_id = ${g.grupoId}`))
    .map(l => l.categoria).sort()
const noCaixa = async (exec: Exec, g: Grupo) =>
  (await linhas<{ tipo: string; categoria: string }>(exec, sql`select tipo, categoria from lancamentos_caixa where loja_id = ${g.lojaId}`))
    .map(l => `${l.tipo}:${l.categoria}`).sort()

const caixaDoGrupo = (exec: Exec, g: Grupo, categoria: string, tipo: 'entrada' | 'saida') =>
  semearLancamentoCaixa(exec, { lojaId: g.lojaId, usuarioId: g.usuarioId, categoria, tipo })

async function idDespesa(tx: Tx, grupoId: string, nome: string) {
  return (await leitura.categoriasDespesaDoGrupo(tx, grupoId)).find(c => c.nome === nome)!.id
}
async function idCaixa(tx: Tx, grupoId: string, nome: string, tipo: string) {
  return (await leitura.categoriasCaixaDoGrupo(tx, grupoId)).find(c => c.nome === nome && c.tipo === tipo)!.id
}

/** Grupo A, outro grupo (A2) da mesma Conta e a Conta B. */
async function semearVizinhos(exec: Exec, nome: string, cnpj: string) {
  const a = await semearGrupoComSocio(exec, `${nome} A`, `${cnpj}01`)
  const outroGrupo = await semearGrupo(exec, a.contaId, { prefixo: 'CAT834', nome: `${nome} A2`, cnpj: `${cnpj}02` })
  const a2 = { ...outroGrupo, usuarioId: a.usuarioId }
  const b = await semearGrupoComSocio(exec, `${nome} B`, `${cnpj}03`)
  return { a, a2, b }
}

test('renomear categoria de despesa leva despesas e extrato do grupo, e só dele (#1085)', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, a2, b } = await semearVizinhos(tx, 'Renomeia', '834000000120')
    for (const g of [a, a2, b]) {
      await admin.criarCategoriaDespesa(tx, g.grupoId, { nome: 'CAT834 Transferencia', ...OPERACIONAL })
      await despesa(tx, g, 'CAT834 Transferencia')
      await semearSaidaDoExtrato(tx, { grupoId: g.grupoId, categoria: 'CAT834 Transferencia' })
    }
    await despesa(tx, a, ' cat834 TRANSFERENCIA ')
    await despesa(tx, a, 'CAT834 Aluguel')
    await semearSaidaDoExtrato(tx, { grupoId: a.grupoId, categoria: 'cat834 transferencia' })
    await semearSaidaDoExtrato(tx, { grupoId: a.grupoId, categoria: null })

    await admin.editarCategoriaDespesa(tx, a.grupoId, await idDespesa(tx, a.grupoId, 'CAT834 Transferencia'), { nome: 'CAT834 Entre contas', ...OPERACIONAL })

    assert.deepEqual(await gravadas(tx, 'despesas', a), ['CAT834 Aluguel', 'CAT834 Entre contas', 'CAT834 Entre contas'])
    assert.deepEqual(await gravadas(tx, 'despesas_open_finance', a), ['CAT834 Entre contas', 'CAT834 Entre contas', null])
    for (const g of [a2, b]) {
      assert.deepEqual(await gravadas(tx, 'despesas', g), ['CAT834 Transferencia'])
      assert.deepEqual(await gravadas(tx, 'despesas_open_finance', g), ['CAT834 Transferencia'])
    }
  })
})

test('despesa: sem mudar o nome os lançamentos ficam como estão; mudar só a grafia regrava (#1085)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearGrupoComSocio(tx, 'Grafia Despesa', '83400000012101')
    await admin.criarCategoriaDespesa(tx, a.grupoId, { nome: 'CAT834 Agua', ...OPERACIONAL })
    await despesa(tx, a, ' cat834 agua ')
    await semearSaidaDoExtrato(tx, { grupoId: a.grupoId, categoria: 'cat834 AGUA' })
    const id = await idDespesa(tx, a.grupoId, 'CAT834 Agua')

    await admin.editarCategoriaDespesa(tx, a.grupoId, id, { nome: 'CAT834 Agua', contaComoDespesa: false, motivoNaoOperacional: 'investimento', grupoDre: null })
    assert.deepEqual(await gravadas(tx, 'despesas', a), [' cat834 agua '])
    assert.deepEqual(await gravadas(tx, 'despesas_open_finance', a), ['cat834 AGUA'])

    await admin.editarCategoriaDespesa(tx, a.grupoId, id, { nome: 'CAT834 AGUA', ...OPERACIONAL })
    assert.deepEqual(await gravadas(tx, 'despesas', a), ['CAT834 AGUA'])
    assert.deepEqual(await gravadas(tx, 'despesas_open_finance', a), ['CAT834 AGUA'])
  })
})

test('renomear categoria de caixa leva só os lançamentos do tipo dela, nas lojas do grupo (#1085)', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, a2, b } = await semearVizinhos(tx, 'Caixa', '834000000130')
    for (const g of [a, a2, b]) {
      await admin.criarCategoriaCaixa(tx, g.grupoId, { nome: 'CAT834 Sangria', tipo: 'saida' })
      await caixaDoGrupo(tx, g, 'CAT834 Sangria', 'saida')
    }
    await admin.criarCategoriaCaixa(tx, a.grupoId, { nome: 'CAT834 Sangria', tipo: 'entrada' })
    await caixaDoGrupo(tx, a, ' cat834 SANGRIA ', 'saida')
    await caixaDoGrupo(tx, a, 'CAT834 Sangria', 'entrada')

    await admin.editarCategoriaCaixa(tx, a.grupoId, await idCaixa(tx, a.grupoId, 'CAT834 Sangria', 'saida'), { nome: 'CAT834 Deposito', tipo: 'saida' })

    assert.deepEqual(await noCaixa(tx, a), ['entrada:CAT834 Sangria', 'saida:CAT834 Deposito', 'saida:CAT834 Deposito'])
    for (const g of [a2, b]) assert.deepEqual(await noCaixa(tx, g), ['saida:CAT834 Sangria'])
  })
})

test('caixa: "ambos" leva entrada e saída; mudar o tipo junto com o nome leva o que a categoria atendia antes (#1085)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearGrupoComSocio(tx, 'Caixa Tipo', '83400000014001')
    await admin.criarCategoriaCaixa(tx, a.grupoId, { nome: 'CAT834 Troco', tipo: 'ambos' })
    await admin.criarCategoriaCaixa(tx, a.grupoId, { nome: 'CAT834 Gaveta', tipo: 'saida' })
    await caixaDoGrupo(tx, a, 'CAT834 Troco', 'entrada')
    await caixaDoGrupo(tx, a, 'cat834 troco', 'saida')
    await caixaDoGrupo(tx, a, 'CAT834 Gaveta', 'saida')
    await caixaDoGrupo(tx, a, 'CAT834 Gaveta', 'entrada')

    await admin.editarCategoriaCaixa(tx, a.grupoId, await idCaixa(tx, a.grupoId, 'CAT834 Troco', 'ambos'), { nome: 'CAT834 Moedas', tipo: 'ambos' })
    await admin.editarCategoriaCaixa(tx, a.grupoId, await idCaixa(tx, a.grupoId, 'CAT834 Gaveta', 'saida'), { nome: 'CAT834 Cofre', tipo: 'entrada' })

    assert.deepEqual(await noCaixa(tx, a), ['entrada:CAT834 Gaveta', 'entrada:CAT834 Moedas', 'saida:CAT834 Cofre', 'saida:CAT834 Moedas'])
  })
})

test('caixa: sem mudar o nome os lançamentos ficam como estão, mesmo trocando o tipo (#1085)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearGrupoComSocio(tx, 'Caixa Sem Nome', '83400000015001')
    await admin.criarCategoriaCaixa(tx, a.grupoId, { nome: 'CAT834 Vale', tipo: 'saida' })
    await caixaDoGrupo(tx, a, ' cat834 vale ', 'saida')

    await admin.editarCategoriaCaixa(tx, a.grupoId, await idCaixa(tx, a.grupoId, 'CAT834 Vale', 'saida'), { nome: 'CAT834 Vale', tipo: 'ambos' })

    assert.deepEqual(await noCaixa(tx, a), ['saida: cat834 vale '])
  })
})

test('caixa: mudar nome e tipo juntos recusa o nome que já existe no tipo de antes, e os lançamentos ficam (#1085)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearGrupoComSocio(tx, 'Colide A', '83400000015001')
    await admin.criarCategoriaCaixa(tx, a.grupoId, { nome: 'CAT834 Sangria', tipo: 'saida' })
    await admin.criarCategoriaCaixa(tx, a.grupoId, { nome: 'CAT834 Cofre', tipo: 'saida' })
    await caixaDoGrupo(tx, a, 'CAT834 Sangria', 'saida')
    await caixaDoGrupo(tx, a, 'CAT834 Cofre', 'saida')

    await assert.rejects(admin.editarCategoriaCaixa(tx, a.grupoId, await idCaixa(tx, a.grupoId, 'CAT834 Sangria', 'saida'), { nome: 'cat834 cofre', tipo: 'entrada' }), REPETIDA)

    assert.deepEqual(await noCaixa(tx, a), ['saida:CAT834 Cofre', 'saida:CAT834 Sangria'])
  })
})

test('caixa: recusa o nome de uma entrada marcada fora do cálculo, que tiraria a saída operacional do total (#1085)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearGrupoComSocio(tx, 'Marca A', '83400000016001')
    for (const [nome, tipo] of [['CAT834 Deposito', 'entrada'], ['CAT834 Sangria', 'saida'], ['CAT834 Reforco', 'entrada'], ['CAT834 Cofre', 'saida']]) {
      await admin.criarCategoriaCaixa(tx, a.grupoId, { nome, tipo })
    }
    const deposito = await idCaixa(tx, a.grupoId, 'CAT834 Deposito', 'entrada')
    const sangria = await idCaixa(tx, a.grupoId, 'CAT834 Sangria', 'saida')
    const cofre = await idCaixa(tx, a.grupoId, 'CAT834 Cofre', 'saida')
    await admin.definirContaComoDespesaCaixa(tx, a.grupoId, deposito, false)
    await admin.definirContaComoDespesaCaixa(tx, a.grupoId, cofre, false)
    await caixaDoGrupo(tx, a, 'CAT834 Sangria', 'saida')

    const recusa = { message: 'Esse nome já é de uma categoria que conta diferente nas despesas. Escolha outro nome.' }
    await assert.rejects(admin.editarCategoriaCaixa(tx, a.grupoId, sangria, { nome: 'CAT834 Deposito', tipo: 'saida' }), recusa)
    await assert.rejects(admin.editarCategoriaCaixa(tx, a.grupoId, deposito, { nome: 'cat834 sangria', tipo: 'entrada' }), recusa)
    assert.deepEqual(await noCaixa(tx, a), ['saida:CAT834 Sangria'])

    // A saída fora do cálculo pode dividir o nome com a entrada comum: a marca que vale é a dela.
    await admin.editarCategoriaCaixa(tx, a.grupoId, cofre, { nome: 'CAT834 Reforco', tipo: 'saida' })
  })
})

const falhaForcada = (e: unknown) => (e as { cause?: { message?: string } }).cause?.message === MENSAGEM_DA_FALHA

// Sem transação de quem chama (`db`): a atomicidade é da própria função.
test('falha ao levar os lançamentos da despesa: o cadastro e as despesas ficam como antes (#1085)', async () => {
  const a = await semearGrupoComSocio(db, 'Falha Despesa', CNPJS_GLOBAIS[4])
  await admin.criarCategoriaDespesa(db, a.grupoId, { nome: 'CAT834 Falha', ...OPERACIONAL })
  await despesa(db, a, 'CAT834 Falha')
  await semearSaidaDoExtrato(db, { grupoId: a.grupoId, categoria: 'CAT834 Falha' })
  const [cat] = (await leitura.categoriasDespesaDoGrupo(db, a.grupoId)).filter(c => c.nome === 'CAT834 Falha')

  const desfazer = await falharUpdateQuando(db, 'despesas_open_finance', `new.grupo_id = '${a.grupoId}'`)
  try {
    await assert.rejects(admin.editarCategoriaDespesa(db, a.grupoId, cat.id, { nome: 'CAT834 Falhou', ...OPERACIONAL }), falhaForcada)
  } finally {
    await desfazer()
  }

  assert.deepEqual((await leitura.categoriasDespesaDoGrupo(db, a.grupoId)).map(c => c.nome), ['CAT834 Falha'])
  assert.deepEqual(await gravadas(db, 'despesas', a), ['CAT834 Falha'])
  assert.deepEqual(await gravadas(db, 'despesas_open_finance', a), ['CAT834 Falha'])
})

test('falha ao levar os lançamentos de caixa: o cadastro fica como antes (#1085)', async () => {
  const a = await semearGrupoComSocio(db, 'Falha Caixa', CNPJS_GLOBAIS[5])
  await admin.criarCategoriaCaixa(db, a.grupoId, { nome: 'CAT834 Falha', tipo: 'saida' })
  await caixaDoGrupo(db, a, 'CAT834 Falha', 'saida')
  const [cat] = (await leitura.categoriasCaixaDoGrupo(db, a.grupoId)).filter(c => c.nome === 'CAT834 Falha')

  const desfazer = await falharUpdateQuando(db, 'lancamentos_caixa', `new.loja_id = '${a.lojaId}'`)
  try {
    await assert.rejects(admin.editarCategoriaCaixa(db, a.grupoId, cat.id, { nome: 'CAT834 Falhou', tipo: 'saida' }), falhaForcada)
  } finally {
    await desfazer()
  }

  assert.deepEqual((await leitura.categoriasCaixaDoGrupo(db, a.grupoId)).map(c => c.nome), ['CAT834 Falha'])
  assert.deepEqual(await noCaixa(db, a), ['saida:CAT834 Falha'])
})

test('renomear categoria não operacional não muda o total de despesas nem o DRE (#1085)', async () => {
  const a = await semearGrupoComSocio(db, 'Total', CNPJS_GLOBAIS[6])
  await admin.criarCategoriaDespesa(db, a.grupoId, { nome: 'CAT834 Entre contas', contaComoDespesa: false, motivoNaoOperacional: 'transferencia_interna', grupoDre: null })
  await admin.criarCategoriaDespesa(db, a.grupoId, { nome: 'CAT834 Aluguel', ...OPERACIONAL, grupoDre: 'ocupacao' })
  await admin.criarCategoriaCaixa(db, a.grupoId, { nome: 'CAT834 Deposito', tipo: 'saida' })
  const [deposito] = await leitura.categoriasCaixaDoGrupo(db, a.grupoId)
  await admin.definirContaComoDespesaCaixa(db, a.grupoId, deposito.id, false)
  await despesa(db, a, 'CAT834 Entre contas')
  await despesa(db, a, 'CAT834 Aluguel')
  await semearSaidaDoExtrato(db, { grupoId: a.grupoId, categoria: 'CAT834 Entre contas', data: '2026-09-10' })
  await caixaDoGrupo(db, a, 'CAT834 Deposito', 'saida')

  // Prova `somarDespesas` sobre as fontes do DRE; as consultas próprias da página do Financeiro não passam por aqui.
  const numeros = async () => {
    const f = await fontesDespesaDoPeriodo(a.grupoId, [a.lojaId], new Date('2026-09-01T00:00:00Z'), new Date('2026-10-01T00:00:00Z'))
    const dre = await dreDoMes({ grupoId: a.grupoId, lojaIds: [a.lojaId], ano: 2026, mes: 9 })
    return { total: somarDespesas(f.banco, f.manuais, f.config, f.caixa).total, dre: dre.colunas.map(c => c.entrada.despesasPorGrupo) }
  }
  const antes = await numeros()
  assert.deepEqual(antes, { total: 100, dre: [{ ocupacao: 100 }] })

  const despesaId = (await leitura.categoriasDespesaDoGrupo(db, a.grupoId)).find(c => c.nome === 'CAT834 Entre contas')!.id
  await admin.editarCategoriaDespesa(db, a.grupoId, despesaId, { nome: 'CAT834 Transferencia', contaComoDespesa: false, motivoNaoOperacional: 'transferencia_interna', grupoDre: null })
  await admin.editarCategoriaCaixa(db, a.grupoId, deposito.id, { nome: 'CAT834 Banco', tipo: 'saida' })

  assert.deepEqual(await numeros(), antes)
})
