// Teste de banco: PDF da carta de correção (#396) e, no caso da variável ausente, o XML (#187). Fronteira simulada: sessão, cookie do grupo ativo e a rede da
// Nota Gateway (fetch). Leitura da carta na Conta, papel, ambiente, montagem e PDF rodam de verdade.
// Tudo sintético: tokens, empresaId, chave, CNPJ e nomes inventados.
import { after, afterEach, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { extractText } from 'unpdf'
import { cnpjDeTeste, cnpjDoId, semearContaBase, semearGrupo, semearSegundoCnpj, semearUsuario } from '@/test/semear-conta'
import { formatarCpfCnpj } from '@/lib/documento'
import { CHAVE, XML } from '@/test/carta-pdf-sintetica'
import { semearNotaDeCartas } from '@/test/semear-carta-correcao'
import { capturarErros } from '@/test/capturar-erros'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)
process.env.NOTAGATEWAY_TOKEN = 'token-de-teste-nao-real'

let sessao: Record<string, unknown> | null = null
let cookieGrupo: string | undefined
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => { if (!sessao) throw new Error('sem sessão'); return sessao } } }),
  mock.module('next/headers', { namedExports: { cookies: async () => ({ get: (n: string) => (n === 'grupoAtivo' && cookieGrupo ? { value: cookieGrupo } : undefined) }) } }),
]

// NG simulada: o que cada rota devolve, e o que foi pedido (para provar que não houve chamada).
type Resposta = { status: number; corpo: string }
let respostas: { xml: Resposta; carta: Resposta; empresa: Resposta }
let pedidos: string[] = []
const fetchOriginal = globalThis.fetch
const ok = (corpo: unknown): Resposta => ({ status: 200, corpo: typeof corpo === 'string' ? corpo : JSON.stringify(corpo) })

before(() => {
  globalThis.fetch = (async (u: string) => {
    pedidos.push(u)
    const r = u.endsWith('/xml') ? respostas.xml : u.includes('/cartaCorrecao/') ? respostas.carta : respostas.empresa
    return new Response(r.corpo, { status: r.status })
  }) as typeof fetch
})

let db: typeof import('@/lib/db')['db']
let cifrar: typeof import('@/lib/cripto')['cifrar']
let GET: typeof import('./route')['GET']
let GETXml: typeof import('../xml/route')['GET']
before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ cifrar } = await import('@/lib/cripto'))
  ;({ GET } = await import('./route'))
  ;({ GET: GETXml } = await import('../xml/route'))
})
after(async () => {
  globalThis.fetch = fetchOriginal
  for (const m of mocks) m.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})
afterEach(() => mock.restoreAll())
beforeEach(() => {
  sessao = null
  cookieGrupo = undefined
  pedidos = []
  respostas = {
    xml: ok(XML),
    carta: ok({ status: 'Autorizada', condicoesUso: 'Condições da NG.', dataCriacao: '2026-11-30T19:09:00Z', nfe: { chaveAcesso: CHAVE } }),
    empresa: ok({ cnpj: '11111111000191', razaoSocial: 'EMITENTE TESTE LTDA', inscricaoEstadual: '123456789', endereco: { logradouro: 'Rua Um', numero: '10', cidade: 'Pouso Alegre', uf: 'MG' } }),
  }
})

async function conta(nome: string, { ambienteDoGrupo = 'Homologacao' } = {}) {
  const suf = randomUUID()
  const base = await semearContaBase(db, { prefixo: 'CARTAPDF396', nome: `${nome} ${suf}`, cnpj: cnpjDeTeste() })
  const aux = await semearUsuario(db, base, { papel: 'aux_adm' })
  const vendedor = await semearUsuario(db, base, { papel: 'vendedor' })
  const socio = await semearUsuario(db, base, { papel: 'admin_socio' })
  const empresaId = `emp-${suf}`
  const token = `tok-${suf}`
  await db.execute(sql`insert into notagateway_config (grupo_id, token, empresa_id, ambiente)
    values (${base.grupoId}, ${cifrar(token)}, ${empresaId}, ${ambienteDoGrupo})`)
  const { carta, notaId } = await semearNotaDeCartas(db, base.grupoId, {
    sufixo: suf, chave: CHAVE,
    cliente: { nome: 'COMPRADOR TESTE', cpfCnpj: '12345678909', endereco: { logradouro: 'Rua Dois', numero: '20', cidade: 'Itajubá', uf: 'MG' } },
  })
  const como = (id: string, papel: string) => ({ id, papel, lojaId: base.lojaId, contaId: base.contaId, gruposAcesso: [], papeisExtras: [], modulosExtras: [] })
  return { ...base, empresaId, carta, notaId, comoAux: como(aux, 'aux_adm'), comoVendedor: como(vendedor, 'vendedor'), comoSocio: como(socio, 'admin_socio') }
}

const baixar = async (id: string, rota: 'pdf' | 'xml' = 'pdf') => {
  const porRota = rota === 'pdf' ? GET : GETXml
  const r = await porRota(new Request(`http://localhost/api/nf-saida/cartas/${id}/${rota}`) as never, { params: Promise.resolve({ id }) })
  return { r, status: r.status, tipo: r.headers.get('content-type'), buffer: Buffer.from(await r.arrayBuffer()) }
}
const corpoJson = (b: Buffer) => JSON.parse(b.toString('utf8'))

test('aux_adm da Conta baixa o PDF da carta autorizada; a NG é chamada com a empresa do grupo da carta', async () => {
  const a = await conta('A')
  sessao = a.comoAux
  const { r, status, tipo, buffer } = await baixar(await a.carta('autorizada', 2))
  assert.equal(status, 200)
  assert.equal(tipo, 'application/pdf')
  assert.match(r.headers.get('content-disposition') ?? '', /^attachment; filename="carta-correcao-nf123-2\.pdf"$/)
  assert.equal(buffer.subarray(0, 5).toString('latin1'), '%PDF-')
  const { text } = await extractText(new Uint8Array(buffer), { mergePages: true })
  const plano = text.replace(/\s+/g, ' ')
  for (const esperado of ['O modelo correto da moto é XYZ-2000.', 'EMITENTE TESTE LTDA', '123456789', 'COMPRADOR TESTE', 'Condições da NG.', '000.000.123', 'HOMOLOGAÇÃO']) {
    assert.ok(plano.includes(esperado), `faltou "${esperado}" no PDF`)
  }
  assert.ok(pedidos.length === 3 && pedidos.every(p => p.includes(a.empresaId)), 'toda chamada à NG usa a empresa do grupo da carta')
})

test('carta de NF do 2º CNPJ com a configuração só do 1º: 409 com a frase de configuração, sem chamar a NG', async () => {
  const a = await conta('A')
  sessao = a.comoAux
  const idCarta = await a.carta('autorizada')
  const cnpjB = await semearSegundoCnpj(db, a.grupoId)
  await db.execute(sql`update notas_fiscais_saida set cnpj_grupo_id = ${cnpjB} where id = ${a.notaId}`)
  await db.execute(sql`update notas_fiscais_saida_cartas set cnpj_grupo_id = ${cnpjB} where id = ${idCarta}`)
  const { status, buffer } = await baixar(idCarta)
  assert.equal(status, 409)
  assert.equal(corpoJson(buffer).error, `Esta NF é do CNPJ ${formatarCpfCnpj(await cnpjDoId(db, cnpjB))}, que está sem empresa na Nota Gateway. Peça à administração.`)
  assert.deepEqual(pedidos, [])
})

test('Conta B pedindo a carta da Conta A recebe o mesmo 404 e o mesmo corpo de id que não existe, sem chamar a NG', async () => {
  const a = await conta('A')
  const b = await conta('B')
  const cartaDeA = await a.carta('autorizada')
  sessao = b.comoAux
  const alheia = await baixar(cartaDeA)
  const inexistente = await baixar(randomUUID())
  assert.equal(alheia.status, 404)
  assert.equal(inexistente.status, 404)
  assert.deepEqual(corpoJson(alheia.buffer), corpoJson(inexistente.buffer))
  assert.deepEqual(pedidos, [])
})

test('admin_socio com o cookie apontando o grupo da outra Conta continua sem ver a carta dela', async () => {
  const a = await conta('A')
  const b = await conta('B')
  const cartaDeB = await b.carta('autorizada')
  sessao = a.comoSocio
  cookieGrupo = b.grupoId
  const { status } = await baixar(cartaDeB)
  assert.equal(status, 404)
  assert.deepEqual(pedidos, [])
})

// Aqui só a conferência de grupo decide: a Conta é a mesma, então o filtro de Conta da leitura deixa passar.
test('aux_adm do grupo Y pede a carta do grupo X da MESMA Conta: 404 igual ao de id inexistente, sem chamar a NG', async () => {
  const a = await conta('A')
  const y = await semearGrupo(db, a.contaId, { prefixo: 'CARTAPDF396', nome: `Y ${randomUUID()}`, cnpj: cnpjDeTeste() })
  const auxY = await semearUsuario(db, { ...a, grupoId: y.grupoId, lojaId: y.lojaId }, { papel: 'aux_adm', rotulo: 'auxY' })
  sessao = { id: auxY, papel: 'aux_adm', lojaId: y.lojaId, contaId: a.contaId, gruposAcesso: [], papeisExtras: [], modulosExtras: [] }
  const alheia = await baixar(await a.carta('autorizada'))
  assert.equal(alheia.status, 404)
  assert.deepEqual(corpoJson(alheia.buffer), corpoJson((await baixar(randomUUID())).buffer))
  assert.deepEqual(pedidos, [])
})

test('admin_geral baixa a carta de qualquer Conta, com a empresa do grupo da carta', async () => {
  const a = await conta('A')
  const b = await conta('B')
  sessao = { ...a.comoAux, papel: 'admin_geral' }
  const { status, tipo } = await baixar(await b.carta('autorizada'))
  assert.equal(status, 200)
  assert.equal(tipo, 'application/pdf')
  assert.ok(pedidos.length === 3 && pedidos.every(p => p.includes(b.empresaId)))
})

test('id que nem é UUID responde o mesmo 404, não um erro do banco', async () => {
  const a = await conta('A')
  sessao = a.comoAux
  const { status, buffer } = await baixar('nao-e-uuid')
  assert.equal(status, 404)
  assert.deepEqual(corpoJson(buffer), corpoJson((await baixar(randomUUID())).buffer))
})

test('vendedor recebe 403, sem chamar a NG', async () => {
  const a = await conta('A')
  sessao = a.comoVendedor
  const { status } = await baixar(await a.carta('autorizada'))
  assert.equal(status, 403)
  assert.deepEqual(pedidos, [])
})

test('sem login: vai para /login', async () => {
  const a = await conta('A')
  const { r, status } = await baixar(await a.carta('autorizada'))
  assert.equal(status, 307)
  assert.equal(new URL(r.headers.get('location')!).pathname, '/login')
})

test('carta pendente ou recusada: 404, sem chamar a NG', async () => {
  const a = await conta('A')
  sessao = a.comoAux
  for (const situacao of ['pendente', 'recusada'] as const) {
    assert.equal((await baixar(await a.carta(situacao, 3))).status, 404)
  }
  assert.deepEqual(pedidos, [])
})

test('ambiente do grupo diferente do da carta: 409 com a orientação, sem chamar a NG', async () => {
  const a = await conta('A', { ambienteDoGrupo: 'Producao' })
  sessao = a.comoAux
  const { status, buffer } = await baixar(await a.carta('autorizada'))
  assert.equal(status, 409)
  assert.match(corpoJson(buffer).error, /baixar o PDF/)
  assert.deepEqual(pedidos, [])
})

test('variável NOTAGATEWAY_TOKEN ausente: PDF e XML da carta respondem 409 com a frase do servidor (não a de cadastro), sem chamar a NG', async () => {
  const a = await conta('A')
  sessao = a.comoAux
  const idCarta = await a.carta('autorizada')
  const antes = process.env.NOTAGATEWAY_TOKEN
  delete process.env.NOTAGATEWAY_TOKEN
  try {
    for (const rota of ['pdf', 'xml'] as const) {
      const { status, buffer } = await baixar(idCarta, rota)
      assert.equal(status, 409, `rota ${rota}`)
      assert.equal(corpoJson(buffer).error, 'Não deu para falar com a Nota Gateway agora: a configuração do servidor está incompleta. Avise a equipe do MOVA.', `rota ${rota}`)
    }
    assert.deepEqual(pedidos, [])
  } finally {
    process.env.NOTAGATEWAY_TOKEN = antes
  }
})

for (const [nome, qual, statusDaNg] of [['XML', 'xml', 500], ['consulta da carta', 'carta', 400], ['cadastro da empresa', 'empresa', 404]] as const) {
  test(`NG com erro (${statusDaNg}) na ${nome}: 502 com frase do MOVA, sem o corpo da NG, o token nem o empresaId`, async () => {
    const registros = capturarErros()
    const tokenEmUso = process.env.NOTAGATEWAY_TOKEN
    assert.ok(tokenEmUso)
    const a = await conta('A')
    sessao = a.comoAux
    respostas[qual] = { status: statusDaNg, corpo: `Rota /empresas/${a.empresaId} recusou o token ${tokenEmUso}` }
    const { status, buffer } = await baixar(await a.carta('autorizada'))
    const texto = buffer.toString('utf8')
    assert.equal(status, 502)
    assert.ok(!texto.includes(a.empresaId) && !texto.includes(tokenEmUso) && !texto.includes('recusou'), `vazou: ${texto}`)
    // O log também não leva o empresaId, o token nem o corpo da NG (#126, #607): só o nome do erro.
    assert.ok(registros.length > 0, 'a falha tem que ficar registrada')
    const log = JSON.stringify(registros)
    assert.ok(!log.includes(a.empresaId) && !log.includes(tokenEmUso) && !log.includes('recusou'), `o log vazou: ${log}`)
    assert.match(corpoJson(buffer).error, /^Não deu para montar o PDF da carta/)
  })
}

test('XML da carta em formato inesperado: 502 com a frase do MOVA', async t => {
  t.mock.method(console, 'error', () => {})
  const a = await conta('A')
  sessao = a.comoAux
  respostas.xml = ok('<a><b>segredo</b></a>')
  const { status, buffer } = await baixar(await a.carta('autorizada'))
  assert.equal(status, 502)
  assert.ok(!buffer.toString('utf8').includes('segredo'))
})

test('a NG não conhece a carta (404 na consulta): 502 com a frase do MOVA', async t => {
  t.mock.method(console, 'error', () => {})
  const a = await conta('A')
  sessao = a.comoAux
  respostas.carta = { status: 404, corpo: '' }
  assert.equal((await baixar(await a.carta('autorizada'))).status, 502)
})
