// Catálogo de peças por loja (#641), atrás da Liberação gradual `catalogo_pecas_por_loja`. Dono do item = loja com linha em
// pecas_estoque_loja. Dados commitados: a liberação e as lojas são lidas pelo db, fora da transação do teste. O que o teste
// grava e precisa desfazer roda em transação revertida. Cada loja fica no seu grupo (como no piloto): a liberação vale por grupo.
import { after, before, beforeEach, describe, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { eq, sql } from 'drizzle-orm'
import { pecasCatalogo, pecasVinculoFornecedor } from '@/lib/db/schema'
import { apagarContasSemeadas, semearContaBase, semearGrupo, semearUsuario, semearLoja, nomeDeTeste, type Base } from '@/test/semear-conta'
import { sessaoDe, type Sessao } from '@/test/sessao'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

const CHAVE = 'catalogo_pecas_por_loja'
const PREFIXO = 'CPL641'
const MENSAGEM_INEXISTENTE = 'Peça não encontrada'
const NOTA = { chaveAcesso: '6'.repeat(44), numero: '64100', fornecedorCnpj: '12345678000199' }
// CNPJ com dígitos verificadores certos: a planilha só sugere pelo vínculo com CNPJ válido.
const CNPJ_VALIDO = '11222333000181'
const cnpjNovo = () => String(Math.floor(Math.random() * 1e14)).padStart(14, '0')

let sessao: Sessao
let grupoAtivo: string | null = null
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => sessao } }),
  // Sem cookie, o grupo ativo do admin_geral é o primeiro do banco inteiro: o teste fixa o dele.
  mock.module('next/headers', { namedExports: { cookies: async () => ({ get: (nome: string) => nome === 'grupoAtivo' && grupoAtivo ? { value: grupoAtivo } : undefined }) } }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => undefined } }),
]

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
let db: Db['db']
let execRows: Db['execRows']
let catalogo: typeof import('@/lib/pecas-da-conta')
let saldos: typeof import('@/lib/estoque-pecas-loja')
let vendaPeca: typeof import('@/lib/venda-peca')
let editarVendaPecaTx: typeof import('@/lib/editar-venda-peca')['editarVendaPecaTx']
let entrada: typeof import('@/lib/entrada-pecas')
let gravarOrcamentoPecas: typeof import('../app/(dashboard)/pecas/gravar-orcamento-pecas')['gravarOrcamentoPecas']
let acoes: typeof import('../app/(dashboard)/pecas/actions')
let usuarioDaRede: typeof import('@/lib/grupos-liberados')['usuarioDaRede']
let soltarTrava: () => Promise<void>

// Lojas e usuários da Conta A: M é a loja do grupo G2, L a do grupo G1. Conta B é de outra Conta.
type Cenario = {
  A: Base
  M: Base
  B: Base
  auxL: string; auxM: string; auxSemLoja: string; auxB: string; socioM: string; geral: string; redeDeB: string
  pecaSoL: string; pecaSoM: string; pecaDuas: string; pecaB: string
  pecaInativavelL: string; pecaInativavelDesligada: string
}
let c: Cenario

async function semearCenario(): Promise<Cenario> {
  const A = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome: 'A', cnpj: cnpjNovo() }))
  const grupoM = await semearGrupo(db, A.contaId, { prefixo: PREFIXO, nome: 'M', cnpj: cnpjNovo() })
  const M: Base = { ...A, nome: 'A', grupoId: grupoM.grupoId, lojaId: grupoM.lojaId }
  const B = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome: 'B', cnpj: cnpjNovo() }))

  return db.transaction(async tx => {
    const peca = async (nome: string, conta: Base, ajustes: [Base, number][]) => {
      const { id } = await catalogo.inserirPeca(tx, conta.contaId, { nome, valor: 50 })
      for (const [loja, quantidade] of ajustes) await saldos.definirSaldo(tx, id, loja.lojaId, quantidade)
      return id
    }
    return {
      A, M, B,
      auxL: await semearUsuario(tx, A, { papel: 'aux_adm', rotulo: 'auxL' }),
      auxM: await semearUsuario(tx, M, { papel: 'aux_adm', rotulo: 'auxM' }),
      auxSemLoja: await semearUsuario(tx, M, { papel: 'aux_adm', rotulo: 'auxSemLoja', semLoja: true, comGrupo: true }),
      auxB: await semearUsuario(tx, B, { papel: 'aux_adm', rotulo: 'auxB' }),
      socioM: await semearUsuario(tx, M, { papel: 'admin_socio', rotulo: 'socioM' }),
      geral: await semearUsuario(tx, A, { papel: 'admin_geral', rotulo: 'geral', semLoja: true, comGrupo: true }),
      redeDeB: await semearUsuario(tx, B, { papel: 'admin_rede', rotulo: 'redeB', semLoja: true, comConta: true }),
      pecaSoL: await peca('Só L', A, [[A, 5]]),
      pecaSoM: await peca('Só M', A, [[M, 0]]),
      pecaDuas: await peca('Nas duas', A, [[A, 3], [M, 4]]),
      pecaB: await peca('Da Conta B', B, [[B, 2]]),
      pecaInativavelL: await peca('Inativável L', A, [[A, 1]]),
      pecaInativavelDesligada: await peca('Inativável desligada', A, [[A, 1]]),
    }
  })
}

const quemDe = (papel: string, contaId: string) => ({ papel, contaId })
const idsDa = async (lista: Promise<{ id: string }[]>) => (await lista).map(p => p.id)
const ativoDaPeca = async (id: string) => (await execRows(sql`select ativo from pecas_catalogo where id = ${id}`))[0].ativo as boolean
const nomeDaPeca = async (id: string) => (await execRows(sql`select nome from pecas_catalogo where id = ${id}`))[0].nome as string
const venda = (lojaId: string, pecaId: string) => ({
  lojaId, itens: [{ pecaId, quantidade: 1 }], pagamentos: [{ tipo: 'pix', valor: 50 }],
})

class Desfazer extends Error {}
async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await fn(tx); throw new Desfazer() }), Desfazer)
}

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  catalogo = await import('@/lib/pecas-da-conta')
  saldos = await import('@/lib/estoque-pecas-loja')
  vendaPeca = await import('@/lib/venda-peca')
  ;({ editarVendaPecaTx } = await import('@/lib/editar-venda-peca'))
  entrada = await import('@/lib/entrada-pecas')
  ;({ gravarOrcamentoPecas } = await import('../app/(dashboard)/pecas/gravar-orcamento-pecas'))
  acoes = await import('../app/(dashboard)/pecas/actions')
  ;({ usuarioDaRede } = await import('@/lib/grupos-liberados'))
  soltarTrava = await travarChaveDeTeste()
  c = await semearCenario()
})

// A liberação nasce desligada em cada teste; cada teste liga o que precisa.
beforeEach(() => desligarLiberacao(db, CHAVE))

// Em finally: uma falha aqui não pode deixar a trava e o pool abertos (o processo não termina).
after(async () => {
  try {
    await desligarLiberacao(db, CHAVE)
    if (c) {
      const contaIds = [c.A.contaId, c.B.contaId]
      const grupos = sql`(select id from grupos where conta_id = any(${sql.param(contaIds)}::uuid[]))`
      await db.execute(sql`delete from orcamentos_pecas_itens where grupo_id in ${grupos}`)
      await db.execute(sql`delete from orcamentos_pecas where grupo_id in ${grupos}`)
      await db.execute(sql`delete from orcamentos_pecas_numeracao where grupo_id in ${grupos}`)
      await db.execute(sql`delete from pecas_estoque_loja where peca_id in (select id from pecas_catalogo where conta_id = any(${sql.param(contaIds)}::uuid[]))`)
      await db.execute(sql`delete from pecas_catalogo where conta_id = any(${sql.param(contaIds)}::uuid[])`)
      await db.transaction(tx => apagarContasSemeadas(tx, { contaIds, prefixo: PREFIXO }))
    }
  } finally {
    mocks.forEach(m => m.restore())
    await soltarTrava()
    await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
  }
})

const ligarAsDuasLojas = () => ligarLiberacao(db, CHAVE, 'escolhidos', [c.A.grupoId, c.M.grupoId, c.B.grupoId])
const comoDaLoja = (base: Base, papel: string, id: string) => { sessao = sessaoDe(base, papel, id) }

describe('catálogo por loja ligado (#641)', () => {
  test('aux_adm da loja M não lista item só de L, e lista o de saldo zero em M', async () => {
    await ligarAsDuasLojas()
    const daM = await idsDa(catalogo.listarPecas(db, quemDe('aux_adm', c.A.contaId), { lojaId: c.M.lojaId }))
    assert.ok(!daM.includes(c.pecaSoL), 'item só da loja L não aparece na M')
    assert.ok(daM.includes(c.pecaSoM), 'item com saldo zero na M aparece')
    assert.ok(daM.includes(c.pecaDuas), 'item com saldo nas duas aparece na M')
  })

  test('item com saldo nas duas lojas aparece nas duas; a lista da OS segue o mesmo critério', async () => {
    await ligarAsDuasLojas()
    const daL = await idsDa(catalogo.listarPecas(db, quemDe('aux_adm', c.A.contaId), { lojaId: c.A.lojaId }))
    assert.ok(daL.includes(c.pecaSoL) && daL.includes(c.pecaDuas) && !daL.includes(c.pecaSoM))
    const osDaM = await idsDa(catalogo.listarPecasDaLoja(db, c.M.lojaId))
    assert.ok(!osDaM.includes(c.pecaSoL), 'OS da M não oferece item só de L')
    assert.ok(osDaM.includes(c.pecaSoM) && osDaM.includes(c.pecaDuas))
  })

  test('pecaUsavelNaLoja recusa item só de L na M e aceita o de saldo zero na própria M', async () => {
    await ligarAsDuasLojas()
    assert.equal(await catalogo.pecaUsavelNaLoja(db, c.M.lojaId, c.pecaSoL), false)
    assert.equal(await catalogo.pecaUsavelNaLoja(db, c.M.lojaId, c.pecaSoM), true)
    assert.equal(await catalogo.pecaUsavelNaLoja(db, c.A.lojaId, c.pecaSoL), true)
  })

  test('venda na M recusa item só de L e não baixa o estoque dele; item da M vende e baixa o dele', async () => {
    await ligarAsDuasLojas()
    await emTransacaoDesfeita(async tx => {
      await assert.rejects(vendaPeca.aplicarVendaPeca(tx, c.auxM, venda(c.M.lojaId, c.pecaSoL)), new RegExp(MENSAGEM_INEXISTENTE))
      assert.equal(await saldos.saldoNaLoja(tx, c.pecaSoL, c.A.lojaId), 5)

      await vendaPeca.aplicarVendaPeca(tx, c.auxM, venda(c.M.lojaId, c.pecaSoM))
      assert.equal(await saldos.saldoNaLoja(tx, c.pecaSoM, c.M.lojaId), -1, 'estoque não barra venda: o saldo da M desce')
    })
  })

  test('orçamento na M recusa item só de L com a mesma frase de item inexistente', async () => {
    await ligarAsDuasLojas()
    comoDaLoja(c.M, 'aux_adm', c.auxM)
    await assert.rejects(
      gravarOrcamentoPecas(sessao as never, { cliente: 'Maria', itens: [{ pecaId: c.pecaSoL, quantidade: 1 }] } as never),
      (e: Error) => e.message === MENSAGEM_INEXISTENTE,
    )
  })

  test('edição de venda da M recusa trocar o item por um só de L', async () => {
    await ligarAsDuasLojas()
    await emTransacaoDesfeita(async tx => {
      const { id: vendaId } = await vendaPeca.aplicarVendaPeca(tx, c.socioM, venda(c.M.lojaId, c.pecaSoM))
      await assert.rejects(editarVendaPecaTx(tx, {
        vendaId, grupoId: c.M.grupoId, usuarioId: c.socioM, papel: 'admin_socio',
        itens: [{ pecaId: c.pecaSoL, quantidade: 1 }], pagamentos: [{ tipo: 'pix', valor: 50 }],
      }), new RegExp(MENSAGEM_INEXISTENTE))
    })
  })

  test('entrada na M recusa item só de L; peça nova entra com saldo só na loja M', async () => {
    await ligarAsDuasLojas()
    const usuario = { id: c.auxM, papel: 'aux_adm', lojaId: c.M.lojaId, gruposAcesso: null, contaId: c.A.contaId }
    await emTransacaoDesfeita(async tx => {
      const erro = await tx.transaction(t => entrada.gravarEntradaPecas(t, {
        lojaId: c.M.lojaId, usuario, nota: NOTA,
        linhas: [{ codigo: 'C1', nomeXml: 'SO L', quantidade: 1, custoUnitario: null, pecaId: c.pecaSoL }],
      })).then(() => null, (e: unknown) => e)
      assert.ok(erro instanceof entrada.EntradaPecasRecusada, 'entrada de item só de L é recusada')
      assert.equal((erro as Error).message, 'SO L: peça não encontrada')

      await tx.transaction(t => entrada.gravarEntradaPecas(t, {
        lojaId: c.M.lojaId, usuario, nota: { ...NOTA, numero: '64101' },
        linhas: [{ codigo: 'N1', nomeXml: 'NOVA 641', quantidade: 2, custoUnitario: null, nova: { nome: 'Peça nova entrada 641', valor: 30 } }],
      }))
      // Lida pela tx: a peça nova só existe nesta transação, o pool não a enxerga.
      const [nova] = ((await tx.execute(sql`select id from pecas_catalogo where nome = 'Peça nova entrada 641' and conta_id = ${c.A.contaId}`)) as unknown as { rows: { id: string }[] }).rows
      assert.equal(await saldos.saldoNaLoja(tx, nova.id, c.M.lojaId), 2)
      assert.equal(await saldos.saldoNaLoja(tx, nova.id, c.A.lojaId), 0)
    })
  })

  test('conferência da entrada na M não sugere a peça de L vinculada ao código do fornecedor', async () => {
    await ligarAsDuasLojas()
    const usuario = { id: c.auxM, papel: 'aux_adm', lojaId: c.M.lojaId, gruposAcesso: null, contaId: c.A.contaId }
    await emTransacaoDesfeita(async tx => {
      await tx.insert(pecasVinculoFornecedor).values([
        { contaId: c.A.contaId, fornecedorCnpj: NOTA.fornecedorCnpj, codigo: 'V1', nomeXml: 'VINC SO L', pecaId: c.pecaSoL },
        { contaId: c.A.contaId, fornecedorCnpj: NOTA.fornecedorCnpj, codigo: 'V2', nomeXml: 'VINC DUAS', pecaId: c.pecaDuas },
      ])
      const conferencia = await entrada.carregarConferencia(tx, usuario, c.M.lojaId, {
        ...NOTA, itens: [{ codigo: 'V1', nomeXml: 'VINC SO L' }, { codigo: 'V2', nomeXml: 'VINC DUAS' }],
      })
      assert.deepEqual(conferencia?.sugestoes, [null, c.pecaDuas])
    })
  })

  test('criar peça na M grava saldo zero na M e a peça só aparece na M', async () => {
    await ligarAsDuasLojas()
    comoDaLoja(c.M, 'aux_adm', c.auxM)
    const r = await acoes.criarPecaAction({ nome: 'Peça criada na M 641', valor: 10, quantidadeEstoque: 0 })
    assert.equal(r.ok, true)
    const [criada] = await execRows(sql`select id from pecas_catalogo where nome = 'Peça criada na M 641' and conta_id = ${c.A.contaId}`)
    const id = criada.id as string
    const [linha] = await execRows(sql`select quantidade from pecas_estoque_loja where peca_id = ${id} and loja_id = ${c.M.lojaId}`)
    assert.equal(Number(linha?.quantidade), 0, 'peça nova ganha a linha de saldo da M, mesmo com zero')
    assert.ok((await idsDa(catalogo.listarPecas(db, quemDe('aux_adm', c.A.contaId), { lojaId: c.M.lojaId }))).includes(id))
    assert.ok(!(await idsDa(catalogo.listarPecas(db, quemDe('aux_adm', c.A.contaId), { lojaId: c.A.lojaId }))).includes(id))
  })

  test('inativar, reativar e editar item de L pelo usuário da M recusam com "Peça não encontrada"', async () => {
    await ligarAsDuasLojas()
    comoDaLoja(c.M, 'aux_adm', c.auxM)
    assert.deepEqual(await acoes.inativarPecaAction(c.pecaInativavelL), { ok: false, erro: MENSAGEM_INEXISTENTE })
    assert.deepEqual(await acoes.reativarPecaAction(c.pecaInativavelL), { ok: false, erro: MENSAGEM_INEXISTENTE })
    assert.equal(await ativoDaPeca(c.pecaInativavelL), true)

    sessao = sessaoDe(c.M, 'admin_socio', c.socioM)
    assert.deepEqual(await acoes.atualizarPecaAction(c.pecaSoL, { nome: 'Trocado', valor: 1, quantidadeEstoque: 0 }),
      { ok: false, erro: MENSAGEM_INEXISTENTE })
    assert.equal(await nomeDaPeca(c.pecaSoL), 'Só L')

    comoDaLoja(c.A, 'aux_adm', c.auxL)
    assert.equal((await acoes.inativarPecaAction(c.pecaInativavelL)).ok, true, 'a própria loja L inativa o seu item')
    assert.equal(await ativoDaPeca(c.pecaInativavelL), false)
  })

  test('admin_socio de M, com loja pedida fora do grupo, não altera item só de L', async () => {
    await ligarAsDuasLojas()
    comoDaLoja(c.M, 'admin_socio', c.socioM)
    assert.deepEqual(await acoes.atualizarPecaAction(c.pecaSoL, { nome: 'Pela loja de L', valor: 1, quantidadeEstoque: 0, lojaId: c.A.lojaId }),
      { ok: false, erro: MENSAGEM_INEXISTENTE })
    assert.equal(await nomeDaPeca(c.pecaSoL), 'Só L')
  })

  test('aux_adm sem loja não inativa item só de L', async () => {
    await ligarAsDuasLojas()
    sessao = sessaoDe(c.M, 'aux_adm', c.auxSemLoja, { lojaId: null, gruposAcesso: [c.M.grupoId] })
    await assert.rejects(acoes.inativarPecaAction(c.pecaSoL), /Usuário sem loja associada/)
    assert.equal(await ativoDaPeca(c.pecaSoL), true)
  })

  test('sem loja na tela (?estoque= de loja fora do grupo), lista só itens com saldo no grupo ativo', async () => {
    await ligarAsDuasLojas()
    const doGrupoM = await idsDa(catalogo.listarPecas(db, quemDe('admin_socio', c.A.contaId), { lojaId: null, escopo: [c.M.lojaId] }))
    assert.ok(!doGrupoM.includes(c.pecaSoL), 'item só de L fica de fora da lista do grupo M')
    assert.ok(doGrupoM.includes(c.pecaSoM) && doGrupoM.includes(c.pecaDuas), 'item com saldo na M aparece')
  })

  test('admin_geral e admin_rede alteram item com saldo no grupo ativo; item só de outro grupo recusa', async () => {
    await ligarAsDuasLojas()
    grupoAtivo = c.A.grupoId
    sessao = sessaoDe(c.A, 'admin_geral', c.geral, { lojaId: null, gruposAcesso: [c.A.grupoId] })
    assert.equal((await acoes.atualizarPecaAction(c.pecaDuas, { nome: 'Nas duas (geral)', valor: 50, quantidadeEstoque: 0 })).ok, true)
    assert.deepEqual(await acoes.atualizarPecaAction(c.pecaSoM, { nome: 'Fora do grupo', valor: 50, quantidadeEstoque: 0 }),
      { ok: false, erro: MENSAGEM_INEXISTENTE }, 'G1 ativo não alcança item só do G2')

    grupoAtivo = null
    // admin_rede da Conta B, com o grupo G1 da Conta A liberado e ativo.
    const redeBase = sessaoDe(c.B, 'admin_rede', c.redeDeB)
    sessao = usuarioDaRede(redeBase, [{ grupoId: c.A.grupoId, contaId: c.A.contaId }], c.A.grupoId)
    assert.equal((await acoes.atualizarPecaAction(c.pecaSoL, { nome: 'Só L (rede)', valor: 50, quantidadeEstoque: 0 })).ok, true)
    assert.deepEqual(await acoes.atualizarPecaAction(c.pecaSoM, { nome: 'Fora (rede)', valor: 50, quantidadeEstoque: 0 }),
      { ok: false, erro: MENSAGEM_INEXISTENTE })
  })

  test('escopo do catálogo: com a chave ligada em uma das lojas dadas, vale para todas; sem nenhuma, null', async () => {
    assert.equal(await catalogo.escopoDoCatalogo([c.A.lojaId, c.M.lojaId]), null)
    await ligarLiberacao(db, CHAVE, 'escolhidos', [c.A.grupoId])
    assert.deepEqual(await catalogo.escopoDoCatalogo([c.A.lojaId, c.M.lojaId]), [c.A.lojaId, c.M.lojaId])
  })

  test('Conta B não lista, não altera e não vê item da Conta A, mesmo com a liberação ligada', async () => {
    await ligarAsDuasLojas()
    const daB = await idsDa(catalogo.listarPecas(db, quemDe('aux_adm', c.B.contaId), { lojaId: c.B.lojaId }))
    assert.ok(daB.includes(c.pecaB) && !daB.includes(c.pecaSoL) && !daB.includes(c.pecaDuas))
    const daLojaDeA = await idsDa(catalogo.listarPecas(db, quemDe('aux_adm', c.B.contaId), { lojaId: c.A.lojaId }))
    assert.ok(!daLojaDeA.includes(c.pecaSoL), 'loja da A não aparece para a Conta B')
    comoDaLoja(c.B, 'aux_adm', c.auxB)
    assert.deepEqual(await acoes.inativarPecaAction(c.pecaSoL), { ok: false, erro: MENSAGEM_INEXISTENTE })
  })
})

describe('catálogo por loja ligado, grupo com duas lojas (#641)', () => {
  test('admin_socio inativa e reativa item só da outra loja do grupo, não só o da loja padrão', async () => {
    await ligarAsDuasLojas()
    const m2 = await semearLoja(db, c.M.grupoId, nomeDeTeste(PREFIXO, 'M2'))
    const { id } = await catalogo.inserirPeca(db, c.A.contaId, { nome: 'Só M2', valor: 50 })
    await saldos.definirSaldo(db, id, m2, 1)
    comoDaLoja(c.M, 'admin_socio', c.socioM)
    assert.equal((await acoes.inativarPecaAction(id)).ok, true)
    assert.equal(await ativoDaPeca(id), false)
    assert.equal((await acoes.reativarPecaAction(id)).ok, true)
    assert.equal(await ativoDaPeca(id), true)
  })
})

describe('catálogo por loja desligado (#641): nada muda', () => {
  test('aux_adm da M lista e inativa item de L, como hoje', async () => {
    const daM = await idsDa(catalogo.listarPecas(db, quemDe('aux_adm', c.A.contaId), { lojaId: c.M.lojaId }))
    assert.ok(daM.includes(c.pecaSoL), 'desligada: item de L aparece na M')
    assert.equal(await catalogo.pecaUsavelNaLoja(db, c.M.lojaId, c.pecaSoL), true)
    comoDaLoja(c.M, 'aux_adm', c.auxM)
    assert.equal((await acoes.inativarPecaAction(c.pecaInativavelDesligada)).ok, true)
    assert.equal(await ativoDaPeca(c.pecaInativavelDesligada), false)
  })

  test('com a chave desligada, vínculo para peça inativa continua sugerido, na nota e na planilha', async () => {
    const usuario = { id: c.auxL, papel: 'aux_adm', lojaId: c.A.lojaId, gruposAcesso: null, contaId: c.A.contaId }
    await emTransacaoDesfeita(async tx => {
      const { id: inativa } = await catalogo.inserirPeca(tx, c.A.contaId, { nome: 'Inativa vinculada', valor: 10 })
      await tx.update(pecasCatalogo).set({ ativo: false }).where(eq(pecasCatalogo.id, inativa))
      await saldos.definirSaldo(tx, inativa, c.A.lojaId, 1)
      await tx.insert(pecasVinculoFornecedor).values({
        contaId: c.A.contaId, fornecedorCnpj: CNPJ_VALIDO, codigo: 'VI1', nomeXml: 'VINC INATIVA', pecaId: inativa,
      })
      const nota = await entrada.carregarConferencia(tx, usuario, c.A.lojaId, {
        ...NOTA, fornecedorCnpj: CNPJ_VALIDO, itens: [{ codigo: 'VI1', nomeXml: 'VINC INATIVA' }],
      })
      assert.deepEqual(nota?.sugestoes, [inativa])
      const planilha = await entrada.carregarConferenciaPlanilha(tx, usuario, c.A.lojaId, {
        fornecedorCnpj: CNPJ_VALIDO, itens: [{ codigo: 'VI1', nomeXml: 'VINC INATIVA', quantidade: 1, custoUnitario: null }],
      })
      assert.deepEqual(planilha?.sugestoes, [inativa])
    })
  })

  test('venda na M de item só de L passa e baixa o saldo da M', async () => {
    await emTransacaoDesfeita(async tx => {
      await vendaPeca.aplicarVendaPeca(tx, c.auxM, venda(c.M.lojaId, c.pecaSoL))
      assert.equal(await saldos.saldoNaLoja(tx, c.pecaSoL, c.M.lojaId), -1)
    })
  })

  test('orçamento na M com item só de L passa', async () => {
    comoDaLoja(c.M, 'aux_adm', c.auxM)
    const gravado = await gravarOrcamentoPecas(sessao as never, { cliente: 'Maria', itens: [{ pecaId: c.pecaSoL, quantidade: 1 }] } as never)
    assert.ok(gravado.id)
  })

  test('criar peça sem loja não grava linha de saldo', async () => {
    comoDaLoja(c.M, 'aux_adm', c.auxM)
    assert.equal((await acoes.criarPecaAction({ nome: 'Sem loja 641', valor: 10, quantidadeEstoque: 0 })).ok, true)
    const [criada] = await execRows(sql`select id from pecas_catalogo where nome = 'Sem loja 641' and conta_id = ${c.A.contaId}`)
    assert.equal((await execRows(sql`select 1 from pecas_estoque_loja where peca_id = ${criada.id}`)).length, 0)
  })

  test('sem loja na tela, lista a Conta inteira, como hoje', async () => {
    const daConta = await idsDa(catalogo.listarPecas(db, quemDe('admin_socio', c.A.contaId), { lojaId: null, escopo: [c.M.lojaId] }))
    assert.ok(daConta.includes(c.pecaSoL) && daConta.includes(c.pecaSoM))
  })
})
