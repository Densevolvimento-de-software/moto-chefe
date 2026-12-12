// Teste de banco: criar e atualizar o rascunho da NF no Bling. Prova o que volta à tela e o que vai ao log: a resposta
// crua do Bling (corpo de erro, HTML, renovação do token) não aparece em nenhum dos dois, e as frases do app aparecem.
// Só o fetch do Bling e a sessão são simulados; o banco e src/lib/bling.ts rodam de verdade.
import { after, afterEach, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { redirect } from 'next/navigation'
import { blingConfig, grupos, modeloBlingCodigos, vendas } from '@/lib/db/schema'
import { cnpjDeTeste, semearContaBase, semearModelo, semearUsuario, type Base } from '@/test/semear-conta'
import { sessaoDe, type Sessao } from '@/test/sessao'
import { semearVendaMoto } from '@/test/semear-alvos-conciliacao'
import { capturarErros } from '@/test/capturar-erros'
import { erroDe, foiAoLog, GENERICA } from '@/test/nota-gateway-rede'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY = 'a'.repeat(64)

// Quem está logado: sem sessão, o getUsuarioLogado real redireciona ao login; aqui o mesmo redirect sai do mock.
let sessao: Sessao | null = null
const authMock = mock.module('@/lib/auth', { namedExports: {
  getUsuarioLogado: async () => {
    if (!sessao) redirect('/login')
    return sessao
  },
} })

type Db = typeof import('@/lib/db')
let db: Db['db']
let acoes: typeof import('@/app/(dashboard)/vendas/actions')

before(async () => {
  ;({ db } = await import('@/lib/db'))
  acoes = await import('@/app/(dashboard)/vendas/actions')
})
afterEach(() => mock.restoreAll())
after(async () => {
  authMock.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

type Modo = 'criar' | 'atualizar'
const MODOS: Modo[] = ['criar', 'atualizar']
const RASCUNHO = '9001'
const SEM_VENDA = 'Nenhuma venda pendente de NF encontrada'
const URL_RASCUNHO = `https://www.bling.com.br/notas.fiscais.php#edit/${RASCUNHO}`
// Onde cada ação grava o rascunho na Bling: criar faz POST e atualizar faz PUT no rascunho já existente.
const ENVIO: Record<Modo, { metodo: string; caminho: string }> = {
  criar: { metodo: 'POST', caminho: '/nfe' },
  atualizar: { metodo: 'PUT', caminho: `/nfe/${RASCUNHO}` },
}
// Nome da origem que a ação põe no log quando o erro é interno.
const ORIGEM: Record<Modo, string> = { criar: '[rascunho-bling]', atualizar: '[atualizar-rascunho-bling]' }

const acao = (modo: Modo, motoId: string) =>
  modo === 'criar' ? acoes.criarRascunhoBlingAction(motoId) : acoes.atualizarRascunhoBlingAction(motoId)

type Cenario = { base: Base; aux: string; vendedor: string; mecanico: string; vendaId: string; motoId: string; modeloNome: string }

/** Uma Conta com a venda pendente de NF da moto, o operador (aux_adm), um vendedor e um mecânico. */
async function cenario(prefixo: string, opcoes: { semCodigo?: boolean } = {}): Promise<Cenario> {
  const suf = randomUUID()
  const base = await semearContaBase(db, { prefixo, nome: suf, cnpj: cnpjDeTeste() })
  const aux = await semearUsuario(db, base, { papel: 'aux_adm', rotulo: 'aux', comConta: true })
  const vendedor = await semearUsuario(db, base, { papel: 'vendedor', rotulo: 'vendedor', comConta: true })
  const mecanico = await semearUsuario(db, base, { papel: 'mecanico', rotulo: 'mecanico', comConta: true })
  const modeloNome = `Modelo ${suf}`
  const modeloId = await semearModelo(db, modeloNome)
  if (!opcoes.semCodigo) await db.insert(modeloBlingCodigos).values({ modeloId, grupoId: base.grupoId, codigo: 'SKU-769' })
  const vendaId = await semearVendaMoto(db, { lojaId: base.lojaId, usuarioId: vendedor, modeloId }, [{ tipo: 'pix', valor: 1000 }])
  const [{ motoId }] = await db.select({ motoId: vendas.motoId }).from(vendas).where(eq(vendas.id, vendaId))
  return { base, aux, vendedor, mecanico, vendaId, motoId: motoId as string, modeloNome }
}

/** Venda pronta para o rascunho: NF liberada e, em `atualizar`, o rascunho já gravado na venda. */
async function prepararVenda(c: Cenario, modo: Modo, { liberada = true } = {}) {
  await db.update(vendas)
    .set({ nfLiberadaEm: liberada ? new Date() : null, blingNfeId: modo === 'atualizar' ? RASCUNHO : null })
    .where(eq(vendas.id, c.vendaId))
}

/**
 * Bling conectado no grupo. Por padrão o token não precisa de renovação; `expirado` põe o token vencido, e aí a
 * ação tem que renová-lo antes de chamar a API. `comCredenciais` põe Client ID e Secret do grupo.
 */
async function conectarBling(base: Base, comCredenciais = true, expirado = false) {
  if (comCredenciais) {
    await db.update(grupos).set({ blingClientId: 'cliente-769', blingClientSecret: 'segredo-769' }).where(eq(grupos.id, base.grupoId))
  }
  await db.insert(blingConfig).values({
    grupoId: base.grupoId, accessToken: 'acesso-769', refreshToken: 'renovacao-769',
    expiresAt: new Date(Date.now() + (expirado ? -60_000 : 60 * 60 * 1000)),
  })
}

const operador = (c: Cenario) => { sessao = sessaoDe(c.base, 'aux_adm', c.aux) }
const blingIdNoBanco = async (vendaId: string) =>
  (await db.select({ blingNfeId: vendas.blingNfeId }).from(vendas).where(eq(vendas.id, vendaId)))[0].blingNfeId

type Chamada = { metodo: string; caminho: string; corpo: unknown }

/**
 * Fronteira do Bling: o fetch de api.bling.com.br e o endpoint de token. A escrita do rascunho devolve `escrita`;
 * vendedores e a leitura do rascunho têm resposta padrão; `token` responde a renovação do token, se o teste precisar.
 * Outro host ou rota não prevista falha o teste.
 */
function bling(modo: Modo, escrita: () => Response, token?: () => Response): Chamada[] {
  const chamadas: Chamada[] = []
  mock.method(globalThis, 'fetch', async (entrada: string | URL | Request, init?: RequestInit) => {
    const endereco = new URL(String(entrada))
    const metodo = init?.method ?? 'GET'
    if (endereco.hostname === 'www.bling.com.br' && endereco.pathname === '/Api/v3/oauth/token') {
      chamadas.push({ metodo, caminho: '/oauth/token', corpo: undefined })
      if (!token) throw new Error('renovação de token não prevista neste teste')
      return token()
    }
    if (endereco.hostname !== 'api.bling.com.br') throw new Error(`host não previsto no teste: ${endereco.hostname}`)
    const caminho = endereco.pathname.replace('/Api/v3', '') + endereco.search
    chamadas.push({ metodo, caminho, corpo: init?.body ? JSON.parse(String(init.body)) : undefined })
    if (metodo === 'GET' && caminho.startsWith('/vendedores')) return Response.json({ data: [] })
    if (modo === 'atualizar' && metodo === 'GET' && caminho === `/nfe/${RASCUNHO}`) return Response.json({ data: { id: 9001, numero: 77 } })
    if (metodo === ENVIO[modo].metodo && caminho === ENVIO[modo].caminho) return escrita()
    throw new Error(`rota do Bling não prevista no teste: ${metodo} ${caminho}`)
  })
  return chamadas
}

const criada = () => Response.json({ data: { id: 9001 } })
const erroDoBling = (status: number, corpo: string, tipo = 'application/json') =>
  new Response(corpo, { status, headers: { 'content-type': tipo } })

for (const modo of MODOS) {
  test(`${modo} E1: id de moto que não é UUID responde só a frase de não encontrada, e nada é enviado ao Bling`, async () => {
    const c = await cenario('RASC769E1')
    operador(c)
    await prepararVenda(c, modo)
    const chamadas = bling(modo, criada)
    assert.equal(erroDe(await acao(modo, 'nao-e-uuid')), SEM_VENDA)
    assert.equal(chamadas.length, 0)
  })

  test(`${modo} E2: id de moto que não existe responde a mesma frase de não encontrada`, async () => {
    const c = await cenario('RASC769E2')
    operador(c)
    await prepararVenda(c, modo)
    const chamadas = bling(modo, criada)
    assert.equal(erroDe(await acao(modo, randomUUID())), SEM_VENDA)
    assert.equal(chamadas.length, 0)
  })

  test(`${modo} E3: moto da Conta A pedida pelo operador da Conta B responde a mesma frase, e a venda da A fica como estava`, async () => {
    const a = await cenario('RASC769E3A')
    const b = await cenario('RASC769E3B')
    await prepararVenda(a, modo)
    const antes = await blingIdNoBanco(a.vendaId)
    sessao = sessaoDe(b.base, 'aux_adm', b.aux)
    const chamadas = bling(modo, criada)
    assert.equal(erroDe(await acao(modo, a.motoId)), SEM_VENDA)
    assert.equal(await blingIdNoBanco(a.vendaId), antes)
    assert.equal(chamadas.length, 0)
  })

  test(`${modo} T1: Bling responde 500 sem campo de validação: a tela recebe a frase genérica e o log não leva o corpo`, async () => {
    const c = await cenario('RASC769T1')
    operador(c)
    await prepararVenda(c, modo)
    await conectarBling(c.base)
    bling(modo, () => erroDoBling(500, JSON.stringify({ detalhe: 'MARCADOR-1' })))
    const erros = capturarErros()
    assert.equal(erroDe(await acao(modo, c.motoId)), GENERICA)
    assert.equal(foiAoLog(erros, 'MARCADOR-1'), false)
    assert.equal(foiAoLog(erros, ORIGEM[modo]), true)
  })

  test(`${modo} T2: Bling responde 502 com HTML: a tela recebe a frase genérica e o log não leva o corpo`, async () => {
    const c = await cenario('RASC769T2')
    operador(c)
    await prepararVenda(c, modo)
    await conectarBling(c.base)
    bling(modo, () => erroDoBling(502, 'MARCADOR-2 <html>erro</html>', 'text/html'))
    const erros = capturarErros()
    assert.equal(erroDe(await acao(modo, c.motoId)), GENERICA)
    assert.equal(foiAoLog(erros, 'MARCADOR-2'), false)
    assert.equal(foiAoLog(erros, ORIGEM[modo]), true)
  })

  test(`${modo} T3: Bling responde 400 com error.message: a tela recebe a frase genérica, não a mensagem do Bling`, async () => {
    const c = await cenario('RASC769T3')
    operador(c)
    await prepararVenda(c, modo)
    await conectarBling(c.base)
    bling(modo, () => erroDoBling(400, JSON.stringify({ error: { message: 'MARCADOR-3' } })))
    const erros = capturarErros()
    assert.equal(erroDe(await acao(modo, c.motoId)), GENERICA)
    assert.equal(foiAoLog(erros, 'MARCADOR-3'), false)
  })

  test(`${modo} T4: Bling recusa um campo de validação: a tela mostra a mensagem do campo`, async () => {
    const c = await cenario('RASC769T4')
    operador(c)
    await prepararVenda(c, modo)
    await conectarBling(c.base)
    bling(modo, () => erroDoBling(400, JSON.stringify({ error: { fields: [{ msg: 'MARCADOR-4' }] } })))
    assert.equal(erroDe(await acao(modo, c.motoId)), 'MARCADOR-4')
  })

  test(`${modo} T4b: Bling recusa um campo de validação sem mensagem: a tela recebe a frase genérica, não uma frase vazia`, async () => {
    const c = await cenario('RASC769T4B')
    operador(c)
    await prepararVenda(c, modo)
    await conectarBling(c.base)
    bling(modo, () => erroDoBling(400, JSON.stringify({ error: { fields: [{}] } })))
    assert.equal(erroDe(await acao(modo, c.motoId)), GENERICA)
  })

  test(`${modo} G3: Bling não conectado: a frase de conexão, e nada é enviado`, async () => {
    const c = await cenario('RASC769G3')
    operador(c)
    await prepararVenda(c, modo)
    const chamadas = bling(modo, criada)
    assert.equal(erroDe(await acao(modo, c.motoId)), 'Bling não conectado. Configure em Admin → Bling NF-e.')
    assert.equal(chamadas.length, 0)
  })

  test(`${modo} G4: grupo sem Client ID e Secret: a frase de credenciais, e nada é enviado`, async () => {
    const c = await cenario('RASC769G4')
    operador(c)
    await prepararVenda(c, modo)
    await conectarBling(c.base, false)
    const chamadas = bling(modo, criada)
    assert.equal(erroDe(await acao(modo, c.motoId)),
      'Client ID/Secret do Bling não configurados para este grupo. Configure em Admin → Grupos.')
    assert.equal(chamadas.length, 0)
  })

  test(`${modo} G5: Bling recusa o município: o aviso de Cidade com a mensagem do campo`, async () => {
    const c = await cenario('RASC769G5')
    operador(c)
    await prepararVenda(c, modo)
    await conectarBling(c.base)
    bling(modo, () => erroDoBling(400, JSON.stringify({ error: { fields: [{ msg: 'MARCADOR-5 município inválido' }] } })))
    assert.equal(erroDe(await acao(modo, c.motoId)),
      'MARCADOR-5 município inválido. Para corrigir: edite a venda, ajuste o campo Cidade para o nome exato do município (ex: "Poços de Caldas") e tente novamente. Se persistir, deixe o campo Cidade em branco.')
  })

  test(`${modo} G6: modelo sem código Bling no grupo: a frase do código, e nada é enviado`, async () => {
    const c = await cenario('RASC769G6', { semCodigo: true })
    operador(c)
    await prepararVenda(c, modo)
    await conectarBling(c.base)
    const chamadas = bling(modo, criada)
    const esperada = modo === 'criar'
      ? `Código Bling não configurado para "M ${c.modeloNome}" neste grupo. Configure em Admin → Modelos.`
      : 'Código Bling não encontrado para este modelo neste grupo'
    assert.equal(erroDe(await acao(modo, c.motoId)), esperada)
    assert.equal(chamadas.length, 0)
  })

  test(`${modo} P1: vendedor e mecânico recebem a frase de permissão, e nada é enviado nem gravado`, async () => {
    const c = await cenario('RASC769P1')
    await prepararVenda(c, modo)
    await conectarBling(c.base)
    const chamadas = bling(modo, criada)
    for (const [papel, id] of [['vendedor', c.vendedor], ['mecanico', c.mecanico]] as const) {
      sessao = sessaoDe(c.base, papel, id)
      assert.equal(erroDe(await acao(modo, c.motoId)), 'Sem permissão para emitir NF', papel)
    }
    assert.equal(chamadas.length, 0)
    assert.equal(await blingIdNoBanco(c.vendaId), modo === 'atualizar' ? RASCUNHO : null)
  })

  test(`${modo} P2: sessão expirada: a action redireciona ao login e não devolve frase`, async () => {
    const c = await cenario('RASC769P2')
    await prepararVenda(c, modo)
    sessao = null
    const erro = await acao(modo, c.motoId).then(() => null, (e: unknown) => e)
    const digest = (erro as { digest?: unknown } | null)?.digest
    assert.equal(typeof digest, 'string', 'a action respondeu em vez de redirecionar')
    assert.match(digest as string, /^NEXT_REDIRECT;\w+;\/login;/)
  })

}

// Só criar tem a trava de contrato (actions.ts, bloqueioNf); atualizar não tem. Por isso H4 fica só para criar.
test('criar H4: sem contrato assinado e sem liberação: a frase do contrato, e nada é enviado', async () => {
  const c = await cenario('RASC769H4')
  operador(c)
  await prepararVenda(c, 'criar', { liberada: false })
  const chamadas = bling('criar', criada)
  assert.equal(erroDe(await acoes.criarRascunhoBlingAction(c.motoId)),
    'O contrato desta venda ainda não foi assinado pelo cliente. Envie o contrato para assinatura ou peça a um administrador para liberar com justificativa.')
  assert.equal(chamadas.length, 0)
})

test('criar T5: Bling devolve criação sem id: a frase genérica, e a venda não grava rascunho', async () => {
  const c = await cenario('RASC769E5')
  operador(c)
  await prepararVenda(c, 'criar')
  await conectarBling(c.base)
  bling('criar', () => Response.json({ data: {} }))
  assert.equal(erroDe(await acoes.criarRascunhoBlingAction(c.motoId)), GENERICA)
  assert.equal(await blingIdNoBanco(c.vendaId), null)
})

test('criar T6: o token vencido e a renovação recusada: a tela recebe a frase genérica, o log não leva o corpo, e a API do Bling não é chamada', async () => {
  const c = await cenario('RASC769T6')
  operador(c)
  await prepararVenda(c, 'criar')
  await conectarBling(c.base, true, true)
  const chamadas = bling('criar', criada, () => erroDoBling(400, JSON.stringify({ error: 'invalid_grant', detalhe: 'MARCADOR-TOKEN' })))
  const erros = capturarErros()
  assert.equal(erroDe(await acoes.criarRascunhoBlingAction(c.motoId)), GENERICA)
  assert.equal(foiAoLog(erros, '[rascunho-bling]'), true)
  assert.equal(foiAoLog(erros, 'MARCADOR-TOKEN'), false)
  assert.equal(chamadas.some(x => x.caminho === '/oauth/token'), true)
  assert.equal(chamadas.filter(x => x.caminho !== '/oauth/token').length, 0)
})

test('criar G1: CPF vazio na venda: a frase de CPF, e nada é enviado', async () => {
  const c = await cenario('RASC769G1')
  operador(c)
  await prepararVenda(c, 'criar')
  await conectarBling(c.base)
  await db.update(vendas).set({ clienteCpf: '' }).where(eq(vendas.id, c.vendaId))
  const chamadas = bling('criar', criada)
  assert.equal(erroDe(await acoes.criarRascunhoBlingAction(c.motoId)),
    'CPF do cliente não informado. Edite a venda e adicione o CPF antes de emitir a NF-e.')
  assert.equal(chamadas.length, 0)
})

test('atualizar G2: CPF vazio com rascunho já gravado: a frase de CPF, e nada é lido nem alterado no Bling', async () => {
  const c = await cenario('RASC769G2')
  operador(c)
  await prepararVenda(c, 'atualizar')
  await conectarBling(c.base)
  await db.update(vendas).set({ clienteCpf: '' }).where(eq(vendas.id, c.vendaId))
  const chamadas = bling('atualizar', () => Response.json({ data: {} }))
  assert.equal(erroDe(await acoes.atualizarRascunhoBlingAction(c.motoId)), 'CPF do cliente não informado.')
  assert.equal(chamadas.length, 0)
})

test('criar H1: Bling aceita o rascunho: a tela recebe o id e a URL, e a venda grava o id do Bling', async () => {
  const c = await cenario('RASC769H1')
  operador(c)
  await prepararVenda(c, 'criar')
  await conectarBling(c.base)
  const chamadas = bling('criar', criada)
  assert.deepEqual(await acoes.criarRascunhoBlingAction(c.motoId), { ok: true, blingId: 9001, url: URL_RASCUNHO })
  assert.equal(await blingIdNoBanco(c.vendaId), RASCUNHO)
  assert.equal(chamadas.filter(x => x.metodo === 'POST' && x.caminho === '/nfe').length, 1)
})

test('criar H2: venda que já tem rascunho: a tela recebe a URL dele, e nada é enviado ao Bling', async () => {
  const c = await cenario('RASC769H2')
  operador(c)
  await prepararVenda(c, 'atualizar')
  await conectarBling(c.base)
  const chamadas = bling('criar', criada)
  assert.deepEqual(await acoes.criarRascunhoBlingAction(c.motoId), { ok: true, blingId: 9001, url: URL_RASCUNHO })
  assert.equal(chamadas.length, 0)
})

test('atualizar H3: o rascunho é atualizado com o número que o Bling já tinha', async () => {
  const c = await cenario('RASC769H3')
  operador(c)
  await prepararVenda(c, 'atualizar')
  await conectarBling(c.base)
  const chamadas = bling('atualizar', () => Response.json({ data: {} }))
  assert.deepEqual(await acoes.atualizarRascunhoBlingAction(c.motoId), { ok: true, blingId: 9001, url: URL_RASCUNHO })
  const put = chamadas.find(x => x.metodo === 'PUT')
  assert.equal((put?.corpo as { numero?: number } | undefined)?.numero, 77)
})
