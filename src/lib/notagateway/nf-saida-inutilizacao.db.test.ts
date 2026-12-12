// Teste de banco: roda contra o Postgres descartável do CI (job `banco` do ci.yml).
// Como montar local: ver o cabeçalho de src/lib/pedido-venda.db.test.ts.
import { after, before, mock, test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { inspect } from 'node:util'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, cnpjIdDoGrupo, semearContaBase, semearGrupo, semearSegundoCnpj, semearUsuario } from '@/test/semear-conta'
import { limiteDaRotina } from '@/lib/notagateway/inutilizacao'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url
// Chave descartável só para o cifrar() do teste da configuração.
process.env.CERT_MASTER_KEY ??= 'a'.repeat(64)
process.env.NOTAGATEWAY_TOKEN = 'token-de-teste-nao-real'

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
type Mod = typeof import('@/lib/notagateway/inutilizar')
type Deps = import('@/lib/notagateway/inutilizar').DependenciasInutilizacao
type DepsFaixa = import('@/lib/notagateway/inutilizar-faixa').DependenciasFaixa
let db: Db['db']
let m: Mod
let mf: typeof import('@/lib/notagateway/inutilizar-faixa')
let w: typeof import('@/lib/notagateway/aviso-webhook')

before(async () => {
  ;({ db } = await import('@/lib/db'))
  m = await import('@/lib/notagateway/inutilizar')
  mf = await import('@/lib/notagateway/inutilizar-faixa')
  w = await import('@/lib/notagateway/aviso-webhook')
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}

async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await fn(tx); throw new Desfazer() }), Desfazer)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (tx: Tx, q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: any[] }).rows

const JUSTIFICATIVA = 'Venda cancelada após a rejeição da nota'

/** Credencial da NG do grupo; o token só é decifrado onde o teste cifra um de verdade. */
const configurarNg = (tx: Tx, grupoId: string, ambiente: string, empresaId: string | null = 'empresa-de-teste') =>
  tx.execute(sql`insert into notagateway_config (grupo_id, token, empresa_id, ambiente) values (${grupoId}, 'token-de-teste', ${empresaId}, ${ambiente})`)

async function semearConta(tx: Tx, nome: string, cnpj: string, ambienteDaNg: string | null = 'Homologacao') {
  const base = await semearContaBase(tx, { prefixo: 'IN504', nome, cnpj })
  if (ambienteDaNg) await configurarNg(tx, base.grupoId, ambienteDaNg)
  const usuario = async (papel: string) =>
    ({ id: await semearUsuario(tx, base, { papel }), papel, lojaId: base.lojaId, gruposAcesso: null, contaId: base.contaId })
  return { grupoId: base.grupoId, socio: await usuario('admin_socio'), aux: await usuario('aux_adm') }
}

const inutilizacoes = (tx: Tx, notaId: string) => linhas(tx, sql`select * from notas_fiscais_saida_inutilizacoes where nota_id = ${notaId}`)

type Semente = { status?: string; numero?: string; serie?: string; motivo?: string | null; ambiente?: string }

/** Nota de venda cancelada com qualquer status: ocupa o número ou não (#597). */
async function semearNota(tx: Tx, grupoId: string, vendaNumero: number, { status = 'Autorizada', numero = '974', serie = '1', motivo = null, ambiente = 'Homologacao' }: Semente = {}) {
  const [nota] = await linhas(tx, sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, motivo_status, numero, serie, payload)
    values (null, ${vendaNumero}, ${grupoId}, ${`in597-${vendaNumero}`}, ${ambiente}, ${status}, ${motivo}, ${numero}, ${serie}, '{}'::jsonb) returning id`)
  return nota.id as string
}

const logDe = (tx: Tx, inutilizacaoId: string) => linhas(tx, sql`select usuario_id, detalhe from log_acoes where detalhe->>'inutilizacaoId' = ${inutilizacaoId} order by criado_em`)

const semearNotaNegada = (tx: Tx, grupoId: string, vendaNumero: number, numero = '974') =>
  semearNota(tx, grupoId, vendaNumero, { status: 'Negada', motivo: '225 - Falha no schema', numero })

const notasDaDecisao = (tx: Tx, ids: string[]) => linhas(tx, sql`select id, numero, serie, status, motivo_status as "motivoStatus", venda_id as "vendaId", cnpj_grupo_id as "cnpjGrupoId"
  from notas_fiscais_saida where id = any(${sql.param(ids)}::uuid[])`)

/** Venda de verdade (moto, pedido e venda), no molde de nf-saida-correcao.db.test.ts: as NFs dela entram com venda_id. */
async function semearVenda(tx: Tx, operador: { id: string; lojaId: string }) {
  const chassi = randomUUID().replace(/-/g, '').slice(0, 17).toUpperCase()
  const [modelo] = await linhas(tx, sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max)
    values ('M', ${`IN504 ${chassi}`}, 'autopropelido', '1000', 'hub', '32') returning id`)
  const [moto] = await linhas(tx, sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade)
    values (${chassi}, ${modelo.id}, ${operador.lojaId}, 'CINZA', '1', 'vendida', 'vendida') returning id`)
  await linhas(tx, sql`insert into motos_fiscal (moto_id, emitente_cnpj, ncm, cest, x_prod) values (${moto.id}, 'X', '87116000', null, 'MOTO LITERAL')`)
  const [pedido] = await linhas(tx, sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${moto.id}, ${operador.lojaId}, ${operador.id}) returning id`)
  const [venda] = await linhas(tx, sql`insert into vendas (pedido_venda_id, moto_id, loja_id, vendedor_id, efetivado_por, cliente_nome, cliente_cpf, cliente_celular, cliente_cidade, valor, forma_pagamento)
    values (${pedido.id}, ${moto.id}, ${operador.lojaId}, ${operador.id}, ${operador.id}, 'Cliente', '529.982.247-25', '35999990000', 'Cidade Velha', 1000, 'pix') returning id, numero`)
  return { id: venda.id as string, numero: venda.numero as number }
}

/** NF da venda. Sem `cnpjGrupoId`, o trigger põe o CNPJ só se o grupo tem 1 CNPJ; com 2, passe o CNPJ. */
async function semearNotaDaVenda(tx: Tx, venda: { id: string; numero: number }, grupoId: string,
  { status, numero, motivo = null, cnpjGrupoId = null }: { status: string; numero: string; motivo?: string | null; cnpjGrupoId?: string | null }) {
  const [nota] = await linhas(tx, sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, cnpj_grupo_id, id_externo, ambiente, status, motivo_status, numero, serie, payload)
    values (${venda.id}, ${venda.numero}, ${grupoId}, ${cnpjGrupoId}, ${`in504-${randomUUID()}`}, 'Homologacao', ${status}, ${motivo}, ${numero}, '1', '{}'::jsonb) returning id`)
  return nota.id as string
}

const FRASE_VENDA_ATIVA = 'A venda desta nota continua ativa: corrija e reenvie a nota em vez de inutilizar o número.'

test('a Conta B não pede inutilização da nota da Conta A, e recebe a mesma frase do id inexistente (#504)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000050401')
    const b = await semearConta(tx, 'B', '00000000050402')
    const notaA = await semearNotaNegada(tx, a.grupoId, 950401)

    const deB = await m.prepararInutilizacao(tx, b.socio, notaA, JUSTIFICATIVA)
    const inexistente = await m.prepararInutilizacao(tx, b.socio, '00000000-0000-0000-0000-000000000000', JUSTIFICATIVA)
    assert.deepEqual(deB, { ok: false, erro: 'NF não encontrada' })
    assert.deepEqual(inexistente, deB)
    assert.equal((await inutilizacoes(tx, notaA)).length, 0)
  })
})

test('a Conta B não vê nem sobrescreve a inutilização da Conta A', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000050401')
    const b = await semearConta(tx, 'B', '00000000050402')
    const notaA = await semearNotaNegada(tx, a.grupoId, 950402)
    const r = await m.prepararInutilizacao(tx, a.socio, notaA, JUSTIFICATIVA)
    assert.ok(r.ok)
    const id = r.pedido.inutilizacaoId

    assert.equal(await m.inutilizacaoDoUsuario(tx, b.socio, id), null)
    assert.equal((await m.inutilizacaoDoUsuario(tx, a.socio, id))?.id, id)
    // Gravação com o grupo da B no where não acha a linha da A.
    await m.gravarResultadoDaInutilizacao(tx, { id, grupoId: b.grupoId }, { status: 'InutilizacaoAutorizada', motivoStatus: null, protocolo: 'P-B' })
    const [linha] = await inutilizacoes(tx, notaA)
    assert.equal(linha.situacao, 'pendente')
    assert.equal(linha.protocolo, null)
  })
})

test('o sócio da Conta pede: grava a faixa da própria nota, no grupo da nota, com a justificativa sem acento', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000050401')
    const notaA = await semearNotaNegada(tx, a.grupoId, 950403)
    const r = await m.prepararInutilizacao(tx, a.socio, notaA, JUSTIFICATIVA)
    assert.ok(r.ok)
    const [linha] = await inutilizacoes(tx, notaA)
    assert.equal(linha.grupo_id, a.grupoId)
    assert.deepEqual([linha.serie, linha.numero_inicial, linha.numero_final], ['1', 974, 974])
    assert.equal(linha.justificativa, 'Venda cancelada apos a rejeicao da nota')
    assert.equal(linha.situacao, 'pendente')
  })
})

test('o aux_adm não inutiliza, nem na própria Conta', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000050401')
    const notaA = await semearNotaNegada(tx, a.grupoId, 950404)
    assert.deepEqual(await m.prepararInutilizacao(tx, a.aux, notaA, JUSTIFICATIVA), { ok: false, erro: 'NF não encontrada' })
  })
})

test('o mesmo número não se pede duas vezes; negada libera um novo pedido', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000050401')
    const notaA = await semearNotaNegada(tx, a.grupoId, 950405)
    const primeiro = await m.prepararInutilizacao(tx, a.socio, notaA, JUSTIFICATIVA)
    assert.ok(primeiro.ok)
    assert.equal((await m.prepararInutilizacao(tx, a.socio, notaA, JUSTIFICATIVA)).ok, false)

    await m.gravarResultadoDaInutilizacao(tx, { id: primeiro.pedido.inutilizacaoId, grupoId: a.grupoId },
      { status: 'InutilizacaoNegada', motivoStatus: 'Faixa já utilizada', protocolo: null })
    const segundo = await m.prepararInutilizacao(tx, a.socio, notaA, JUSTIFICATIVA)
    assert.ok(segundo.ok)
    assert.notEqual(segundo.pedido.idExterno, primeiro.pedido.idExterno)
    assert.equal((await inutilizacoes(tx, notaA)).length, 2)
  })
})

test('pedido que não chegou à NG (marcado não enviado) libera o número para outro pedido', async () => {
  const { STATUS_NAO_ENVIADA, STATUS_SEM_CONFIGURACAO } = await import('@/lib/notagateway/inutilizacao')
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000050401')
    const notaA = await semearNotaNegada(tx, a.grupoId, 950406)
    for (const status of [STATUS_SEM_CONFIGURACAO, STATUS_NAO_ENVIADA]) {
      const r = await m.prepararInutilizacao(tx, a.socio, notaA, JUSTIFICATIVA)
      assert.ok(r.ok, status)
      await m.gravarResultadoDaInutilizacao(tx, { id: r.pedido.inutilizacaoId, grupoId: a.grupoId }, { status, motivoStatus: 'x', protocolo: null })
    }
    assert.equal((await m.prepararInutilizacao(tx, a.socio, notaA, JUSTIFICATIVA)).ok, true)
    const status = (await inutilizacoes(tx, notaA)).map(l => `${l.status}:${l.situacao}`).sort()
    assert.deepEqual(status, ['Enviando:pendente', 'NaoEnviada:negada', 'SemConfiguracao:negada'])
  })
})

test('número em nota que o ocupa no mesmo grupo e série recusa antes do envio; em outra Conta ou em grupo irmão, não (C4)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000050401')
    const b = await semearConta(tx, 'B', '00000000050402')
    const notaA = await semearNotaNegada(tx, a.grupoId, 950410, '0976')
    const notaB = await semearNotaNegada(tx, b.grupoId, 950411, '976')
    await semearNota(tx, a.grupoId, 950412, { status: 'Autorizada', numero: '976' })

    assert.deepEqual(await m.prepararInutilizacao(tx, a.socio, notaA, JUSTIFICATIVA),
      { ok: false, erro: 'O número 976 está em outra nota deste CNPJ (autorizada, cancelada, denegada ou em andamento). Não há o que inutilizar.' })
    assert.equal((await inutilizacoes(tx, notaA)).length, 0, 'nada gravado')
    assert.ok((await m.prepararInutilizacao(tx, b.socio, notaB, JUSTIFICATIVA)).ok, 'a autorizada da A não trava o número da B')

    // Em andamento também ocupa o número.
    const notaA2 = await semearNotaNegada(tx, a.grupoId, 950413, '977')
    await semearNota(tx, a.grupoId, 950414, { status: 'Processando', numero: '977' })
    assert.equal((await m.prepararInutilizacao(tx, a.socio, notaA2, JUSTIFICATIVA)).ok, false, 'Processando ocupa')

    // Grupo irmão da mesma Conta: o recorte é por grupo, não por Conta.
    const [irmao] = await linhas(tx, sql`insert into grupos (nome, cnpj, conta_id) values ('IN504 A2', '00000000050403', ${a.socio.contaId}) returning id`)
    await configurarNg(tx, irmao.id, 'Homologacao')
    const notaIrmao = await semearNotaNegada(tx, irmao.id, 950415, '976')
    assert.ok((await m.prepararInutilizacao(tx, { ...a.socio, gruposAcesso: [irmao.id] }, notaIrmao, JUSTIFICATIVA)).ok, 'a autorizada do grupo A não trava o grupo irmão')
  })
})

test('NF de um CNPJ com a configuração só do outro: recusa com a frase de configuração, sem linha e sem envio (S38)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000050490')
    const nota = await semearNotaNegada(tx, a.grupoId, 950490, '974')
    const cnpjB = await semearSegundoCnpj(tx, a.grupoId)
    await tx.execute(sql`update notas_fiscais_saida set cnpj_grupo_id = ${cnpjB} where id = ${nota}`)
    let envios = 0
    const deps: Deps = {
      exec: tx, config: async () => ({ cfg: { token: 't', empresaId: 'e', ambiente: 'Homologacao' as const } }),
      enviar: async () => { envios++ }, vercelEnv: undefined,
    }
    assert.deepEqual(await m.inutilizarNumeroDaNota(a.socio, nota, JUSTIFICATIVA, deps), { ok: false, erro: 'Nota Gateway não configurada para esta empresa.' })
    assert.equal(envios, 0)
    assert.equal((await inutilizacoes(tx, nota)).length, 0)
  })
})

test('número ocupado só por nota de outro CNPJ da Conta não recusa o pedido (S38)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000050491')
    await semearNota(tx, a.grupoId, 950491, { status: 'Autorizada', numero: '16' })
    const negadaB = await semearNotaNegada(tx, a.grupoId, 950492, '16')
    const cnpjB = await semearSegundoCnpj(tx, a.grupoId)
    await tx.execute(sql`update notas_fiscais_saida set cnpj_grupo_id = ${cnpjB} where id = ${negadaB}`)
    await tx.execute(sql`update notagateway_config set cnpj_grupo_id = ${cnpjB} where grupo_id = ${a.grupoId}`)
    assert.ok((await m.prepararInutilizacao(tx, a.socio, negadaB, JUSTIFICATIVA)).ok)
  })
})

test('NF sem CNPJ gravado num grupo de 2 CNPJs: recusa com a frase de nota sem CNPJ, sem linha de pedido (S38c)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000050493')
    const nota = await semearNotaNegada(tx, a.grupoId, 950493, '974')
    await semearSegundoCnpj(tx, a.grupoId)
    await tx.execute(sql`update notas_fiscais_saida set cnpj_grupo_id = null where id = ${nota}`)
    assert.deepEqual(await m.prepararInutilizacao(tx, a.socio, nota, JUSTIFICATIVA),
      { ok: false, erro: 'Esta nota está sem o CNPJ gravado. Avise a equipe do MOVA.' })
    assert.equal((await inutilizacoes(tx, nota)).length, 0)
  })
})

test('NF recusada no CNPJ A e autorizada da mesma venda no CNPJ B: o pedido da recusada é gravado (#628)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', cnpjDeTeste())
    const venda = await semearVenda(tx, a.aux)
    const recusada = await semearNotaDaVenda(tx, venda, a.grupoId, { status: 'Negada', numero: '16', motivo: '225 - Falha no schema' })
    const cnpjB = await semearSegundoCnpj(tx, a.grupoId)
    await semearNotaDaVenda(tx, venda, a.grupoId, { status: 'Autorizada', numero: '5', cnpjGrupoId: cnpjB })
    assert.ok((await m.prepararInutilizacao(tx, a.socio, recusada, JUSTIFICATIVA)).ok)
    assert.equal((await inutilizacoes(tx, recusada)).length, 1)
  })
})

test('NF recusada nº 16 no CNPJ A e autorizada nº 16 da mesma venda no CNPJ B: o pedido da recusada é gravado, porque o número vale por CNPJ', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', cnpjDeTeste())
    const venda = await semearVenda(tx, a.aux)
    const recusada = await semearNotaDaVenda(tx, venda, a.grupoId, { status: 'Negada', numero: '16', motivo: '225 - Falha no schema' })
    const cnpjB = await semearSegundoCnpj(tx, a.grupoId)
    await semearNotaDaVenda(tx, venda, a.grupoId, { status: 'Autorizada', numero: '16', cnpjGrupoId: cnpjB })
    assert.ok((await m.prepararInutilizacao(tx, a.socio, recusada, JUSTIFICATIVA)).ok)
    assert.equal((await inutilizacoes(tx, recusada)).length, 1)
  })
})

test('emissor trocado: NF recusada no grupo X e autorizada da mesma venda no grupo Y da mesma Conta: o pedido da recusada é gravado', async () => {
  await emTransacaoDesfeita(async tx => {
    const x = await semearConta(tx, 'X', cnpjDeTeste())
    const y = await semearGrupo(tx, x.socio.contaId, { prefixo: 'IN504', nome: 'Y', cnpj: cnpjDeTeste() })
    const venda = await semearVenda(tx, x.aux)
    const recusada = await semearNotaDaVenda(tx, venda, x.grupoId, { status: 'Negada', numero: '16', motivo: '225 - Falha no schema' })
    await semearNotaDaVenda(tx, venda, y.grupoId, { status: 'Autorizada', numero: '5' })
    assert.ok((await m.prepararInutilizacao(tx, x.socio, recusada, JUSTIFICATIVA)).ok)
    assert.equal((await inutilizacoes(tx, recusada)).length, 1)
  })
})

test('NF recusada e outra NF viva da venda com o mesmo número no mesmo CNPJ (o reenvio): a recusa manda corrigir e reenviar a nota', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', cnpjDeTeste())
    const venda = await semearVenda(tx, a.aux)
    const recusada = await semearNotaDaVenda(tx, venda, a.grupoId, { status: 'Negada', numero: '16', motivo: '225 - Falha no schema' })
    await semearNotaDaVenda(tx, venda, a.grupoId, { status: 'Autorizada', numero: '16' })
    assert.deepEqual(await m.prepararInutilizacao(tx, a.socio, recusada, JUSTIFICATIVA), { ok: false, erro: FRASE_VENDA_ATIVA })
    assert.equal((await inutilizacoes(tx, recusada)).length, 0)
  })
})

test('a única outra NF viva da venda é de grupo de outra Conta: não conta, e a recusa manda corrigir e reenviar a nota', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', cnpjDeTeste())
    const b = await semearConta(tx, 'B', cnpjDeTeste())
    const venda = await semearVenda(tx, a.aux)
    const recusada = await semearNotaDaVenda(tx, venda, a.grupoId, { status: 'Negada', numero: '16', motivo: '225 - Falha no schema' })
    await semearNotaDaVenda(tx, venda, b.grupoId, { status: 'Autorizada', numero: '5' })
    assert.deepEqual(await m.prepararInutilizacao(tx, a.socio, recusada, JUSTIFICATIVA), { ok: false, erro: FRASE_VENDA_ATIVA })
    assert.equal((await inutilizacoes(tx, recusada)).length, 0)
  })
})

test('NF autorizada sem CNPJ gravado: o preparo recusa com a frase de só nota rejeitada, a mesma da lista, sem linha de pedido', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', cnpjDeTeste())
    const nota = await semearNota(tx, a.grupoId, 950701, { status: 'Autorizada', numero: '16' })
    await semearSegundoCnpj(tx, a.grupoId)
    await tx.execute(sql`update notas_fiscais_saida set cnpj_grupo_id = null where id = ${nota}`)
    assert.deepEqual(await m.prepararInutilizacao(tx, a.socio, nota, JUSTIFICATIVA), { ok: false, erro: 'Só se inutiliza o número de nota rejeitada pela SEFAZ.' })
    assert.equal((await inutilizacoes(tx, nota)).length, 0)
  })
})

test('série "001" e "1" são a mesma série: recusa o número ocupado e grava o pedido com a série sem zeros (C4)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000050401')
    const ocupada = await semearNotaNegada(tx, a.grupoId, 950420, '976')
    await semearNota(tx, a.grupoId, 950421, { status: 'Autorizada', numero: '0976', serie: '001' })
    assert.equal((await m.prepararInutilizacao(tx, a.socio, ocupada, JUSTIFICATIVA)).ok, false)

    const livre = await semearNota(tx, a.grupoId, 950422, { status: 'Negada', motivo: '225 - Falha no schema', numero: '0978', serie: '001' })
    const r = await m.prepararInutilizacao(tx, a.socio, livre, JUSTIFICATIVA)
    assert.ok(r.ok)
    const [linha] = await inutilizacoes(tx, livre)
    assert.deepEqual([linha.serie, linha.numero_inicial], ['1', 978])
  })
})

test('duas recusadas com o mesmo número: o pedido numa esconde o botão da outra, e o preparo da outra recusa (C5)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000050401')
    const b = await semearConta(tx, 'B', '00000000050402')
    const n1 = await semearNotaNegada(tx, a.grupoId, 950430, '978')
    const n2 = await semearNotaNegada(tx, a.grupoId, 950431, '978')
    assert.ok((await m.prepararInutilizacao(tx, a.socio, n1, JUSTIFICATIVA)).ok)
    assert.deepEqual(await m.prepararInutilizacao(tx, a.socio, n2, JUSTIFICATIVA), { ok: false, erro: 'Este número já tem um pedido de inutilização.' })

    const { decidirInutilizacao } = await import('@/lib/notagateway/inutilizacao')
    const notas = await notasDaDecisao(tx, [n1, n2])
    const daA = await m.contextoDeInutilizacao(tx, { cnpjGrupoId: await cnpjIdDoGrupo(tx, a.grupoId), ambiente: 'Homologacao' }, notas)
    assert.deepEqual(notas.map(n => decidirInutilizacao(daA.get(n.id)!).tipo), ['pendente', 'pendente'])

    // O mesmo loader com o grupo da B não enxerga o pedido nem as notas da A.
    const daB = await m.contextoDeInutilizacao(tx, { cnpjGrupoId: await cnpjIdDoGrupo(tx, b.grupoId), ambiente: 'Homologacao' }, notas)
    assert.deepEqual([daB.get(n1)!.pedidos, daB.get(n1)!.outrasNotas], [[], []])
  })
})

test('envio: todo pedido vai ao log com o resultado; 4xx nega, 5xx ou rede deixa pendente com aviso, e o console só vê o status (C6, C7)', async () => {
  await emTransacaoDesfeita(async tx => {
    const { InutilizacaoRecusada, NotaGatewayIndisponivel } = await import('@/lib/notagateway/client')
    const a = await semearConta(tx, 'A', '00000000050401')
    const cfg = { token: 'token-de-teste', empresaId: 'empresa-de-teste', ambiente: 'Homologacao' as const }
    const deps = (enviar: Deps['enviar']): Deps => ({ exec: tx, config: async () => ({ cfg }), enviar, vercelEnv: undefined })
    const erroDoConsole = mock.method(console, 'error', () => {})
    try {
      const recusada = await semearNotaNegada(tx, a.grupoId, 950440, '980')
      const r1 = await m.inutilizarNumeroDaNota(a.socio, recusada, JUSTIFICATIVA, deps(async () => { throw new InutilizacaoRecusada('serie invalida') }))
      assert.deepEqual(r1, { ok: false, erro: 'A Nota Gateway recusou o pedido: serie invalida' })
      const [l1] = await inutilizacoes(tx, recusada)
      assert.equal(l1.situacao, 'negada')
      const [log1] = await logDe(tx, l1.id)
      assert.equal(log1.usuario_id, a.socio.id)
      assert.deepEqual(
        [log1.detalhe.resultado, log1.detalhe.notaId, log1.detalhe.numero, log1.detalhe.serie, log1.detalhe.ambiente, log1.detalhe.numeroVenda],
        ['recusado', recusada, 980, '1', 'Homologacao', 950440],
      )
      assert.match(log1.detalhe.motivo, /serie invalida/)

      const semResposta = await semearNotaNegada(tx, a.grupoId, 950441, '981')
      const r2 = await m.inutilizarNumeroDaNota(a.socio, semResposta, JUSTIFICATIVA, deps(async () => { throw new NotaGatewayIndisponivel(503) }))
      assert.ok(r2.ok)
      assert.equal(r2.aviso, m.AVISO_SEM_RESPOSTA)
      const [l2] = await inutilizacoes(tx, semResposta)
      assert.equal(l2.situacao, 'pendente')
      assert.deepEqual((await logDe(tx, l2.id)).map(l => l.detalhe.resultado), ['sem_resposta'])

      const rede = await semearNotaNegada(tx, a.grupoId, 950442, '982')
      const r3 = await m.inutilizarNumeroDaNota(a.socio, rede, JUSTIFICATIVA, deps(async () => { throw new Error('fetch failed: corpo-cru-da-ng') }))
      assert.ok(r3.ok && r3.aviso === m.AVISO_SEM_RESPOSTA)
      assert.equal((await inutilizacoes(tx, rede))[0].situacao, 'pendente')

      // O console vê só o status HTTP ou o nome do erro: nunca a mensagem crua, o token ou o empresaId (C7).
      const textos = erroDoConsole.mock.calls.map(c => c.arguments.join(' '))
      assert.equal(textos.length, 2)
      assert.match(textos[0], /HTTP 503/)
      assert.match(textos[1], /\(Error\)/)
      for (const proibido of ['corpo-cru-da-ng', 'token-de-teste', 'empresa-de-teste', 'serie invalida']) {
        assert.ok(textos.every(t => !t.includes(proibido)), proibido)
      }

      const enviada = await semearNotaNegada(tx, a.grupoId, 950443, '983')
      const r4 = await m.inutilizarNumeroDaNota(a.socio, enviada, JUSTIFICATIVA, deps(async () => {}))
      assert.deepEqual(r4, { ok: true, inutilizacaoId: (await inutilizacoes(tx, enviada))[0].id, aviso: null })
      assert.deepEqual((await logDe(tx, r4.ok ? r4.inutilizacaoId : '')).map(l => l.detalhe.resultado), ['enviado'])
    } finally {
      erroDoConsole.mock.restore()
    }
  })
})

test('produção fora do deploy de produção, ou grupo sem configuração: recusa antes do envio, número livre, log recusado (C6)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000050401', 'Producao')
    const nuncaEnvia: Deps['enviar'] = async () => { throw new Error('o teste não devia chegar ao envio') }
    const producao = await semearNota(tx, a.grupoId, 950450, { status: 'Negada', motivo: '225 - Falha no schema', numero: '984', ambiente: 'Producao' })
    const cfgProducao = { cfg: { token: 't', empresaId: 'e', ambiente: 'Producao' as const } }
    const r1 = await m.inutilizarNumeroDaNota(a.socio, producao, JUSTIFICATIVA, { exec: tx, config: async () => cfgProducao, enviar: nuncaEnvia, vercelEnv: 'preview' })
    assert.equal(r1.ok, false)
    assert.match((r1 as { erro: string }).erro, /só roda em homologação/)
    const [l1] = await inutilizacoes(tx, producao)
    assert.equal(l1.situacao, 'negada')
    assert.deepEqual((await logDe(tx, l1.id)).map(l => l.detalhe.resultado), ['recusado'])
    assert.ok((await m.prepararInutilizacao(tx, a.socio, producao, JUSTIFICATIVA)).ok, 'o número ficou livre para outro pedido')

    // Grupo sem credencial da NG: a decisão recusa antes de gravar, sem chegar à configuração.
    const c = await semearConta(tx, 'C', '00000000050404', null)
    const semConfig = await semearNotaNegada(tx, c.grupoId, 950451, '985')
    const r2 = await m.inutilizarNumeroDaNota(c.socio, semConfig, JUSTIFICATIVA, { exec: tx, config: async () => { throw new Error('não devia ler a configuração') }, enviar: nuncaEnvia, vercelEnv: undefined })
    assert.deepEqual(r2, { ok: false, erro: 'Nota Gateway não configurada para esta empresa.' })
    assert.equal((await inutilizacoes(tx, semConfig)).length, 0, 'nada gravado')
  })
})

test('Notas emitidas: a situação da inutilização na lista segue a decisão do pedido, e a Conta B não vê a da A (C1, C5, C9)', async () => {
  await emTransacaoDesfeita(async tx => {
    const { anexarSituacaoDeInutilizacao, listarNotasEmitidas } = await import('@/lib/queries/notas-emitidas')
    const { hojeBrt } = await import('@/lib/data-venda')
    const a = await semearConta(tx, 'A', '00000000050401')
    const b = await semearConta(tx, 'B', '00000000050402')
    const notaA = await semearNotaNegada(tx, a.grupoId, 950460, '990')
    await semearNota(tx, a.grupoId, 950461, { status: 'Autorizada', numero: '991' })
    const situacoes = async (grupoId: string, contaId: string) => {
      const notas = await listarNotasEmitidas({ grupoId, contaId, ambiente: 'Homologacao', de: '2000-01-01', ate: hojeBrt() }, tx)
      return anexarSituacaoDeInutilizacao(notas, { grupoId, contaId, ambiente: 'Homologacao', de: '2000-01-01', ate: hojeBrt() }, tx)
    }
    const listaDaA = () => situacoes(a.grupoId, a.socio.contaId)
    const daA = async () => (await listaDaA()).find(n => n.id === notaA)!

    assert.deepEqual((await daA()).inutilizacao, { tipo: 'pode', serie: '1', numero: 990, ultimaNegada: null })
    assert.equal((await daA()).ambiente, 'Homologacao', 'o ambiente da nota vai para a tela (C2)')
    assert.equal((await listaDaA()).find(n => n.numero === '991')!.inutilizacao.tipo, 'nenhuma', 'autorizada não mostra nada')

    const r = await m.prepararInutilizacao(tx, a.socio, notaA, JUSTIFICATIVA)
    assert.ok(r.ok)
    assert.equal((await daA()).inutilizacao.tipo, 'pendente')

    await m.gravarResultadoDaInutilizacao(tx, { id: r.pedido.inutilizacaoId, grupoId: a.grupoId }, { status: 'InutilizacaoNegada', motivoStatus: 'Faixa ja utilizada', protocolo: null })
    assert.deepEqual((await daA()).inutilizacao, { tipo: 'pode', serie: '1', numero: 990, ultimaNegada: 'Faixa ja utilizada' })

    // A Conta B pedindo o grupo da A: a lista vem vazia e não há o que anexar.
    assert.deepEqual(await situacoes(a.grupoId, b.socio.contaId), [])
  })
})

test('configuração que falha ao ser lida (banco ou chave): recusa, número livre, log recusado, nada pendente (C6)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000050401')
    const nota = await semearNotaNegada(tx, a.grupoId, 950452, '986')
    const erroDoConsole = mock.method(console, 'error', () => {})
    try {
      const r = await m.inutilizarNumeroDaNota(a.socio, nota, JUSTIFICATIVA, {
        exec: tx, config: async () => { throw new Error('chave de cifra ausente') }, enviar: async () => { throw new Error('não devia enviar') }, vercelEnv: undefined,
      })
      assert.deepEqual(r, { ok: false, erro: 'Não deu para ler a configuração da Nota Gateway desta empresa. Tente de novo.' })
      const [linha] = await inutilizacoes(tx, nota)
      assert.equal(linha.situacao, 'negada')
      assert.deepEqual((await logDe(tx, linha.id)).map(l => l.detalhe.resultado), ['recusado'])
      assert.ok((await m.prepararInutilizacao(tx, a.socio, nota, JUSTIFICATIVA)).ok, 'o número ficou livre')
      assert.match(erroDoConsole.mock.calls.map(c => c.arguments.join(' ')).join('\n'), /configuração/)
    } finally {
      erroDoConsole.mock.restore()
    }
  })
})

test('configDoAmbiente lê a credencial do grupo: sem configuração, ambiente diferente e ambiente igual (C6)', async () => {
  await emTransacaoDesfeita(async tx => {
    const { cifrar } = await import('@/lib/cripto')
    const a = await semearConta(tx, 'A', '00000000050401')
    const c = await semearConta(tx, 'C', '00000000050404', null)
    const cnpjC = await cnpjIdDoGrupo(tx, c.grupoId)
    const cnpjA = await cnpjIdDoGrupo(tx, a.grupoId)
    assert.deepEqual(await m.configDoAmbiente(cnpjC, 'Homologacao', tx), { erro: 'Nota Gateway não configurada para esta empresa.' })

    await tx.execute(sql`update notagateway_config set token = ${cifrar('tok-cifrado')}, empresa_id = 'emp-1', ambiente = 'Producao' where grupo_id = ${a.grupoId}`)
    assert.deepEqual(await m.configDoAmbiente(cnpjA, 'Homologacao', tx), { erro: 'Esta nota é de homologação e o grupo está em produção. Volte o ambiente em Admin, Notas fiscais, para inutilizar o número' })
    assert.deepEqual(await m.configDoAmbiente(cnpjA, 'Producao', tx), { cfg: { token: 'token-de-teste-nao-real', empresaId: 'emp-1', ambiente: 'Producao' } })
  })
})

test('sem NOTAGATEWAY_TOKEN, a leitura da configuração devolve a frase do servidor, não a de falha ao ler (C6)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000050409')
    const antes = process.env.NOTAGATEWAY_TOKEN
    delete process.env.NOTAGATEWAY_TOKEN
    try {
      assert.deepEqual(await m.lerConfigDoAmbiente({ config: m.configDoAmbiente, exec: tx }, await cnpjIdDoGrupo(tx, a.grupoId), 'Homologacao'), { erro: 'Não deu para falar com a Nota Gateway agora: a configuração do servidor está incompleta. Avise a equipe do MOVA.' })
    } finally {
      process.env.NOTAGATEWAY_TOKEN = antes
    }
  })
})

test('grupo em outro ambiente da NG: a lista não mostra o botão e o pedido recusa, pela mesma regra (C1)', async () => {
  await emTransacaoDesfeita(async tx => {
    const { anexarSituacaoDeInutilizacao, listarNotasEmitidas } = await import('@/lib/queries/notas-emitidas')
    const { hojeBrt } = await import('@/lib/data-venda')
    const a = await semearConta(tx, 'A', '00000000050401', 'Producao')
    const homolog = await semearNotaNegada(tx, a.grupoId, 950470, '992')
    const orientacao = 'Esta nota é de homologação e o grupo está em produção. Volte o ambiente em Admin, Notas fiscais, para inutilizar o número'
    assert.deepEqual(await m.prepararInutilizacao(tx, a.socio, homolog, JUSTIFICATIVA), { ok: false, erro: orientacao })
    assert.equal((await inutilizacoes(tx, homolog)).length, 0)
    const lista = await listarNotasEmitidas({ grupoId: a.grupoId, contaId: a.socio.contaId, ambiente: 'Homologacao', de: '2000-01-01', ate: hojeBrt() }, tx)
    const [situacao] = await anexarSituacaoDeInutilizacao(lista, { grupoId: a.grupoId, contaId: a.socio.contaId, ambiente: 'Homologacao', de: '2000-01-01', ate: hojeBrt() }, tx)
    assert.deepEqual(situacao.inutilizacao, { tipo: 'ambiente_divergente', erro: orientacao })
    // A recusada de produção do mesmo grupo segue elegível.
    const producao = await semearNota(tx, a.grupoId, 950471, { status: 'Negada', motivo: '225 - Falha no schema', numero: '993', ambiente: 'Producao' })
    assert.ok((await m.prepararInutilizacao(tx, a.socio, producao, JUSTIFICATIVA)).ok)
  })
})

test('a situação na lista fica presa ao filtro da lista: nota de outro grupo ou ambiente não vai ao loader (C9)', async () => {
  await emTransacaoDesfeita(async tx => {
    const { anexarSituacaoDeInutilizacao, listarNotasEmitidas } = await import('@/lib/queries/notas-emitidas')
    const { hojeBrt } = await import('@/lib/data-venda')
    const a = await semearConta(tx, 'A', '00000000050401')
    const b = await semearConta(tx, 'B', '00000000050402')
    const notaA = await semearNotaNegada(tx, a.grupoId, 950490, '996')
    assert.ok((await m.prepararInutilizacao(tx, a.socio, notaA, JUSTIFICATIVA)).ok)
    const filtroA = { grupoId: a.grupoId, contaId: a.socio.contaId, ambiente: 'Homologacao' as const, de: '2000-01-01', ate: hojeBrt() }
    const listaA = await listarNotasEmitidas(filtroA, tx)
    assert.equal(listaA.length, 1)

    const foraDoEscopo = { tipo: 'nenhuma', erro: 'Nota de outro grupo ou ambiente.' }
    // Chamador errado: as notas da A com o filtro da B. Nada da A é lido nem mostrado.
    assert.deepEqual((await anexarSituacaoDeInutilizacao(listaA, { ...filtroA, grupoId: b.grupoId, contaId: b.socio.contaId }, tx)).map(n => n.inutilizacao), [foraDoEscopo])
    // Mesmo grupo, filtro em outro ambiente: idem.
    assert.deepEqual((await anexarSituacaoDeInutilizacao(listaA, { ...filtroA, ambiente: 'Producao' }, tx)).map(n => n.inutilizacao), [foraDoEscopo])
    // Com o próprio filtro: a situação de verdade.
    assert.equal((await anexarSituacaoDeInutilizacao(listaA, filtroA, tx))[0].inutilizacao.tipo, 'pendente')
  })
})

test('lista: NF recusada sem CNPJ gravado não ganha botão e mostra a frase de nota sem CNPJ (S38d)', async () => {
  await emTransacaoDesfeita(async tx => {
    const { anexarSituacaoDeInutilizacao, listarNotasEmitidas } = await import('@/lib/queries/notas-emitidas')
    const { hojeBrt } = await import('@/lib/data-venda')
    const a = await semearConta(tx, 'A', '00000000050496')
    const nota = await semearNotaNegada(tx, a.grupoId, 950496, '974')
    await semearSegundoCnpj(tx, a.grupoId)
    await tx.execute(sql`update notas_fiscais_saida set cnpj_grupo_id = null where id = ${nota}`)
    const filtro = { grupoId: a.grupoId, contaId: a.socio.contaId, ambiente: 'Homologacao' as const, de: '2000-01-01', ate: hojeBrt() }
    const [situacao] = await anexarSituacaoDeInutilizacao(await listarNotasEmitidas(filtro, tx), filtro, tx)
    assert.deepEqual(situacao.inutilizacao, { tipo: 'sem_cnpj', erro: 'Esta nota está sem o CNPJ gravado. Avise a equipe do MOVA.' })
  })
})

test('lista de grupo com 2 CNPJs: a NF Negada de B nº16 pede inutilização mesmo com a Autorizada de A nº16 (S38e)', async () => {
  await emTransacaoDesfeita(async tx => {
    const { anexarSituacaoDeInutilizacao, listarNotasEmitidas } = await import('@/lib/queries/notas-emitidas')
    const { hojeBrt } = await import('@/lib/data-venda')
    const a = await semearConta(tx, 'A', '00000000050497')
    await semearNota(tx, a.grupoId, 950497, { status: 'Autorizada', numero: '16' })
    const negadaB = await semearNotaNegada(tx, a.grupoId, 950498, '16')
    const cnpjB = await semearSegundoCnpj(tx, a.grupoId)
    await tx.execute(sql`update notas_fiscais_saida set cnpj_grupo_id = ${cnpjB} where id = ${negadaB}`)
    await tx.execute(sql`update notagateway_config set cnpj_grupo_id = ${cnpjB} where grupo_id = ${a.grupoId}`)
    const filtro = { grupoId: a.grupoId, contaId: a.socio.contaId, ambiente: 'Homologacao' as const, de: '2000-01-01', ate: hojeBrt() }
    const lista = await anexarSituacaoDeInutilizacao(await listarNotasEmitidas(filtro, tx), filtro, tx)
    assert.equal(lista.find(n => n.id === negadaB)?.inutilizacao.tipo, 'pode')
  })
})

test('admin_rede na persona do grupo liberado pede a inutilização; em grupo da Conta dona não liberado, não (decisão do Luis)', async () => {
  await emTransacaoDesfeita(async tx => {
    const { gruposLiberadosVivos, usuarioDaRede } = await import('@/lib/grupos-liberados')
    const dona = await semearConta(tx, 'Dona', '00000000050405')
    const [irmao] = await linhas(tx, sql`insert into grupos (nome, cnpj, conta_id) values ('IN504 Dona 2', '00000000050406', ${dona.socio.contaId}) returning id`)
    await configurarNg(tx, irmao.id, 'Homologacao')
    const casa = await semearConta(tx, 'Rede', '00000000050407')
    const [geral] = await linhas(tx, sql`insert into usuarios (id, nome, email, papel) values (gen_random_uuid(), 'Geral', 'geral-in597@teste.invalid', 'admin_geral') returning id`)
    const [rede] = await linhas(tx, sql`insert into usuarios (id, nome, email, papel, loja_id, conta_id)
      values (gen_random_uuid(), 'Rede', 'rede-in597@teste.invalid', 'admin_rede', ${casa.socio.lojaId}, ${casa.socio.contaId}) returning id`)
    await tx.execute(sql`insert into grupos_liberados (usuario_id, grupo_id, liberado_por) values (${rede.id}, ${dona.grupoId}, ${geral.id})`)
    const cadastro = { id: rede.id as string, papel: 'admin_rede' as const, lojaId: casa.socio.lojaId, contaId: casa.socio.contaId, gruposAcesso: [] as string[], gruposAprovacao: [] as string[] }
    const vivos = await gruposLiberadosVivos(rede.id, new Date(), tx)

    // A sessão traduz: admin_socio da Conta dona, sem loja, só com o grupo liberado.
    const persona = usuarioDaRede(cadastro, vivos, dona.grupoId)
    assert.deepEqual([persona.papel, persona.lojaId, persona.contaId, persona.gruposAcesso], ['admin_socio', null, dona.socio.contaId, [dona.grupoId]])
    const noLiberado = await semearNotaNegada(tx, dona.grupoId, 950480, '994')
    const noIrmao = await semearNotaNegada(tx, irmao.id, 950481, '995')
    assert.ok((await m.prepararInutilizacao(tx, persona, noLiberado, JUSTIFICATIVA)).ok, 'pede no grupo liberado')
    assert.deepEqual(await m.prepararInutilizacao(tx, persona, noIrmao, JUSTIFICATIVA), { ok: false, erro: 'NF não encontrada' })

    // Na própria Conta, sem persona, não alcança a nota do grupo liberado.
    const emCasa = usuarioDaRede(cadastro, vivos, casa.grupoId)
    assert.deepEqual(await m.prepararInutilizacao(tx, emCasa, noLiberado, JUSTIFICATIVA), { ok: false, erro: 'NF não encontrada' })
  })
})

test('credencial com token e sem empresa: a lista diz sem configuração e o preparo recusa antes de gravar (C1)', async () => {
  await emTransacaoDesfeita(async tx => {
    const { anexarSituacaoDeInutilizacao, listarNotasEmitidas } = await import('@/lib/queries/notas-emitidas')
    const { hojeBrt } = await import('@/lib/data-venda')
    const a = await semearConta(tx, 'A', '00000000050401', null)
    await configurarNg(tx, a.grupoId, 'Homologacao', null)
    const nota = await semearNotaNegada(tx, a.grupoId, 950500, '997')
    assert.deepEqual(await m.prepararInutilizacao(tx, a.socio, nota, JUSTIFICATIVA), { ok: false, erro: 'Nota Gateway não configurada para esta empresa.' })
    assert.equal((await inutilizacoes(tx, nota)).length, 0, 'nada gravado')
    const filtro = { grupoId: a.grupoId, contaId: a.socio.contaId, ambiente: 'Homologacao' as const, de: '2000-01-01', ate: hojeBrt() }
    const [situacao] = await anexarSituacaoDeInutilizacao(await listarNotasEmitidas(filtro, tx), filtro, tx)
    assert.deepEqual(situacao.inutilizacao, { tipo: 'sem_configuracao', erro: 'Nota Gateway não configurada para esta empresa.' })
  })
})

test('produção no deploy de produção: o pedido sai para a NG e fica pendente com log enviado', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000050401', 'Producao')
    const nota = await semearNota(tx, a.grupoId, 950510, { status: 'Negada', motivo: '225 - Falha no schema', numero: '998', ambiente: 'Producao' })
    const enviados: string[] = []
    const r = await m.inutilizarNumeroDaNota(a.socio, nota, JUSTIFICATIVA, {
      exec: tx, config: async () => ({ cfg: { token: 't', empresaId: 'e', ambiente: 'Producao' as const } }),
      enviar: async (_cfg, p) => { enviados.push(p.idExterno) }, vercelEnv: 'production',
    })
    assert.ok(r.ok && r.aviso === null)
    assert.deepEqual(enviados, [`${(await inutilizacoes(tx, nota))[0].id_externo}`])
    assert.equal((await inutilizacoes(tx, nota))[0].situacao, 'pendente')
    assert.deepEqual((await logDe(tx, r.inutilizacaoId)).map(l => l.detalhe.resultado), ['enviado'])
  })
})

// Faixa (#655): pedido sem NF de origem. Mock só na fronteira de fora (NG); o banco é o real.
const faixasDoGrupo = (tx: Tx, grupoId: string) => linhas(tx, sql`select * from notas_fiscais_saida_inutilizacoes where grupo_id = ${grupoId} and nota_id is null order by numero_inicial`)
const CHAVE_1 = '11111111-1111-4111-8111-111111111111'
const CHAVE_2 = '22222222-2222-4222-8222-222222222222'
const faixa = (extra = {}) => ({ chave: CHAVE_1, ambiente: 'Homologacao', numeroInicial: '16', numeroFinal: '24', justificativa: 'Quebra na sequência da numeração', ...extra })

/** Conta com a credencial da NG cifrada de verdade, para a faixa ler a configuração pelo caminho real. */
async function semearContaFaixa(tx: Tx, nome: string, cnpj: string, ambiente = 'Homologacao', empresaId = 'emp-1') {
  const { cifrar } = await import('@/lib/cripto')
  const conta = await semearConta(tx, nome, cnpj, ambiente)
  await tx.execute(sql`update notagateway_config set token = ${cifrar('tok-cifrado')}, empresa_id = ${empresaId} where grupo_id = ${conta.grupoId}`)
  return conta
}

function depsDaFaixa(tx: Tx, _grupoId: string, enviar: DepsFaixa['enviar'] = async () => {}, uf = 'MG'): DepsFaixa {
  return { exec: tx, enviar, vercelEnv: undefined, config: m.configDoAmbiente, empresa: async () => ({ serie: '1', uf }) }
}

test('faixa: o sócio pede; grava sem nota, no grupo, com a série da NG, e envia uma vez com a faixa inteira', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000065501')
    const enviados: Parameters<Deps['enviar']>[1][] = []
    const r = await mf.inutilizarFaixa(a.socio, a.grupoId, faixa(), depsDaFaixa(tx, a.grupoId, async (_cfg, p) => { enviados.push(p) }))
    assert.ok(r.ok && r.aviso === null)
    const [linha] = await faixasDoGrupo(tx, a.grupoId)
    assert.deepEqual([linha.serie, linha.numero_inicial, linha.numero_final, linha.ambiente, linha.situacao, linha.pedida_por],
      ['1', 16, 24, 'Homologacao', 'pendente', a.socio.id])
    assert.equal(linha.justificativa, 'Quebra na sequencia da numeracao')
    assert.equal(enviados.length, 1)
    assert.deepEqual([enviados[0].serie, enviados[0].numeroInicial, enviados[0].numeroFinal, enviados[0].idExterno], ['1', 16, 24, linha.id_externo])
    const [log] = await logDe(tx, linha.id)
    assert.deepEqual([log.detalhe.resultado, log.detalhe.numeroInicial, log.detalhe.numeroFinal], ['enviado', 16, 24])
  })
})

test('faixa: a mesma tentativa repetida (duplo clique) não grava nem envia de novo; a chave reusada com outra faixa recusa', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000065501')
    let envios = 0
    const deps = depsDaFaixa(tx, a.grupoId, async () => { envios++ })
    const primeiro = await mf.inutilizarFaixa(a.socio, a.grupoId, faixa(), deps)
    const repetido = await mf.inutilizarFaixa(a.socio, a.grupoId, faixa(), deps)
    assert.ok(primeiro.ok && repetido.ok)
    assert.equal(repetido.inutilizacaoId, primeiro.inutilizacaoId)
    assert.equal(envios, 1)
    assert.equal((await faixasDoGrupo(tx, a.grupoId)).length, 1)
    const outraFaixa = await mf.inutilizarFaixa(a.socio, a.grupoId, faixa({ numeroFinal: '30' }), deps)
    assert.equal(outraFaixa.ok, false)
    assert.equal(envios, 1)
  })
})

test('faixa: faixa igual ou sobreposta com outra chave é pedido novo, não bloqueio (só aviso, na tela)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000065501')
    const deps = depsDaFaixa(tx, a.grupoId)
    assert.ok((await mf.inutilizarFaixa(a.socio, a.grupoId, faixa(), deps)).ok)
    assert.ok((await mf.inutilizarFaixa(a.socio, a.grupoId, faixa({ chave: CHAVE_2 }), deps)).ok)
    assert.ok((await mf.inutilizarFaixa(a.socio, a.grupoId, faixa({ chave: '33333333-3333-4333-8333-333333333333', numeroInicial: '20', numeroFinal: '40' }), deps)).ok)
    assert.equal((await faixasDoGrupo(tx, a.grupoId)).length, 3)
  })
})

test('faixa: AC, BA e SP recusam antes de gravar e de enviar; outra UF segue', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000065501')
    const nuncaEnvia: DepsFaixa['enviar'] = async () => { throw new Error('não devia enviar') }
    for (const uf of ['AC', 'BA', 'SP']) {
      const r = await mf.inutilizarFaixa(a.socio, a.grupoId, faixa(), depsDaFaixa(tx, a.grupoId, nuncaEnvia, uf))
      assert.deepEqual(r, { ok: false, erro: 'A inutilização não está disponível para empresas do Acre, Bahia ou São Paulo.' }, uf)
    }
    assert.equal((await faixasDoGrupo(tx, a.grupoId)).length, 0)
  })
})

test('faixa: ambiente da página diferente do configurado, faixa inválida e série não configurada recusam sem gravar', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000065501')
    const nuncaEnvia: DepsFaixa['enviar'] = async () => { throw new Error('não devia enviar') }
    const deps = depsDaFaixa(tx, a.grupoId, nuncaEnvia)
    assert.equal((await mf.inutilizarFaixa(a.socio, a.grupoId, faixa({ ambiente: 'Producao' }), deps)).ok, false)
    assert.equal((await mf.inutilizarFaixa(a.socio, a.grupoId, faixa({ numeroInicial: '30', numeroFinal: '20' }), deps)).ok, false)
    assert.equal((await mf.inutilizarFaixa(a.socio, a.grupoId, faixa({ chave: 'nao-e-uuid' }), deps)).ok, false)
    const semSerie = await mf.inutilizarFaixa(a.socio, a.grupoId, faixa(), { ...deps, empresa: async () => { throw new Error('sem série') } })
    assert.equal(semSerie.ok, false)
    assert.equal((await faixasDoGrupo(tx, a.grupoId)).length, 0)
  })
})

test('faixa: a Conta B não pede no grupo da A, e a frase é a do grupo inexistente; aux_adm não pede', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000065501')
    const b = await semearContaFaixa(tx, 'B', '00000000065502')
    const nuncaEnvia: DepsFaixa['enviar'] = async () => { throw new Error('não devia enviar') }
    const deB = await mf.inutilizarFaixa(b.socio, a.grupoId, faixa(), depsDaFaixa(tx, a.grupoId, nuncaEnvia))
    const inexistente = await mf.inutilizarFaixa(b.socio, '00000000-0000-0000-0000-000000000000', faixa(), depsDaFaixa(tx, a.grupoId, nuncaEnvia))
    assert.deepEqual(deB, { ok: false, erro: 'Grupo não encontrado' })
    assert.deepEqual(inexistente, deB)
    assert.deepEqual(await mf.inutilizarFaixa(a.aux, a.grupoId, faixa(), depsDaFaixa(tx, a.grupoId, nuncaEnvia)), deB)
    assert.equal((await faixasDoGrupo(tx, a.grupoId)).length, 0)
  })
})

test('faixa: a mesma chave em outra Conta é outro pedido; a Conta B não vê nem sobrescreve o da A', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000065501')
    const b = await semearContaFaixa(tx, 'B', '00000000065502')
    const deA = await mf.inutilizarFaixa(a.socio, a.grupoId, faixa(), depsDaFaixa(tx, a.grupoId))
    const deB = await mf.inutilizarFaixa(b.socio, b.grupoId, faixa(), depsDaFaixa(tx, b.grupoId))
    assert.ok(deA.ok && deB.ok)
    assert.notEqual(deA.inutilizacaoId, deB.inutilizacaoId)
    assert.equal(await m.inutilizacaoDoUsuario(tx, b.socio, deA.inutilizacaoId), null)
    await m.gravarResultadoDaInutilizacao(tx, { id: deA.inutilizacaoId, grupoId: b.grupoId }, { status: 'InutilizacaoAutorizada', motivoStatus: null, protocolo: 'P-B' })
    assert.equal((await faixasDoGrupo(tx, a.grupoId))[0].situacao, 'pendente')
  })
})

test('faixa: 4xx da NG nega e deixa a faixa livre para novo pedido; sem resposta fica pendente com aviso e sem reenvio', async () => {
  await emTransacaoDesfeita(async tx => {
    const { InutilizacaoRecusada, NotaGatewayIndisponivel } = await import('@/lib/notagateway/client')
    const a = await semearContaFaixa(tx, 'A', '00000000065501')
    const erroDoConsole = mock.method(console, 'error', () => {})
    try {
      const negada = await mf.inutilizarFaixa(a.socio, a.grupoId, faixa(), depsDaFaixa(tx, a.grupoId, async () => { throw new InutilizacaoRecusada('faixa invalida') }))
      assert.deepEqual(negada, { ok: false, erro: 'A Nota Gateway recusou o pedido: faixa invalida' })
      let envios = 0
      // A mesma chave depois da recusa não reenvia: por isso a tela gera outra chave após um ok:false.
      const mesmaChave = await mf.inutilizarFaixa(a.socio, a.grupoId, faixa(), depsDaFaixa(tx, a.grupoId, async () => { envios++ }))
      assert.ok(mesmaChave.ok && mesmaChave.aviso === 'Esta tentativa já foi registrada; nenhum novo pedido foi enviado.')
      assert.equal(envios, 0)
      const semResposta = await mf.inutilizarFaixa(a.socio, a.grupoId, faixa({ chave: CHAVE_2 }), depsDaFaixa(tx, a.grupoId, async () => { envios++; throw new NotaGatewayIndisponivel(503) }))
      assert.ok(semResposta.ok && semResposta.aviso === m.AVISO_SEM_RESPOSTA)
      const [l1, l2] = await faixasDoGrupo(tx, a.grupoId)
      assert.deepEqual([l1.situacao, l2.situacao], ['negada', 'pendente'])
      // Repetir a tentativa sem resposta não reenvia.
      await mf.inutilizarFaixa(a.socio, a.grupoId, faixa({ chave: CHAVE_2 }), depsDaFaixa(tx, a.grupoId, async () => { envios++ }))
      assert.equal(envios, 1)
    } finally {
      erroDoConsole.mock.restore()
    }
  })
})

test('faixa autorizada que cobre o número esconde o botão da nota negada; a consulta existente lê o resultado da faixa, só da própria Conta', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000065501')
    const b = await semearContaFaixa(tx, 'B', '00000000065502')
    const nota = await semearNotaNegada(tx, a.grupoId, 955001, '20')
    const r = await mf.inutilizarFaixa(a.socio, a.grupoId, faixa(), depsDaFaixa(tx, a.grupoId))
    assert.ok(r.ok)
    const cnpjA = await cnpjIdDoGrupo(tx, a.grupoId)
    const contexto = async () => (await m.contextoDeInutilizacao(tx, { cnpjGrupoId: cnpjA, ambiente: 'Homologacao' }, await notasDaDecisao(tx, [nota]))).get(nota)!
    const { decidirInutilizacao } = await import('@/lib/notagateway/inutilizacao')
    assert.equal(decidirInutilizacao(await contexto()).tipo, 'pendente')
    await m.gravarResultadoDaInutilizacao(tx, { id: r.inutilizacaoId, grupoId: a.grupoId }, { status: 'InutilizacaoAutorizada', motivoStatus: null, protocolo: 'P-A' })
    assert.equal(decidirInutilizacao(await contexto()).tipo, 'autorizada')
    assert.equal(await m.inutilizacaoDoUsuario(tx, b.socio, r.inutilizacaoId), null)
  })
})

test('faixa: grupo sem configuração, ambiente da página diferente do configurado e configuração que não lê recusam sem gravar', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000065501')
    const c = await semearConta(tx, 'C', '00000000065503', null)
    const nuncaEnvia: DepsFaixa['enviar'] = async () => { throw new Error('não devia enviar') }
    assert.deepEqual(await mf.inutilizarFaixa(c.socio, c.grupoId, faixa(), depsDaFaixa(tx, c.grupoId, nuncaEnvia)), { ok: false, erro: 'Nota Gateway não configurada para esta empresa.' })
    const divergente = await mf.inutilizarFaixa(a.socio, a.grupoId, faixa({ ambiente: 'Producao' }), depsDaFaixa(tx, a.grupoId, nuncaEnvia))
    assert.equal(divergente.ok, false)
    assert.match((divergente as { erro: string }).erro, /grupo está em homologação/)

    const erroDoConsole = mock.method(console, 'error', () => {})
    try {
      const quebrada = await mf.inutilizarFaixa(a.socio, a.grupoId, faixa(), { ...depsDaFaixa(tx, a.grupoId, nuncaEnvia), config: async () => { throw new Error('chave de cifra ausente') } })
      assert.deepEqual(quebrada, { ok: false, erro: 'Não deu para ler a configuração da Nota Gateway desta empresa. Tente de novo.' })
      assert.ok(erroDoConsole.mock.calls.every(c => !c.arguments.join(' ').includes('tok-cifrado')))
    } finally {
      erroDoConsole.mock.restore()
    }
    assert.equal((await faixasDoGrupo(tx, a.grupoId)).length + (await faixasDoGrupo(tx, c.grupoId)).length, 0)
  })
})

test('faixa: produção fora do deploy de produção recusa antes de gravar; no deploy de produção envia', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000065501', 'Producao')
    const entrada = faixa({ ambiente: 'Producao' })
    const nuncaEnvia: DepsFaixa['enviar'] = async () => { throw new Error('não devia enviar') }
    const r1 = await mf.inutilizarFaixa(a.socio, a.grupoId, entrada, { ...depsDaFaixa(tx, a.grupoId, nuncaEnvia), vercelEnv: 'preview' })
    assert.equal(r1.ok, false)
    assert.match((r1 as { erro: string }).erro, /só roda em homologação/)
    assert.equal((await faixasDoGrupo(tx, a.grupoId)).length, 0)

    let envios = 0
    const r2 = await mf.inutilizarFaixa(a.socio, a.grupoId, entrada, { ...depsDaFaixa(tx, a.grupoId, async () => { envios++ }), vercelEnv: 'production' })
    assert.ok(r2.ok)
    assert.equal(envios, 1)
  })
})

test('faixa em grupo de 2 CNPJs: recusa com a frase de mais de um CNPJ, sem gravar nem enviar (S38b)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000065520')
    await semearSegundoCnpj(tx, a.grupoId)
    const enviados: unknown[] = []
    const r = await mf.inutilizarFaixa(a.socio, a.grupoId, faixa(), depsDaFaixa(tx, a.grupoId, async (_cfg, p) => { enviados.push(p) }))
    assert.deepEqual(r, { ok: false, erro: 'Este grupo tem mais de um CNPJ, e a inutilização de faixa ainda não deixa escolher qual. Avise a equipe do MOVA.' })
    assert.equal(enviados.length, 0)
    assert.equal((await faixasDoGrupo(tx, a.grupoId)).length, 0)
  })
})

test('faixa: CNPJ, grupo e Conta a mais no pedido são ignorados: a faixa grava com o CNPJ do grupo (G06)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000065530')
    const b = await semearContaFaixa(tx, 'B', '00000000065531')
    const cnpjDeB = await cnpjIdDoGrupo(tx, b.grupoId)
    const cnpjDeA = await cnpjIdDoGrupo(tx, a.grupoId)
    const enviados: unknown[] = []
    const pedidoForjado = { ...faixa(), cnpjGrupoId: cnpjDeB, grupoId: b.grupoId, contaId: b.socio.contaId }
    const r = await mf.inutilizarFaixa(a.socio, a.grupoId, pedidoForjado, depsDaFaixa(tx, a.grupoId, async (_cfg, p) => { enviados.push(p) }))
    assert.ok(r.ok)
    const [linha] = await faixasDoGrupo(tx, a.grupoId)
    assert.equal(linha.cnpj_grupo_id, cnpjDeA)
    assert.equal(enviados.length, 1)
  })
})

test('faixa: o admin_geral pede em qualquer grupo', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000065501')
    const [geral] = await linhas(tx, sql`insert into usuarios (id, nome, email, papel) values (gen_random_uuid(), 'Geral', 'geral-in655@teste.invalid', 'admin_geral') returning id`)
    const r = await mf.inutilizarFaixa({ id: geral.id, papel: 'admin_geral', lojaId: null, gruposAcesso: null, contaId: null }, a.grupoId, faixa(), depsDaFaixa(tx, a.grupoId))
    assert.ok(r.ok)
    assert.equal((await faixasDoGrupo(tx, a.grupoId))[0].pedida_por, geral.id)
  })
})

test('banco: faixa de 10.000 números entra e de 10.001 não (MOC NF-e, regra I04)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000065501')
    const inserir = (t: Tx, id: string, final: number) => t.execute(sql`insert into notas_fiscais_saida_inutilizacoes (grupo_id, id_externo, ambiente, serie, numero_inicial, numero_final, justificativa)
      values (${a.grupoId}, ${id}, 'Homologacao', '1', 1, ${final}, 'Justificativa de teste da faixa')`)
    await inserir(tx, 'limite-10000', 10000)
    await assert.rejects(tx.transaction(t => inserir(t, 'limite-10001', 10001)),
      (e: { cause?: { message?: string } }) => /notas_fiscais_saida_inutilizacoes_faixa_check/.test(e.cause?.message ?? ''))
  })
})

// Tela da faixa (#655, PR B): contexto, conferência com avisos e histórico.
const entradaDaTela = (extra = {}) => ({ ambiente: 'Homologacao', numeroInicial: '16', numeroFinal: '24', justificativa: 'Quebra na sequência da numeração', ...extra })

test('faixa na tela: o contexto traz série e UF da NG; Conta B e aux_adm recebem a frase de grupo inexistente', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000065501')
    const b = await semearContaFaixa(tx, 'B', '00000000065502')
    const deps = depsDaFaixa(tx, a.grupoId, undefined, 'SP')
    assert.deepEqual(await mf.contextoDaFaixa(a.socio, a.grupoId, 'Homologacao', deps), { ok: true, ambiente: 'Homologacao', serie: '1', uf: 'SP', permiteInutilizar: false })
    const recusa = { ok: false, erro: 'Grupo não encontrado' }
    assert.deepEqual(await mf.contextoDaFaixa(b.socio, a.grupoId, 'Homologacao', deps), recusa)
    assert.deepEqual(await mf.contextoDaFaixa(a.aux, a.grupoId, 'Homologacao', deps), recusa)
    assert.equal((await mf.contextoDaFaixa(a.socio, a.grupoId, 'Producao', deps)).ok, false, 'ambiente da página diferente do configurado')
  })
})

test('faixa na tela: a conferência avisa de nota e pedido do próprio grupo e ambiente, nunca de outra Conta', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000065501')
    const b = await semearContaFaixa(tx, 'B', '00000000065502')
    await semearNota(tx, a.grupoId, 956001, { status: 'Autorizada', numero: '0017' })
    await semearNota(tx, a.grupoId, 956002, { status: 'Negada', motivo: '225 - Falha no schema', numero: '18' })
    await semearNota(tx, a.grupoId, 956003, { status: 'Autorizada', numero: '19', ambiente: 'Producao' })
    await semearNota(tx, b.grupoId, 956004, { status: 'Autorizada', numero: '20' })
    const existente = await mf.inutilizarFaixa(a.socio, a.grupoId, faixa({ numeroInicial: '22', numeroFinal: '40' }), depsDaFaixa(tx, a.grupoId))
    assert.ok(existente.ok)
    await mf.inutilizarFaixa(b.socio, b.grupoId, faixa(), depsDaFaixa(tx, b.grupoId))

    const r = await mf.conferirFaixa(a.socio, a.grupoId, entradaDaTela(), depsDaFaixa(tx, a.grupoId))
    assert.ok(r.ok)
    assert.equal(r.serie, '1')
    assert.deepEqual(r.conflitos.numerosDeNotas, [17], 'só a autorizada do grupo e ambiente; a negada livre, a de produção e a da B não')
    assert.deepEqual(r.conflitos.pedidos.map(p => [p.numeroInicial, p.numeroFinal, p.situacao]), [[22, 40, 'pendente']])
    assert.equal((await faixasDoGrupo(tx, a.grupoId)).length, 1, 'conferir não grava nada')
  })
})

test('faixa na tela: a conferência recusa UF excluída, faixa inválida e quem não vê o grupo', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000065501')
    const b = await semearContaFaixa(tx, 'B', '00000000065502')
    assert.equal((await mf.conferirFaixa(a.socio, a.grupoId, entradaDaTela(), depsDaFaixa(tx, a.grupoId, undefined, 'BA'))).ok, false)
    assert.equal((await mf.conferirFaixa(a.socio, a.grupoId, entradaDaTela({ numeroFinal: '10' }), depsDaFaixa(tx, a.grupoId))).ok, false)
    assert.deepEqual(await mf.conferirFaixa(b.socio, a.grupoId, entradaDaTela(), depsDaFaixa(tx, a.grupoId)), { ok: false, erro: 'Grupo não encontrado' })
  })
})

test('faixa na tela: o histórico lista só as faixas do grupo e ambiente; a Conta B não vê as da A', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000065501')
    const b = await semearContaFaixa(tx, 'B', '00000000065502')
    const nota = await semearNotaNegada(tx, a.grupoId, 956010, '60')
    assert.ok((await m.prepararInutilizacao(tx, a.socio, nota, JUSTIFICATIVA)).ok)
    await mf.inutilizarFaixa(a.socio, a.grupoId, faixa(), depsDaFaixa(tx, a.grupoId))
    await mf.inutilizarFaixa(b.socio, b.grupoId, faixa(), depsDaFaixa(tx, b.grupoId))

    const daA = await mf.listarFaixas(tx, { grupoId: a.grupoId, contaId: a.socio.contaId, ambiente: 'Homologacao' })
    assert.deepEqual(daA.map(f => [f.numeroInicial, f.numeroFinal, f.situacao]), [[16, 24, 'pendente']], 'a inutilização da nota não é faixa')
    assert.equal((await mf.listarFaixas(tx, { grupoId: a.grupoId, contaId: a.socio.contaId, ambiente: 'Producao' })).length, 0)
    assert.equal((await mf.listarFaixas(tx, { grupoId: a.grupoId, contaId: b.socio.contaId, ambiente: 'Homologacao' })).length, 0, 'Conta B no where')
  })
})

// Consulta do resultado (#66): a do clique "Consultar resultado". A consulta à NG é trocada; a faixa
// pendente nasce pelo pedido real, com o envio e a empresa da NG trocados por depsDaFaixa.
type Consultar = import('@/lib/notagateway/inutilizar').DependenciasConsulta['consultar']

/** Consulta à NG trocada: devolve a resposta dada e guarda com que empresa e id foi chamada. */
function ngQueResponde(resposta: Awaited<ReturnType<Consultar>>) {
  const chamadas: { empresaId: string; idExterno: string }[] = []
  const consultar: Consultar = async (cfg, idExterno) => { chamadas.push({ empresaId: cfg.empresaId, idExterno }); return resposta }
  return { consultar, chamadas }
}

const depsDaConsulta = (tx: Tx, consultar: Consultar, agora = new Date()) => ({ exec: tx, config: m.configDoAmbiente, consultar, agora: () => agora })

async function faixaPendente(tx: Tx, conta: Awaited<ReturnType<typeof semearContaFaixa>>, chave = CHAVE_1) {
  const r = await mf.inutilizarFaixa(conta.socio, conta.grupoId, faixa({ chave }), depsDaFaixa(tx, conta.grupoId))
  assert.ok(r.ok)
  const id = r.inutilizacaoId
  return { id, idExterno: mf.idExternoDaFaixa(await cnpjIdDoGrupo(tx, conta.grupoId), chave), linha: async () => (await linhas(tx, sql`select * from notas_fiscais_saida_inutilizacoes where id = ${id}`))[0] }
}

const AUTORIZADA = { status: 'Autorizada', motivoStatus: null, protocolo: '353190000062124' }

test('consulta (clique): a pendente vira autorizada com o protocolo da consulta, pela credencial do grupo dela', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000066001', 'Homologacao', 'emp-A')
    await semearContaFaixa(tx, 'B', '00000000066002', 'Homologacao', 'emp-B')
    const f = await faixaPendente(tx, a)
    const ng = ngQueResponde(AUTORIZADA)

    const r = await m.consultarInutilizacao(a.socio, f.id, depsDaConsulta(tx, ng.consultar))

    assert.deepEqual(r, { ok: true, situacao: 'autorizada', motivoStatus: null, protocolo: '353190000062124' })
    const linha = await f.linha()
    assert.deepEqual([linha.situacao, linha.status, linha.protocolo], ['autorizada', 'Autorizada', '353190000062124'])
    assert.deepEqual(ng.chamadas, [{ empresaId: 'emp-A', idExterno: linha.id_externo }])
  })
})

test('consulta (clique): a Conta B recebe a mesma frase do id inexistente, sem ir à NG, e a linha da A não muda', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000066001')
    const b = await semearContaFaixa(tx, 'B', '00000000066002')
    const f = await faixaPendente(tx, a)
    const ng = ngQueResponde(AUTORIZADA)

    const daB = await m.consultarInutilizacao(b.socio, f.id, depsDaConsulta(tx, ng.consultar))
    const inexistente = await m.consultarInutilizacao(b.socio, '00000000-0000-0000-0000-000000000000', depsDaConsulta(tx, ng.consultar))

    assert.deepEqual(daB, { ok: false, erro: 'Inutilização não encontrada' })
    assert.deepEqual(inexistente, daB)
    assert.equal((await f.linha()).situacao, 'pendente')
    assert.equal(ng.chamadas.length, 0)
  })
})

test('consulta (clique) de linha já resolvida: devolve o gravado sem ir à NG', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000066001')
    const f = await faixaPendente(tx, a)
    await m.gravarResultadoDaInutilizacao(tx, { id: f.id, grupoId: a.grupoId }, { status: 'Autorizada', motivoStatus: null, protocolo: 'P-GRAVADO' })
    const ng = ngQueResponde({ status: 'Negada', motivoStatus: 'nao devia consultar', protocolo: null })

    const r = await m.consultarInutilizacao(a.socio, f.id, depsDaConsulta(tx, ng.consultar))

    assert.deepEqual(r, { ok: true, situacao: 'autorizada', motivoStatus: null, protocolo: 'P-GRAVADO' })
    assert.equal(ng.chamadas.length, 0)
  })
})

test('consulta (clique) de linha pendente sem CNPJ gravado: devolve a frase de sem CNPJ e não vai à NG, mesmo com credencial', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', cnpjDeTeste())
    const linha = await inutilizacaoComIdade(tx, a.grupoId, 0)
    await tx.execute(sql`update notas_fiscais_saida_inutilizacoes set cnpj_grupo_id = null where id_externo = ${linha.idExterno}`)
    const lida = await m.inutilizacaoPeloIdExterno(tx, linha.idExterno)
    assert.ok(lida)
    const ng = ngQueResponde(AUTORIZADA)
    const credencial = async () => ({ cfg: { token: 't', empresaId: 'e', ambiente: 'Homologacao' as const } })

    assert.deepEqual(await m.consultarResultadoDaLinha(lida, { exec: tx, config: credencial, consultar: ng.consultar, agora: () => AGORA }),
      { ok: false, erro: 'Esta nota está sem o CNPJ gravado. Avise a equipe do MOVA.' })
    assert.equal(ng.chamadas.length, 0)
    assert.equal((await linha.linha()).situacao, 'pendente')
  })
})

// Rotina de hora em hora (#67): a pendente que passou das 4 h de reenvio do aviso, de todos os grupos.
type RespostaDaNg = Awaited<ReturnType<Consultar>>

/** NG trocada que responde por id externo (Error = NG fora); as chamadas ficam como na ngQueResponde. */
function ngPorId(respostas: Record<string, RespostaDaNg | Error>) {
  const ng = ngQueResponde(null)
  const consultar: Consultar = async (cfg, idExterno) => {
    await ng.consultar(cfg, idExterno)
    const r = respostas[idExterno]
    if (r instanceof Error) throw r
    return r ?? null
  }
  return { consultar, chamadas: ng.chamadas }
}

const AGORA = new Date()
const HORA = 3_600_000
const QUATRO_HORAS_E_UM_MINUTO = 4 * HORA + 60_000

/** Gravada direto com a idade dada: o now() da transação não serve de relógio. Faixa (sem nota): sem índice de número. */
async function inutilizacaoComIdade(tx: Tx, grupoId: string, idadeMs: number, situacao: 'pendente' | 'autorizada' | 'negada' = 'pendente') {
  const status = { pendente: 'Enviando', autorizada: 'Autorizada', negada: 'Negada' }[situacao]
  const [{ id, id_externo }] = await linhas(tx, sql`insert into notas_fiscais_saida_inutilizacoes
      (grupo_id, id_externo, ambiente, serie, numero_inicial, numero_final, justificativa, situacao, status, criado_em)
    values (${grupoId}, ${`rotina67-${grupoId}-${idadeMs}`}, 'Homologacao', '1', 30, 30, ${JUSTIFICATIVA}, ${situacao}, ${status},
      ${new Date(AGORA.getTime() - idadeMs).toISOString()}) returning id, id_externo`)
  return { idExterno: id_externo as string, linha: async () => (await linhas(tx, sql`select * from notas_fiscais_saida_inutilizacoes where id = ${id}`))[0] }
}

/** A rotina conta todas as pendentes vencidas do banco: o teste só vale se não houver nenhuma de fora (test:db em paralelo, #640). */
async function semPendenteVencidaDeFora(tx: Tx) {
  const [{ n }] = await linhas(tx, sql`select count(*)::int as n from notas_fiscais_saida_inutilizacoes
    where situacao = 'pendente' and criado_em < ${limiteDaRotina(AGORA).toISOString()}`)
  assert.equal(n, 0, 'há inutilização pendente vencida de fora deste teste no banco')
}

/** Relógio parado por padrão: o orçamento de tempo da rotina só acaba no teste que o adianta. */
async function rodarRotina(tx: Tx, consultar: Consultar, relogioMs = () => 0) {
  const { resolverPendentesSemAviso } = await import('@/lib/notagateway/rotina-inutilizacao')
  return resolverPendentesSemAviso(AGORA, { exec: tx, config: m.configDoAmbiente, consultar, relogioMs })
}

test('rotina: consulta só a pendente com mais de 4 h, de todos os grupos, cada uma com a credencial do grupo dela', async () => {
  await emTransacaoDesfeita(async tx => {
    await semPendenteVencidaDeFora(tx)
    const a = await semearContaFaixa(tx, 'A', '00000000067001', 'Homologacao', 'emp-A')
    const b = await semearContaFaixa(tx, 'B', '00000000067002', 'Homologacao', 'emp-B')
    const vencidaA = await inutilizacaoComIdade(tx, a.grupoId, QUATRO_HORAS_E_UM_MINUTO)
    const vencidaB = await inutilizacaoComIdade(tx, b.grupoId, 5 * HORA)
    const intactas = [
      await inutilizacaoComIdade(tx, a.grupoId, 4 * HORA - 60_000),
      await inutilizacaoComIdade(tx, a.grupoId, 6 * HORA, 'autorizada'),
      await inutilizacaoComIdade(tx, b.grupoId, 6 * HORA, 'negada'),
    ]
    const antes = await Promise.all(intactas.map(i => i.linha()))
    const ng = ngPorId({ [vencidaA.idExterno]: AUTORIZADA, [vencidaB.idExterno]: { status: 'Negada', motivoStatus: '241 - Faixa ja usada', protocolo: null } })

    const resumo = await rodarRotina(tx, ng.consultar)

    assert.deepEqual(resumo, { consultadas: 2, resolvidas: 2, falhas: 0, adiadas: 0 })
    assert.deepEqual(ng.chamadas, [{ empresaId: 'emp-B', idExterno: vencidaB.idExterno }, { empresaId: 'emp-A', idExterno: vencidaA.idExterno }])
    const [la, lb] = [await vencidaA.linha(), await vencidaB.linha()]
    assert.deepEqual([la.situacao, la.protocolo], ['autorizada', '353190000062124'])
    assert.deepEqual([lb.situacao, lb.motivo_status], ['negada', '241 - Faixa ja usada'])
    assert.deepEqual(await Promise.all(intactas.map(i => i.linha())), antes)
  })
})

test('rotina: NG sem resposta no tempo limite, grupo sem credencial ou credencial noutro ambiente: falha só naquela linha, que segue pendente; console sem id, empresa, token nem mensagem', async t => {
  await emTransacaoDesfeita(async tx => {
    await semPendenteVencidaDeFora(tx)
    const ok = await semearContaFaixa(tx, 'A', '00000000067001', 'Homologacao', 'emp-A')
    const ngFora = await semearContaFaixa(tx, 'B', '00000000067002', 'Homologacao', 'emp-B')
    const semCredencial = await semearConta(tx, 'C', '00000000067003', null)
    const outroAmbiente = await semearContaFaixa(tx, 'D', '00000000067004', 'Producao', 'emp-D')
    const resolve = await inutilizacaoComIdade(tx, ok.grupoId, 5 * HORA)
    const falham = [
      await inutilizacaoComIdade(tx, ngFora.grupoId, 6 * HORA),
      await inutilizacaoComIdade(tx, semCredencial.grupoId, 7 * HORA),
      await inutilizacaoComIdade(tx, outroAmbiente.grupoId, 8 * HORA),
    ]
    const antes = await Promise.all(falham.map(f => f.linha()))
    const ng = ngPorId({ [resolve.idExterno]: AUTORIZADA, [falham[0].idExterno]: new DOMException(`sem resposta de /empresas/emp-B/nf-e/inutilizacao/${falham[0].idExterno}`, 'TimeoutError') })
    const escrito = consoleDe(t)

    const resumo = await rodarRotina(tx, ng.consultar)

    assert.deepEqual(resumo, { consultadas: 4, resolvidas: 1, falhas: 3, adiadas: 0 })
    assert.equal((await resolve.linha()).situacao, 'autorizada')
    assert.deepEqual(await Promise.all(falham.map(f => f.linha())), antes, 'a linha com falha segue pendente, sem gravar nada')
    assert.deepEqual(ng.chamadas.map(c => c.empresaId), ['emp-B', 'emp-A'], 'sem credencial no ambiente, não vai à NG')
    const textos = escrito()
    assert.deepEqual(textos, [
      '[rotina inutilizacao] falha numa pendente (sem credencial no ambiente ou sem CNPJ gravado)',
      '[rotina inutilizacao] falha numa pendente (sem credencial no ambiente ou sem CNPJ gravado)',
      '[rotina inutilizacao] falha numa pendente (TimeoutError)',
      '[rotina inutilizacao] consultadas 4, resolvidas 1, falhas 3, adiadas 0',
    ], 'da mais velha para a mais nova, e a contagem no fim')
    for (const proibido of ['emp-', 'rotina67-', 'tok-cifrado', 'token-de-teste', 'sem resposta de']) {
      assert.ok(textos.every(texto => !texto.includes(proibido)), proibido)
    }
  })
})

test('rotina: pendente vencida sem CNPJ gravado não vai à NG, mesmo com credencial, e conta como falha', async t => {
  await emTransacaoDesfeita(async tx => {
    await semPendenteVencidaDeFora(tx)
    const a = await semearConta(tx, 'A', cnpjDeTeste())
    const semCnpj = await inutilizacaoComIdade(tx, a.grupoId, 5 * HORA)
    await tx.execute(sql`update notas_fiscais_saida_inutilizacoes set cnpj_grupo_id = null where id_externo = ${semCnpj.idExterno}`)
    const ng = ngQueResponde(AUTORIZADA)
    const credencial = async () => ({ cfg: { token: 't', empresaId: 'e', ambiente: 'Homologacao' as const } })
    consoleDe(t)
    const { resolverPendentesSemAviso } = await import('@/lib/notagateway/rotina-inutilizacao')

    const resumo = await resolverPendentesSemAviso(AGORA, { exec: tx, config: credencial, consultar: ng.consultar, relogioMs: () => 0 })

    assert.deepEqual(resumo, { consultadas: 1, resolvidas: 0, falhas: 1, adiadas: 0 })
    assert.equal(ng.chamadas.length, 0)
    assert.equal((await semCnpj.linha()).situacao, 'pendente')
  })
})

test('rotina: a NG ainda processando segue pendente e só conta como consultada; 404 depois do prazo grava negada, como no clique; sem vencida, nada vai à NG', async t => {
  await emTransacaoDesfeita(async tx => {
    await semPendenteVencidaDeFora(tx)
    t.mock.method(console, 'info', () => {})
    const a = await semearContaFaixa(tx, 'A', '00000000067001', 'Homologacao', 'emp-A')
    const nada = ngPorId({})
    assert.deepEqual(await rodarRotina(tx, nada.consultar), { consultadas: 0, resolvidas: 0, falhas: 0, adiadas: 0 })
    assert.equal(nada.chamadas.length, 0)

    const processando = await inutilizacaoComIdade(tx, a.grupoId, 5 * HORA)
    const naoChegou = await inutilizacaoComIdade(tx, a.grupoId, 6 * HORA)
    const ng = ngPorId({ [processando.idExterno]: { status: 'Processando', motivoStatus: null, protocolo: null } })

    assert.deepEqual(await rodarRotina(tx, ng.consultar), { consultadas: 2, resolvidas: 1, falhas: 0, adiadas: 0 })
    assert.equal((await processando.linha()).situacao, 'pendente')
    const negada = await naoChegou.linha()
    assert.deepEqual([negada.situacao, negada.status, negada.motivo_status],
      ['negada', 'NaoEnviada', 'O pedido não chegou à Nota Gateway. Peça a inutilização de novo.'])
  })
})

test('rotina: passado o orçamento de tempo, não começa outra consulta; as outras contam como adiadas, seguem pendentes, e o resumo sai', async t => {
  await emTransacaoDesfeita(async tx => {
    await semPendenteVencidaDeFora(tx)
    const a = await semearContaFaixa(tx, 'A', '00000000067001', 'Homologacao', 'emp-A')
    const maisVelha = await inutilizacaoComIdade(tx, a.grupoId, 7 * HORA)
    const adiadas = [await inutilizacaoComIdade(tx, a.grupoId, 6 * HORA), await inutilizacaoComIdade(tx, a.grupoId, 5 * HORA)]
    const antes = await Promise.all(adiadas.map(f => f.linha()))
    const ng = ngPorId({ [maisVelha.idExterno]: AUTORIZADA })
    const escrito = consoleDe(t)

    // Cada consulta gasta o orçamento inteiro (240 s): depois da primeira, nenhuma outra começa.
    const resumo = await rodarRotina(tx, ng.consultar, () => ng.chamadas.length * 240_000)

    assert.deepEqual(resumo, { consultadas: 1, resolvidas: 1, falhas: 0, adiadas: 2 })
    assert.deepEqual(ng.chamadas.map(c => c.idExterno), [maisVelha.idExterno])
    assert.equal((await maisVelha.linha()).situacao, 'autorizada')
    assert.deepEqual(await Promise.all(adiadas.map(f => f.linha())), antes)
    assert.deepEqual(escrito(), ['[rotina inutilizacao] consultadas 1, resolvidas 1, falhas 0, adiadas 2'])
  })
})

test('consulta com 404 da NG (D3): dentro do prazo segue pendente sem gravar; vencido grava negada com o motivo', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000066001')
    const f = await faixaPendente(tx, a)
    const antes = await f.linha()
    const naoAchou = ngQueResponde(null).consultar
    const { MINUTOS_PARA_DESCARTAR } = await import('@/lib/notagateway/status')
    const criado = new Date(antes.criado_em).getTime()

    const noPrazo = await m.consultarInutilizacao(a.socio, f.id, depsDaConsulta(tx, naoAchou, new Date(criado + (MINUTOS_PARA_DESCARTAR - 1) * 60_000)))
    assert.deepEqual(noPrazo, { ok: true, situacao: 'pendente', motivoStatus: null, protocolo: null })
    assert.deepEqual(await f.linha(), antes)

    const vencido = await m.consultarInutilizacao(a.socio, f.id, depsDaConsulta(tx, naoAchou, new Date(criado + MINUTOS_PARA_DESCARTAR * 60_000)))
    const motivo = 'O pedido não chegou à Nota Gateway. Peça a inutilização de novo.'
    assert.deepEqual(vencido, { ok: true, situacao: 'negada', motivoStatus: motivo, protocolo: null })
    const depois = await f.linha()
    assert.deepEqual([depois.situacao, depois.status, depois.motivo_status], ['negada', 'NaoEnviada', motivo])
  })
})

test('resposta atrasada da consulta, depois de outra consulta resolver a linha, não sobrescreve o resultado gravado', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000066001')
    const f = await faixaPendente(tx, a)
    const lidaPendente = await m.inutilizacaoDoUsuario(tx, a.socio, f.id)
    assert.ok(lidaPendente)
    await m.consultarInutilizacao(a.socio, f.id, depsDaConsulta(tx, ngQueResponde(AUTORIZADA).consultar))

    const atrasada = ngQueResponde({ status: 'Negada', motivoStatus: 'resposta atrasada', protocolo: null })
    await m.consultarResultadoDaLinha(lidaPendente, depsDaConsulta(tx, atrasada.consultar))

    const l = await f.linha()
    assert.deepEqual([l.situacao, l.status, l.motivo_status, l.protocolo], ['autorizada', 'Autorizada', null, AUTORIZADA.protocolo])
  })
})

// Aviso da Nota Gateway (webhook, #66): só gatilho. Acha a linha pelo id externo e segue a consulta
// do clique; daqui em diante a NG é trocada e o banco é o real.
const TOKEN = 'token-do-webhook-de-teste'

/** Formato do aviso de inutilização que o suporte da NG mandou (comentário na #58). */
const avisoDe = (idExterno: string, extra: Record<string, unknown> = {}) => ({
  id: idExterno, ambienteEmissao: 'Homologacao', status: 'Negada', motivoStatus: 'motivo do corpo', serie: '1',
  numeroInicial: 16, numeroFinal: 24, justificativa: 'Quebra na sequência da numeração', protocoloAutorizacao: 'PROTOCOLO-DO-CORPO', ...extra,
})

type Envio = { consultar: Consultar; headers?: Record<string, string>; tokenEsperado?: string; config?: typeof m.configDoAmbiente; agora?: Date }

function receber(tx: Tx, corpo: unknown, { consultar, headers = { 'x-token': TOKEN }, tokenEsperado = TOKEN, config = m.configDoAmbiente, agora }: Envio) {
  const req = new Request('http://localhost/api/webhooks/notagateway', {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: typeof corpo === 'string' ? corpo : JSON.stringify(corpo),
  })
  return w.receberAvisoDaNg(req, { ...depsDaConsulta(tx, consultar, agora), config, tokenEsperado })
}

/** Cala o console a partir daqui e devolve o que o webhook escreveu, para provar que nada sensível sai. */
function consoleDe(t: TestContext) {
  const escrito: string[] = []
  const guardar = (...args: unknown[]) => { escrito.push(args.map(a => typeof a === 'string' ? a : inspect(a)).join(' ')) }
  t.mock.method(console, 'info', guardar)
  t.mock.method(console, 'error', guardar)
  return () => [...escrito]
}

/** As linhas que o webhook escreve, na ordem dos avisos. */
const linhasDoAviso = (...resultados: string[]) => resultados.map(r => `[webhook notagateway] ${r}`)

test('aviso: sem token no servidor 503; x-token ausente, errado ou de outro tamanho 401; nada muda', async t => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000066001')
    const f = await faixaPendente(tx, a)
    const ng = ngQueResponde(AUTORIZADA)
    const aviso = avisoDe(f.idExterno)
    const escrito = consoleDe(t)

    assert.equal((await receber(tx, aviso, { consultar: ng.consultar, tokenEsperado: '' })).status, 503)
    assert.equal((await receber(tx, aviso, { consultar: ng.consultar, headers: {} })).status, 401)
    assert.equal((await receber(tx, aviso, { consultar: ng.consultar, headers: { 'x-token': 'token-do-webhook-de-teszz' } })).status, 401)
    assert.equal((await receber(tx, aviso, { consultar: ng.consultar, headers: { 'x-token': 'curto' } })).status, 401)
    assert.equal((await f.linha()).situacao, 'pendente')
    assert.equal(ng.chamadas.length, 0)
    const invalido = 'recusado: x-token inválido'
    assert.deepEqual(escrito(), linhasDoAviso('recusado: token do webhook não configurado', invalido, invalido, invalido))
  })
})

test('aviso: NF-e, corpo desconhecido, não JSON, id inexistente e ambiente diferente ou ausente: 200 sem consultar', async t => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000066001')
    const f = await faixaPendente(tx, a)
    const ng = ngQueResponde(AUTORIZADA)
    const { ambienteEmissao: _sem, ...semAmbiente } = avisoDe(f.idExterno)
    const corpos = [
      { tipo: 'NF-e', empresaId: 'emp-1', nfeId: f.idExterno, nfeStatus: 'Autorizada' },
      {}, 'isto nao e json', avisoDe('faixa-que-nao-existe'), avisoDe(f.idExterno, { ambienteEmissao: 'Producao' }), semAmbiente,
    ]
    const escrito = consoleDe(t)

    for (const corpo of corpos) assert.equal((await receber(tx, corpo, { consultar: ng.consultar })).status, 200, JSON.stringify(corpo))
    assert.equal((await f.linha()).situacao, 'pendente')
    assert.equal(ng.chamadas.length, 0)
    const motivos = ['aviso com tipo', 'corpo desconhecido', 'corpo desconhecido', 'id desconhecido', 'ambiente diferente', 'ambiente diferente']
    assert.deepEqual(escrito(), linhasDoAviso(...motivos.map(m => `ignorado: ${m}`)))
  })
})

test('aviso repetido de linha já resolvida: 200, sem consultar, linha intacta', async t => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000066001')
    const f = await faixaPendente(tx, a)
    await m.gravarResultadoDaInutilizacao(tx, { id: f.id, grupoId: a.grupoId }, { status: 'Autorizada', motivoStatus: null, protocolo: 'P-GRAVADO' })
    const antes = await f.linha()
    const ng = ngQueResponde({ status: 'Negada', motivoStatus: 'nao devia consultar', protocolo: null })
    const escrito = consoleDe(t)

    assert.equal((await receber(tx, avisoDe(f.idExterno), { consultar: ng.consultar })).status, 200)
    assert.deepEqual(await f.linha(), antes)
    assert.equal(ng.chamadas.length, 0)
    assert.deepEqual(escrito(), linhasDoAviso('situação: autorizada'))
  })
})

test('aviso de CNPJ sem credencial ou com a credencial noutro ambiente: 200 e segue pendente', async t => {
  await emTransacaoDesfeita(async tx => {
    const sem = await semearContaFaixa(tx, 'S', '00000000066003')
    const outro = await semearContaFaixa(tx, 'P', '00000000066004')
    const fSem = await faixaPendente(tx, sem)
    const fOutro = await faixaPendente(tx, outro)
    await tx.execute(sql`delete from notagateway_config where grupo_id = ${sem.grupoId}`)
    await tx.execute(sql`update notagateway_config set ambiente = 'Producao' where grupo_id = ${outro.grupoId}`)
    const ng = ngQueResponde(AUTORIZADA)
    const escrito = consoleDe(t)

    assert.equal((await receber(tx, avisoDe(fSem.idExterno), { consultar: ng.consultar })).status, 200)
    assert.equal((await receber(tx, avisoDe(fOutro.idExterno), { consultar: ng.consultar })).status, 200)
    assert.equal((await fSem.linha()).situacao, 'pendente')
    assert.equal((await fOutro.linha()).situacao, 'pendente')
    assert.equal(ng.chamadas.length, 0)
    const semCredencial = 'ignorado: CNPJ sem credencial no ambiente da inutilização'
    assert.deepEqual(escrito(), linhasDoAviso(semCredencial, semCredencial))
  })
})

test('aviso de NF do CNPJ B em grupo de 2 CNPJs: a consulta vai à NG com a empresa da B (S39)', async t => {
  await emTransacaoDesfeita(async tx => {
    const { cifrar } = await import('@/lib/cripto')
    const a = await semearConta(tx, 'A', '00000000066010')
    const nota = await semearNotaNegada(tx, a.grupoId, 966010, '974')
    const cnpjB = await semearSegundoCnpj(tx, a.grupoId)
    await tx.execute(sql`update notas_fiscais_saida set cnpj_grupo_id = ${cnpjB} where id = ${nota}`)
    await tx.execute(sql`update notagateway_config set cnpj_grupo_id = ${cnpjB}, token = ${cifrar('tok-cifrado')}, empresa_id = 'emp-B' where grupo_id = ${a.grupoId}`)
    assert.ok((await m.prepararInutilizacao(tx, a.socio, nota, JUSTIFICATIVA)).ok)
    const [pedido] = await inutilizacoes(tx, nota)
    const ng = ngQueResponde(AUTORIZADA)
    const escrito = consoleDe(t)

    assert.equal((await receber(tx, avisoDe(pedido.id_externo), { consultar: ng.consultar })).status, 200)
    assert.deepEqual(ng.chamadas, [{ empresaId: 'emp-B', idExterno: pedido.id_externo }])
    assert.equal((await inutilizacoes(tx, nota))[0].situacao, 'autorizada')
    assert.deepEqual(escrito(), linhasDoAviso('situação: autorizada'))
  })
})

test('aviso de linha do CNPJ B com a credencial só do CNPJ A: 200, segue pendente e a NG não é chamada (S39)', async t => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', cnpjDeTeste())
    const cnpjA = await cnpjIdDoGrupo(tx, a.grupoId)
    const nota = await semearNotaNegada(tx, a.grupoId, 966030, '974')
    const cnpjB = await semearSegundoCnpj(tx, a.grupoId)
    await tx.execute(sql`update notas_fiscais_saida set cnpj_grupo_id = ${cnpjB} where id = ${nota}`)
    // A credencial fica no CNPJ B só para o pedido ser aceito; depois volta para o A, e a linha do B fica sem credencial.
    await tx.execute(sql`update notagateway_config set cnpj_grupo_id = ${cnpjB} where grupo_id = ${a.grupoId}`)
    assert.ok((await m.prepararInutilizacao(tx, a.socio, nota, JUSTIFICATIVA)).ok)
    const [pedido] = await inutilizacoes(tx, nota)
    await tx.execute(sql`update notagateway_config set cnpj_grupo_id = ${cnpjA} where grupo_id = ${a.grupoId}`)
    const ng = ngQueResponde(AUTORIZADA)
    const escrito = consoleDe(t)

    assert.equal((await receber(tx, avisoDe(pedido.id_externo), { consultar: ng.consultar })).status, 200)
    assert.equal(ng.chamadas.length, 0)
    assert.equal((await inutilizacoes(tx, nota))[0].situacao, 'pendente')
    assert.deepEqual(escrito(), linhasDoAviso('ignorado: CNPJ sem credencial no ambiente da inutilização'))
  })
})

test('aviso de linha sem CNPJ gravado: 200 com a frase de linha sem CNPJ, sem consultar a NG, e segue pendente (S39b)', async t => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000066020')
    const nota = await semearNotaNegada(tx, a.grupoId, 966020, '974')
    assert.ok((await m.prepararInutilizacao(tx, a.socio, nota, JUSTIFICATIVA)).ok)
    const [pedido] = await inutilizacoes(tx, nota)
    await tx.execute(sql`update notas_fiscais_saida_inutilizacoes set cnpj_grupo_id = null where id = ${pedido.id}`)
    const ng = ngQueResponde(AUTORIZADA)
    const escrito = consoleDe(t)

    assert.equal((await receber(tx, avisoDe(pedido.id_externo), { consultar: ng.consultar })).status, 200)
    assert.equal(ng.chamadas.length, 0)
    assert.equal((await inutilizacoes(tx, nota))[0].situacao, 'pendente')
    assert.deepEqual(escrito(), linhasDoAviso('ignorado: linha sem CNPJ gravado'))
  })
})

test('aviso de pendente: grava o que a consulta devolveu, não o corpo; o console tem só o resultado', async t => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000066001', 'Homologacao', 'emp-A')
    const autorizada = await faixaPendente(tx, a, CHAVE_1)
    const negada = await faixaPendente(tx, a, CHAVE_2)
    const recusa = { status: 'Negada', motivoStatus: '241 - Rejeicao: Um numero da faixa ja foi utilizado', protocolo: null }
    const escrito = consoleDe(t)

    // O corpo diz Negada com motivo e protocolo próprios; a consulta diz Autorizada (e vice-versa).
    assert.equal((await receber(tx, avisoDe(autorizada.idExterno), { consultar: ngQueResponde(AUTORIZADA).consultar })).status, 200)
    assert.equal((await receber(tx, avisoDe(negada.idExterno, { status: 'Autorizada', motivoStatus: null }), { consultar: ngQueResponde(recusa).consultar })).status, 200)

    const [la, ln] = [await autorizada.linha(), await negada.linha()]
    assert.deepEqual([la.situacao, la.status, la.motivo_status, la.protocolo], ['autorizada', 'Autorizada', null, AUTORIZADA.protocolo])
    assert.deepEqual([ln.situacao, ln.status, ln.motivo_status, ln.protocolo], ['negada', 'Negada', recusa.motivoStatus, null])
    assert.deepEqual(escrito(), linhasDoAviso('situação: autorizada', 'situação: negada'))
  })
})

test('aviso com a consulta ainda pendente (Processando, ou 404 dentro do prazo): 500 para a NG reenviar, e a linha segue pendente (decisão do Luis)', async t => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000066001')
    const processando = await faixaPendente(tx, a, CHAVE_1)
    const naoAchada = await faixaPendente(tx, a, CHAVE_2)
    const antesN = await naoAchada.linha()
    const { MINUTOS_PARA_DESCARTAR } = await import('@/lib/notagateway/status')
    const noPrazo = new Date(new Date(antesN.criado_em).getTime() + (MINUTOS_PARA_DESCARTAR - 1) * 60_000)
    const escrito = consoleDe(t)

    const r1 = await receber(tx, avisoDe(processando.idExterno), { consultar: ngQueResponde({ status: 'Processando', motivoStatus: null, protocolo: null }).consultar })
    const r2 = await receber(tx, avisoDe(naoAchada.idExterno), { consultar: ngQueResponde(null).consultar, agora: noPrazo })

    assert.deepEqual([r1.status, r2.status], [500, 500])
    const p = await processando.linha()
    assert.deepEqual([p.situacao, p.status, p.protocolo], ['pendente', 'Processando', null])
    assert.deepEqual(await naoAchada.linha(), antesN)
    assert.deepEqual(escrito(), linhasDoAviso('ainda pendente na consulta: a NG reenvia', 'ainda pendente na consulta: a NG reenvia'))
  })
})

test('aviso com a consulta à NG lançando erro ou a configuração sem ler: 500, segue pendente, console sem a mensagem', async t => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000066001', 'Homologacao', 'emp-A')
    const f = await faixaPendente(tx, a)
    const ngFora: Consultar = async () => { throw new Error('Falha ao consultar a inutilização: segredo emp-A') }
    const configQuebrada: typeof m.configDoAmbiente = async () => { throw new Error('chave errada token-A') }
    const escrito = consoleDe(t)

    assert.equal((await receber(tx, avisoDe(f.idExterno), { consultar: ngFora })).status, 500)
    assert.equal((await receber(tx, avisoDe(f.idExterno), { consultar: ngQueResponde(AUTORIZADA).consultar, config: configQuebrada })).status, 500)
    assert.equal((await f.linha()).situacao, 'pendente')
    assert.deepEqual(escrito(), linhasDoAviso('falha passageira (Error)', 'falha passageira (Error)'))
  })
})

test('isolamento: aviso com id da Conta A e grupo/empresa da B no corpo muda só a da A, com a credencial da A', async t => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaFaixa(tx, 'A', '00000000066001', 'Homologacao', 'emp-A')
    const b = await semearContaFaixa(tx, 'B', '00000000066002', 'Homologacao', 'emp-B')
    const fA = await faixaPendente(tx, a)
    const fB = await faixaPendente(tx, b)
    const ng = ngQueResponde(AUTORIZADA)
    const escrito = consoleDe(t)

    const forjado = avisoDe(fA.idExterno, { grupoId: b.grupoId, empresaId: 'emp-B' })
    assert.equal((await receber(tx, forjado, { consultar: ng.consultar })).status, 200)

    assert.equal((await fA.linha()).situacao, 'autorizada')
    assert.equal((await fB.linha()).situacao, 'pendente')
    assert.deepEqual(ng.chamadas, [{ empresaId: 'emp-A', idExterno: fA.idExterno }])
    assert.deepEqual(escrito(), linhasDoAviso('situação: autorizada'))
  })
})

// Devolução (#706): a NF de devolução é nota de entrada na série do emitente e ocupa o número como a nota de saída.
let cnpjSeq = 700000
const cnpjNovo = () => `00000000${++cnpjSeq}`
const MENSAGEM_NUMERO = (n: string) => `O número ${n} está em outra nota deste CNPJ (autorizada, cancelada, denegada ou em andamento). Não há o que inutilizar.`

async function semearDevolucao(tx: Tx, origemId: string, grupoId: string, vendaNumero: number,
  { status = 'Autorizada', numero = '77', serie = '1', ambiente = 'Homologacao', motivo = null }: { status?: string; numero?: string; serie?: string; ambiente?: string; motivo?: string | null } = {}) {
  await tx.execute(sql`insert into notas_fiscais_devolucao (nota_original_id, grupo_id, venda_numero, cliente_nome, id_externo, ambiente, status, motivo_status, numero, serie, motivo, payload)
    values (${origemId}, ${grupoId}, ${vendaNumero}, 'Cliente', ${`in706-dev-${vendaNumero}`}, ${ambiente}, ${status}, ${motivo}, ${numero}, ${serie}, 'devolução do cliente', '{}'::jsonb)`)
}

test('devolução autorizada com o número da nota recusada: o pedido recusa, e a lista mostra o mesmo bloqueio (#706 C6)', async () => {
  await emTransacaoDesfeita(async tx => {
    const { anexarSituacaoDeInutilizacao, listarNotasEmitidas } = await import('@/lib/queries/notas-emitidas')
    const { hojeBrt } = await import('@/lib/data-venda')
    const a = await semearConta(tx, 'D1', cnpjNovo())
    const recusada = await semearNotaNegada(tx, a.grupoId, 950500, '77')
    const origem = await semearNota(tx, a.grupoId, 950501, { status: 'Autorizada', numero: '900' })
    await semearDevolucao(tx, origem, a.grupoId, 950502, { status: 'Autorizada' })

    assert.deepEqual(await m.prepararInutilizacao(tx, a.socio, recusada, JUSTIFICATIVA), { ok: false, erro: MENSAGEM_NUMERO('77') })
    assert.equal((await inutilizacoes(tx, recusada)).length, 0, 'nada gravado')

    const filtro = { grupoId: a.grupoId, contaId: a.socio.contaId, ambiente: 'Homologacao' as const, de: '2000-01-01', ate: hojeBrt() }
    const notas = await listarNotasEmitidas(filtro, tx)
    const lista = await anexarSituacaoDeInutilizacao(notas, filtro, tx)
    assert.equal(lista.find(n => n.id === recusada)!.inutilizacao.tipo, 'numero_usado')
  })
})

test('devolução com o número da recusada: Cancelada e Denegada ocupam; Negada comum e Descartada não (#706 C6)', async () => {
  await emTransacaoDesfeita(async tx => {
    const casos = [
      { status: 'Cancelada', motivo: null, ocupa: true },
      { status: 'Denegada', motivo: '301 - Uso Denegado', ocupa: true },
      { status: 'Negada', motivo: '225 - Falha no schema', ocupa: false },
      { status: 'Descartada', motivo: null, ocupa: false },
    ]
    for (const [i, caso] of casos.entries()) {
      const a = await semearConta(tx, `D2${i}`, cnpjNovo())
      const recusada = await semearNotaNegada(tx, a.grupoId, 950510 + i * 10, '77')
      const origem = await semearNota(tx, a.grupoId, 950511 + i * 10, { status: 'Autorizada', numero: '900' })
      await semearDevolucao(tx, origem, a.grupoId, 950512 + i * 10, { status: caso.status, motivo: caso.motivo })
      const r = await m.prepararInutilizacao(tx, a.socio, recusada, JUSTIFICATIVA)
      assert.deepEqual(r.ok ? 'pode' : r.erro, caso.ocupa ? MENSAGEM_NUMERO('77') : 'pode', caso.status)
    }
  })
})

test('devolução de outro grupo da mesma Conta, de outra Conta, de outra série ou de produção não ocupa o número (#706 C6, C4)', async () => {
  await emTransacaoDesfeita(async tx => {
    const cenarios = ['grupo irmão', 'outra Conta', 'outra série', 'produção'] as const
    for (const [i, nome] of cenarios.entries()) {
      const a = await semearConta(tx, `D3${i}`, cnpjNovo())
      const recusada = await semearNotaNegada(tx, a.grupoId, 950600 + i * 10, '77')
      const origem = await semearNota(tx, a.grupoId, 950601 + i * 10, { status: 'Autorizada', numero: '900' })
      let grupoDaDevolucao = a.grupoId
      let serie = '1'
      let ambiente = 'Homologacao'
      if (nome === 'grupo irmão') {
        const [irmao] = await linhas(tx, sql`insert into grupos (nome, cnpj, conta_id) values ('IN706 irmão', ${cnpjNovo()}, ${a.socio.contaId}) returning id`)
        grupoDaDevolucao = irmao.id as string
      } else if (nome === 'outra Conta') {
        grupoDaDevolucao = (await semearConta(tx, 'D3B', cnpjNovo())).grupoId
      } else if (nome === 'outra série') {
        serie = '2'
      } else {
        ambiente = 'Producao'
      }
      const origemDaOutra = nome === 'grupo irmão' || nome === 'outra Conta' ? await semearNota(tx, grupoDaDevolucao, 950602 + i * 10, { status: 'Autorizada', numero: '900' }) : origem
      await semearDevolucao(tx, origemDaOutra, grupoDaDevolucao, 950603 + i * 10, { status: 'Autorizada', serie, ambiente })
      const r = await m.prepararInutilizacao(tx, a.socio, recusada, JUSTIFICATIVA)
      assert.equal(r.ok, true, nome)
    }
  })
})

test('série "001" da devolução e "1" da nota: é a mesma série, e o número ocupado recusa (#706 C6)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'D4', cnpjNovo())
    const recusada = await semearNotaNegada(tx, a.grupoId, 950700, '77')
    const origem = await semearNota(tx, a.grupoId, 950701, { status: 'Autorizada', numero: '900' })
    await semearDevolucao(tx, origem, a.grupoId, 950702, { status: 'Autorizada', numero: '077', serie: '001' })
    assert.deepEqual(await m.prepararInutilizacao(tx, a.socio, recusada, JUSTIFICATIVA), { ok: false, erro: MENSAGEM_NUMERO('77') })
  })
})

