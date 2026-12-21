// Teste de banco: a leitura das contas do Open Finance de um grupo (#634, PR3a-2). Grupo, credencial cifrada, Liberação e
// gravação rodam no Postgres descartável; a fronteira de fora é só o mcp.ai falso (nenhuma chamada real) e a env global.
import { after, before, afterEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, cnpjDeTeste, semearContaBase, semearContaVazia, semearDoisCnpjs } from '@/test/semear-conta'
import { instalarMcpaiFalso, type CenarioMcpai } from '@/test/mcpai-falso'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)
const PREFIXO = 'OFLEIT'
const GLOBAL = 'https://mcp.invalido.test/global/token-global-ficticio'
const envOriginal = process.env.MCPAI_ENDPOINT_URL

let db: typeof import('@/lib/db')['db']
let execRows: typeof import('@/lib/db')['execRows']
let cifrar: typeof import('@/lib/cripto')['cifrar']
let lerContasDoGrupo: typeof import('./open-finance-contas')['lerContasDoGrupo']
before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  ;({ cifrar } = await import('@/lib/cripto'))
  ;({ lerContasDoGrupo } = await import('./open-finance-contas'))
})

const contaIds: string[] = []
let falso: ReturnType<typeof instalarMcpaiFalso> | undefined
let semSinal = 0
afterEach(() => {
  falso?.restaurar()
  falso = undefined
  const sem = semSinal
  semSinal = 0
  assert.equal(sem, 0, 'chamada ao mcp.ai sem sinal de cancelamento (sem tempo limite)')
})
after(async () => {
  if (envOriginal === undefined) delete process.env.MCPAI_ENDPOINT_URL
  else process.env.MCPAI_ENDPOINT_URL = envOriginal
  if (contaIds.length > 0) await apagarContasSemeadas(db, { contaIds, prefixo: PREFIXO })
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const URL_DO_GRUPO = 'https://mcp.invalido.test/mcp/segredo-ficticio-do-grupo'

// Cada teste usa ids de conta do mcp.ai só dele: as travas de PIX e Despesas são globais entre grupos.
const novoId = (rotulo: string) => `${rotulo}-${randomUUID()}`
const banco = (id: string, o: Record<string, unknown> = {}) =>
  ({ id, item_id: 'cx1', subtype: 'CHECKING_ACCOUNT', bank: 'Banco A', number: '12345-6', taxNumber: '11111111111111', ...o })
const cartao = (id: string, o: Record<string, unknown> = {}) =>
  ({ account_id: id, item_id: 'cx1', subtype: 'CREDIT_CARD', bank: 'Banco A', number: '4000', ...o })

/**
 * Instala o mcp.ai falso e confere que toda chamada leva sinal de cancelamento (o tempo limite): sem ele, um mcp.ai preso
 * seguraria a função até o limite da Vercel. `aoChamar` roda antes de cada resposta (uma mudança que acontece no meio da leitura).
 */
function instalar(cenario: CenarioMcpai, aoChamar?: (req?: RequestInit) => Promise<void>) {
  falso = instalarMcpaiFalso(cenario)
  const doFalso = globalThis.fetch
  globalThis.fetch = (async (alvo: string | URL | Request, req?: RequestInit) => {
    if (!req?.signal) semSinal += 1
    await aoChamar?.(req)
    return doFalso(alvo, req)
  }) as typeof fetch
  return falso
}

type Semeado = { contaId: string; grupoId: string }
async function grupoComUrl(nome: string, urlDoGrupo: string | null = URL_DO_GRUPO): Promise<Semeado> {
  const base = await semearContaBase(db, { prefixo: PREFIXO, nome: `${nome} ${randomUUID()}`, cnpj: cnpjDeTeste() })
  contaIds.push(base.contaId)
  if (urlDoGrupo) await db.execute(sql`update grupos set mcpai_endpoint_url = ${cifrar(urlDoGrupo)} where id = ${base.grupoId}`)
  return base
}

const linhas = (grupoId: string) => execRows(sql`select conta_mcpai, item_mcpai, banco, tipo, final, titular_documento, vista_em, ausente_desde,
  pix, despesa, despesa_desde, pix_custo_taxa, legado_pix, legado_despesa, respondido_em, respondido_por
  from open_finance_contas where grupo_id = ${grupoId} order by conta_mcpai`)
const linhaDe = async (grupoId: string, id: string) => (await linhas(grupoId)).find(l => l.conta_mcpai === id)
const pausa = () => new Promise(r => setTimeout(r, 15))

test('conta nova vira linha nova na Conta do grupo, sem resposta, com tipo, final e titular', async () => {
  const g = await grupoComUrl('A')
  const [b, c] = [novoId('b'), novoId('c')]
  instalar({ contas: { BANK: [banco(b)], CREDIT: [cartao(c)] } })
  assert.deepEqual(await lerContasDoGrupo(g.grupoId), { ok: true, situacao: 'lida' })
  const l = await linhas(g.grupoId)
  assert.deepEqual(l.map(x => [x.conta_mcpai, x.banco, x.tipo, x.final, x.titular_documento, x.ausente_desde]).sort(),
    [[b, 'Banco A', 'corrente', '3456', '11111111111111', null], [c, 'Banco A', 'cartao', '4000', '11111111111111', null]].sort())
  for (const x of l) {
    assert.deepEqual([x.pix, x.despesa, x.despesa_desde, x.pix_custo_taxa, x.legado_pix, x.legado_despesa, x.respondido_em, x.respondido_por],
      [false, false, null, '0.000000', false, false, null, null])
  }
  const [{ conta_id: contaDaLinha }] = await execRows(sql`select conta_id from open_finance_contas where grupo_id = ${g.grupoId} limit 1`)
  assert.equal(contaDaLinha, g.contaId)
  assert.deepEqual(falso!.chamadas.filter(x => x.tipo).map(x => x.tipo), ['BANK', 'CREDIT'])
})

test('segunda leitura sem uma conta marca a data da leitura; a terceira não muda a data', async () => {
  const g = await grupoComUrl('A')
  const [b1, b2] = [novoId('b1'), novoId('b2')]
  instalar({ contas: { BANK: [banco(b1), banco(b2)] } })
  await lerContasDoGrupo(g.grupoId)
  assert.equal((await linhaDe(g.grupoId, b2)).ausente_desde, null)
  await pausa()
  falso!.restaurar()
  instalar({ contas: { BANK: [banco(b1)] } })
  await lerContasDoGrupo(g.grupoId)
  const segunda = await linhaDe(g.grupoId, b2)
  const daSegundaLeitura = await linhaDe(g.grupoId, b1)
  // A data de ausência é a hora da leitura que notou a falta: a mesma que a conta que veio nela ganhou em vista_em.
  assert.deepEqual(segunda.ausente_desde, daSegundaLeitura.vista_em)
  assert.equal(daSegundaLeitura.ausente_desde, null)
  await pausa()
  await lerContasDoGrupo(g.grupoId)
  assert.ok((await linhaDe(g.grupoId, b1)).vista_em > daSegundaLeitura.vista_em, 'a 3ª leitura é mais nova que a 2ª')
  assert.deepEqual((await linhaDe(g.grupoId, b2)).ausente_desde, segunda.ausente_desde)
})

test('conta que volta com o mesmo id fica sem data de ausência e mantém as respostas gravadas', async () => {
  const g = await grupoComUrl('A')
  const [b1, b2] = [novoId('b1'), novoId('b2')]
  instalar({ contas: { BANK: [banco(b1), banco(b2)] } })
  await lerContasDoGrupo(g.grupoId)
  await db.execute(sql`update open_finance_contas set pix = true, despesa = true, despesa_desde = '2026-03-01', pix_custo_taxa = 0.012,
    legado_pix = true, legado_despesa = true, respondido_em = now() where grupo_id = ${g.grupoId} and conta_mcpai = ${b2}`)
  const respostas = (l: Record<string, unknown>) => [l.pix, l.despesa, l.despesa_desde, l.pix_custo_taxa, l.legado_pix, l.legado_despesa, l.respondido_em, l.respondido_por]
  const antes = respostas(await linhaDe(g.grupoId, b2))
  falso!.restaurar()
  instalar({ contas: { BANK: [banco(b1)] } })
  await lerContasDoGrupo(g.grupoId)
  assert.notEqual((await linhaDe(g.grupoId, b2)).ausente_desde, null)
  assert.deepEqual(respostas(await linhaDe(g.grupoId, b2)), antes)
  falso!.restaurar()
  instalar({ contas: { BANK: [banco(b1), banco(b2, { bank: 'Banco Novo', number: '99999-9' })] } })
  await lerContasDoGrupo(g.grupoId)
  const voltou = await linhaDe(g.grupoId, b2)
  assert.deepEqual([voltou.ausente_desde, voltou.banco, voltou.final], [null, 'Banco Novo', '9999'])
  assert.deepEqual(respostas(voltou), antes)
})

for (const [nome, cenario] of [
  ['cartões sem conteúdo', { lista: { CREDIT: 'sem-conteudo' } }],
  ['cartões recusados', { lista: { CREDIT: { recusa: `falhou em ${URL_DO_GRUPO}` } } }],
  ['cartões com erro de servidor', { lista: { CREDIT: { http: 500 } } }],
  ['contas com JSON inválido', { lista: { BANK: 'json-invalido' } }],
  ['sessão recusada', { initialize: { recusa: 'sem sessão' } }],
] as [string, CenarioMcpai][]) {
  test(`falha da leitura (${nome}): diz que falhou e a tabela fica idêntica`, async () => {
    const g = await grupoComUrl('A')
    const [b1, b2] = [novoId('b1'), novoId('b2')]
    instalar({ contas: { BANK: [banco(b1), banco(b2)] } })
    await lerContasDoGrupo(g.grupoId)
    const antes = await linhas(g.grupoId)
    falso!.restaurar()
    // A conta b2 sumiria desta leitura: se a falha gravasse a metade, ela seria marcada.
    instalar({ contas: { BANK: [banco(b1, { bank: 'Mudou' })], CREDIT: [cartao(novoId('c'))] }, ...cenario })
    const r = await lerContasDoGrupo(g.grupoId)
    assert.equal(r.ok, false)
    assert.equal(r.situacao, 'falhou')
    assert.deepEqual(await linhas(g.grupoId), antes)
  })
}

test('falha na primeira leitura não grava nem a lista de contas que chegou', async () => {
  const g = await grupoComUrl('A')
  instalar({ contas: { BANK: [banco(novoId('b'))] }, lista: { CREDIT: 'sem-conteudo' } })
  assert.equal((await lerContasDoGrupo(g.grupoId)).situacao, 'falhou')
  assert.deepEqual(await linhas(g.grupoId), [])
})

// O erro de rede do fetch pode trazer a URL (que é senha) na mensagem e na causa; a resposta e o log só levam o tipo do erro.
for (const [nome, preparar] of [
  ['tempo esgotado', () => { globalThis.fetch = (async () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError') }) as typeof fetch }],
  ['erro de rede com a URL na mensagem e na causa', () => {
    globalThis.fetch = (async () => { throw new TypeError(`fetch failed: ${URL_DO_GRUPO}`, { cause: new Error(URL_DO_GRUPO) }) }) as typeof fetch
  }],
  ['HTTP 500', () => { instalar({ initialize: { http: 500 } }) }],
  ['recusa com a URL no texto', () => { instalar({ lista: { BANK: { recusa: `falhou em ${URL_DO_GRUPO}` } } }) }],
] as [string, () => void][]) {
  test(`${nome}: frase fixa, e a URL não está na resposta nem no log`, async () => {
    const g = await grupoComUrl('A')
    const original = globalThis.fetch
    const saidas = [mock.method(console, 'error', () => {}), mock.method(console, 'log', () => {}), mock.method(console, 'warn', () => {})]
    try {
      preparar()
      const r = await lerContasDoGrupo(g.grupoId)
      assert.deepEqual(r, { ok: false, situacao: 'falhou', erro: 'Não deu para ler agora. A lista de antes continua.' })
      const texto = JSON.stringify([r, ...saidas.map(m => m.mock.calls.map(c => c.arguments))])
      assert.ok(!texto.includes('segredo-ficticio'), 'a URL vazou')
      assert.ok(saidas[0].mock.calls.length > 0, 'a falha não foi registrada')
    } finally {
      mock.restoreAll()
      globalThis.fetch = original
    }
    assert.deepEqual(await linhas(g.grupoId), [])
  })
}

test('conta sem id ou com espaço no id: a leitura falha e nada grava', async () => {
  const g = await grupoComUrl('A')
  for (const idRuim of ['com espaco', undefined]) {
    falso?.restaurar()
    instalar({ contas: { BANK: [banco(novoId('b')), banco(idRuim as string)] } })
    assert.equal((await lerContasDoGrupo(g.grupoId)).situacao, 'falhou')
  }
  assert.deepEqual(await linhas(g.grupoId), [])
})

// Sem nenhuma conta BANCÁRIA, nada se grava e ninguém é riscado, mesmo que a lista de cartões venha cheia: sem a lista de
// contas, não dá para saber o que sumiu.
const cartaoDaResposta = novoId('c-resposta')
for (const [nome, cenario] of [
  ['listas vazias', { contas: { BANK: [], CREDIT: [] } }],
  ['texto sem o campo da lista', { lista: { BANK: { texto: '{}' }, CREDIT: { texto: '{"total":0}' } } }],
  ['contas vazias e um cartão', { contas: { BANK: [], CREDIT: [cartao(cartaoDaResposta)] } }],
  ['contas sem o campo da lista e um cartão', { lista: { BANK: { texto: '{}' } }, contas: { CREDIT: [cartao(cartaoDaResposta)] } }],
] as [string, CenarioMcpai][]) {
  test(`URL sem nenhuma conta bancária (${nome}): avisa e ninguém vira sumido`, async () => {
    const g = await grupoComUrl('A')
    const [b1, b2, c1] = [novoId('b1'), novoId('b2'), novoId('c1')]
    instalar({ contas: { BANK: [banco(b1), banco(b2)], CREDIT: [cartao(c1)] } })
    await lerContasDoGrupo(g.grupoId)
    const antes = await linhas(g.grupoId)
    assert.equal(antes.length, 3)
    falso!.restaurar()
    instalar(cenario)
    assert.deepEqual(await lerContasDoGrupo(g.grupoId), {
      ok: true, situacao: 'sem_contas', aviso: 'A URL respondeu, mas não trouxe nenhuma conta. Confira a conexão no mcp.ai.',
    })
    assert.deepEqual(await linhas(g.grupoId), antes)
  })
}

test('titular que o banco deixa de informar mantém o guardado; um titular novo troca', async () => {
  const g = await grupoComUrl('A')
  const b = novoId('b')
  instalar({ contas: { BANK: [banco(b, { taxNumber: '11111111111111' })] } })
  await lerContasDoGrupo(g.grupoId)
  falso!.restaurar()
  instalar({ contas: { BANK: [banco(b, { taxNumber: undefined })] } })
  await lerContasDoGrupo(g.grupoId)
  assert.equal((await linhaDe(g.grupoId, b)).titular_documento, '11111111111111')
  falso!.restaurar()
  instalar({ contas: { BANK: [banco(b, { taxNumber: '22222222222222' })] } })
  await lerContasDoGrupo(g.grupoId)
  assert.equal((await linhaDe(g.grupoId, b)).titular_documento, '22222222222222')
})

test('a leitura grava a conexão (item_id) de cada conta; a linha guardada antes dela fica nula até a próxima leitura', async () => {
  const g = await grupoComUrl('A')
  const [b, c] = [novoId('b'), novoId('c')]
  instalar({ contas: { BANK: [banco(b, { item_id: 'cx-a' })], CREDIT: [cartao(c, { item_id: 'cx-a' })] } })
  await lerContasDoGrupo(g.grupoId)
  assert.deepEqual((await linhas(g.grupoId)).map(l => [l.conta_mcpai, l.item_mcpai]).sort(), [[b, 'cx-a'], [c, 'cx-a']].sort())

  // Linha de antes da 0264: sem a conexão, e a resposta guardada fica como está.
  await db.execute(sql`update open_finance_contas set item_mcpai = null, pix = true, respondido_em = now() where grupo_id = ${g.grupoId} and conta_mcpai = ${b}`)
  assert.equal((await linhaDe(g.grupoId, b)).item_mcpai, null)
  falso!.restaurar()
  instalar({ contas: { BANK: [banco(b, { item_id: 'cx-a' })], CREDIT: [cartao(c, { item_id: 'cx-a' })] } })
  await lerContasDoGrupo(g.grupoId)
  const depois = await linhaDe(g.grupoId, b)
  assert.deepEqual([depois.item_mcpai, depois.pix], ['cx-a', true])
})

test('a conta que muda de conexão troca o item_mcpai; o banco que deixa de informar a conexão mantém o guardado', async () => {
  const g = await grupoComUrl('A')
  const b = novoId('b')
  instalar({ contas: { BANK: [banco(b, { item_id: 'cx-a' })] } })
  await lerContasDoGrupo(g.grupoId)
  falso!.restaurar()
  instalar({ contas: { BANK: [banco(b, { item_id: 'cx-b' })] } })
  await lerContasDoGrupo(g.grupoId)
  assert.equal((await linhaDe(g.grupoId, b)).item_mcpai, 'cx-b')
  falso!.restaurar()
  instalar({ contas: { BANK: [banco(b, { item_id: undefined })] } })
  await lerContasDoGrupo(g.grupoId)
  assert.equal((await linhaDe(g.grupoId, b)).item_mcpai, 'cx-b')
})

test('cartão já guardado com titular: a conexão passar a ter dois titulares apaga o dele', async () => {
  const g = await grupoComUrl('A')
  const [b1, b2, c1] = [novoId('b1'), novoId('b2'), novoId('c1')]
  instalar({ contas: { BANK: [banco(b1, { taxNumber: '11111111111111' })], CREDIT: [cartao(c1)] } })
  await lerContasDoGrupo(g.grupoId)
  assert.equal((await linhaDe(g.grupoId, c1)).titular_documento, '11111111111111')
  falso!.restaurar()
  instalar({ contas: { BANK: [banco(b1, { taxNumber: '11111111111111' }), banco(b2, { taxNumber: '22222222222222' })], CREDIT: [cartao(c1)] } })
  await lerContasDoGrupo(g.grupoId)
  const depois = await linhas(g.grupoId)
  assert.deepEqual(depois.map(l => [l.conta_mcpai, l.titular_documento]).sort(),
    [[b1, '11111111111111'], [b2, '22222222222222'], [c1, null]].sort())
})

test('cartão já guardado com titular: a conexão sem nenhum titular informado mantém o dele', async () => {
  const g = await grupoComUrl('A')
  const [b1, c1] = [novoId('b1'), novoId('c1')]
  instalar({ contas: { BANK: [banco(b1, { taxNumber: '11111111111111' })], CREDIT: [cartao(c1)] } })
  await lerContasDoGrupo(g.grupoId)
  falso!.restaurar()
  instalar({ contas: { BANK: [banco(b1, { taxNumber: undefined })], CREDIT: [cartao(c1)] } })
  await lerContasDoGrupo(g.grupoId)
  assert.deepEqual(
    (await linhas(g.grupoId)).map(l => [l.conta_mcpai, l.titular_documento]).sort(),
    [[b1, '11111111111111'], [c1, '11111111111111']].sort(),
  )
})

test('titular apagado do cartão num grupo não apaga o do mesmo cartão em outro grupo', async () => {
  const a = await grupoComUrl('A', 'https://mcp.invalido.test/mcp/segredo-ficticio-a')
  const b = await grupoComUrl('B', 'https://mcp.invalido.test/mcp/segredo-ficticio-b')
  const [b1, b2, c1] = [novoId('b1'), novoId('b2'), novoId('c1')]
  instalar({ contas: { BANK: [banco(b1, { taxNumber: '11111111111111' })], CREDIT: [cartao(c1)] } })
  await lerContasDoGrupo(a.grupoId)
  await lerContasDoGrupo(b.grupoId)
  const antesDeB = await linhas(b.grupoId)
  falso!.restaurar()
  instalar({ contas: { BANK: [banco(b1, { taxNumber: '11111111111111' }), banco(b2, { taxNumber: '22222222222222' })], CREDIT: [cartao(c1)] } })
  await lerContasDoGrupo(a.grupoId)
  assert.equal((await linhaDe(a.grupoId, c1)).titular_documento, null)
  assert.deepEqual(await linhas(b.grupoId), antesDeB)
})

test('conta que segue vindo atualiza banco, tipo, final e data da leitura, e não toca nas respostas', async () => {
  const g = await grupoComUrl('A')
  const b = novoId('b')
  instalar({ contas: { BANK: [banco(b)] } })
  await lerContasDoGrupo(g.grupoId)
  await db.execute(sql`update open_finance_contas set pix = true, respondido_em = now(), vista_em = now() - interval '1 day' where grupo_id = ${g.grupoId}`)
  const antes = await linhaDe(g.grupoId, b)
  falso!.restaurar()
  instalar({ contas: { BANK: [banco(b, { bank: 'Banco B', subtype: 'SAVINGS_ACCOUNT', number: '777' })] } })
  await lerContasDoGrupo(g.grupoId)
  const depois = await linhaDe(g.grupoId, b)
  assert.deepEqual([depois.banco, depois.tipo, depois.final], ['Banco B', 'poupanca', '777'])
  assert.ok(depois.vista_em > antes.vista_em)
  assert.deepEqual([depois.pix, depois.respondido_em], [true, antes.respondido_em])
})

test('URL trocada entre a leitura e a gravação: a leitura é descartada e nada grava', async () => {
  const g = await grupoComUrl('A')
  const b = novoId('b')
  const trocar = async () => {
    await db.execute(sql`update grupos set mcpai_endpoint_url = ${cifrar('https://mcp.invalido.test/mcp/outro-segredo-ficticio')} where id = ${g.grupoId}`)
  }
  let trocou = false
  instalar({ contas: { BANK: [banco(b)] } }, async () => { if (!trocou) { trocou = true; await trocar() } })
  assert.deepEqual(await lerContasDoGrupo(g.grupoId), { ok: true, situacao: 'descartada' })
  assert.deepEqual(await linhas(g.grupoId), [])
})

test('URL removida entre a leitura e a gravação: a leitura é descartada e nada grava', async () => {
  const g = await grupoComUrl('A')
  let removeu = false
  instalar({ contas: { BANK: [banco(novoId('b'))] } }, async () => {
    if (removeu) return
    removeu = true
    await db.execute(sql`update grupos set mcpai_endpoint_url = null where id = ${g.grupoId}`)
  })
  assert.deepEqual(await lerContasDoGrupo(g.grupoId), { ok: true, situacao: 'descartada' })
  assert.deepEqual(await linhas(g.grupoId), [])
})

test('leitura mais antiga que a já gravada é descartada e a lista guardada não muda', async () => {
  const g = await grupoComUrl('A')
  const [b1, b2] = [novoId('b1'), novoId('b2')]
  instalar({ contas: { BANK: [banco(b1), banco(b2)] } })
  await lerContasDoGrupo(g.grupoId)
  // Outra leitura, mais nova, já gravou: a data dela está no futuro desta.
  await db.execute(sql`update open_finance_contas set vista_em = now() + interval '1 hour' where grupo_id = ${g.grupoId} and conta_mcpai = ${b1}`)
  const antes = await linhas(g.grupoId)
  falso!.restaurar()
  instalar({ contas: { BANK: [banco(b1, { bank: 'Mudou' })] } })
  assert.deepEqual(await lerContasDoGrupo(g.grupoId), { ok: true, situacao: 'descartada' })
  assert.deepEqual(await linhas(g.grupoId), antes)
})

test('leitura mais antiga que a data de ausência já gravada também é descartada', async () => {
  const g = await grupoComUrl('A')
  const [b1, b2] = [novoId('b1'), novoId('b2')]
  instalar({ contas: { BANK: [banco(b1), banco(b2)] } })
  await lerContasDoGrupo(g.grupoId)
  await db.execute(sql`update open_finance_contas set ausente_desde = now() + interval '1 hour' where grupo_id = ${g.grupoId} and conta_mcpai = ${b2}`)
  const antes = await linhas(g.grupoId)
  falso!.restaurar()
  instalar({ contas: { BANK: [banco(b1), banco(b2)] } })
  assert.deepEqual(await lerContasDoGrupo(g.grupoId), { ok: true, situacao: 'descartada' })
  assert.deepEqual(await linhas(g.grupoId), antes)
})

test('leitura presa nos cartões que termina depois de outra mais nova é descartada e não risca a conta que a mais nova trouxe', async () => {
  const g = await grupoComUrl('A')
  const [b1, b2] = [novoId('b1'), novoId('b2')]
  const cenario = { contas: { BANK: [banco(b1)] } }
  let chegouNosCartoes!: () => void
  let soltar!: () => void
  const presaNosCartoes = new Promise<void>(r => { chegouNosCartoes = r })
  const podeTerminar = new Promise<void>(r => { soltar = r })
  let jaPrendeu = false
  // Só a 1ª leitura prende, na lista de cartões; a lista de contas dela já veio sem a conta nova (o falso lê o cenário na hora).
  instalar(cenario, async req => {
    const { params } = JSON.parse(String(req?.body)) as { params?: { arguments?: { type?: string } } }
    if (params?.arguments?.type !== 'CREDIT' || jaPrendeu) return
    jaPrendeu = true
    chegouNosCartoes()
    await podeTerminar
  })
  const primeira = lerContasDoGrupo(g.grupoId)
  await presaNosCartoes
  // A hora da leitura tem milissegundos: a 2ª só começa depois que o relógio passou da hora em que a 1ª já tinha começado.
  const marco = Date.now()
  while (Date.now() === marco) await new Promise(r => setImmediate(r))
  cenario.contas.BANK = [banco(b1), banco(b2)]
  assert.deepEqual(await lerContasDoGrupo(g.grupoId), { ok: true, situacao: 'lida' })
  const depoisDaSegunda = await linhas(g.grupoId)
  assert.deepEqual(depoisDaSegunda.map(l => [l.conta_mcpai, l.ausente_desde]).sort(), [[b1, null], [b2, null]].sort())
  soltar()
  assert.deepEqual(await primeira, { ok: true, situacao: 'descartada' })
  assert.deepEqual(await linhas(g.grupoId), depoisDaSegunda)
})

test('grupo sem URL própria, com URL global no ambiente: nenhuma chamada ao mcp.ai e nada grava', async () => {
  const g = await grupoComUrl('A', null)
  process.env.MCPAI_ENDPOINT_URL = GLOBAL
  instalar({ contas: { BANK: [banco(novoId('b'))] } })
  assert.deepEqual(await lerContasDoGrupo(g.grupoId), { ok: true, situacao: 'sem_url' })
  assert.deepEqual(falso!.chamadas, [])
  assert.deepEqual(await linhas(g.grupoId), [])
  delete process.env.MCPAI_ENDPOINT_URL
})

test('dois grupos de Redes diferentes com a mesma conta do mcp.ai: uma linha em cada e um não mexe no outro', async () => {
  const a = await grupoComUrl('A', 'https://mcp.invalido.test/mcp/segredo-ficticio-a')
  const b = await grupoComUrl('B', 'https://mcp.invalido.test/mcp/segredo-ficticio-b')
  const [comum, soDeA, soDeB] = [novoId('comum'), novoId('so-a'), novoId('so-b')]
  instalar({ contas: { BANK: [banco(comum), banco(soDeA)] } })
  await lerContasDoGrupo(a.grupoId)
  const antesDeA = await linhas(a.grupoId)
  await pausa()
  falso!.restaurar()
  // O grupo B guarda a conta comum, com outro nome de banco: a linha do A não muda.
  instalar({ contas: { BANK: [banco(comum, { bank: 'Banco do B' }), banco(soDeB)] } })
  await lerContasDoGrupo(b.grupoId)
  assert.deepEqual(await linhas(a.grupoId), antesDeA)
  assert.deepEqual((await linhas(b.grupoId)).map(l => [l.conta_mcpai, l.banco, l.ausente_desde]).sort(),
    [[comum, 'Banco do B', null], [soDeB, 'Banco A', null]].sort())
  const contasDasLinhas = await execRows(sql`select conta_id from open_finance_contas where conta_mcpai = ${comum} order by conta_id`)
  assert.deepEqual(contasDasLinhas.map(l => l.conta_id).sort(), [a.contaId, b.contaId].sort())
  await pausa()
  falso!.restaurar()
  // Depois o B perde a conta comum: ela fica riscada só no B, e a linha do A segue idêntica.
  instalar({ contas: { BANK: [banco(soDeB)] } })
  await lerContasDoGrupo(b.grupoId)
  assert.notEqual((await linhaDe(b.grupoId, comum)).ausente_desde, null)
  assert.deepEqual(await linhas(a.grupoId), antesDeA)
})

test('grupo sem CNPJ e grupo com dois CNPJs leem e gravam', async () => {
  const contaId = await semearContaVazia(db, { prefixo: PREFIXO, nome: randomUUID() })
  contaIds.push(contaId)
  const [{ id: semCnpj }] = await execRows(sql`insert into grupos (nome, cnpj, conta_id, mcpai_endpoint_url)
    values (${`${PREFIXO} sem CNPJ ${randomUUID()}`}, null, ${contaId}, ${cifrar(URL_DO_GRUPO)}) returning id`)
  const dois = await semearDoisCnpjs(db, { prefixo: PREFIXO, nome: randomUUID() })
  contaIds.push(dois.contaId)
  await db.execute(sql`update grupos set mcpai_endpoint_url = ${cifrar(URL_DO_GRUPO)} where id = ${dois.grupoId}`)
  const [b1, b2] = [novoId('b1'), novoId('b2')]
  instalar({ contas: { BANK: [banco(b1), banco(b2)] } })
  for (const grupoId of [semCnpj, dois.grupoId]) {
    assert.deepEqual(await lerContasDoGrupo(grupoId), { ok: true, situacao: 'lida' })
    assert.deepEqual((await linhas(grupoId)).map(l => l.conta_mcpai).sort(), [b1, b2].sort())
  }
})
