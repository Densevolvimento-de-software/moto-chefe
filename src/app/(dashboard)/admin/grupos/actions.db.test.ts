// Teste de banco: credencial do Mercado Pago no Editar Grupo (#51, PR5) e recusas que voltam como valor
// (#404). Fronteira simulada: sessão, next/cache e a rede do Mercado Pago (fetch do /users/me); grupo,
// credencial cifrada e transação rodam no Postgres descartável. Conta já ligada a outro grupo: mesma frase e
// nada grava (barrada pela consulta antes do insert; a corrida que cai no índice único não é reproduzida aqui).
import { after, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, cnpjIdDoGrupo, idDoInsert, semearContaBase, semearContaVazia, semearGrupo, semearSegundoCnpj, semearUsuario, type Base } from '@/test/semear-conta'
import { FRASE_GRUPO_COM_VARIOS_CNPJS } from '@/lib/grupo-cnpj'
import { formatarCpfCnpj } from '@/lib/documento'

const CNPJ_VALIDO = '11111111000111'
const FRASE_CNPJ_REPETIDO = 'Este CNPJ já está em outro grupo. Cada CNPJ fica em um grupo só.'
const valor = <T,>(p: Promise<T>) => p.catch((e: Error) => ({ lancou: e.message }))

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)
// A conta da mensalidade vem do shell se estiver exportada; os cenários aqui não dependem dela.
delete process.env.MP_ACCESS_TOKEN

// mcp.ai falso (fronteira de fora): responde por chave (a URL carrega o segredo) e anota quais chaves foram usadas.
const MCP_FALSO = 'https://api.mcp.ai/'
const chavesUsadas: string[] = []
let mcpFalha = false
const contasDaChave = new Map<string, { bank: unknown[]; credit: unknown[] }>()
const sse = (corpo: unknown, sessao?: string) => new Response(`event: message\ndata: ${JSON.stringify(corpo)}\n\n`, { headers: sessao ? { 'mcp-session-id': sessao } : {} })
function mcpFalso(chave: string, init?: RequestInit): Response {
  chavesUsadas.push(chave)
  const corpo = JSON.parse(String(init?.body ?? '{}')) as { id: number; method: string; params?: { arguments?: { type?: string } } }
  if (mcpFalha) return sse({ jsonrpc: '2.0', id: corpo.id, error: { message: `recusou ${chave}` } })
  if (corpo.method === 'initialize') return sse({ jsonrpc: '2.0', id: corpo.id, result: {} }, 's1')
  const contas = contasDaChave.get(chave) ?? { bank: [], credit: [] }
  const results = corpo.params?.arguments?.type === 'CREDIT' ? contas.credit : contas.bank
  return sse({ jsonrpc: '2.0', id: corpo.id, result: { content: [{ text: JSON.stringify({ results }) }] } })
}

let sessao: Record<string, unknown> = {}
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => sessao } }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => {} } }),
]

// /users/me: cada token responde a sua conta; token desconhecido = 401.
const contasNoMp = new Map<string, { id: number; nickname: string; tags: string[]; identification?: { type: string; number: string } }>()
let chamadasMp = 0
const fetchOriginal = globalThis.fetch
before(() => {
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    if (String(_url).startsWith(MCP_FALSO)) return mcpFalso(String(_url), init)
    chamadasMp++
    const token = String((init?.headers as Record<string, string>).Authorization).replace('Bearer ', '')
    const conta = contasNoMp.get(token)
    return { ok: !!conta, status: conta ? 200 : 401, json: async () => conta ?? { message: 'unauthorized' } } as Response
  }) as typeof fetch
})

let db: typeof import('@/lib/db')['db']
let execRows: typeof import('@/lib/db')['execRows']
let acoes: typeof import('./actions')
let FRASES_MP: typeof import('@/lib/mercadopago/frases')['FRASES_MP']
before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  acoes = await import('./actions')
  ;({ FRASES_MP } = await import('@/lib/mercadopago/frases'))
})
after(async () => {
  globalThis.fetch = fetchOriginal
  for (const m of mocks) m.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})
beforeEach(() => { chamadasMp = 0; chavesUsadas.length = 0; mcpFalha = false })

/** Token novo no MP, de uma conta nova (id único: os arquivos do test:db rodam em paralelo). */
function tokenDeConta(o: { tags?: string[]; documento?: string } = {}) {
  const token = `APP_USR-${randomUUID()}-${randomUUID()}`
  const id = Math.floor(Math.random() * 1e12) + 1e11
  contasNoMp.set(token, {
    id, nickname: 'LOJA FICTICIA', tags: o.tags ?? ['normal'],
    ...(o.documento ? { identification: { type: 'CNPJ', number: o.documento } } : {}),
  })
  return { token, userId: String(id) }
}

async function conta(nome: string): Promise<Base & { adminId: string; auxId: string }> {
  const suf = randomUUID()
  const base = await semearContaBase(db, { prefixo: 'MPCRED', nome: `${nome} ${suf}`, cnpj: cnpjDeTeste() })
  const adminId = await semearUsuario(db, base, { papel: 'admin_geral' })
  const auxId = await semearUsuario(db, base, { papel: 'aux_adm' })
  return { ...base, adminId, auxId }
}
const comoAdmin = (c: { adminId: string }) => { sessao = { id: c.adminId, papel: 'admin_geral' } }

const dadosDoGrupo = async (grupoId: string) => (await execRows(sql`select nome, cnpj from grupos where id = ${grupoId}`))[0] as { nome: string; cnpj: string }
const siglaDo = async (grupoId: string) => (await execRows(sql`select sigla from grupos where id = ${grupoId}`))[0].sigla as string | null
const editar = async (grupoId: string, extra: Record<string, unknown>) => {
  const g = await dadosDoGrupo(grupoId)
  return acoes.editarGrupoAction(grupoId, { nome: g.nome, cnpj: g.cnpj, ativo: true, ...extra })
}
const config = async (grupoId: string) => (await execRows(sql`select token, user_id, atualizado_por, ultima_importacao_em,
  ultimo_resumo, ultima_falha_em, ultima_falha_erro, titular_documento from mercadopago_config where grupo_id = ${grupoId}`))[0]

test('admin_geral grava o token cifrado e a conta do /users/me; a lista leva só "conectado" e o final', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const { token, userId } = tokenDeConta()
  assert.deepEqual(await editar(a.grupoId, { mpToken: token }), { ok: true, dados: { aviso: null } })
  const c = await config(a.grupoId)
  assert.equal(c.user_id, userId)
  assert.equal(c.atualizado_por, a.adminId)
  assert.notEqual(c.token, token)
  assert.equal(String(c.token).includes(token), false)

  const linha = (await acoes.listarGruposAction()).find(g => g.id === a.grupoId)!
  assert.deepEqual([linha.mpConectado, linha.mpFinal], [true, userId.slice(-3)])
  const serializado = JSON.stringify(linha)
  assert.equal(serializado.includes(userId), false)
  assert.equal(serializado.includes(String(c.token)), false)
})

test('campo vazio mantém a credencial sem chamar o Mercado Pago; remover apaga', async () => {
  const a = await conta('A')
  comoAdmin(a)
  await editar(a.grupoId, { mpToken: tokenDeConta().token })
  const antes = await config(a.grupoId)
  chamadasMp = 0
  assert.deepEqual(await editar(a.grupoId, { mpToken: '' }), { ok: true, dados: { aviso: null } })
  assert.equal(chamadasMp, 0)
  assert.deepEqual(await config(a.grupoId), antes)

  assert.equal((await editar(a.grupoId, { mpRemover: true })).ok, true)
  assert.equal(await config(a.grupoId), undefined)
})

// #891: o servidor não confia no navegador.
test('pedido forjado: conta, autor e grupo saem do servidor, nunca dos campos a mais', async () => {
  const a = await conta('A')
  const b = await conta('B')
  comoAdmin(a)
  const { token, userId } = tokenDeConta()
  const r = await editar(a.grupoId, { mpToken: token, userId: 'forjado', user_id: 'forjado', atualizadoPor: b.adminId, grupoId: b.grupoId })
  assert.equal(r.ok, true)
  const c = await config(a.grupoId)
  assert.deepEqual([c.user_id, c.atualizado_por], [userId, a.adminId])
  assert.equal(await config(b.grupoId), undefined)
})

test('criar grupo com token forjado não grava credencial do Mercado Pago', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const nome = `MPCRED novo ${randomUUID()}`
  const r = await acoes.criarGrupoAction({ nome, cnpj: cnpjDeTeste(), ativo: true, mpToken: tokenDeConta().token } as Parameters<typeof acoes.criarGrupoAction>[0])
  assert.deepEqual(r, { ok: true, dados: undefined })
  const [novo] = await execRows(sql`select g.id, c.grupo_id as cfg from grupos g left join mercadopago_config c on c.grupo_id = g.id where g.nome = ${nome}`)
  assert.equal(novo.cfg, null)
  assert.equal(chamadasMp, 0)
})

test('a conta do Mercado Pago já ligada a um grupo de outra Conta: mesma frase, e nada do grupo muda', async () => {
  const a = await conta('A')
  const b = await conta('B')
  comoAdmin(a)
  const { token } = tokenDeConta()
  await editar(b.grupoId, { mpToken: token })
  const r = await acoes.editarGrupoAction(a.grupoId, { nome: 'Nome novo que não grava', cnpj: (await dadosDoGrupo(a.grupoId)).cnpj, ativo: true, mpToken: token })
  assert.deepEqual(r, { ok: false, erro: FRASES_MP.jaLigada })
  assert.notEqual((await dadosDoGrupo(a.grupoId)).nome, 'Nome novo que não grava')
  assert.equal(await config(a.grupoId), undefined)
})

test('token recusado pelo Mercado Pago volta como frase (não como erro lançado) e nada grava', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const r = await editar(a.grupoId, { mpToken: `APP_USR-${randomUUID()}-desconhecido` })
  assert.deepEqual(r, { ok: false, erro: FRASES_MP.recusado })
  assert.equal(await config(a.grupoId), undefined)
})

// #404: com throw, o build de produção troca a frase por "Minified React error #441".
// #626: CNPJ do grupo com 13 ou 15 números: a action responde com a frase e nenhum grupo grava esse CNPJ.
test('CNPJ do grupo com 13 ou 15 números: a action recusa com a frase, na criação e na edição, e nada grava', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const antes = (await dadosDoGrupo(a.grupoId)).cnpj
  const frase = { ok: false, erro: 'CNPJ precisa ter 14 números (com ou sem pontos, barra e traço).' }
  const treze = CNPJ_VALIDO.slice(0, 13)
  const quinze = `${CNPJ_VALIDO}2`
  assert.deepEqual(await valor(acoes.criarGrupoAction({ nome: 'X', cnpj: treze, ativo: true })), frase)
  assert.deepEqual(await valor(acoes.criarGrupoAction({ nome: 'X', cnpj: quinze, ativo: true })), frase)
  assert.deepEqual(await valor(acoes.editarGrupoAction(a.grupoId, { nome: 'X', cnpj: treze, ativo: true })), frase)
  assert.equal((await dadosDoGrupo(a.grupoId)).cnpj, antes)
  assert.equal((await execRows(sql`select id from grupos where cnpj in (${treze}, ${quinze})`)).length, 0)
})

test('recusas de criar e editar voltam como valor: nome vazio, Conta inexistente, grupo inexistente', async () => {
  const a = await conta('A')
  comoAdmin(a)
  assert.deepEqual(await valor(acoes.criarGrupoAction({ nome: ' ', cnpj: CNPJ_VALIDO, ativo: true })), { ok: false, erro: 'Nome obrigatório' })
  assert.deepEqual(await valor(acoes.criarGrupoAction({ nome: 'X', cnpj: CNPJ_VALIDO, ativo: true, contaId: randomUUID() })), { ok: false, erro: 'Conta não encontrada' })
  assert.deepEqual(await valor(acoes.editarGrupoAction(a.grupoId, { nome: 'X', cnpj: '', ativo: true })), { ok: false, erro: 'CNPJ obrigatório' })
  chamadasMp = 0
  for (const id of [randomUUID(), 'nao-e-uuid']) {
    assert.deepEqual(await valor(acoes.editarGrupoAction(id, { nome: 'X', cnpj: CNPJ_VALIDO, ativo: true, mpToken: tokenDeConta().token })), { ok: false, erro: 'Grupo não encontrado' })
  }
  assert.equal(chamadasMp, 0)
  assert.deepEqual(await valor(acoes.editarGrupoAction(a.grupoId, { nome: 'X', cnpj: CNPJ_VALIDO, ativo: true, mcpaiEndpointUrl: 'http://x' })),
    { ok: false, erro: 'A chave do mcp.ai precisa ser a URL do endpoint, começando com https://' })
})

test('quem não é admin_geral é recusado no início, sem chamar o Mercado Pago', async () => {
  const a = await conta('A')
  for (const papel of ['aux_adm', 'admin_socio']) {
    sessao = { id: a.auxId, papel }
    assert.deepEqual(await editar(a.grupoId, { mpToken: tokenDeConta().token }), { ok: false, erro: 'Acesso restrito ao Admin Geral' })
  }
  assert.equal(chamadasMp, 0)
  assert.equal(await config(a.grupoId), undefined)
})

test('token novo apaga a falha da última rodada; outra conta apaga também o resumo e a hora', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const primeira = tokenDeConta()
  await editar(a.grupoId, { mpToken: primeira.token })
  const marcarRodadas = () => db.execute(sql`update mercadopago_config set ultima_importacao_em = now(), ultimo_resumo = '{"pendentes":1}'::jsonb,
    ultima_falha_em = now(), ultima_falha_erro = 'falhou' where grupo_id = ${a.grupoId}`)

  // Outro token da mesma conta: o resumo segue, a falha some.
  await marcarRodadas()
  const mesmaConta = `APP_USR-${randomUUID()}-mesma-conta`
  contasNoMp.set(mesmaConta, contasNoMp.get(primeira.token)!)
  await editar(a.grupoId, { mpToken: mesmaConta })
  let c = await config(a.grupoId)
  assert.deepEqual([c.ultimo_resumo, c.ultima_falha_em, c.ultima_falha_erro], [{ pendentes: 1 }, null, null])
  assert.notEqual(c.ultima_importacao_em, null)

  // Conta diferente: nada da antiga fica.
  await marcarRodadas()
  const outra = tokenDeConta()
  await editar(a.grupoId, { mpToken: outra.token })
  c = await config(a.grupoId)
  assert.deepEqual([c.user_id, c.ultima_importacao_em, c.ultimo_resumo, c.ultima_falha_em, c.ultima_falha_erro], [outra.userId, null, null, null, null])
})

// Decisão do Luis (#51): o aviso de CNPJ fica guardado e aparece no diálogo; a lista compara na hora e manda só o booleano.
test('titular de outro CNPJ: grava só os dígitos, a lista avisa sem mandar o documento e acompanha a edição do CNPJ', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const digitos = cnpjDeTeste()
  const outro = formatarCpfCnpj(digitos)
  const { token } = tokenDeConta({ documento: outro })
  const r = await editar(a.grupoId, { mpToken: token })
  assert.equal(r.ok && r.dados.aviso, FRASES_MP.outroCnpj)
  assert.equal((await config(a.grupoId)).titular_documento, digitos)

  const linha = async () => (await acoes.listarGruposAction()).find(g => g.id === a.grupoId)!
  assert.equal((await linha()).mpOutroCnpj, true)
  assert.equal(JSON.stringify(await linha()).includes(digitos), false)
  assert.equal(JSON.stringify(await linha()).includes(outro), false)

  // O grupo passa a ter o CNPJ do titular: o aviso some sem gravar a credencial de novo.
  await editar(a.grupoId, { cnpj: outro })
  assert.equal((await linha()).mpOutroCnpj, false)
})

test('Mercado Pago sem o documento do titular: grava nulo e não avisa', async () => {
  const a = await conta('A')
  comoAdmin(a)
  await editar(a.grupoId, { mpToken: tokenDeConta().token })
  assert.equal((await config(a.grupoId)).titular_documento, null)
  assert.equal((await acoes.listarGruposAction()).find(g => g.id === a.grupoId)!.mpOutroCnpj, false)
})

// #632 (Q7): grupo sem CNPJ não tem com qual comparar o titular da credencial: a lista não avisa.
test('grupo sem CNPJ com credencial do Mercado Pago de qualquer titular: a lista não avisa de outro CNPJ', async () => {
  comoAdmin(await conta('A'))
  const contaId = await semearContaVazia(db, { prefixo: 'MPCRED', nome: `Sem CNPJ ${randomUUID()}` })
  const grupoId = await idDoInsert(db, sql`insert into grupos (nome, cnpj, conta_id) values (${`MPCRED Sem CNPJ ${randomUUID()}`}, null, ${contaId}) returning id`)
  try {
    await db.execute(sql`insert into mercadopago_config (grupo_id, token, user_id, titular_documento)
      values (${grupoId}, 'cifrado-de-teste', ${tokenDeConta().userId}, ${cnpjDeTeste()})`)

    const linha = (await acoes.listarGruposAction()).find(g => g.id === grupoId)!
    assert.equal(linha.mpConectado, true)
    assert.equal(linha.mpOutroCnpj, false)
  } finally {
    await db.execute(sql`delete from grupos where id = ${grupoId}`)
    await db.execute(sql`delete from contas where id = ${contaId}`)
  }
})

// #236: contas de outro CNPJ liberadas para a tela PIX. Só grupo com chave própria do mcp.ai.
const CHAVE_PROPRIA = 'https://api.mcp.ai/ficticia/token-ficticio-0001'
const idsPix = async (grupoId: string) => ((await execRows(sql`select mcpai_contas_pix_ids as ids from grupos where id = ${grupoId}`))[0] as { ids: string[] }).ids
const comChavePropria = async (grupoId: string) => { assert.equal((await editar(grupoId, { mcpaiEndpointUrl: CHAVE_PROPRIA })).ok, true) }

test('admin_geral libera ids em grupo com chave própria; a lista devolve os ids e nunca a chave', async () => {
  const a = await conta('A')
  comoAdmin(a)
  await comChavePropria(a.grupoId)
  assert.deepEqual(await editar(a.grupoId, { mcpaiContasPix: 'conta-1, conta-2' }), { ok: true, dados: { aviso: null } })
  assert.deepEqual(await idsPix(a.grupoId), ['conta-1', 'conta-2'])
  const linha = (await acoes.listarGruposAction()).find(g => g.id === a.grupoId)!
  assert.deepEqual(linha.mcpaiContasPixIds, ['conta-1', 'conta-2'])
  assert.equal(JSON.stringify(linha).includes('token-ficticio-0001'), false)
})

test('grupo sem chave própria (usa a global da env): recusa os ids e nada grava', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const antes = await dadosDoGrupo(a.grupoId)
  const r = await acoes.editarGrupoAction(a.grupoId, { nome: 'Nome que não grava', cnpj: antes.cnpj, ativo: true, mcpaiContasPix: 'conta-1' })
  assert.equal(r.ok, false)
  assert.match(r.ok ? '' : r.erro, /chave própria/)
  assert.deepEqual(await idsPix(a.grupoId), [])
  assert.equal((await dadosDoGrupo(a.grupoId)).nome, antes.nome)
})

test('pedido forjado: usuário da Conta B não grava ids no grupo da Conta A', async () => {
  const a = await conta('A')
  const b = await conta('B')
  comoAdmin(a)
  await comChavePropria(a.grupoId)
  for (const papel of ['aux_adm', 'admin_socio']) {
    sessao = { id: b.auxId, papel }
    assert.deepEqual(await editar(a.grupoId, { mcpaiContasPix: 'conta-de-a' }), { ok: false, erro: 'Acesso restrito ao Admin Geral' })
  }
  assert.deepEqual(await idsPix(a.grupoId), [])
  assert.deepEqual(await idsPix(b.grupoId), [])
})

test('pedido forjado: campos a mais (grupo, conta e o nome da coluna) não mudam o grupo de outra Conta', async () => {
  const a = await conta('A')
  const b = await conta('B')
  comoAdmin(a)
  await comChavePropria(a.grupoId)
  await comChavePropria(b.grupoId)
  const r = await editar(a.grupoId, { mcpaiContasPix: 'so-da-a', mcpaiContasPixIds: ['forjado'], grupoId: b.grupoId, contaId: b.contaId })
  assert.equal(r.ok, true)
  assert.deepEqual(await idsPix(a.grupoId), ['so-da-a'])
  assert.deepEqual(await idsPix(b.grupoId), [])
  assert.equal((await execRows(sql`select conta_id from grupos where id = ${a.grupoId}`))[0].conta_id, a.contaId)
})

test('campo vazio apaga os ids; campo ausente não mexe', async () => {
  const a = await conta('A')
  comoAdmin(a)
  await comChavePropria(a.grupoId)
  await editar(a.grupoId, { mcpaiContasPix: 'conta-1' })
  await editar(a.grupoId, { nome: 'Outro nome' })
  assert.deepEqual(await idsPix(a.grupoId), ['conta-1'])
  await editar(a.grupoId, { mcpaiContasPix: '' })
  assert.deepEqual(await idsPix(a.grupoId), [])
})

test('remover a chave apaga os ids junto; remover e mandar ids no mesmo pedido é recusado', async () => {
  const a = await conta('A')
  comoAdmin(a)
  await comChavePropria(a.grupoId)
  await editar(a.grupoId, { mcpaiContasPix: 'conta-1' })
  const recusa = await editar(a.grupoId, { mcpaiRemover: true, mcpaiContasPix: 'conta-1' })
  assert.equal(recusa.ok, false)
  assert.deepEqual(await idsPix(a.grupoId), ['conta-1'])
  assert.equal((await editar(a.grupoId, { mcpaiRemover: true })).ok, true)
  assert.deepEqual(await idsPix(a.grupoId), [])
})

test('id com caractere inválido é recusado e nada grava', async () => {
  const a = await conta('A')
  comoAdmin(a)
  await comChavePropria(a.grupoId)
  const r = await editar(a.grupoId, { mcpaiContasPix: 'conta-1, b!2' })
  assert.equal(r.ok, false)
  assert.deepEqual(await idsPix(a.grupoId), [])
})

test('pedido forjado: ids que não são texto (número, nulo, objeto, lista) voltam como recusa e nada grava', async () => {
  const a = await conta('A')
  comoAdmin(a)
  await comChavePropria(a.grupoId)
  await editar(a.grupoId, { mcpaiContasPix: 'conta-1' })
  for (const forjado of [42, null, { a: 1 }, ['conta-9']]) {
    const r = await valor(editar(a.grupoId, { mcpaiContasPix: forjado }))
    assert.equal((r as { ok?: boolean }).ok, false, `valor ${JSON.stringify(forjado)}: ${JSON.stringify(r)}`)
  }
  assert.deepEqual(await idsPix(a.grupoId), ['conta-1'])
})

// #253: rótulo ao lado de cada ID. Só admin_geral, grupo lido pelo id no servidor, só com chave própria.
const chaveDe = (nome: string) => `https://api.mcp.ai/ficticia/${nome}-${randomUUID()}`
const NUMERO_DA_CONTA = '12345-6'
const BANK = (nome: string, itemId: string) => [
  { id: `${nome}-c1`, item_id: itemId, bank: `Banco ${nome}`, subtype: 'CHECKING_ACCOUNT', number: NUMERO_DA_CONTA, taxNumber: '99999999000199' },
  { id: `${nome}-c2`, item_id: itemId, bank: `Banco ${nome}`, subtype: 'CHECKING_ACCOUNT', number: '77777-7', taxNumber: '99999999000199' },
]
async function grupoComChave(nome: string) {
  const g = await conta(nome)
  comoAdmin(g)
  const chave = chaveDe(nome)
  assert.equal((await editar(g.grupoId, { mcpaiEndpointUrl: chave })).ok, true)
  contasDaChave.set(chave, { bank: BANK(nome, `cred-${nome}`), credit: [] })
  return { ...g, chave }
}

test('admin_geral recebe os rótulos do grupo com chave própria, sem a chave, o número da conta nem o CNPJ', async () => {
  const a = await grupoComChave('A')
  comoAdmin(a)
  const r = await acoes.rotulosDosIdsAction(a.grupoId)
  assert.deepEqual(r, { ok: true, dados: [
    { id: 'A-c1', texto: 'Banco A, conta' },
    { id: 'A-c2', texto: 'Banco A, conta' },
    { id: 'cred-A', texto: 'Banco A, credencial, 2 contas correntes' },
  ] })
  const saida = JSON.stringify(r)
  for (const proibido of [a.chave, 'ficticia', NUMERO_DA_CONTA, '99999999000199']) assert.equal(saida.includes(proibido), false, `vazou: ${proibido}`)
  assert.deepEqual([...new Set(chavesUsadas)], [a.chave])
})

test('pelo id do grupo: os rótulos usam só a chave do grupo pedido, com outro grupo com chave na base', async () => {
  const a = await grupoComChave('A')
  const b = await grupoComChave('B')
  comoAdmin(a)
  chavesUsadas.length = 0
  await acoes.rotulosDosIdsAction(b.grupoId)
  assert.deepEqual([...new Set(chavesUsadas)], [b.chave])
})

test('pedido forjado: usuário de outra Conta recebe a mesma recusa para grupo existente e inexistente, sem falar com o mcp.ai', async () => {
  const a = await grupoComChave('A')
  const b = await conta('B')
  for (const papel of ['aux_adm', 'admin_socio']) {
    sessao = { id: b.auxId, papel }
    const recusaDoExistente = await acoes.rotulosDosIdsAction(a.grupoId)
    const recusaDoInexistente = await acoes.rotulosDosIdsAction(randomUUID())
    assert.deepEqual(recusaDoExistente, { ok: false, erro: 'Acesso restrito ao Admin Geral' })
    assert.deepEqual(recusaDoInexistente, recusaDoExistente)
  }
  assert.deepEqual(chavesUsadas, [])
})

test('grupo inexistente e id que não é uuid recebem a mesma frase', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const esperado = { ok: false, erro: 'Grupo não encontrado' }
  assert.deepEqual(await acoes.rotulosDosIdsAction(randomUUID()), esperado)
  assert.deepEqual(await acoes.rotulosDosIdsAction("x' or '1'='1"), esperado)
  assert.deepEqual(chavesUsadas, [])
})

test('grupo sem chave própria devolve vazio e não fala com o mcp.ai, mesmo com ids gravados por fora', async () => {
  const a = await conta('A')
  comoAdmin(a)
  await execRows(sql`update grupos set mcpai_contas_pix_ids = ${sql.param(['conta-gravada'])}::text[] where id = ${a.grupoId}`)
  assert.deepEqual(await acoes.rotulosDosIdsAction(a.grupoId), { ok: true, dados: [] })
  assert.deepEqual(chavesUsadas, [])
})

test('erro do mcp.ai vira a frase genérica, sem a chave nem o corpo do erro', async () => {
  const a = await grupoComChave('A')
  comoAdmin(a)
  mcpFalha = true
  const r = await acoes.rotulosDosIdsAction(a.grupoId)
  assert.deepEqual(r, { ok: false, erro: 'Não foi possível consultar o mcp.ai agora.' })
  assert.equal(JSON.stringify(r).includes('recusou'), false)
})

// #691: a sigla sai aparada e em maiúsculas; vazia vira null; mais de 6 recusa com a frase e nada grava.
test('sigla do grupo: grava normalizada na criação e na edição, e recusa mais de 6 caracteres', async () => {
  const a = await conta('A')
  comoAdmin(a)
  assert.equal((await editar(a.grupoId, { sigla: '  bh ' })).ok, true)
  assert.equal(await siglaDo(a.grupoId), 'BH')
  assert.equal((await editar(a.grupoId, { sigla: '   ' })).ok, true)
  assert.equal(await siglaDo(a.grupoId), null)
  assert.deepEqual(await editar(a.grupoId, { sigla: 'ABCDEFG' }), { ok: false, erro: 'A sigla tem no máximo 6 caracteres.' })
  assert.equal(await siglaDo(a.grupoId), null)

  const nome = `SIGLA novo ${randomUUID()}`
  assert.deepEqual(await valor(acoes.criarGrupoAction({ nome, cnpj: cnpjDeTeste(), ativo: true, sigla: 'nv' })), { ok: true, dados: undefined })
  const [novo] = await execRows(sql`select sigla from grupos where nome = ${nome}`)
  assert.equal(novo.sigla, 'NV')
  assert.deepEqual(await valor(acoes.criarGrupoAction({ nome: `${nome} 2`, cnpj: cnpjDeTeste(), ativo: true, sigla: 'SETEEEE' })),
    { ok: false, erro: 'A sigla tem no máximo 6 caracteres.' })
  assert.equal((await execRows(sql`select id from grupos where nome = ${nome + ' 2'}`)).length, 0)
})

// #691: a sigla do grupo da Conta A não muda por quem é de outra Conta. Só admin_geral edita (assertAdmin),
// então aux_adm e admin_socio da Conta B recebem a frase da página, sem gravar.
test('sigla do grupo da Conta A: aux_adm e admin_socio da Conta B são recusados e a sigla segue', async () => {
  const a = await conta('A')
  const b = await conta('B')
  comoAdmin(a)
  assert.equal((await editar(a.grupoId, { sigla: 'AA' })).ok, true)
  for (const papel of ['aux_adm', 'admin_socio']) {
    sessao = { id: b.auxId, papel }
    assert.deepEqual(await editar(a.grupoId, { sigla: 'XX' }), { ok: false, erro: 'Acesso restrito ao Admin Geral' })
  }
  assert.equal(await siglaDo(a.grupoId), 'AA')
})

// #626: o banco recusa CNPJ que já está em outro grupo (0232); a action devolve a frase, sem dizer de qual grupo.
test('criar grupo com CNPJ de outro grupo: a frase volta como valor, e nem grupo nem Conta nova grava', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const nome = `MPCRED repetido ${randomUUID()}`
  const cnpjDoOutro = (await dadosDoGrupo(a.grupoId)).cnpj
  assert.deepEqual(await valor(acoes.criarGrupoAction({ nome, cnpj: cnpjDoOutro, ativo: true })), { ok: false, erro: FRASE_CNPJ_REPETIDO })
  assert.deepEqual(await execRows(sql`select id from grupos where nome = ${nome}`), [])
  assert.deepEqual(await execRows(sql`select id from contas where nome = ${nome}`), [])
})

test('a frase do CNPJ repetido é a mesma para a mesma Conta e para outra Conta', async () => {
  const a = await conta('A')
  const b = await conta('B')
  const irmao = await semearGrupo(db, a.contaId, { prefixo: 'MPCRED', nome: `Irmao ${randomUUID()}`, cnpj: cnpjDeTeste() })
  comoAdmin(a)
  const cnpjDoIrmao = (await dadosDoGrupo(irmao.grupoId)).cnpj
  assert.deepEqual(await valor(acoes.criarGrupoAction({ nome: `Novo ${randomUUID()}`, cnpj: cnpjDoIrmao, ativo: true, contaId: a.contaId })),
    { ok: false, erro: FRASE_CNPJ_REPETIDO })
  assert.deepEqual(await valor(acoes.criarGrupoAction({ nome: `Novo ${randomUUID()}`, cnpj: cnpjDoIrmao, ativo: true, contaId: b.contaId })),
    { ok: false, erro: FRASE_CNPJ_REPETIDO })
})

test('editar grupo com CNPJ de outro grupo: a frase volta, e o grupo mantém nome e CNPJ', async () => {
  const a = await conta('A')
  const b = await conta('B')
  comoAdmin(a)
  const antes = await dadosDoGrupo(a.grupoId)
  const r = await valor(acoes.editarGrupoAction(a.grupoId, { nome: 'Nome que não grava', cnpj: (await dadosDoGrupo(b.grupoId)).cnpj, ativo: true }))
  assert.deepEqual(r, { ok: false, erro: FRASE_CNPJ_REPETIDO })
  assert.deepEqual(await dadosDoGrupo(a.grupoId), antes)
})

test('editar grupo com CNPJ livre grava o novo CNPJ', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const novo = cnpjDeTeste()
  assert.deepEqual(await valor(acoes.editarGrupoAction(a.grupoId, { nome: 'Nome livre', cnpj: novo, ativo: true })), { ok: true, dados: { aviso: null } })
  assert.equal((await dadosDoGrupo(a.grupoId)).cnpj, novo)
})

test('pedido forjado: aux_adm e admin_socio da Conta B não trocam o CNPJ do grupo da Conta A', async () => {
  const a = await conta('A')
  const b = await conta('B')
  const antes = await dadosDoGrupo(a.grupoId)
  for (const papel of ['aux_adm', 'admin_socio']) {
    sessao = { id: b.auxId, papel }
    assert.deepEqual(await valor(acoes.editarGrupoAction(a.grupoId, { nome: antes.nome, cnpj: cnpjDeTeste(), ativo: true })),
      { ok: false, erro: 'Acesso restrito ao Admin Geral' })
  }
  assert.deepEqual(await dadosDoGrupo(a.grupoId), antes)
})

/** Estado do grupo e das suas linhas de cnpjs_grupo: serve para provar que um pedido recusado não mexeu em nada. */
const fotoDoGrupo = async (grupoId: string) => ({
  grupo: (await execRows(sql`select nome, cnpj, razao_social, endereco_sede, cidade_sede, comarca_foro, sigla, ativo
    from grupos where id = ${grupoId}`))[0],
  cnpjs: await execRows(sql`select id, cnpj, razao_social, endereco_sede, cidade_sede, comarca_foro, ativo
    from cnpjs_grupo where grupo_id = ${grupoId} order by id`),
})

test('grupo com 2 CNPJs: a edição recusa com a frase, e grupos e as duas linhas de cnpjs_grupo ficam iguais', async () => {
  const a = await conta('A')
  comoAdmin(a)
  await cnpjIdDoGrupo(db, a.grupoId)
  await semearSegundoCnpj(db, a.grupoId)
  const antes = await fotoDoGrupo(a.grupoId)
  const { token } = tokenDeConta()
  assert.deepEqual(await valor(editar(a.grupoId, { nome: 'Nome que não grava', razaoSocial: 'RAZAO QUE NAO GRAVA', mpToken: token })),
    { ok: false, erro: FRASE_GRUPO_COM_VARIOS_CNPJS })
  assert.equal(chamadasMp, 0)
  assert.deepEqual(await fotoDoGrupo(a.grupoId), antes)
})

test('grupo de 1 CNPJ: a linha do CNPJ leva o cadastro novo com só dígitos, e grupos segue com a máscara digitada', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const cnpj = cnpjDeTeste()
  const mascarado = `${cnpj.slice(0, 2)}.${cnpj.slice(2, 5)}.${cnpj.slice(5, 8)}/${cnpj.slice(8, 12)}-${cnpj.slice(12)}`
  assert.deepEqual(await valor(acoes.editarGrupoAction(a.grupoId, { nome: 'Nome novo', cnpj: mascarado, ativo: true, razaoSocial: 'EMPRESA NOVA LTDA',
    enderecoSede: 'Rua Nova, 1', cidadeSede: 'Cidade Nova', comarcaForo: 'Comarca Nova' })), { ok: true, dados: { aviso: null } })
  assert.equal((await dadosDoGrupo(a.grupoId)).cnpj, mascarado)
  assert.deepEqual(await execRows(sql`select cnpj, razao_social, endereco_sede, cidade_sede, comarca_foro from cnpjs_grupo where grupo_id = ${a.grupoId}`),
    [{ cnpj, razao_social: 'EMPRESA NOVA LTDA', endereco_sede: 'Rua Nova, 1', cidade_sede: 'Cidade Nova', comarca_foro: 'Comarca Nova' }])
})

test('pedido forjado: admin_geral da Conta A com grupo, conta e linha de CNPJ da Conta B não muda nada na Conta B', async () => {
  const a = await conta('A')
  const b = await conta('B')
  comoAdmin(a)
  const antesB = await fotoDoGrupo(b.grupoId)
  const cnpjDoB = await cnpjIdDoGrupo(db, b.grupoId)
  assert.equal((await editar(a.grupoId, { razaoSocial: 'EMPRESA DA A', grupoId: b.grupoId, contaId: b.contaId, cnpjGrupoId: cnpjDoB, id: cnpjDoB })).ok, true)
  assert.deepEqual(await fotoDoGrupo(b.grupoId), antesB)
  assert.deepEqual(await execRows(sql`select razao_social from cnpjs_grupo where grupo_id = ${a.grupoId}`), [{ razao_social: 'EMPRESA DA A' }])
})

// #633: o titular é o 2º CNPJ do grupo, e não o 1º: a lista não avisa. Antes, comparava com grupos.cnpj.
test('lista de grupos: titular do 2º CNPJ do grupo não avisa (#633)', async () => {
  const a = await conta('A')
  comoAdmin(a)
  const cnpjB = cnpjDeTeste()
  const { token } = tokenDeConta({ documento: cnpjB })
  const r = await editar(a.grupoId, { mpToken: token })
  assert.equal(r.ok && r.dados.aviso, FRASES_MP.outroCnpj)
  // O 2º CNPJ entra depois, sem update em grupos: o espelho da 0227 regravaria as linhas.
  await execRows(sql`insert into cnpjs_grupo (grupo_id, cnpj) values (${a.grupoId}, ${cnpjB})`)
  assert.equal((await acoes.listarGruposAction()).find(g => g.id === a.grupoId)!.mpOutroCnpj, false)
})

test('titular de CNPJ de outra Conta avisa na lista de grupos (#633)', async () => {
  const a = await conta('A')
  const b = await conta('B')
  comoAdmin(a)
  const { token } = tokenDeConta({ documento: (await dadosDoGrupo(b.grupoId)).cnpj })
  const r = await editar(a.grupoId, { mpToken: token })
  assert.equal(r.ok && r.dados.aviso, FRASES_MP.outroCnpj)
  assert.equal((await acoes.listarGruposAction()).find(g => g.id === a.grupoId)!.mpOutroCnpj, true)
})
