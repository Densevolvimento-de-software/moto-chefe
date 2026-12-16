// Teste de banco: a rota que lê as contas do Open Finance de um grupo (#634, PR3a-2). Fronteira simulada: a sessão e o mcp.ai
// (fetch falso). Papel, Liberação gradual por grupo, credencial própria e gravação rodam no Postgres descartável.
import { after, afterEach, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, cnpjDeTeste, semearContaBase, type Base } from '@/test/semear-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { sessaoDe } from '@/test/sessao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import { instalarMcpaiFalso, type CenarioMcpai } from '@/test/mcpai-falso'

const urlDoBanco = process.env.TEST_DATABASE_URL
if (!urlDoBanco || !['localhost', '127.0.0.1'].includes(new URL(urlDoBanco).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = urlDoBanco
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)
const PREFIXO = 'OFROTA'
const CHAVE = 'open_finance_por_conta'
const GLOBAL = 'https://mcp.invalido.test/global/token-global-ficticio'
const envOriginal = process.env.MCPAI_ENDPOINT_URL

let sessao: Record<string, unknown> | null = null
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => { if (!sessao) throw new Error('sem sessão'); return sessao } } }),
]

let db: typeof import('@/lib/db')['db']
let execRows: typeof import('@/lib/db')['execRows']
let cifrar: typeof import('@/lib/cripto')['cifrar']
let POST: typeof import('./route')['POST']
let soltarTrava: () => Promise<void>
before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  ;({ cifrar } = await import('@/lib/cripto'))
  ;({ POST } = await import('./route'))
  soltarTrava = await travarChaveDeTeste()
})

const contaIds: string[] = []
let falso: ReturnType<typeof instalarMcpaiFalso> | undefined
let urlsChamadas: string[] = []
let logs: ReturnType<typeof mock.method>[] = []
beforeEach(() => {
  sessao = null
  urlsChamadas = []
  logs = [mock.method(console, 'error', () => {}), mock.method(console, 'log', () => {}), mock.method(console, 'warn', () => {})]
})
afterEach(async () => {
  falso?.restaurar()
  falso = undefined
  mock.restoreAll()
  delete process.env.MCPAI_ENDPOINT_URL
  await desligarLiberacao(db, CHAVE)
})
after(async () => {
  for (const m of mocks) m.restore()
  if (envOriginal !== undefined) process.env.MCPAI_ENDPOINT_URL = envOriginal
  if (contaIds.length > 0) await apagarContasSemeadas(db, { contaIds, prefixo: PREFIXO })
  await soltarTrava()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const novoId = (rotulo: string) => `${rotulo}-${randomUUID()}`
const banco = (id: string, o: Record<string, unknown> = {}) =>
  ({ id, item_id: 'cx-secreta', subtype: 'CHECKING_ACCOUNT', bank: 'Banco A', number: '987654321-0', taxNumber: '00000000000191', ...o })

function instalar(cenario: CenarioMcpai) {
  falso = instalarMcpaiFalso(cenario)
  const doFalso = globalThis.fetch
  globalThis.fetch = (async (alvo: string | URL | Request, req?: RequestInit) => {
    urlsChamadas.push(String(alvo))
    return doFalso(alvo, req)
  }) as typeof fetch
  return falso
}

const URL_DE = (rotulo: string) => `https://mcp.invalido.test/mcp/segredo-ficticio-${rotulo}`
async function grupo(rotulo: string, comUrl = true): Promise<Base> {
  const base = await semearContaBase(db, { prefixo: PREFIXO, nome: `${rotulo} ${randomUUID()}`, cnpj: cnpjDeTeste() })
  contaIds.push(base.contaId)
  if (comUrl) await db.execute(sql`update grupos set mcpai_endpoint_url = ${cifrar(URL_DE(rotulo))} where id = ${base.grupoId}`)
  return base
}
const linhas = (grupoId: string) => execRows(sql`select conta_mcpai, conta_id from open_finance_contas where grupo_id = ${grupoId} order by conta_mcpai`)

const geral = { ...sessaoDe({ lojaId: '00000000-0000-0000-0000-000000000000', contaId: '00000000-0000-0000-0000-000000000000' }, 'admin_geral', randomUUID()), lojaId: null, contaId: null }
async function chamar(corpo: unknown) {
  const r = await POST(new NextRequest('http://localhost/api/admin/open-finance', { method: 'POST', body: typeof corpo === 'string' ? corpo : JSON.stringify(corpo) }))
  return { status: r.status, corpo: await r.json() }
}
const textoDosLogs = () => JSON.stringify(logs.map(m => m.mock.calls.map(c => c.arguments)))

test('a chave está na lista da Liberação gradual e, sem linha, vale desligada para o grupo', async () => {
  const { LIBERACOES_GRADUAIS } = await import('@/lib/liberacao-gradual-lista')
  const { liberadaParaGrupo } = await import('@/lib/liberacao-gradual')
  assert.ok(LIBERACOES_GRADUAIS.some(l => l.chave === CHAVE))
  assert.equal(await liberadaParaGrupo(CHAVE, randomUUID()), false)
})

test('sem sessão: 401 e nenhuma chamada ao mcp.ai', async () => {
  const a = await grupo('a')
  await ligarLiberacao(db, CHAVE, 'todos')
  instalar({ contas: { BANK: [banco(novoId('b'))] } })
  assert.deepEqual(await chamar({ grupoId: a.grupoId }), { status: 401, corpo: { error: 'Sessão expirada' } })
  assert.deepEqual(falso!.chamadas, [])
})

test('pedido forjado: cada papel que não é admin_geral, das Contas A e B, recebe a mesma recusa para id real e inexistente', async () => {
  const a = await grupo('a')
  const b = await grupo('b')
  await ligarLiberacao(db, CHAVE, 'todos')
  instalar({ contas: { BANK: [banco(novoId('b'))] } })
  const ids = [a.grupoId, b.grupoId, randomUUID(), 'nao-e-um-uuid']
  for (const base of [a, b]) {
    for (const papel of ['admin_socio', 'admin_rede', 'aux_adm', 'vendedor', 'mecanico']) {
      sessao = sessaoDe(base, papel, randomUUID())
      for (const grupoId of ids) {
        assert.deepEqual(await chamar({ grupoId }), { status: 403, corpo: { error: 'Acesso restrito ao Admin Geral' } }, `${papel} ${grupoId}`)
      }
    }
  }
  assert.deepEqual(falso!.chamadas, [])
  assert.deepEqual([...await linhas(a.grupoId), ...await linhas(b.grupoId)], [])
})

test('admin_geral com a chave desligada, ou ligada só para outro grupo: recusa e nenhuma chamada ao mcp.ai', async () => {
  const a = await grupo('a')
  const b = await grupo('b')
  sessao = geral
  instalar({ contas: { BANK: [banco(novoId('b'))] } })
  const recusa = { status: 403, corpo: { error: 'Esta função não está disponível' } }
  assert.deepEqual(await chamar({ grupoId: a.grupoId }), recusa)
  await ligarLiberacao(db, CHAVE, 'escolhidos', [b.grupoId])
  assert.deepEqual(await chamar({ grupoId: a.grupoId }), recusa)
  assert.deepEqual(falso!.chamadas, [])
  assert.deepEqual(await linhas(a.grupoId), [])
  assert.deepEqual(await chamar({ grupoId: b.grupoId }), { status: 200, corpo: { ok: true, situacao: 'lida' } })
  assert.equal((await linhas(b.grupoId)).length, 1)
})

test('admin_geral: id que não é id, grupo inexistente e corpo vazio recebem "Grupo não encontrado", sem chamar o mcp.ai', async () => {
  await ligarLiberacao(db, CHAVE, 'todos')
  sessao = geral
  instalar({ contas: { BANK: [banco(novoId('b'))] } })
  for (const corpo of [{ grupoId: 'x' }, { grupoId: randomUUID() }, { grupoId: 42 }, {}, 'isto não é json']) {
    assert.deepEqual(await chamar(corpo), { status: 404, corpo: { error: 'Grupo não encontrado' } }, JSON.stringify(corpo))
  }
  assert.deepEqual(falso!.chamadas, [])
})

test('admin_geral lê o grupo: grava na Conta do grupo, com a URL dele, e a resposta não leva id, conexão nem número', async () => {
  const a = await grupo('a')
  const b = await grupo('b')
  await ligarLiberacao(db, CHAVE, 'todos')
  sessao = geral
  const idDaConta = novoId('conta-do-mcpai')
  instalar({ contas: { BANK: [banco(idDaConta)] } })
  // Campos a mais no pedido (Conta, grupo e URL de outro lugar) não valem: a Rede e a URL saem do banco.
  const r = await chamar({ grupoId: a.grupoId, contaId: b.contaId, grupo_id: b.grupoId, url: 'https://mcp.invalido.test/mcp/outro', mcpaiEndpointUrl: 'https://mcp.invalido.test/mcp/outro' })
  assert.deepEqual(r, { status: 200, corpo: { ok: true, situacao: 'lida' } })
  assert.deepEqual((await linhas(a.grupoId)).map(l => [l.conta_mcpai, l.conta_id]), [[idDaConta, a.contaId]])
  assert.deepEqual(await linhas(b.grupoId), [])
  assert.ok(urlsChamadas.length > 0 && urlsChamadas.every(u => u === URL_DE('a')), urlsChamadas.map(u => u.length).join())
  const visivel = JSON.stringify(r) + textoDosLogs()
  for (const segredo of [idDaConta, 'cx-secreta', '987654321', 'segredo-ficticio']) assert.ok(!visivel.includes(segredo), segredo)
})

test('URL sem nenhuma conta: 200 com a situação "sem_contas" e a frase do aviso', async () => {
  const a = await grupo('a')
  await ligarLiberacao(db, CHAVE, 'todos')
  sessao = geral
  instalar({ contas: { BANK: [], CREDIT: [] } })
  assert.deepEqual(await chamar({ grupoId: a.grupoId }), {
    status: 200,
    corpo: { ok: true, situacao: 'sem_contas', aviso: 'A URL respondeu, mas não trouxe nenhuma conta. Confira a conexão no mcp.ai.' },
  })
})

test('grupo sem URL própria, com URL global no ambiente: 200 "sem_url", nenhuma chamada e nada gravado', async () => {
  const a = await grupo('a', false)
  await ligarLiberacao(db, CHAVE, 'todos')
  sessao = geral
  process.env.MCPAI_ENDPOINT_URL = GLOBAL
  instalar({ contas: { BANK: [banco(novoId('b'))] } })
  assert.deepEqual(await chamar({ grupoId: a.grupoId }), { status: 200, corpo: { ok: true, situacao: 'sem_url' } })
  assert.deepEqual(falso!.chamadas, [])
  assert.deepEqual(await linhas(a.grupoId), [])
})

test('mcp.ai que recusa com a URL no texto: 502 com a frase fixa, sem a URL na resposta nem no log, e nada gravado', async () => {
  const a = await grupo('a')
  await ligarLiberacao(db, CHAVE, 'todos')
  sessao = geral
  instalar({ lista: { BANK: { recusa: `falhou em ${URL_DE('a')}` } } })
  const r = await chamar({ grupoId: a.grupoId })
  assert.deepEqual(r, { status: 502, corpo: { ok: false, situacao: 'falhou', erro: 'Não deu para ler agora. A lista de antes continua.' } })
  assert.ok(!(JSON.stringify(r) + textoDosLogs()).includes('segredo-ficticio'))
  assert.deepEqual(await linhas(a.grupoId), [])
})

test('URL gravada que não abre: 500 com a frase fixa, sem o nome do grupo na resposta nem no log', async () => {
  const a = await grupo('a')
  await db.execute(sql`update grupos set mcpai_endpoint_url = 'lixo-que-nao-e-cifra' where id = ${a.grupoId}`)
  await ligarLiberacao(db, CHAVE, 'todos')
  sessao = geral
  instalar({ contas: { BANK: [banco(novoId('b'))] } })
  const r = await chamar({ grupoId: a.grupoId })
  assert.deepEqual(r, { status: 500, corpo: { ok: false, situacao: 'falhou', erro: 'Não deu para ler agora. A lista de antes continua.' } })
  assert.ok(!(JSON.stringify(r) + textoDosLogs()).includes(PREFIXO))
  assert.deepEqual(falso!.chamadas, [])
})
