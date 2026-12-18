// Teste de banco: a rota que lê as contas do Open Finance de um grupo e troca a URL dele (#634, PR3a-2). Fronteira simulada: a sessão
// e o mcp.ai (fetch falso). Papel, origem, Liberação gradual por grupo, credencial própria e gravação rodam no Postgres descartável.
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
import { falharInsertQuando, MENSAGEM_DA_FALHA } from '@/test/falhar-insert'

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
let decifrar: typeof import('@/lib/cripto')['decifrar']
let POST: typeof import('./route')['POST']
let soltarTrava: () => Promise<void>
before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  ;({ cifrar, decifrar } = await import('@/lib/cripto'))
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
  if (contaIds.length > 0) {
    await db.execute(sql`delete from log_acoes where grupo_id in (select id from grupos where conta_id = any(${sql.param(contaIds)}::uuid[]))`)
    await apagarContasSemeadas(db, { contaIds, prefixo: PREFIXO })
  }
  await soltarTrava()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const novoId = (rotulo: string) => `${rotulo}-${randomUUID()}`
const banco = (id: string, o: Record<string, unknown> = {}) =>
  ({ id, item_id: 'cx-secreta', subtype: 'CHECKING_ACCOUNT', bank: 'Banco A', number: '987654321-0', taxNumber: '11111111111111', ...o })

// `aoPrimeiraChamada` roda uma vez, antes de o mcp.ai falso responder: é onde o teste mexe no banco "enquanto a URL é testada".
function instalar(cenario: CenarioMcpai, aoPrimeiraChamada?: () => Promise<unknown>) {
  falso = instalarMcpaiFalso(cenario)
  const doFalso = globalThis.fetch
  let gancho = aoPrimeiraChamada
  globalThis.fetch = (async (alvo: string | URL | Request, req?: RequestInit) => {
    urlsChamadas.push(String(alvo))
    if (gancho) { const g = gancho; gancho = undefined; await g() }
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
async function chamar(corpo: unknown, cabecalhos: Record<string, string> = {}) {
  const r = await POST(new NextRequest('http://localhost/api/admin/open-finance', { method: 'POST', headers: cabecalhos, body: typeof corpo === 'string' ? corpo : JSON.stringify(corpo) }))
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
  // Campos a mais no pedido (Conta, grupo e URL com outro nome) não valem: a Rede e a URL saem do banco. Só `url` troca a URL (testes abaixo).
  const r = await chamar({ grupoId: a.grupoId, contaId: b.contaId, grupo_id: b.grupoId, mcpaiEndpointUrl: 'https://mcp.invalido.test/mcp/outro', urlDoGrupo: 'https://mcp.invalido.test/mcp/outro' })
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

// ─── Colar e trocar a URL (PR C, cenários 25 a 29 e 31) ───────────────────────────────────────────────────────────────────────────
const MESMO_SITE = { origin: 'http://localhost' }
const OUTRO_SITE = { origin: 'https://atacante.invalido.test' }
const FRASE_URL_VAZIA = 'Cole a URL do mcp.ai do grupo.'
const FRASE_SEM_HTTPS = 'A URL precisa começar com https://.'
const FRASE_FALHOU = 'Não deu para ler agora. A lista de antes continua.'
const FRASE_NAO_RESPONDEU = 'A URL não respondeu. Confira o endereço no mcp.ai.'
const FRASE_SEM_CONTAS = 'A URL respondeu, mas não trouxe nenhuma conta. Confira a conexão no mcp.ai.'
const FRASE_ANTERIOR = ' A URL anterior segue valendo.'
const PAPEIS_SEM_ACESSO = ['admin_socio', 'admin_rede', 'aux_adm', 'vendedor', 'mecanico']

const URL_NOVA = (rotulo: string) => `https://mcp.invalido.test/mcp/novo-segredo-ficticio-${rotulo}`
const urlGravada = async (grupoId: string) => (await execRows(sql`select mcpai_endpoint_url as url from grupos where id = ${grupoId}`))[0].url as string | null
const listaGuardada = (grupoId: string) => execRows(sql`select * from open_finance_contas where grupo_id = ${grupoId} order by conta_mcpai`)
const logsDaUrl = (grupoId: string) => execRows(sql`select usuario_id, conta_id, detalhe from log_acoes
  where grupo_id = ${grupoId} and tipo = 'opcao_grupo_alterada' and detalhe->>'opcao' = 'url_open_finance'`)
async function guardar(base: Base, contaMcpai: string, extra: { respondida?: boolean } = {}) {
  await db.execute(sql`insert into open_finance_contas (conta_id, grupo_id, conta_mcpai, banco, tipo, final, titular_documento, vista_em, pix, despesa, despesa_desde, pix_custo_taxa, respondido_em)
    values (${base.contaId}, ${base.grupoId}, ${contaMcpai}, 'Banco Guardado', 'corrente', '1111', null, '2026-12-01T12:00:00Z'::timestamptz,
      ${!!extra.respondida}, ${!!extra.respondida}, ${extra.respondida ? '2026-11-01' : null}::date, ${extra.respondida ? '0.012' : '0'}::numeric, ${extra.respondida ? '2026-12-02T12:00:00Z' : null}::timestamptz)`)
}
// Tudo o que a recusa não pode mexer: a URL gravada (cifrada, como está), a lista e o log.
async function estadoDe(base: Base) {
  return { url: await urlGravada(base.grupoId), lista: await listaGuardada(base.grupoId), log: await logsDaUrl(base.grupoId) }
}

test('colar a primeira URL: grava cifrada, lê só com ela, guarda a lista, registra a primeira vez no log, e a URL não está na resposta, no log do app nem no log de ações', async () => {
  const a = await grupo('a', false)
  const b = await grupo('b')
  const urlDeB = await urlGravada(b.grupoId)
  await ligarLiberacao(db, CHAVE, 'todos')
  sessao = geral
  const idDaConta = novoId('conta-nova')
  const url = URL_NOVA('a')
  instalar({ contas: { BANK: [banco(idDaConta)] } })

  const r = await chamar({ grupoId: a.grupoId, url }, MESMO_SITE)

  assert.deepEqual(r, { status: 200, corpo: { ok: true, situacao: 'lida' } })
  const gravada = await urlGravada(a.grupoId)
  assert.ok(gravada && !gravada.includes('novo-segredo-ficticio'), 'a coluna guarda a URL cifrada')
  assert.equal(decifrar(gravada).toString('utf8'), url)
  assert.deepEqual((await linhas(a.grupoId)).map(l => [l.conta_mcpai, l.conta_id]), [[idDaConta, a.contaId]])
  assert.ok(urlsChamadas.length > 0 && urlsChamadas.every(u => u === url), 'o teste leu com a URL nova')
  assert.equal(await urlGravada(b.grupoId), urlDeB)
  assert.deepEqual(await linhas(b.grupoId), [])
  const log = await logsDaUrl(a.grupoId)
  assert.deepEqual(log.map(l => [l.usuario_id, l.conta_id, l.detalhe]), [[geral.id, a.contaId, { opcao: 'url_open_finance', grupoId: a.grupoId, primeira: true }]])
  const visivel = JSON.stringify(r) + textoDosLogs() + JSON.stringify(log)
  for (const segredo of ['segredo-ficticio', idDaConta, 'cx-secreta', '987654321']) assert.ok(!visivel.includes(segredo), segredo)
})

test('trocar a URL: a nova passa a valer, a conta que só a antiga trazia fica riscada, as outras seguem, e o log diz que não foi a primeira', async () => {
  const a = await grupo('a')
  await ligarLiberacao(db, CHAVE, 'todos')
  sessao = geral
  const [fica, soAntiga, nova] = [novoId('fica'), novoId('so-antiga'), novoId('nova')]
  await guardar(a, fica)
  await guardar(a, soAntiga)
  const url = URL_NOVA('a')
  instalar({ contas: { BANK: [banco(fica), banco(nova)] } })

  assert.deepEqual(await chamar({ grupoId: a.grupoId, url }, MESMO_SITE), { status: 200, corpo: { ok: true, situacao: 'lida' } })

  assert.equal(decifrar((await urlGravada(a.grupoId))!).toString('utf8'), url)
  const lista = await execRows(sql`select conta_mcpai, ausente_desde is not null as sumida from open_finance_contas where grupo_id = ${a.grupoId} order by conta_mcpai`)
  assert.deepEqual(Object.fromEntries(lista.map(l => [l.conta_mcpai, l.sumida])), { [fica]: false, [soAntiga]: true, [nova]: false })
  assert.deepEqual((await logsDaUrl(a.grupoId)).map(l => l.detalhe), [{ opcao: 'url_open_finance', grupoId: a.grupoId, primeira: false }])
})

test('URL vazia ou sem https recusa com a frase do protótipo, antes de qualquer chamada, e a URL anterior, a lista e o log ficam como estavam', async () => {
  const a = await grupo('a')
  await guardar(a, novoId('guardada'))
  await ligarLiberacao(db, CHAVE, 'todos')
  sessao = geral
  instalar({ contas: { BANK: [banco(novoId('b'))] } })
  const antes = await estadoDe(a)

  const casos: [unknown, string][] = [
    ['', FRASE_URL_VAZIA], ['   ', FRASE_URL_VAZIA], [null, FRASE_URL_VAZIA], [42, FRASE_URL_VAZIA],
    ['http://mcp.invalido.test/x', FRASE_SEM_HTTPS], ['mcp.invalido.test/x', FRASE_SEM_HTTPS],
  ]
  for (const [url, frase] of casos) {
    assert.deepEqual(await chamar({ grupoId: a.grupoId, url }, MESMO_SITE), { status: 400, corpo: { error: frase } }, String(url))
  }
  assert.deepEqual(falso!.chamadas, [])
  assert.deepEqual(await estadoDe(a), antes)
})

test('URL que não responde (rede que cai com a URL no texto, recusa, HTTP 500, sessão que falha, conta sem id): frase fixa, com "A URL anterior segue valendo." só quando havia uma, e nada muda', async () => {
  await ligarLiberacao(db, CHAVE, 'todos')
  sessao = geral
  const caiAConexao = async () => { throw new Error(`falha de rede em ${URL_NOVA('x')}`) }
  const cenarios: [CenarioMcpai, (() => Promise<unknown>)?][] = [
    [{}, caiAConexao],
    [{ lista: { BANK: { recusa: `falhou em ${URL_NOVA('x')}` } } }],
    [{ lista: { BANK: { http: 500 } } }],
    [{ initialize: { http: 500 } }],
    [{ contas: { BANK: [banco('')] } }],
  ]
  for (const comAnterior of [false, true]) {
    const a = await grupo('a', comAnterior)
    if (comAnterior) await guardar(a, novoId('guardada'))
    const antes = await estadoDe(a)
    for (const [cenario, gancho] of cenarios) {
      instalar(cenario, gancho)
      const r = await chamar({ grupoId: a.grupoId, url: URL_NOVA('x') }, MESMO_SITE)
      falso?.restaurar()
      assert.deepEqual(r, { status: 502, corpo: { ok: false, situacao: 'falhou', erro: FRASE_NAO_RESPONDEU + (comAnterior ? FRASE_ANTERIOR : '') } }, JSON.stringify(cenario))
      assert.ok(!(JSON.stringify(r) + textoDosLogs()).includes('segredo-ficticio'), JSON.stringify(cenario))
      assert.deepEqual(await estadoDe(a), antes, JSON.stringify(cenario))
    }
  }
})

test('a gravação falha no meio da troca (erro do banco): frase fixa, com "A URL anterior segue valendo." só quando havia uma, sem a URL nem a mensagem do erro, e nada muda', async () => {
  await ligarLiberacao(db, CHAVE, 'todos')
  sessao = geral
  for (const comAnterior of [false, true]) {
    const a = await grupo('a', comAnterior)
    if (comAnterior) await guardar(a, novoId('guardada'))
    const antes = await estadoDe(a)
    instalar({ contas: { BANK: [banco(novoId('b'))] } })
    const desfazer = await falharInsertQuando(db, 'open_finance_contas', `new.grupo_id = '${a.grupoId}'`)
    let r
    try {
      r = await chamar({ grupoId: a.grupoId, url: URL_NOVA('x') }, MESMO_SITE)
    } finally {
      await desfazer()
      falso?.restaurar()
    }
    assert.deepEqual(r.corpo, { ok: false, situacao: 'falhou', erro: FRASE_FALHOU + (comAnterior ? FRASE_ANTERIOR : '') }, `com anterior ${comAnterior}`)
    const visivel = JSON.stringify(r) + textoDosLogs()
    assert.ok(!visivel.includes('segredo-ficticio') && !visivel.includes(MENSAGEM_DA_FALHA), `com anterior ${comAnterior}`)
    assert.deepEqual(await estadoDe(a), antes, `com anterior ${comAnterior}`)
  }
})

test('URL nova que responde sem conta bancária (lista vazia, ou só cartão): aviso da L3, com e sem URL anterior, e nada é gravado', async () => {
  await ligarLiberacao(db, CHAVE, 'todos')
  sessao = geral
  const cartao = { id: novoId('cartao'), item_id: 'cx-secreta', bank: 'Banco A', number: '1111222233334444' }
  for (const comAnterior of [false, true]) {
    const a = await grupo('a', comAnterior)
    if (comAnterior) await guardar(a, novoId('guardada'))
    const antes = await estadoDe(a)
    for (const contas of [{ BANK: [], CREDIT: [] }, { BANK: [], CREDIT: [cartao] }]) {
      instalar({ contas })
      const r = await chamar({ grupoId: a.grupoId, url: URL_NOVA('x') }, MESMO_SITE)
      falso?.restaurar()
      assert.deepEqual(r, { status: 200, corpo: { ok: true, situacao: 'sem_contas', aviso: FRASE_SEM_CONTAS + (comAnterior ? FRASE_ANTERIOR : '') } }, JSON.stringify(contas))
      assert.deepEqual(await estadoDe(a), antes, JSON.stringify(contas))
    }
  }
})

test('a URL é trocada ou removida enquanto a nova é testada: o pedido é descartado, a URL que entrou fica e nada da nova é gravado', async () => {
  await ligarLiberacao(db, CHAVE, 'todos')
  sessao = geral
  const mudadaNoMeio = cifrar(URL_DE('mudada'))
  for (const [rotulo, nova] of [['trocada', mudadaNoMeio], ['removida', null]] as const) {
    const a = await grupo('a')
    instalar({ contas: { BANK: [banco(novoId('b'))] } }, () => db.execute(sql`update grupos set mcpai_endpoint_url = ${nova} where id = ${a.grupoId}`))

    const r = await chamar({ grupoId: a.grupoId, url: URL_NOVA('a') }, MESMO_SITE)
    falso?.restaurar()

    assert.deepEqual(r, { status: 200, corpo: { ok: true, situacao: 'descartada' } }, rotulo)
    assert.equal(await urlGravada(a.grupoId), nova, rotulo)
    assert.deepEqual(await linhas(a.grupoId), [], rotulo)
    assert.deepEqual(await logsDaUrl(a.grupoId), [], rotulo)
  }
})

test('trocar a URL só muda a coluna da URL e a lista: IDs do PIX, nome, CNPJs e as respostas por conta ficam como estavam', async () => {
  const a = await grupo('a')
  await db.execute(sql`update grupos set mcpai_contas_pix_ids = ${sql.param(['id-pix-ficticio-1', 'id-pix-ficticio-2'])}::text[] where id = ${a.grupoId}`)
  const respondida = novoId('respondida')
  await guardar(a, respondida, { respondida: true })
  await ligarLiberacao(db, CHAVE, 'todos')
  sessao = geral
  const doGrupo = () => execRows(sql`select to_jsonb(g) - 'mcpai_endpoint_url' as grupo from grupos g where id = ${a.grupoId}`)
  const cnpjs = () => execRows(sql`select to_jsonb(c) as cnpj from cnpjs_grupo c where grupo_id = ${a.grupoId} order by cnpj`)
  const respostas = () => execRows(sql`select to_jsonb(o) - 'banco' - 'tipo' - 'final' - 'titular_documento' - 'item_mcpai' - 'vista_em' - 'ausente_desde' as resposta
    from open_finance_contas o where grupo_id = ${a.grupoId} and conta_mcpai = ${respondida}`)
  const antes = { grupo: await doGrupo(), cnpjs: await cnpjs(), respostas: await respostas() }
  assert.equal(antes.respostas.length, 1)
  instalar({ contas: { BANK: [banco(respondida)] } })

  assert.deepEqual(await chamar({ grupoId: a.grupoId, url: URL_NOVA('a') }, MESMO_SITE), { status: 200, corpo: { ok: true, situacao: 'lida' } })

  assert.deepEqual({ grupo: await doGrupo(), cnpjs: await cnpjs(), respostas: await respostas() }, antes)
})

test('pedido forjado com URL: cada papel que não é admin_geral, das Contas A e B, recebe a recusa para id real, inexistente e inválido; as duas URLs, as listas e o log ficam intactos', async () => {
  const a = await grupo('a')
  const b = await grupo('b')
  await guardar(a, novoId('guardada-a'))
  await ligarLiberacao(db, CHAVE, 'todos')
  instalar({ contas: { BANK: [banco(novoId('b'))] } })
  const antes = [await estadoDe(a), await estadoDe(b)]

  for (const base of [a, b]) {
    for (const papel of PAPEIS_SEM_ACESSO) {
      sessao = sessaoDe(base, papel, randomUUID())
      for (const grupoId of [a.grupoId, b.grupoId, randomUUID(), 'nao-e-um-uuid']) {
        assert.deepEqual(await chamar({ grupoId, url: URL_NOVA('forjada') }, MESMO_SITE), { status: 403, corpo: { error: 'Acesso restrito ao Admin Geral' } }, `${papel} ${grupoId}`)
      }
    }
  }
  assert.deepEqual(falso!.chamadas, [])
  assert.deepEqual([await estadoDe(a), await estadoDe(b)], antes)
})

test('com URL no pedido, a chave desligada (ou ligada só para outro grupo) recusa antes de olhar a URL, e grupo inexistente recebe "não encontrado"', async () => {
  const a = await grupo('a')
  const b = await grupo('b')
  sessao = geral
  instalar({ contas: { BANK: [banco(novoId('b'))] } })
  const antes = await estadoDe(a)
  const desligada = { status: 403, corpo: { error: 'Esta função não está disponível' } }

  for (const url of [URL_NOVA('a'), '', 'http://sem-https.invalido.test']) {
    assert.deepEqual(await chamar({ grupoId: a.grupoId, url }, MESMO_SITE), desligada, `desligada, url "${url}"`)
  }
  await ligarLiberacao(db, CHAVE, 'escolhidos', [b.grupoId])
  assert.deepEqual(await chamar({ grupoId: a.grupoId, url: URL_NOVA('a') }, MESMO_SITE), desligada, 'ligada só para o grupo b')
  for (const grupoId of [randomUUID(), 'x']) {
    assert.deepEqual(await chamar({ grupoId, url: '' }, MESMO_SITE), { status: 404, corpo: { error: 'Grupo não encontrado' } }, grupoId)
  }
  assert.deepEqual(falso!.chamadas, [])
  assert.deepEqual(await estadoDe(a), antes)
})

test('pedido com URL vindo de outro site é recusado antes de olhar o grupo, sem chamar o mcp.ai nem mexer em nada; sem URL ele segue, e sem o cabeçalho de origem também', async () => {
  const a = await grupo('a')
  await ligarLiberacao(db, CHAVE, 'todos')
  sessao = geral
  instalar({ contas: { BANK: [banco(novoId('b'))] } })
  const antes = await estadoDe(a)

  for (const cabecalhos of [OUTRO_SITE, { origin: 'null' }, { origin: 'http://localhost.atacante.invalido.test' }]) {
    for (const grupoId of [a.grupoId, randomUUID()]) {
      assert.deepEqual(await chamar({ grupoId, url: URL_NOVA('a') }, cabecalhos), { status: 403, corpo: { error: 'Sem permissão' } }, `${cabecalhos.origin} ${grupoId}`)
    }
  }
  assert.deepEqual(falso!.chamadas, [])
  assert.deepEqual(await estadoDe(a), antes)

  assert.equal((await chamar({ grupoId: a.grupoId }, OUTRO_SITE)).status, 200, 'a leitura sem URL não é da conta do T8')
  assert.deepEqual(await chamar({ grupoId: a.grupoId, url: URL_NOVA('a') }), { status: 200, corpo: { ok: true, situacao: 'lida' } })
})
