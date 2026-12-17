// Teste de banco: roda contra o Postgres descartável do CI (job `banco` do ci.yml).
// Como montar local: `npm run test:db:local`. Cada caso grava numa transação desfeita no fim.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, cnpjDoId, cnpjIdDoGrupo, semearGrupo, semearSegundoCnpj } from '@/test/semear-conta'
import type { CredencialPayload } from '@/lib/notagateway/credencial'
import { FRASE_CNPJ_NAO_ENCONTRADO } from '@/lib/grupo-cnpj'
import { ngFalsa } from '@/test/ng-falsa'
import { FRASE_DADOS_FALTANDO, FRASE_EM_AVALIACAO } from '@/lib/notagateway/avisos-cadastro'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url
// Chave descartável só para o cifrar() do teste.
process.env.CERT_MASTER_KEY ??= 'a'.repeat(64)
// Token da Nota Gateway vem da variável (#628 PR3); valor de teste, nunca o real. `=`, não `??=`: o shell pode trazer o real.
process.env.NOTAGATEWAY_TOKEN = 'token-de-teste-nao-real'

type Db = typeof import('@/lib/db')
let db: Db['db']
let modCredencial: typeof import('@/lib/notagateway/credencial')
let salvarCredencial: typeof import('@/lib/notagateway/credencial')['salvarCredencial']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  modCredencial = await import('@/lib/notagateway/credencial')
  ;({ salvarCredencial } = modCredencial)
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]

async function cenario(tx: Tx) {
  const linha = async (q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: { id: string }[] }).rows[0]
  const conta = await linha(sql`insert into contas (nome) values ('Conta A') returning id`)
  const contaB = await linha(sql`insert into contas (nome) values ('Conta B') returning id`)
  const grupo = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Cuiabá', '49.366.097/0001-40', ${conta.id}) returning id`)
  const grupoB = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Teresina', '00000000000272', ${contaB.id}) returning id`)
  return {
    grupo: grupo.id, grupoB: grupoB.id,
    socio: { id: 'socio', papel: 'admin_socio', contaId: conta.id },
    geral: { id: 'geral', papel: 'admin_geral', contaId: null },
  }
}

async function configDoGrupo(tx: Tx, grupoId: string) {
  const r = (await tx.execute(sql`select ambiente from notagateway_config where grupo_id = ${grupoId}`)) as unknown as { rows: { ambiente: string }[] }
  return r.rows[0] ?? null
}

async function empresaDoGrupo(tx: Tx, grupoId: string) {
  const r = (await tx.execute(sql`select empresa_id from notagateway_config where grupo_id = ${grupoId}`)) as unknown as { rows: { empresa_id: string | null }[] }
  return r.rows[0]?.empresa_id ?? null
}

const payload = (grupoId: string) => ({ grupoId, empresaId: '', ambiente: 'Producao' as const })
const semNg = ngFalsa({}).deps

test('admin_socio não grava a credencial da NG, nem do grupo da própria Conta', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const r = await salvarCredencial(c.socio, payload(c.grupo), semNg, tx)
    assert.deepEqual(r, { ok: false, erro: 'Acesso restrito ao Admin Geral' })
    assert.equal(await configDoGrupo(tx, c.grupo), null)
    throw new Desfazer()
  }), Desfazer)
})

test('admin_socio não troca o ambiente de uma credencial que já existe', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    await tx.execute(sql`insert into notagateway_config (grupo_id, token, ambiente) values (${c.grupo}, 'cifrado', 'Homologacao')`)
    const r = await salvarCredencial(c.socio, payload(c.grupo), semNg, tx)
    assert.equal(r.ok, false)
    assert.equal((await configDoGrupo(tx, c.grupo))!.ambiente, 'Homologacao')
    throw new Desfazer()
  }), Desfazer)
})

test('admin_geral grava a credencial do grupo: linha nova com a empresa confirmada na NG', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const ng = ngFalsa({ [EMPRESA]: '49366097000140' })
    assert.deepEqual(await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: EMPRESA }, ng.deps, tx), { ok: true })
    assert.deepEqual(await configDoGrupo(tx, c.grupo), { ambiente: 'Producao' })
    throw new Desfazer()
  }), Desfazer)
})

test('admin_geral com grupo inexistente recebe "Grupo não encontrado"', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    assert.deepEqual(await salvarCredencial(c.geral, payload('00000000-0000-0000-0000-000000000000'), semNg, tx), { ok: false, erro: 'Grupo não encontrado' })
    throw new Desfazer()
  }), Desfazer)
})

test('admin_geral grava o empresaId quando o CNPJ da empresa na NG é o do grupo', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const ng = ngFalsa({ '11111111-2222-4333-8444-555555555555': '49366097000140' })
    const r = await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: ' 11111111-2222-4333-8444-555555555555 ' }, ng.deps, tx)
    assert.deepEqual(r, { ok: true })
    assert.deepEqual(ng.chamadas, ['11111111-2222-4333-8444-555555555555'])
    assert.equal(await empresaDoGrupo(tx, c.grupo), '11111111-2222-4333-8444-555555555555')
    throw new Desfazer()
  }), Desfazer)
})

test('admin_socio não grava o empresaId e a NG nem é consultada', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const ng = ngFalsa({ '11111111-2222-4333-8444-555555555555': '49366097000140' })
    const r = await salvarCredencial(c.socio, { ...payload(c.grupo), empresaId: '11111111-2222-4333-8444-555555555555' }, ng.deps, tx)
    assert.deepEqual(r, { ok: false, erro: 'Acesso restrito ao Admin Geral' })
    assert.deepEqual(ng.chamadas, [])
    assert.equal(await empresaDoGrupo(tx, c.grupo), null)
    throw new Desfazer()
  }), Desfazer)
})

test('CNPJ da empresa na NG diferente do selecionado bloqueia, sem mostrar o CNPJ de lá', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const ng = ngFalsa({ '66666666-7777-4888-9999-000000000000': '11222333000181' })
    const r = await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: '66666666-7777-4888-9999-000000000000' }, ng.deps, tx)
    assert.deepEqual(r, { ok: false, erro: 'O CNPJ da empresa na Nota Gateway é diferente do CNPJ selecionado.' })
    assert.equal(await configDoGrupo(tx, c.grupo), null)
    throw new Desfazer()
  }), Desfazer)
})

test('empresaId já ligado a grupo de outra Conta bloqueia, com frase que não diz qual', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    await tx.execute(sql`insert into notagateway_config (grupo_id, token, empresa_id) values (${c.grupoB}, 'cifrado', '11111111-2222-4333-8444-555555555555')`)
    const ng = ngFalsa({ '11111111-2222-4333-8444-555555555555': '49366097000140' })
    const r = await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: '11111111-2222-4333-8444-555555555555' }, ng.deps, tx)
    assert.deepEqual(r, { ok: false, erro: 'Essa empresa da Nota Gateway já está vinculada a outro CNPJ.' })
    assert.ok(!/Teresina|Conta B/.test(r.ok ? '' : r.erro))
    assert.deepEqual(ng.chamadas, [], 'duplicado não chega a consultar a NG')
    assert.equal(await empresaDoGrupo(tx, c.grupo), null)
    throw new Desfazer()
  }), Desfazer)
})

test('NG fora do ar com linha sem token: frase nova, sem o id da empresa, e a linha não ganha empresa', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    await tx.execute(sql`insert into notagateway_config (grupo_id, ambiente) values (${c.grupo}, 'Homologacao')`)
    const ng = ngFalsa({}, { foraDoAr: true })
    const r = await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: '11111111-2222-4333-8444-555555555555' }, ng.deps, tx)
    assert.deepEqual(r, { ok: false, erro: 'Não deu para confirmar a empresa na Nota Gateway agora. Confira o id e tente de novo. Se continuar, avise a equipe do MOVA.' })
    assert.equal(await empresaDoGrupo(tx, c.grupo), null)
    throw new Desfazer()
  }), Desfazer)
})

test('id da empresa fora do formato (../, ?) é recusado antes de chamar a NG', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const ng = ngFalsa({})
    for (const id of ['../../empresas', '11111111-2222-4333-8444-555555555555?x=1', 'abc/def']) {
      const r = await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: id }, ng.deps, tx)
      assert.deepEqual(r, { ok: false, erro: 'O id da empresa na Nota Gateway não está no formato certo. Copie de novo do painel da Nota Gateway.' }, id)
    }
    assert.deepEqual(ng.chamadas, [])
    assert.equal(await configDoGrupo(tx, c.grupo), null)
    throw new Desfazer()
  }), Desfazer)
})

test('id da empresa alfanumérico que não é uuid é aceito e consultado na NG', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const ng = ngFalsa({ 'EmpresaTeste_01-a': '49366097000140' })
    const r = await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: 'EmpresaTeste_01-a' }, ng.deps, tx)
    assert.deepEqual(r, { ok: true })
    assert.deepEqual(ng.chamadas, ['EmpresaTeste_01-a'])
    assert.equal(await empresaDoGrupo(tx, c.grupo), 'EmpresaTeste_01-a')
    throw new Desfazer()
  }), Desfazer)
})

async function tokenDoGrupo(tx: Tx, grupoId: string) {
  const r = (await tx.execute(sql`select token from notagateway_config where grupo_id = ${grupoId}`)) as unknown as { rows: { token: string }[] }
  return r.rows[0]?.token ?? null
}

const EMPRESA = '11111111-2222-4333-8444-555555555555'

test('linha nova só com o id da empresa: a NG confere o CNPJ e a linha nasce sem token', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const ng = ngFalsa({ [EMPRESA]: '49366097000140' })
    assert.deepEqual(await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: EMPRESA }, ng.deps, tx), { ok: true })
    assert.deepEqual(ng.chamadas, [EMPRESA])
    assert.equal(await tokenDoGrupo(tx, c.grupo), null)
    assert.equal(await empresaDoGrupo(tx, c.grupo), EMPRESA)
    throw new Desfazer()
  }), Desfazer)
})

test('linha nova sem o id da empresa: frase pede o id, sem consultar a NG e sem gravar', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const ng = ngFalsa({})
    assert.deepEqual(await salvarCredencial(c.geral, payload(c.grupo), ng.deps, tx), { ok: false, erro: 'Informe o id da empresa na Nota Gateway para configurar este CNPJ.' })
    assert.deepEqual(ng.chamadas, [])
    assert.equal(await configDoGrupo(tx, c.grupo), null)
    throw new Desfazer()
  }), Desfazer)
})

test('variável NOTAGATEWAY_TOKEN ausente: salvar recusa com a frase do servidor, sem consultar a NG e sem gravar', async () => {
  const antes = process.env.NOTAGATEWAY_TOKEN
  delete process.env.NOTAGATEWAY_TOKEN
  try {
    await assert.rejects(db.transaction(async tx => {
      const c = await cenario(tx)
      const ng = ngFalsa({ [EMPRESA]: '49366097000140' })
      const r = await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: EMPRESA }, ng.deps, tx)
      assert.deepEqual(r, { ok: false, erro: 'Não deu para falar com a Nota Gateway agora: a configuração do servidor está incompleta. Avise a equipe do MOVA.' })
      assert.deepEqual(ng.chamadas, [])
      assert.equal(await configDoGrupo(tx, c.grupo), null)
      throw new Desfazer()
    }), Desfazer)
  } finally {
    process.env.NOTAGATEWAY_TOKEN = antes
  }
})

test('pedido com o campo token, que a tela não manda mais: nada vai à NG e o token gravado não muda', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    await tx.execute(sql`insert into notagateway_config (grupo_id, token, empresa_id) values (${c.grupo}, 'cifrado-antigo', ${EMPRESA})`)
    const ng = ngFalsa({ [EMPRESA]: '49366097000140' })
    // O cast imita um pedido forjado pela DevTools: o servidor não tem mais campo token no payload.
    const forjado = { ...payload(c.grupo), token: 'token-do-navegador', empresaId: '' } as unknown as CredencialPayload
    assert.deepEqual(await salvarCredencial(c.geral, forjado, ng.deps, tx), { ok: true })
    assert.deepEqual(ng.chamadas, [])
    assert.equal(await tokenDoGrupo(tx, c.grupo), 'cifrado-antigo')
    throw new Desfazer()
  }), Desfazer)
})

test('sem empresa gravada nem digitada: salvar troca o ambiente sem consultar a NG e a linha segue sem empresa', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    await tx.execute(sql`insert into notagateway_config (grupo_id, token) values (${c.grupo}, 'cifrado-antigo')`)
    const ng = ngFalsa({})
    assert.deepEqual(await salvarCredencial(c.geral, payload(c.grupo), ng.deps, tx), { ok: true })
    assert.deepEqual(ng.chamadas, [])
    assert.equal(await empresaDoGrupo(tx, c.grupo), null)
    throw new Desfazer()
  }), Desfazer)
})

// #126: token colado pela tela é normalizado antes de qualquer uso; nas falhas da Consultar Empresa, o log não leva o
// token nem pedaço dele.
const TOKEN_NG = 'ngTokenFicticio0123456789abcdefABCDEF'
const EMPRESA_126 = '11111111-2222-4333-8444-555555555555'

test('variável colada com espaços e quebra de linha: a consulta à NG recebe o token normalizado e nada vai para o token da linha', async () => {
  const antes = process.env.NOTAGATEWAY_TOKEN
  process.env.NOTAGATEWAY_TOKEN = ` ${TOKEN_NG.slice(0, 10)}\n${TOKEN_NG.slice(10, 20)}\r\n\t${TOKEN_NG.slice(20)} `
  try {
    await assert.rejects(db.transaction(async tx => {
      const c = await cenario(tx)
      // Só casa se o token chegar sem espaço nem quebra: senão a NG falsa responde 400 e o ok some.
      const ng = ngFalsa({}, { cnpjPorToken: { [TOKEN_NG]: '49366097000140' } })
      assert.deepEqual(await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: EMPRESA_126 }, ng.deps, tx), { ok: true })
      assert.equal(await tokenDoGrupo(tx, c.grupo), null)
      throw new Desfazer()
    }), Desfazer)
  } finally {
    process.env.NOTAGATEWAY_TOKEN = antes
  }
})

test('falha na Consultar Empresa: nem o log nem a resposta levam o token, pedaço dele ou o empresaId', async t => {
  const antes = process.env.NOTAGATEWAY_TOKEN
  process.env.NOTAGATEWAY_TOKEN = TOKEN_NG
  t.after(() => { process.env.NOTAGATEWAY_TOKEN = antes })
  const saidas = (['log', 'info', 'warn', 'error'] as const).map(m => t.mock.method(console, m, () => {}))
  const respostas: unknown[] = []
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    for (const erro of [new TypeError(`falhou com ${TOKEN_NG}`), new Error(`Consultar Empresa respondeu HTTP 401 em /v2/empresas/${EMPRESA_126}`)]) {
      const deps = { cadastroDaEmpresaNaNg: async () => { throw erro } }
      respostas.push(await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: EMPRESA_126 }, deps, tx))
    }
    throw new Desfazer()
  }), Desfazer)
  const linhas = saidas.flatMap(s => s.mock.calls.map(c => c.arguments.map(String).join(' ')))
  assert.deepEqual(linhas, ['[credencial-ng] Consultar Empresa falhou: TypeError', '[credencial-ng] Consultar Empresa falhou: Error'])
  const tudo = `${linhas.join('\n')}\n${JSON.stringify(respostas)}`
  assert.equal(tudo.includes(EMPRESA_126), false)
  for (let i = 0; i + 8 <= TOKEN_NG.length; i++) assert.equal(tudo.includes(TOKEN_NG.slice(i, i + 8)), false, `pedaço ${i} do token`)
})

const EMPRESA_SINTETICA = 'empresa-sintetica'

test('configNotaGatewayDoCnpj: acha a config gravada no CNPJ do grupo', async () => {
  const { cifrar } = await import('@/lib/cripto')
  const { configNotaGatewayDoCnpj } = await import('@/lib/notagateway/client')
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const cnpj1 = await cnpjIdDoGrupo(tx, c.grupo)
    await tx.execute(sql`insert into notagateway_config (grupo_id, token, empresa_id, ambiente)
      values (${c.grupo}, ${cifrar('credencial-sintetica')}, ${EMPRESA_SINTETICA}, 'Homologacao')`)
    assert.equal((await configNotaGatewayDoCnpj(cnpj1, tx))?.empresaId, EMPRESA_SINTETICA)
    throw new Desfazer()
  }), Desfazer)
})

test('configNotaGatewayDoCnpj: o 2º CNPJ do grupo, sem config própria, não acha a config do 1º', async () => {
  const { cifrar } = await import('@/lib/cripto')
  const { configNotaGatewayDoCnpj } = await import('@/lib/notagateway/client')
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const cnpj1 = await cnpjIdDoGrupo(tx, c.grupo)
    const cnpj2 = await semearSegundoCnpj(tx, c.grupo)
    await tx.execute(sql`insert into notagateway_config (grupo_id, token, empresa_id, ambiente, cnpj_grupo_id)
      values (${c.grupo}, ${cifrar('credencial-sintetica')}, ${EMPRESA_SINTETICA}, 'Homologacao', ${cnpj1})`)
    assert.equal((await configNotaGatewayDoCnpj(cnpj1, tx))?.empresaId, EMPRESA_SINTETICA)
    assert.equal(await configNotaGatewayDoCnpj(cnpj2, tx), null)
    throw new Desfazer()
  }), Desfazer)
})

test('configNotaGatewayDoCnpj: CNPJ de outra Conta, sem config gravada, devolve null', async () => {
  const { cifrar } = await import('@/lib/cripto')
  const { configNotaGatewayDoCnpj } = await import('@/lib/notagateway/client')
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    await tx.execute(sql`insert into notagateway_config (grupo_id, token, empresa_id, ambiente)
      values (${c.grupo}, ${cifrar('credencial-sintetica')}, ${EMPRESA_SINTETICA}, 'Homologacao')`)
    assert.equal(await configNotaGatewayDoCnpj(await cnpjIdDoGrupo(tx, c.grupoB), tx), null)
    throw new Desfazer()
  }), Desfazer)
})

// Grupo com 2 CNPJs (#628): a credencial serve a um CNPJ, o do pedido ou o único do grupo.
const EMPRESA_DO_CNPJ_A = 'empresa-cnpj-a'
const EMPRESA_DO_CNPJ_B = 'empresa-cnpj-b'

async function linhaDaConfig(tx: Tx, grupoId: string) {
  const r = (await tx.execute(sql`select empresa_id, ambiente, cnpj_grupo_id from notagateway_config where grupo_id = ${grupoId}`)) as unknown as {
    rows: { empresa_id: string | null; ambiente: string; cnpj_grupo_id: string | null }[]
  }
  return r.rows[0] ?? null
}

test('grupo com 2 CNPJs, pedido sem o CNPJ: recusa "Escolha o CNPJ", sem gravar e sem consultar a NG', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    await semearSegundoCnpj(tx, c.grupo)
    const ng = ngFalsa({ [EMPRESA]: '49366097000140' })
    const r = await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: EMPRESA }, ng.deps, tx)
    assert.deepEqual(r, { ok: false, erro: modCredencial.FRASE_CNPJ_ESCOLHER })
    assert.deepEqual(ng.chamadas, [])
    assert.equal(await configDoGrupo(tx, c.grupo), null)
    throw new Desfazer()
  }), Desfazer)
})

test('grupo com 2 CNPJs: gravar e editar a credencial do 2º preserva a do 1º', async () => {
  const { configNotaGatewayDoCnpj } = await import('@/lib/notagateway/client')
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const cnpjA = await cnpjIdDoGrupo(tx, c.grupo)
    const cnpjB = await semearSegundoCnpj(tx, c.grupo)
    await tx.execute(sql`insert into notagateway_config (grupo_id, token, empresa_id, ambiente, cnpj_grupo_id)
      values (${c.grupo}, 'cifrado-antigo', ${EMPRESA_DO_CNPJ_A}, 'Homologacao', ${cnpjA})`)
    const ng = ngFalsa({ [EMPRESA_DO_CNPJ_B]: await cnpjDoId(tx, cnpjB) })
    const cnpjBPayload = { ...payload(c.grupo), cnpjGrupoId: cnpjB }
    assert.deepEqual(await salvarCredencial(c.geral, { ...cnpjBPayload, empresaId: EMPRESA_DO_CNPJ_B }, ng.deps, tx), { ok: true })
    const configA = await configNotaGatewayDoCnpj(cnpjA, tx)
    const configB = await configNotaGatewayDoCnpj(cnpjB, tx)
    assert.equal(configA?.empresaId, EMPRESA_DO_CNPJ_A)
    assert.equal(configA?.ambiente, 'Homologacao')
    assert.equal(configB?.empresaId, EMPRESA_DO_CNPJ_B)
    assert.equal(configB?.ambiente, 'Producao')

    assert.deepEqual(await salvarCredencial(c.geral, { ...cnpjBPayload, ambiente: 'Homologacao' }, ng.deps, tx), { ok: true })
    assert.deepEqual(await configNotaGatewayDoCnpj(cnpjA, tx), configA)
    assert.deepEqual(await configNotaGatewayDoCnpj(cnpjB, tx), { ...configB, ambiente: 'Homologacao' })
    assert.deepEqual(ng.chamadas, [EMPRESA_DO_CNPJ_B])
    throw new Desfazer()
  }), Desfazer)
})

test('grupo com 2 CNPJs: o 2º CNPJ grava a linha com o id dele, com a empresa conferida contra esse CNPJ', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const cnpjB = await semearSegundoCnpj(tx, c.grupo)
    const ng = ngFalsa({ [EMPRESA_DO_CNPJ_B]: await cnpjDoId(tx, cnpjB) })
    const r = await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: EMPRESA_DO_CNPJ_B, cnpjGrupoId: cnpjB }, ng.deps, tx)
    assert.deepEqual(r, { ok: true })
    assert.deepEqual(await linhaDaConfig(tx, c.grupo), { empresa_id: EMPRESA_DO_CNPJ_B, ambiente: 'Producao', cnpj_grupo_id: cnpjB })
    throw new Desfazer()
  }), Desfazer)
})

test('empresa da NG já vinculada a outro CNPJ do mesmo grupo é recusada sem consultar a NG nem trocar a credencial', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const cnpjA = await cnpjIdDoGrupo(tx, c.grupo)
    const cnpjB = await semearSegundoCnpj(tx, c.grupo)
    await tx.execute(sql`insert into notagateway_config (grupo_id, cnpj_grupo_id, empresa_id, ambiente)
      values (${c.grupo}, ${cnpjA}, ${EMPRESA_DO_CNPJ_A}, 'Homologacao')`)
    const ng = ngFalsa({ [EMPRESA_DO_CNPJ_A]: await cnpjDoId(tx, cnpjA) })
    const r = await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: EMPRESA_DO_CNPJ_A, cnpjGrupoId: cnpjB }, ng.deps, tx)
    assert.deepEqual(r, { ok: false, erro: 'Essa empresa da Nota Gateway já está vinculada a outro CNPJ.' })
    assert.deepEqual(ng.chamadas, [])
    const { rows } = await tx.execute(sql`select empresa_id, ambiente, cnpj_grupo_id from notagateway_config where grupo_id = ${c.grupo}`)
    assert.deepEqual(rows, [{ empresa_id: EMPRESA_DO_CNPJ_A, ambiente: 'Homologacao', cnpj_grupo_id: cnpjA }])
    throw new Desfazer()
  }), Desfazer)
})

test('admin_geral com CNPJ de outra Conta ou inexistente: mesma recusa e nenhuma alteração', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    await tx.execute(sql`insert into notagateway_config (grupo_id, token, empresa_id, ambiente) values (${c.grupoB}, 'cifrado-b', ${EMPRESA_DO_CNPJ_B}, 'Homologacao')`)
    const cnpjDeB = await cnpjIdDoGrupo(tx, c.grupoB)
    const antes = await linhaDaConfig(tx, c.grupoB)
    const ng = ngFalsa({ [EMPRESA]: '49366097000140' })
    for (const cnpjGrupoId of [cnpjDeB, '00000000-0000-0000-0000-000000000000']) {
      const r = await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: EMPRESA, cnpjGrupoId }, ng.deps, tx)
      assert.deepEqual(r, { ok: false, erro: FRASE_CNPJ_NAO_ENCONTRADO })
    }
    assert.equal(await linhaDaConfig(tx, c.grupo), null)
    assert.deepEqual(await linhaDaConfig(tx, c.grupoB), antes)
    assert.deepEqual(ng.chamadas, [])
    throw new Desfazer()
  }), Desfazer)
})

test('grupo com 1 CNPJ e pedido sem o CNPJ: grava a linha com o único CNPJ do grupo', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const unico = await cnpjIdDoGrupo(tx, c.grupo)
    const ng = ngFalsa({ [EMPRESA]: '49366097000140' })
    assert.deepEqual(await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: EMPRESA }, ng.deps, tx), { ok: true })
    assert.equal((await linhaDaConfig(tx, c.grupo))?.cnpj_grupo_id, unico)
    throw new Desfazer()
  }), Desfazer)
})

test('grupo com 2 CNPJs: empresa que a NG diz ser do 1º CNPJ é recusada quando o pedido é o 2º', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const cnpjB = await semearSegundoCnpj(tx, c.grupo)
    await tx.execute(sql`insert into notagateway_config (grupo_id, cnpj_grupo_id, empresa_id, ambiente)
      values (${c.grupo}, ${cnpjB}, ${EMPRESA_DO_CNPJ_B}, 'Homologacao')`)
    const ng = ngFalsa({ [EMPRESA]: '49366097000140' })
    const r = await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: EMPRESA, cnpjGrupoId: cnpjB }, ng.deps, tx)
    assert.deepEqual(r, { ok: false, erro: 'O CNPJ da empresa na Nota Gateway é diferente do CNPJ selecionado.' })
    assert.deepEqual(await linhaDaConfig(tx, c.grupo), { empresa_id: EMPRESA_DO_CNPJ_B, ambiente: 'Homologacao', cnpj_grupo_id: cnpjB })
    throw new Desfazer()
  }), Desfazer)
})

test('CNPJ de outro grupo da mesma Conta: "CNPJ não encontrado neste grupo.", sem gravar e sem consultar a NG', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const irmao = await semearGrupo(tx, c.socio.contaId, { prefixo: 'CNPJ-IRMAO', nome: 'Irmão', cnpj: cnpjDeTeste() })
    const cnpjDoIrmao = await cnpjIdDoGrupo(tx, irmao.grupoId)
    await tx.execute(sql`insert into notagateway_config (grupo_id, token, empresa_id, ambiente, cnpj_grupo_id)
      values (${irmao.grupoId}, 'cifrado-irmao', ${EMPRESA_DO_CNPJ_B}, 'Homologacao', ${cnpjDoIrmao})`)
    const antes = await linhaDaConfig(tx, irmao.grupoId)
    const ng = ngFalsa({ [EMPRESA]: '49366097000140' })
    const r = await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: EMPRESA, cnpjGrupoId: cnpjDoIrmao }, ng.deps, tx)
    assert.deepEqual(r, { ok: false, erro: FRASE_CNPJ_NAO_ENCONTRADO })
    assert.equal(await configDoGrupo(tx, c.grupo), null)
    assert.deepEqual(await linhaDaConfig(tx, irmao.grupoId), antes)
    assert.deepEqual(ng.chamadas, [])
    throw new Desfazer()
  }), Desfazer)
})

test('cnpjGrupoId que não é uuid: "CNPJ não encontrado neste grupo.", sem gravar e sem consultar a NG', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const ng = ngFalsa({ [EMPRESA]: '49366097000140' })
    const r = await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: EMPRESA, cnpjGrupoId: 'nao-e-uuid' }, ng.deps, tx)
    assert.deepEqual(r, { ok: false, erro: FRASE_CNPJ_NAO_ENCONTRADO })
    assert.equal(await configDoGrupo(tx, c.grupo), null)
    assert.deepEqual(ng.chamadas, [])
    throw new Desfazer()
  }), Desfazer)
})

test('grupo de 1 CNPJ desativado ainda grava a credencial com o CNPJ do grupo', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const unico = await cnpjIdDoGrupo(tx, c.grupo)
    await tx.execute(sql`update grupos set ativo = false where id = ${c.grupo}`)
    const ng = ngFalsa({ [EMPRESA]: '49366097000140' })
    assert.deepEqual(await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: EMPRESA }, ng.deps, tx), { ok: true })
    assert.equal((await linhaDaConfig(tx, c.grupo))?.cnpj_grupo_id, unico)
    throw new Desfazer()
  }), Desfazer)
})

test('pedido com token e contaId forjados, sem linha prévia: a linha nova nasce sem token, com a empresa, o ambiente e o CNPJ do grupo', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const unico = await cnpjIdDoGrupo(tx, c.grupo)
    const ng = ngFalsa({ [EMPRESA]: '49366097000140' })
    // O cast imita um pedido forjado pela DevTools: campos que o formulário nunca manda.
    const forjado = { ...payload(c.grupo), empresaId: EMPRESA, token: 'token-do-navegador', contaId: c.socio.contaId } as unknown as CredencialPayload
    assert.deepEqual(await salvarCredencial(c.geral, forjado, ng.deps, tx), { ok: true })
    assert.equal(await tokenDoGrupo(tx, c.grupo), null)
    assert.deepEqual(await linhaDaConfig(tx, c.grupo), { empresa_id: EMPRESA, ambiente: 'Producao', cnpj_grupo_id: unico })
    throw new Desfazer()
  }), Desfazer)
})

test('credencial com a empresa em avaliação na NG: a linha é gravada e o retorno traz o aviso da situação', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const ng = ngFalsa({ [EMPRESA]: { cnpj: '49366097000140', status: 'EmAvaliacao' } })
    assert.deepEqual(await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: EMPRESA }, ng.deps, tx), { ok: true, aviso: FRASE_EM_AVALIACAO })
    assert.equal(await empresaDoGrupo(tx, c.grupo), EMPRESA)
    throw new Desfazer()
  }), Desfazer)
})

test('credencial com dados obrigatórios faltando na NG: a linha é gravada e o retorno traz o aviso dos dados', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const ng = ngFalsa({ [EMPRESA]: { cnpj: '49366097000140', dadosObrigatoriosPreenchidos: false } })
    assert.deepEqual(await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: EMPRESA }, ng.deps, tx), { ok: true, aviso: FRASE_DADOS_FALTANDO })
    assert.equal(await empresaDoGrupo(tx, c.grupo), EMPRESA)
    throw new Desfazer()
  }), Desfazer)
})

test('credencial com empresa habilitada e dados completos na NG: salva sem nenhum aviso', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const ng = ngFalsa({ [EMPRESA]: { cnpj: '49366097000140', status: 'Habilitada', dadosObrigatoriosPreenchidos: true } })
    assert.deepEqual(await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: EMPRESA }, ng.deps, tx), { ok: true })
    assert.equal(await empresaDoGrupo(tx, c.grupo), EMPRESA)
    throw new Desfazer()
  }), Desfazer)
})

test('credencial com a NG sem status nem dadosObrigatoriosPreenchidos na resposta: salva sem aviso', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const ng = ngFalsa({ [EMPRESA]: { cnpj: '49366097000140', status: null, dadosObrigatoriosPreenchidos: null } })
    assert.deepEqual(await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: EMPRESA }, ng.deps, tx), { ok: true })
    assert.equal(await empresaDoGrupo(tx, c.grupo), EMPRESA)
    throw new Desfazer()
  }), Desfazer)
})

// Id da empresa sem diferenciar caixa (#940): o banco guarda minúsculas, e a trava de vínculo acha a linha em maiúsculas que já existe.
const GUID_EMPRESA_MAIUSCULAS = '6F1E2A3B-4C5D-4E6F-8A9B-0C1D2E3F4A5B'
const GUID_EMPRESA_MINUSCULAS = '6f1e2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b'

test('#940: id colado em maiúsculas e com espaços: grava em minúsculas e consulta a NG em minúsculas', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const ng = ngFalsa({ [GUID_EMPRESA_MINUSCULAS]: '49366097000140' })
    const r = await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: `  ${GUID_EMPRESA_MAIUSCULAS} ` }, ng.deps, tx)
    assert.deepEqual(r, { ok: true })
    assert.deepEqual(ng.chamadas, [GUID_EMPRESA_MINUSCULAS])
    assert.equal(await empresaDoGrupo(tx, c.grupo), GUID_EMPRESA_MINUSCULAS)
    throw new Desfazer()
  }), Desfazer)
})

test('#940: id em minúsculas já vinculado a outro CNPJ do grupo numa linha antiga em maiúsculas é recusado sem consultar a NG', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const cnpjA = await cnpjIdDoGrupo(tx, c.grupo)
    const cnpjB = await semearSegundoCnpj(tx, c.grupo)
    await tx.execute(sql`insert into notagateway_config (grupo_id, cnpj_grupo_id, empresa_id, ambiente)
      values (${c.grupo}, ${cnpjA}, ${GUID_EMPRESA_MAIUSCULAS}, 'Homologacao')`)
    const ng = ngFalsa({ [GUID_EMPRESA_MINUSCULAS]: await cnpjDoId(tx, cnpjB) })
    const r = await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: GUID_EMPRESA_MINUSCULAS, cnpjGrupoId: cnpjB }, ng.deps, tx)
    assert.deepEqual(r, { ok: false, erro: 'Essa empresa da Nota Gateway já está vinculada a outro CNPJ.' })
    assert.deepEqual(ng.chamadas, [])
    assert.equal(await empresaDoGrupo(tx, c.grupo), GUID_EMPRESA_MAIUSCULAS)
    throw new Desfazer()
  }), Desfazer)
})

test('#940: o mesmo CNPJ regrava o id com outra caixa e não se acha vinculado a si mesmo', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const cnpjA = await cnpjIdDoGrupo(tx, c.grupo)
    await tx.execute(sql`insert into notagateway_config (grupo_id, cnpj_grupo_id, empresa_id, ambiente)
      values (${c.grupo}, ${cnpjA}, ${GUID_EMPRESA_MAIUSCULAS}, 'Homologacao')`)
    const ng = ngFalsa({ [GUID_EMPRESA_MINUSCULAS]: await cnpjDoId(tx, cnpjA) })
    const r = await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: GUID_EMPRESA_MINUSCULAS, cnpjGrupoId: cnpjA }, ng.deps, tx)
    assert.deepEqual(r, { ok: true })
    assert.equal(await empresaDoGrupo(tx, c.grupo), GUID_EMPRESA_MINUSCULAS)
    throw new Desfazer()
  }), Desfazer)
})

// Id fora do formato GUID é comparado como digitado: só a caixa diferente não conta como vínculo.
const ID_NAO_GUID_MAIUSCULAS = 'ABC-EMPRESA-940'
const ID_NAO_GUID_MISTO = 'Abc-Empresa-940'

test('#940: id fora de GUID vinculado em outra caixa a outro CNPJ não barra o id em maiúsculas', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const cnpjA = await cnpjIdDoGrupo(tx, c.grupo)
    const cnpjB = await semearSegundoCnpj(tx, c.grupo)
    await tx.execute(sql`insert into notagateway_config (grupo_id, cnpj_grupo_id, empresa_id, ambiente)
      values (${c.grupo}, ${cnpjA}, ${ID_NAO_GUID_MISTO}, 'Homologacao')`)
    const ng = ngFalsa({ [ID_NAO_GUID_MAIUSCULAS]: await cnpjDoId(tx, cnpjB) })
    const r = await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: ID_NAO_GUID_MAIUSCULAS, cnpjGrupoId: cnpjB }, ng.deps, tx)
    assert.deepEqual(r, { ok: true })
    assert.deepEqual(ng.chamadas, [ID_NAO_GUID_MAIUSCULAS])
    throw new Desfazer()
  }), Desfazer)
})

test('#940: id fora de GUID igual a um já vinculado é recusado mesmo com outra linha de caixa diferente antes na tabela', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const cnpjA = await cnpjIdDoGrupo(tx, c.grupo)
    const cnpjB = await semearSegundoCnpj(tx, c.grupo)
    const cnpjC = await semearSegundoCnpj(tx, c.grupo)
    await tx.execute(sql`insert into notagateway_config (grupo_id, cnpj_grupo_id, empresa_id, ambiente)
      values (${c.grupo}, ${cnpjA}, ${ID_NAO_GUID_MAIUSCULAS}, 'Homologacao'),
             (${c.grupo}, ${cnpjB}, ${ID_NAO_GUID_MISTO}, 'Homologacao')`)
    const ng = ngFalsa({ [ID_NAO_GUID_MISTO]: await cnpjDoId(tx, cnpjC) })
    const r = await salvarCredencial(c.geral, { ...payload(c.grupo), empresaId: ID_NAO_GUID_MISTO, cnpjGrupoId: cnpjC }, ng.deps, tx)
    assert.deepEqual(r, { ok: false, erro: 'Essa empresa da Nota Gateway já está vinculada a outro CNPJ.' })
    assert.deepEqual(ng.chamadas, [])
    throw new Desfazer()
  }), Desfazer)
})
