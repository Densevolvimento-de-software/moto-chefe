// Teste de banco: a situação da empresa do CNPJ na NG, lida ao abrir o painel (#628, PR21). Roda contra o Postgres descartável
// do CI (job `banco`); cada caso grava numa transação desfeita no fim. A NG é a fronteira de fora (`ngFalsa`).
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, cnpjIdDoGrupo, idDoInsert, semearContaBase, semearGrupo, semearSegundoCnpj } from '@/test/semear-conta'
import { FRASE_CNPJ_NAO_ENCONTRADO } from '@/lib/grupo-cnpj'
import { ngFalsa } from '@/test/ng-falsa'
import { FRASE_CADASTRO_NAO_LIDO, FRASE_EM_AVALIACAO } from '@/lib/notagateway/avisos-cadastro'
import { FRASE_SERVIDOR_INCOMPLETO } from '@/lib/notagateway/token'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url
// O token da Nota Gateway vem da variável (#628 PR3); valor de teste, nunca o real. `=`, não `??=`: o shell pode trazer o real.
process.env.NOTAGATEWAY_TOKEN = 'token-de-teste-nao-real'

type Db = typeof import('@/lib/db')
let db: Db['db']
let mod: typeof import('@/lib/notagateway/situacao-na-ng')
let usuarioDaRede: typeof import('@/lib/grupos-liberados')['usuarioDaRede']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  mod = await import('@/lib/notagateway/situacao-na-ng')
  ;({ usuarioDaRede } = await import('@/lib/grupos-liberados'))
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]

// Uma falha dentro de `fn` sai como ela mesma, não como "esperava Desfazer".
async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  let falha: { erro: unknown } | null = null
  await db.transaction(async tx => {
    try { await fn(tx) } catch (e) { falha = { erro: e } }
    throw new Desfazer()
  }).catch((e: unknown) => { if (!(e instanceof Desfazer)) throw e })
  if (falha) throw (falha as { erro: unknown }).erro
}

const PREFIXO = 'SITNG21'
const EMPRESA = '11111111-2222-4333-8444-555555555555'
const EMPRESA_B = '99999999-2222-4333-8444-555555555555'
const CNPJ_NA_NG = '49366097000140'
const adminGeral = { id: 'a', papel: 'admin_geral', lojaId: null, contaId: null }

/** Só o aviso e o regime: estes testes são deles. A numeração da NF-e (#628, PR11a) tem o arquivo dela, `numeracao.db.test.ts`. */
const avisoERegime = (r: Awaited<ReturnType<typeof mod.situacaoNaNg>>) => (r.ok ? { ok: true, aviso: r.aviso, simples: r.simples } : r)

/** Credencial gravada no CNPJ, como o salvar da credencial deixa. */
async function credencial(tx: Tx, grupoId: string, cnpjGrupoId: string, empresa = EMPRESA) {
  await tx.execute(sql`insert into notagateway_config (grupo_id, cnpj_grupo_id, empresa_id, ambiente) values (${grupoId}, ${cnpjGrupoId}, ${empresa}, 'Homologacao')`)
}

/** Conta com 1 grupo de 1 CNPJ já com a empresa na NG, e o sócio da loja dele. */
async function contaComEmpresa(tx: Tx, nome: string) {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome, cnpj: cnpjDeTeste() })
  const cnpjId = await cnpjIdDoGrupo(tx, base.grupoId)
  await credencial(tx, base.grupoId, cnpjId)
  return { ...base, cnpjId, socio: { id: 's', papel: 'admin_socio', lojaId: base.lojaId, contaId: base.contaId } }
}

test('admin_geral: devolve o aviso da situação e se a NG diz que a empresa é do Simples, lidos da empresa do CNPJ', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'Le')
    const ng = ngFalsa({ [EMPRESA]: { cnpj: CNPJ_NA_NG, status: 'EmAvaliacao', optanteSimplesNacional: true } })
    assert.deepEqual(avisoERegime(await mod.situacaoNaNg(adminGeral, c.grupoId, c.cnpjId, ng.deps, tx)), { ok: true, aviso: FRASE_EM_AVALIACAO, simples: true })
    assert.deepEqual(ng.chamadas, [EMPRESA])
    const habilitada = ngFalsa({ [EMPRESA]: { cnpj: CNPJ_NA_NG, optanteSimplesNacional: false } })
    assert.deepEqual(avisoERegime(await mod.situacaoNaNg(adminGeral, c.grupoId, c.cnpjId, habilitada.deps, tx)), { ok: true, aviso: null, simples: false })
  })
})

test('a NG que não diz o regime devolve simples nulo, e nunca "não" por falta de resposta', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'SemRegime')
    const ng = ngFalsa({ [EMPRESA]: CNPJ_NA_NG })
    assert.deepEqual(avisoERegime(await mod.situacaoNaNg(adminGeral, c.grupoId, c.cnpjId, ng.deps, tx)), { ok: true, aviso: null, simples: null })
  })
})

test('sócio lê a situação do CNPJ do grupo dele; o resultado não leva o id da empresa nem o token', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'Socio')
    const ng = ngFalsa({ [EMPRESA]: { cnpj: CNPJ_NA_NG, optanteSimplesNacional: true } })
    const r = await mod.situacaoNaNg(c.socio, c.grupoId, c.cnpjId, ng.deps, tx)
    assert.deepEqual(r, { ok: true, aviso: null, simples: true, faltaNumeracao: true, numeracao: null })
    assert.ok(!JSON.stringify(r).includes(EMPRESA) && !JSON.stringify(r).includes('token-de-teste'))
  })
})

test('grupo de 2 CNPJs: lê a empresa do CNPJ pedido, não a do outro', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'Dois')
    const segundo = await semearSegundoCnpj(tx, c.grupoId)
    await credencial(tx, c.grupoId, segundo, EMPRESA_B)
    const ng = ngFalsa({ [EMPRESA]: { cnpj: CNPJ_NA_NG, optanteSimplesNacional: true }, [EMPRESA_B]: { cnpj: CNPJ_NA_NG, optanteSimplesNacional: false } })
    assert.deepEqual(avisoERegime(await mod.situacaoNaNg(adminGeral, c.grupoId, segundo, ng.deps, tx)), { ok: true, aviso: null, simples: false })
    assert.deepEqual(ng.chamadas, [EMPRESA_B])
  })
})

test('CNPJ sem empresa na NG: nada a ler, a NG não é chamada', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'SemEmpresa')
    const segundo = await semearSegundoCnpj(tx, c.grupoId)
    const ng = ngFalsa({ [EMPRESA]: { cnpj: CNPJ_NA_NG, optanteSimplesNacional: true } })
    assert.deepEqual(await mod.situacaoNaNg(adminGeral, c.grupoId, segundo, ng.deps, tx), { ok: true, aviso: null, simples: null, faltaNumeracao: false, numeracao: null })
    assert.deepEqual(ng.chamadas, [])
  })
})

test('isolamento: sócio de outra Conta recebe "Grupo não encontrado", igual a grupo inexistente e a id que não é uuid, e a NG não é chamada', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await contaComEmpresa(tx, 'IsoA')
    const b = await contaComEmpresa(tx, 'IsoB')
    const ng = ngFalsa({ [EMPRESA]: { cnpj: CNPJ_NA_NG, optanteSimplesNacional: true } })
    // O grupo de A está no `grupos_acesso` do sócio de B: a recusa só pode vir da Conta, não da lista dele.
    const socioB = { ...b.socio, gruposAcesso: [a.grupoId] }
    const doAlheio = await mod.situacaoNaNg(socioB, a.grupoId, a.cnpjId, ng.deps, tx)
    assert.deepEqual(doAlheio, { ok: false, erro: 'Grupo não encontrado' })
    assert.deepEqual(await mod.situacaoNaNg(socioB, randomUUID(), a.cnpjId, ng.deps, tx), doAlheio)
    assert.deepEqual(await mod.situacaoNaNg(socioB, 'nao-e-uuid', a.cnpjId, ng.deps, tx), doAlheio)
    assert.deepEqual(ng.chamadas, [])
  })
})

test('isolamento: CNPJ de outra Conta, de outro grupo da mesma Conta, inexistente ou que não é uuid recebe a frase de CNPJ não encontrado, sem chamar a NG', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await contaComEmpresa(tx, 'CnpjA')
    const b = await contaComEmpresa(tx, 'CnpjB')
    const irmao = await semearGrupo(tx, a.contaId, { prefixo: PREFIXO, nome: 'CnpjAIrmao', cnpj: cnpjDeTeste() })
    const cnpjDoIrmao = await cnpjIdDoGrupo(tx, irmao.grupoId)
    await credencial(tx, irmao.grupoId, cnpjDoIrmao, EMPRESA_B)
    const ng = ngFalsa({ [EMPRESA]: { cnpj: CNPJ_NA_NG, optanteSimplesNacional: true }, [EMPRESA_B]: { cnpj: CNPJ_NA_NG, optanteSimplesNacional: true } })
    for (const cnpjGrupoId of [b.cnpjId, cnpjDoIrmao, randomUUID(), 'nao-e-uuid']) {
      assert.deepEqual(await mod.situacaoNaNg(a.socio, a.grupoId, cnpjGrupoId, ng.deps, tx), { ok: false, erro: FRASE_CNPJ_NAO_ENCONTRADO }, cnpjGrupoId)
      assert.deepEqual(await mod.situacaoNaNg(adminGeral, a.grupoId, cnpjGrupoId, ng.deps, tx), { ok: false, erro: FRASE_CNPJ_NAO_ENCONTRADO }, `admin_geral ${cnpjGrupoId}`)
    }
    assert.deepEqual(ng.chamadas, [])
  })
})

test('sócio com grupos_acesso restrito não lê o grupo da Conta que ele não vê; aux_adm e outros papéis são recusados', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await contaComEmpresa(tx, 'Papel')
    const outro = await semearGrupo(tx, a.contaId, { prefixo: PREFIXO, nome: 'PapelOutro', cnpj: cnpjDeTeste() })
    const cnpjDoOutro = await cnpjIdDoGrupo(tx, outro.grupoId)
    await credencial(tx, outro.grupoId, cnpjDoOutro, EMPRESA_B)
    const ng = ngFalsa({ [EMPRESA_B]: { cnpj: CNPJ_NA_NG, optanteSimplesNacional: true } })
    assert.deepEqual(await mod.situacaoNaNg({ ...a.socio, gruposAcesso: [] }, outro.grupoId, cnpjDoOutro, ng.deps, tx), { ok: false, erro: 'Grupo não encontrado' })
    assert.equal((await mod.situacaoNaNg({ ...a.socio, gruposAcesso: [outro.grupoId] }, outro.grupoId, cnpjDoOutro, ng.deps, tx)).ok, true)
    ng.chamadas.length = 0
    for (const papel of ['aux_adm', 'vendedor', 'mecanico']) {
      assert.deepEqual(await mod.situacaoNaNg({ ...a.socio, papel }, a.grupoId, a.cnpjId, ng.deps, tx), { ok: false, erro: 'Acesso restrito a Admin Geral e Sócio' }, papel)
    }
    assert.deepEqual(ng.chamadas, [])
  })
})

test('admin_rede na persona do grupo liberado lê a situação dele e não a de outro grupo da Conta dona', async () => {
  await emTransacaoDesfeita(async tx => {
    const dona = await contaComEmpresa(tx, 'Persona')
    const naoLiberado = await semearGrupo(tx, dona.contaId, { prefixo: PREFIXO, nome: 'PersonaNaoLiberado', cnpj: cnpjDeTeste() })
    const cnpjNaoLiberado = await cnpjIdDoGrupo(tx, naoLiberado.grupoId)
    await credencial(tx, naoLiberado.grupoId, cnpjNaoLiberado, EMPRESA_B)
    const contaDaRede = await idDoInsert(tx, sql`insert into contas (nome) values (${`Rede ${PREFIXO}`}) returning id`)
    const rede = { id: 'r', papel: 'admin_rede', lojaId: null, contaId: contaDaRede, gruposAcesso: [] as string[], gruposAprovacao: [] as string[] }
    const persona = usuarioDaRede(rede, [{ grupoId: dona.grupoId, contaId: dona.contaId }], dona.grupoId)
    const ng = ngFalsa({ [EMPRESA]: { cnpj: CNPJ_NA_NG, optanteSimplesNacional: true }, [EMPRESA_B]: { cnpj: CNPJ_NA_NG, optanteSimplesNacional: true } })
    assert.deepEqual(await mod.situacaoNaNg(persona, naoLiberado.grupoId, cnpjNaoLiberado, ng.deps, tx), { ok: false, erro: 'Grupo não encontrado' })
    assert.deepEqual(ng.chamadas, [])
    assert.deepEqual(await mod.situacaoNaNg(persona, dona.grupoId, dona.cnpjId, ng.deps, tx), { ok: true, aviso: null, simples: true, faltaNumeracao: true, numeracao: null })
    assert.deepEqual(ng.chamadas, [EMPRESA])
  })
})

test('NG fora do ar: a frase fixa, sem lançar, e o log leva só o nome do erro (nada de token nem empresaId)', async t => {
  const log = t.mock.method(console, 'error', () => {})
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'Fora')
    const ng = ngFalsa({}, { foraDoAr: true })
    assert.deepEqual(await mod.situacaoNaNg(adminGeral, c.grupoId, c.cnpjId, ng.deps, tx), { ok: false, erro: FRASE_CADASTRO_NAO_LIDO })
    assert.deepEqual(ng.chamadas, [EMPRESA])
  })
  assert.deepEqual(log.mock.calls.map(c => c.arguments.map(String).join(' ')), ['[situacao-na-ng] Consultar Empresa falhou: Error'])
})

test('sem NOTAGATEWAY_TOKEN: a frase do servidor, não a de falha ao ler, e a NG não é chamada', async () => {
  const antes = process.env.NOTAGATEWAY_TOKEN
  delete process.env.NOTAGATEWAY_TOKEN
  try {
    await emTransacaoDesfeita(async tx => {
      const c = await contaComEmpresa(tx, 'SemToken')
      const ng = ngFalsa({ [EMPRESA]: { cnpj: CNPJ_NA_NG, optanteSimplesNacional: true } })
      assert.deepEqual(await mod.situacaoNaNg(adminGeral, c.grupoId, c.cnpjId, ng.deps, tx), { ok: false, erro: FRASE_SERVIDOR_INCOMPLETO })
      assert.deepEqual(ng.chamadas, [])
    })
  } finally {
    process.env.NOTAGATEWAY_TOKEN = antes
  }
})
