// Teste de banco: credenciais de integração do Bling cifradas em repouso (#1041). O Secret do grupo e os tokens de `bling_config` são gravados
// cifrados; a leitura ainda aceita o texto puro antigo; pacote que não abre responde uma frase própria; sem a chave mestra a renovação
// nem chama a rede. Só o fetch do Bling é simulado: o banco e src/lib/bling.ts rodam de verdade. Valores fictícios.
import { after, afterEach, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { blingConfig, grupos } from '@/lib/db/schema'
import { cnpjDeTeste, semearContaBase, type Base } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
const CHAVE = 'a'.repeat(64)
const OUTRA_CHAVE = 'b'.repeat(64)
process.env.CERT_MASTER_KEY = CHAVE

type Db = typeof import('@/lib/db')
let db: Db['db']
let bling: typeof import('@/lib/bling')
let cripto: typeof import('@/lib/cripto')
let RecusaUsuario: typeof import('@/lib/resultado-action')['RecusaUsuario']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  bling = await import('@/lib/bling')
  cripto = await import('@/lib/cripto')
  ;({ RecusaUsuario } = await import('@/lib/resultado-action'))
})
afterEach(() => {
  mock.restoreAll()
  process.env.CERT_MASTER_KEY = CHAVE
})
after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const NAO_ABRE = 'A credencial do Bling deste grupo está gravada mas não abre. Cadastre o Client Secret de novo em Admin → Grupos e reconecte em Admin → Bling NF-e.'
const CLIENT_ID = 'cliente-1041'
const SECRET = 'segredo-1041'
const ACESSO = 'acesso-1041'
const RENOVACAO = 'renovacao-1041'
const ACESSO_NOVO = 'acesso-novo-1041'
const RENOVACAO_NOVA = 'renovacao-nova-1041'

/** Cifra como se outra instalação (outra CERT_MASTER_KEY) tivesse gravado: com a chave certa de volta, o pacote não abre. */
function cifradoPorOutraChave(valor: string): string {
  process.env.CERT_MASTER_KEY = OUTRA_CHAVE
  try { return cripto.cifrar(valor) } finally { process.env.CERT_MASTER_KEY = CHAVE }
}

type Linha = { secret: string; acesso: string; renovacao: string; expirado?: boolean }

/** Um grupo com o Bling conectado; cada valor entra como vier (texto puro antigo ou pacote). */
async function semear(l: Linha): Promise<Base> {
  const base = await semearContaBase(db, { prefixo: 'BLC1041', nome: randomUUID(), cnpj: cnpjDeTeste() })
  await db.update(grupos).set({ blingClientId: CLIENT_ID, blingClientSecret: l.secret }).where(eq(grupos.id, base.grupoId))
  await db.insert(blingConfig).values({
    grupoId: base.grupoId, accessToken: l.acesso, refreshToken: l.renovacao,
    expiresAt: new Date(Date.now() + (l.expirado ? -60_000 : 60 * 60 * 1000)),
  })
  return base
}

const gravado = async (grupoId: string) =>
  (await db.select({ acesso: blingConfig.accessToken, renovacao: blingConfig.refreshToken }).from(blingConfig).where(eq(blingConfig.grupoId, grupoId)))[0]

type Chamada = { endereco: string; autorizacao: string | undefined; corpo: string | undefined }

/** Fronteira do Bling: o endpoint de token devolve os tokens novos, a API devolve um DANFE. Registra o que foi pedido. */
function fronteiraDoBling(): Chamada[] {
  const chamadas: Chamada[] = []
  mock.method(globalThis, 'fetch', async (entrada: string | URL | Request, init?: RequestInit) => {
    const endereco = String(entrada)
    chamadas.push({
      endereco,
      autorizacao: (init?.headers as Record<string, string> | undefined)?.Authorization,
      corpo: init?.body ? String(init.body) : undefined,
    })
    if (endereco.endsWith('/oauth/token')) {
      return Response.json({ access_token: ACESSO_NOVO, refresh_token: RENOVACAO_NOVA, expires_in: 3600 })
    }
    return Response.json({ data: { linkDanfe: 'https://exemplo.invalido/danfe', linkPDF: 'https://exemplo.invalido/pdf' } })
  })
  return chamadas
}

const basic = `Basic ${Buffer.from(`${CLIENT_ID}:${SECRET}`).toString('base64')}`
const pedirDanfe = (grupoId: string) => bling.buscarLinksDanfe(grupoId, '55')

test('linha antiga em texto puro: o pedido ao Bling leva o token como está gravado', async () => {
  const base = await semear({ secret: SECRET, acesso: ACESSO, renovacao: RENOVACAO })
  const chamadas = fronteiraDoBling()
  assert.equal((await pedirDanfe(base.grupoId)).linkDanfe, 'https://exemplo.invalido/danfe')
  assert.deepEqual(chamadas.map(c => c.autorizacao), [`Bearer ${ACESSO}`])
})

test('linha cifrada: o pedido ao Bling leva o token aberto', async () => {
  const base = await semear({ secret: cripto.cifrar(SECRET), acesso: cripto.cifrar(ACESSO), renovacao: cripto.cifrar(RENOVACAO) })
  const chamadas = fronteiraDoBling()
  await pedirDanfe(base.grupoId)
  assert.deepEqual(chamadas.map(c => c.autorizacao), [`Bearer ${ACESSO}`])
})

for (const [rotulo, cifrar] of [['em texto puro', (v: string) => v], ['cifrada', (v: string) => cripto.cifrar(v)]] as const) {
  test(`renovação com a linha ${rotulo}: usa o Secret e o refresh abertos e grava os tokens novos cifrados`, async () => {
    const base = await semear({ secret: cifrar(SECRET), acesso: cifrar(ACESSO), renovacao: cifrar(RENOVACAO), expirado: true })
    const chamadas = fronteiraDoBling()
    await pedirDanfe(base.grupoId)
    assert.equal(chamadas[0].autorizacao, basic)
    assert.equal(new URLSearchParams(chamadas[0].corpo).get('refresh_token'), RENOVACAO)
    assert.equal(chamadas[1].autorizacao, `Bearer ${ACESSO_NOVO}`)
    const g = await gravado(base.grupoId)
    assert.equal(cripto.pacoteCifrado(g.acesso as string) && cripto.pacoteCifrado(g.renovacao as string), true)
    assert.equal(`${g.acesso}${g.renovacao}`.includes('novo'), false)
    assert.deepEqual([cripto.lerSegredo(g.acesso), cripto.lerSegredo(g.renovacao)], [ACESSO_NOVO, RENOVACAO_NOVA])
  })
}

test('salvarTokens grava a primeira conexão cifrada, e a segunda troca os pacotes', async () => {
  const base = await semearContaBase(db, { prefixo: 'BLC1041', nome: randomUUID(), cnpj: cnpjDeTeste() })
  await bling.salvarTokens(base.grupoId, ACESSO, RENOVACAO, 3600)
  const primeiro = await gravado(base.grupoId)
  assert.equal(`${primeiro.acesso}${primeiro.renovacao}`.includes('1041'), false)
  assert.deepEqual([cripto.lerSegredo(primeiro.acesso), cripto.lerSegredo(primeiro.renovacao)], [ACESSO, RENOVACAO])
  await bling.salvarTokens(base.grupoId, ACESSO_NOVO, RENOVACAO_NOVA, 3600)
  const segundo = await gravado(base.grupoId)
  assert.notEqual(segundo.acesso, primeiro.acesso)
  assert.deepEqual([cripto.lerSegredo(segundo.acesso), cripto.lerSegredo(segundo.renovacao)], [ACESSO_NOVO, RENOVACAO_NOVA])
})

test('getCredenciaisGrupo abre o Secret cifrado e devolve o texto puro antigo como está', async () => {
  const cifrada = await semear({ secret: cripto.cifrar(SECRET), acesso: ACESSO, renovacao: RENOVACAO })
  const antiga = await semear({ secret: SECRET, acesso: ACESSO, renovacao: RENOVACAO })
  assert.deepEqual(await bling.getCredenciaisGrupo(cifrada.grupoId), { clientId: CLIENT_ID, clientSecret: SECRET })
  assert.deepEqual(await bling.getCredenciaisGrupo(antiga.grupoId), { clientId: CLIENT_ID, clientSecret: SECRET })
})

// Pacote que não abre (CERT_MASTER_KEY trocada, valor corrompido): uma frase própria, sem o valor e sem a mensagem nativa do GCM, e nada vai ao Bling.
const casosQueNaoAbrem: [string, () => Linha][] = [
  ['o Secret', () => ({ secret: cifradoPorOutraChave(SECRET), acesso: ACESSO, renovacao: RENOVACAO })],
  ['o token de acesso', () => ({ secret: SECRET, acesso: cifradoPorOutraChave(ACESSO), renovacao: RENOVACAO })],
  ['o refresh token, com o acesso vencido', () => ({ secret: SECRET, acesso: ACESSO, renovacao: cifradoPorOutraChave(RENOVACAO), expirado: true })],
]
for (const [quem, linha] of casosQueNaoAbrem) {
  test(`${quem} gravado com outra chave: a frase própria, sem o valor, e nenhuma chamada ao Bling`, async () => {
    const base = await semear(linha())
    const chamadas = fronteiraDoBling()
    const erro = await pedirDanfe(base.grupoId).then(() => null, (e: unknown) => e)
    assert.ok(erro instanceof RecusaUsuario)
    assert.equal((erro as Error).message, NAO_ABRE)
    assert.equal(chamadas.length, 0)
  })
}

test('sem a chave mestra, a renovação falha antes de chamar a rede e a linha segue como estava', async () => {
  const base = await semear({ secret: SECRET, acesso: ACESSO, renovacao: RENOVACAO, expirado: true })
  const chamadas = fronteiraDoBling()
  delete process.env.CERT_MASTER_KEY
  await assert.rejects(pedirDanfe(base.grupoId), /CERT_MASTER_KEY/)
  assert.equal(chamadas.length, 0)
  assert.deepEqual(await gravado(base.grupoId), { acesso: ACESSO, renovacao: RENOVACAO })
})

test('o status da conexão não decifra nada: segue respondendo sem a chave mestra', async () => {
  const base = await semear({ secret: cripto.cifrar(SECRET), acesso: cripto.cifrar(ACESSO), renovacao: cripto.cifrar(RENOVACAO) })
  delete process.env.CERT_MASTER_KEY
  assert.equal((await bling.getBlingStatus(base.grupoId)).conectado, true)
})
