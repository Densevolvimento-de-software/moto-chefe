// Editar peça pelo lápis (#575): só admin_geral, admin_socio e admin_rede. aux_adm, vendedor e mecânico chamam a
// Server Action direto e recebem 'Sem permissão', sem nada gravado. Peça de outra Conta e id inexistente recebem a
// mesma frase. admin_rede entra pela sessão real de usuarioDaRede. Fronteira mockada: login, cookie do grupo e
// revalidatePath. Leitura e contagem filtradas pelas peças que o próprio teste criou.
import { after, before, describe, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, idDoInsert, semearContaBase, semearUsuario, type Base } from '@/test/semear-conta'
import { sessaoDe, type Sessao } from '@/test/sessao'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

let sessao: Sessao
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => sessao } }),
  mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => undefined }) } }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => undefined } }),
]

type Db = typeof import('@/lib/db')
let db: Db['db']
let execRows: Db['execRows']
let atualizarPecaAction: typeof import('./actions')['atualizarPecaAction']
let inativarPecaAction: typeof import('./actions')['inativarPecaAction']
let usuarioDaRede: typeof import('@/lib/grupos-liberados')['usuarioDaRede']

const PREFIXO = 'LAPIS575'
const ID_INEXISTENTE = '00000000-0000-4000-8000-000000000575'
type Papel = 'aux_adm' | 'vendedor' | 'mecanico' | 'admin_socio' | 'admin_geral'
type Cenario = Base & {
  aux: string; vendedor: string; mecanico: string; socio: string; geral: string; rede: string
  peca: string; pecaDescartavel: string
}
let A: Cenario
let B: Cenario

async function semear(nome: string, cnpj: string): Promise<Cenario> {
  const base = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome, cnpj }))
  return db.transaction(async tx => ({
    ...base,
    aux: await semearUsuario(tx, base, { papel: 'aux_adm' }),
    vendedor: await semearUsuario(tx, base, { papel: 'vendedor' }),
    mecanico: await semearUsuario(tx, base, { papel: 'mecanico' }),
    socio: await semearUsuario(tx, base, { papel: 'admin_socio', semLoja: true, comGrupo: true }),
    geral: await semearUsuario(tx, base, { papel: 'admin_geral', semLoja: true, comGrupo: true }),
    rede: await semearUsuario(tx, base, { papel: 'admin_rede', semLoja: true }),
    peca: await idDoInsert(tx, sql`insert into pecas_catalogo (nome, valor, conta_id) values (${`Retrovisor ${nome}`}, 100, ${base.contaId}) returning id`),
    pecaDescartavel: await idDoInsert(tx, sql`insert into pecas_catalogo (nome, valor, conta_id) values (${`Descartável ${nome}`}, 50, ${base.contaId}) returning id`),
  }))
}

const idDoPapel = (c: Cenario, papel: Papel): string =>
  ({ aux_adm: c.aux, vendedor: c.vendedor, mecanico: c.mecanico, admin_socio: c.socio, admin_geral: c.geral })[papel]

function como(c: Cenario, papel: Papel) {
  const sessaoDaLoja = papel === 'admin_socio' || papel === 'admin_geral'
    ? { lojaId: null, gruposAcesso: [c.grupoId] }
    : {}
  sessao = sessaoDe(c, papel, idDoPapel(c, papel), sessaoDaLoja)
}

// admin_rede chega ao servidor como admin_socio (usuarioDaRede): na Conta do grupo liberado ativo, ou na própria Conta sem grupo.
function comoAdminRede(c: Cenario, liberado: Cenario | null) {
  const base = sessaoDe(c, 'admin_rede', c.rede)
  sessao = usuarioDaRede(base, liberado ? [{ grupoId: liberado.grupoId, contaId: liberado.contaId }] : [], liberado?.grupoId ?? null)
}

async function lerPeca(id: string) {
  const [linha] = await execRows(sql`select nome, valor from pecas_catalogo where id = ${id}`)
  return { nome: linha.nome as string, valor: Number(linha.valor) }
}

async function lerAtivo(id: string): Promise<boolean> {
  const [linha] = await execRows(sql`select ativo from pecas_catalogo where id = ${id}`)
  return linha.ativo as boolean
}

const entrada = (nome: string) => ({ nome, valor: 321, quantidadeEstoque: 0 })

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  ;({ atualizarPecaAction, inativarPecaAction } = await import('./actions'))
  ;({ usuarioDaRede } = await import('@/lib/grupos-liberados'))
  A = await semear('A', '00000000000751')
  B = await semear('B', '00000000000752')
})

after(async () => {
  const contaIds = [A.contaId, B.contaId]
  await db.execute(sql`delete from pecas_estoque_loja where peca_id in (select id from pecas_catalogo where conta_id = any(${sql.param(contaIds)}::uuid[]))`)
  await db.execute(sql`delete from pecas_catalogo where conta_id = any(${sql.param(contaIds)}::uuid[])`)
  await db.transaction(tx => apagarContasSemeadas(tx, { contaIds, prefixo: PREFIXO }))
  mocks.forEach(m => m.restore())
})

describe('atualizarPecaAction: lápis do catálogo (#575)', () => {
  test('admin_geral e admin_socio gravam nome e valor da peça da própria Conta', async () => {
    for (const papel of ['admin_geral', 'admin_socio'] as const) {
      como(A, papel)
      const r = await atualizarPecaAction(A.peca, entrada(`Retrovisor ${papel}`))
      assert.equal(r.ok, true, papel)
      assert.deepEqual(await lerPeca(A.peca), { nome: `Retrovisor ${papel}`, valor: 321 }, papel)
    }
  })

  test('aux_adm chamando a ação direto recebe Sem permissão e a peça não muda', async () => {
    const antes = await lerPeca(A.peca)
    como(A, 'aux_adm')
    assert.deepEqual(await atualizarPecaAction(A.peca, entrada('Alterado pelo aux')), { ok: false, erro: 'Sem permissão' })
    assert.deepEqual(await lerPeca(A.peca), antes)
  })

  test('vendedor e mecânico recebem Sem permissão e a peça não muda', async () => {
    for (const papel of ['vendedor', 'mecanico'] as const) {
      const antes = await lerPeca(A.peca)
      como(A, papel)
      assert.deepEqual(await atualizarPecaAction(A.peca, entrada('Alterado')), { ok: false, erro: 'Sem permissão' }, papel)
      assert.deepEqual(await lerPeca(A.peca), antes, papel)
    }
  })

  test('admin_rede edita a peça da Conta do grupo liberado ativo', async () => {
    comoAdminRede(A, B)
    const r = await atualizarPecaAction(B.peca, entrada('Retrovisor pela rede'))
    assert.equal(r.ok, true)
    assert.deepEqual(await lerPeca(B.peca), { nome: 'Retrovisor pela rede', valor: 321 })
  })

  test('peça de outra Conta e id inexistente recebem a mesma frase e nada muda na outra Conta', async () => {
    const antesB = await lerPeca(B.peca)
    como(A, 'admin_socio')
    assert.deepEqual(await atualizarPecaAction(B.peca, entrada('Invadido')), { ok: false, erro: 'Peça não encontrada' })
    assert.deepEqual(await atualizarPecaAction(ID_INEXISTENTE, entrada('Fantasma')), { ok: false, erro: 'Peça não encontrada' })
    comoAdminRede(A, null)
    assert.deepEqual(await atualizarPecaAction(B.peca, entrada('Invadido')), { ok: false, erro: 'Peça não encontrada' })
    assert.deepEqual(await lerPeca(B.peca), antesB)
  })

  test('inativar peça segue com aux_adm (a mudança é só na edição pelo lápis)', async () => {
    como(A, 'aux_adm')
    assert.equal((await inativarPecaAction(A.pecaDescartavel)).ok, true)
    assert.equal(await lerAtivo(A.pecaDescartavel), false)
  })
})

// NCM e CEST no Editar da peça (#992): os mesmos papéis do lápis; formato da NF-e no servidor; vazio limpa o campo.
describe('atualizarPecaAction: NCM e CEST no Editar (#992)', () => {
  async function lerFiscal(id: string) {
    const [linha] = await execRows(sql`select ncm, cest, origem, conta_id, ativo from pecas_catalogo where id = ${id}`)
    return linha as { ncm: string | null; cest: string | null; origem: string | null; conta_id: string; ativo: boolean }
  }
  const definirFiscal = (id: string, ncm: string | null, cest: string | null) =>
    db.execute(sql`update pecas_catalogo set ncm = ${ncm}, cest = ${cest}, origem = '2' where id = ${id}`)
  const comFiscal = (nome: string, ncm: string, cest: string) => ({ ...entrada(nome), fiscal: { ncm, cest } })

  test('admin_socio grava NCM e CEST só com os dígitos; sem o campo fiscal no pedido, não mexe neles', async () => {
    como(A, 'admin_socio')
    await definirFiscal(A.peca, null, null)
    const r = await atualizarPecaAction(A.peca, comFiscal('Retrovisor fiscal', '8714.10.00', '28.001.00'))
    assert.equal(r.ok, true)
    assert.deepEqual(await lerPeca(A.peca), { nome: 'Retrovisor fiscal', valor: 321 })
    assert.deepEqual(await lerFiscal(A.peca), { ncm: '87141000', cest: '2800100', origem: '2', conta_id: A.contaId, ativo: true })

    assert.equal((await atualizarPecaAction(A.peca, entrada('Retrovisor sem fiscal no pedido'))).ok, true)
    const { ncm, cest } = await lerFiscal(A.peca)
    assert.deepEqual({ ncm, cest }, { ncm: '87141000', cest: '2800100' })
  })

  test('NCM ou CEST fora do formato é recusado com a frase de cada um, e nada é gravado', async () => {
    como(A, 'admin_socio')
    await definirFiscal(A.peca, '87141000', '2800100')
    const antes = await lerPeca(A.peca)
    const recusas = [
      { ncm: '8714100', cest: '2800100', erro: 'NCM precisa ter 8 dígitos' },
      { ncm: 'abc', cest: '', erro: 'NCM precisa ter 8 dígitos' },
      { ncm: '87141000', cest: '280010', erro: 'CEST precisa ter 7 dígitos (ou ficar vazio)' },
      { ncm: '87141000', cest: 'abc', erro: 'CEST precisa ter 7 dígitos (ou ficar vazio)' },
    ]
    for (const { ncm, cest, erro } of recusas) {
      assert.deepEqual(await atualizarPecaAction(A.peca, comFiscal('Nome que não pode gravar', ncm, cest)), { ok: false, erro }, `${ncm}/${cest}`)
    }
    assert.deepEqual(await lerPeca(A.peca), antes)
    const { ncm, cest } = await lerFiscal(A.peca)
    assert.deepEqual({ ncm, cest }, { ncm: '87141000', cest: '2800100' })
  })

  test('NCM e CEST vazios gravam nulo (peça antiga sem fiscal continua editável)', async () => {
    como(A, 'admin_socio')
    await definirFiscal(A.peca, '87141000', '2800100')
    assert.equal((await atualizarPecaAction(A.peca, comFiscal('Retrovisor limpo', '', '  '))).ok, true)
    const { ncm, cest } = await lerFiscal(A.peca)
    assert.deepEqual({ ncm, cest }, { ncm: null, cest: null })
  })

  test('aux_adm, vendedor e mecânico recebem Sem permissão e o fiscal não muda', async () => {
    await definirFiscal(A.peca, '87141000', '2800100')
    for (const papel of ['aux_adm', 'vendedor', 'mecanico'] as const) {
      como(A, papel)
      assert.deepEqual(await atualizarPecaAction(A.peca, comFiscal('Alterado', '87149900', '')), { ok: false, erro: 'Sem permissão' }, papel)
    }
    const { ncm, cest } = await lerFiscal(A.peca)
    assert.deepEqual({ ncm, cest }, { ncm: '87141000', cest: '2800100' })
  })

  test('admin_rede grava o fiscal da peça da Conta do grupo liberado ativo', async () => {
    await definirFiscal(B.peca, null, null)
    comoAdminRede(A, B)
    assert.equal((await atualizarPecaAction(B.peca, comFiscal('Retrovisor da rede', '87141000', '2800100'))).ok, true)
    const { ncm, cest } = await lerFiscal(B.peca)
    assert.deepEqual({ ncm, cest }, { ncm: '87141000', cest: '2800100' })
  })

  test('pedido forjado: peça de outra Conta e id inexistente recebem a mesma frase; campos a mais são ignorados', async () => {
    await definirFiscal(B.peca, '87141000', '2800100')
    const antesB = await lerFiscal(B.peca)
    como(A, 'admin_socio')
    assert.deepEqual(await atualizarPecaAction(B.peca, comFiscal('Invadido', '87149900', '')), { ok: false, erro: 'Peça não encontrada' })
    assert.deepEqual(await atualizarPecaAction(ID_INEXISTENTE, comFiscal('Fantasma', '87149900', '')), { ok: false, erro: 'Peça não encontrada' })
    assert.deepEqual(await lerFiscal(B.peca), antesB)

    const forjado = { ...comFiscal('Retrovisor forjado', '87149900', ''), contaId: B.contaId, ativo: false, origem: '9' } as Parameters<typeof atualizarPecaAction>[1]
    assert.equal((await atualizarPecaAction(A.peca, forjado)).ok, true)
    const daA = await lerFiscal(A.peca)
    assert.deepEqual({ conta: daA.conta_id, ativo: daA.ativo, origem: daA.origem, ncm: daA.ncm }, { conta: A.contaId, ativo: true, origem: '2', ncm: '87149900' })
  })

  // Pedido só com os campos que a tela mudou (peca-form.tsx): omitido mantém, texto vazio limpa.
  const soFiscal = (nome: string, fiscal: unknown) => ({ ...entrada(nome), fiscal }) as Parameters<typeof atualizarPecaAction>[1]
  const CEST_SEM_NCM = 'CEST sem NCM: preencha o NCM ou deixe o CEST vazio'

  test('CEST sem NCM é recusado com frase clara: peça sem NCM e CEST novo, ou limpar o NCM com o CEST gravado; nada é gravado', async () => {
    como(A, 'admin_socio')
    await definirFiscal(A.peca, null, null)
    const antes = await lerPeca(A.peca)
    assert.deepEqual(await atualizarPecaAction(A.peca, comFiscal('Nome que não pode gravar', '', '2800100')), { ok: false, erro: CEST_SEM_NCM })
    assert.deepEqual(await atualizarPecaAction(A.peca, soFiscal('Nome que não pode gravar', { cest: '2800100' })), { ok: false, erro: CEST_SEM_NCM })

    await definirFiscal(A.peca, '87141000', '2800100')
    assert.deepEqual(await atualizarPecaAction(A.peca, soFiscal('Nome que não pode gravar', { ncm: '' })), { ok: false, erro: CEST_SEM_NCM })
    assert.deepEqual(await lerPeca(A.peca), antes)
    const { ncm, cest } = await lerFiscal(A.peca)
    assert.deepEqual({ ncm, cest }, { ncm: '87141000', cest: '2800100' })

    // Limpar os dois juntos, ou o NCM de uma peça sem CEST, é permitido.
    assert.equal((await atualizarPecaAction(A.peca, comFiscal('Retrovisor sem fiscal', '', ''))).ok, true)
    await definirFiscal(A.peca, '87141000', null)
    assert.equal((await atualizarPecaAction(A.peca, soFiscal('Retrovisor sem NCM', { ncm: '' }))).ok, true)
    const limpo = await lerFiscal(A.peca)
    assert.deepEqual({ ncm: limpo.ncm, cest: limpo.cest }, { ncm: null, cest: null })
  })

  test('campo omitido mantém o da peça: mandar só o CEST não desfaz o NCM que uma entrada gravou no meio, e só o NCM não desfaz o CEST', async () => {
    como(A, 'admin_socio')
    // A tela abriu com a peça sem fiscal; uma nota de entrada gravou o NCM antes do Salvar. A pessoa mexeu só no CEST.
    await definirFiscal(A.peca, '87141000', null)
    assert.equal((await atualizarPecaAction(A.peca, soFiscal('Só o CEST', { cest: '28.001.00' }))).ok, true)
    let { ncm, cest } = await lerFiscal(A.peca)
    assert.deepEqual({ ncm, cest }, { ncm: '87141000', cest: '2800100' })

    // O contrário: a entrada gravou o CEST; a pessoa mexeu só no NCM.
    await definirFiscal(A.peca, '87141000', '0107600')
    assert.equal((await atualizarPecaAction(A.peca, soFiscal('Só o NCM', { ncm: '8714.99.00' }))).ok, true)
    ;({ ncm, cest } = await lerFiscal(A.peca))
    assert.deepEqual({ ncm, cest }, { ncm: '87149900', cest: '0107600' })

    // Só o CEST vazio limpa o CEST e deixa o NCM.
    assert.equal((await atualizarPecaAction(A.peca, soFiscal('CEST limpo', { cest: '' }))).ok, true)
    ;({ ncm, cest } = await lerFiscal(A.peca))
    assert.deepEqual({ ncm, cest }, { ncm: '87149900', cest: null })
  })

  test('fiscal forjado (não é objeto, campo que não é texto, objeto vazio) não mexe no fiscal da peça; o nome e o valor gravam', async () => {
    como(A, 'admin_socio')
    await definirFiscal(A.peca, '87141000', '2800100')
    const forjados: unknown[] = [1, 'texto', null, [], {}, { ncm: null, cest: 7 }, { ncm: 87149900 }]
    for (const [i, fiscal] of forjados.entries()) {
      assert.equal((await atualizarPecaAction(A.peca, soFiscal(`Forjado ${i}`, fiscal))).ok, true, JSON.stringify(fiscal))
      assert.equal((await lerPeca(A.peca)).nome, `Forjado ${i}`)
      const { ncm, cest } = await lerFiscal(A.peca)
      assert.deepEqual({ ncm, cest }, { ncm: '87141000', cest: '2800100' }, JSON.stringify(fiscal))
    }
  })
})
