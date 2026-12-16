// Teste de banco: as 4 actions de carta de correção da NF de saída. Só o fetch da Nota Gateway é simulado; a sessão
// vem do mock de getUsuarioLogado com a Conta da base, e o banco é o real.
import { after, afterEach, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { notasFiscaisSaida, notasFiscaisSaidaCartas, notagatewayConfig } from '@/lib/db/schema'
import { cnpjDeTeste, cnpjDoId, cnpjIdDoGrupo, semearContaBase, semearSegundoCnpj, semearUsuario, type Base } from '@/test/semear-conta'
import { formatarCpfCnpj } from '@/lib/documento'
import { sessaoDe, type Sessao } from '@/test/sessao'
import { semearNotaDeCartas } from '@/test/semear-carta-correcao'
import { erroDe, foiAoLog, GENERICA, network } from '@/test/nota-gateway-rede'
import { capturarErros } from '@/test/capturar-erros'
import { falharInsertQuando, MENSAGEM_DA_FALHA } from '@/test/falhar-insert'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY = 'a'.repeat(64)
process.env.NOTAGATEWAY_TOKEN = 'token-de-teste-nao-real'

// Quem está logado: lido a cada chamada, como o servidor lê o usuário na ação.
let sessao: Sessao | null = null
const authMock = mock.module('@/lib/auth', { namedExports: {
  getUsuarioLogado: async () => {
    if (!sessao) throw new Error('o teste precisa definir a sessão antes da ação')
    return sessao
  },
} })
// A consulta depois do envio espera segundos entre as rodadas: o teste só precisa da ordem, não do tempo.
const esperaMock = mock.module('@/lib/espera', { namedExports: { espera: async () => {} } })

type Db = typeof import('@/lib/db')
let db: Db['db']
let cartas: typeof import('@/app/(dashboard)/vendas/cartas-correcao-actions')
let cifrar: typeof import('@/lib/cripto')['cifrar']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ cifrar } = await import('@/lib/cripto'))
  cartas = await import('@/app/(dashboard)/vendas/cartas-correcao-actions')
})
afterEach(() => mock.restoreAll())
after(async () => {
  authMock.restore()
  esperaMock.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const TEXTO = 'Correção de teste: o modelo correto da moto é XYZ-2000.'
const NAO_ENVIADO = 'Não deu para confirmar o envio — reconsulte a carta em instantes'
const chaveSintetica = () => randomUUID().replace(/\D/g, '').padEnd(44, '1').slice(0, 44)

/** Uma Conta com uma NF autorizada e a configuração de emissão do grupo, mais o operador (aux_adm) e um vendedor. */
async function cenario(prefixo: string, ambiente: 'Homologacao' | 'Producao' = 'Homologacao') {
  const suf = randomUUID()
  const base = await semearContaBase(db, { prefixo, nome: suf, cnpj: cnpjDeTeste() })
  const aux = await semearUsuario(db, base, { papel: 'aux_adm', rotulo: 'aux', comConta: true })
  const vendedor = await semearUsuario(db, base, { papel: 'vendedor', rotulo: 'vendedor', comConta: true })
  await db.insert(notagatewayConfig).values({
    grupoId: base.grupoId, cnpjGrupoId: await cnpjIdDoGrupo(db, base.grupoId),
    token: cifrar('credencial-sintetica'), empresaId: `empresa-${suf}`, ambiente,
  })
  const nota = await semearNotaDeCartas(db, base.grupoId, { sufixo: suf, chave: chaveSintetica(), cliente: {} })
  return { base, aux, vendedor, notaId: nota.notaId, carta: nota.carta }
}

/** A frase da NF gravada quando o CNPJ da nota não tem empresa na Nota Gateway. */
const fraseSemEmpresa = async (cnpjGrupoId: string, complemento: string) =>
  `Esta NF é do CNPJ ${formatarCpfCnpj(await cnpjDoId(db, cnpjGrupoId))}, que está sem empresa na Nota Gateway. ${complemento}.`
const operador = (c: { base: Base; aux: string }) => { sessao = sessaoDe(c.base, 'aux_adm', c.aux) }
const cartasNoBanco = (notaId: string) => db.select().from(notasFiscaisSaidaCartas).where(eq(notasFiscaisSaidaCartas.notaId, notaId))

const envioOk = () => Response.json({}, { status: 200 })
const autorizada = () => Response.json({ status: 'Autorizada', motivoStatus: null, protocolo: '135260000000001' })
/** Como a Nota Gateway responde a carta que não conhece: 400 com NFe0001, não 404. */
const naoEncontradaNaNg = () => Response.json([{ codigo: 'NFe0001', mensagem: 'A Nota fiscal não foi encontrada. Por favor, verifique se o id foi informado corretamente' }], { status: 400 })

/** As rotas da carta na Nota Gateway: envio e consulta, cada teste troca a resposta que precisa. */
function ngDasCartas(rede: ReturnType<typeof network>, { envio = envioOk, consulta = autorizada }: {
  envio?: () => Response
  consulta?: () => Response
} = {}) {
  rede.responder = (metodo, caminho) => {
    if (metodo === 'POST' && caminho.endsWith('/nf-e/cartaCorrecao')) return envio()
    if (metodo === 'GET' && /\/nf-e\/cartaCorrecao\/[^/]+$/.test(caminho)) return consulta()
    return undefined
  }
  return rede
}

test('vendedor: as 4 ações recusam com a frase de permissão e a Nota Gateway não recebe nada', async () => {
  const c = await cenario('CARTA733V')
  sessao = sessaoDe(c.base, 'vendedor', c.vendedor)
  const rede = network()
  assert.equal(erroDe(await cartas.cartasDaNotaAction(c.notaId)), 'Sem permissão para consultar carta de correção')
  assert.equal(erroDe(await cartas.emitirCartaCorrecaoAction(c.notaId, TEXTO)), 'Sem permissão para emitir carta de correção')
  assert.equal(erroDe(await cartas.reconsultarCartasAction(c.notaId)), 'Sem permissão para consultar carta de correção')
  assert.equal(erroDe(await cartas.descartarCartaAction(c.notaId, randomUUID())), 'Sem permissão para descartar carta de correção')
  assert.equal(rede.chamadas, 0)
})

test('texto de 14 e de 1001 caracteres: a frase de limite, e nada é gravado', async () => {
  const c = await cenario('CARTA733T')
  operador(c)
  const rede = network()
  assert.equal(erroDe(await cartas.emitirCartaCorrecaoAction(c.notaId, 'x'.repeat(14))), 'A correção precisa de pelo menos 15 caracteres.')
  assert.equal(erroDe(await cartas.emitirCartaCorrecaoAction(c.notaId, 'x'.repeat(1001))), 'A correção pode ter no máximo 1000 caracteres.')
  assert.equal((await cartasNoBanco(c.notaId)).length, 0)
  assert.equal(rede.chamadas, 0)
})

test('nota que não está autorizada: a frase de só nota autorizada, e nada é enviado', async () => {
  const c = await cenario('CARTA733N')
  await db.update(notasFiscaisSaida).set({ status: 'Negada' }).where(eq(notasFiscaisSaida.id, c.notaId))
  operador(c)
  const rede = network()
  assert.equal(erroDe(await cartas.emitirCartaCorrecaoAction(c.notaId, TEXTO)), 'Só nota autorizada recebe carta de correção')
  assert.equal((await cartasNoBanco(c.notaId)).length, 0)
  assert.equal(rede.chamadas, 0)
})

test('nota de um ambiente com o grupo no outro: a frase de ambiente, e nada é enviado', async () => {
  const c = await cenario('CARTA733D')
  await db.update(notasFiscaisSaida).set({ ambiente: 'Producao' }).where(eq(notasFiscaisSaida.id, c.notaId))
  operador(c)
  const rede = network()
  assert.equal(erroDe(await cartas.emitirCartaCorrecaoAction(c.notaId, TEXTO)),
    'Esta nota é de produção e o grupo está em homologação. Volte o ambiente em Admin, Notas fiscais, para corrigi-la')
  assert.equal(rede.chamadas, 0)
})

test('com uma carta pendente: a frase de espera da SEFAZ, a lista vai junto e nada é enviado', async () => {
  const c = await cenario('CARTA733P')
  await c.carta('pendente', 1)
  operador(c)
  const rede = network()
  const r = await cartas.emitirCartaCorrecaoAction(c.notaId, TEXTO)
  assert.equal(erroDe(r), 'Já há uma carta de correção aguardando a SEFAZ: reconsulte antes de enviar outra.')
  assert.equal(r.cartas?.length, 1)
  assert.equal(rede.chamadas, 0)
})

test('com 20 cartas autorizadas: a frase do limite da SEFAZ, e nada é enviado', async () => {
  const c = await cenario('CARTA733L')
  for (let n = 1; n <= 20; n++) await c.carta('autorizada', n)
  operador(c)
  const rede = network()
  assert.equal(erroDe(await cartas.emitirCartaCorrecaoAction(c.notaId, TEXTO)), 'Esta nota já tem 20 cartas de correção, o limite da SEFAZ.')
  assert.equal(rede.chamadas, 0)
})

test('emitir: envia, a consulta confirma a autorização e a lista mostra a carta de número 1', async () => {
  const c = await cenario('CARTA733F')
  operador(c)
  const rede = network()
  let envios = 0
  ngDasCartas(rede, { envio: () => { envios++; return envioOk() } })
  const r = await cartas.emitirCartaCorrecaoAction(c.notaId, TEXTO)
  assert.equal(envios, 1)
  assert.equal(r.ok, true)
  assert.deepEqual(r.cartas?.map(x => [x.numero, x.situacao]), [[1, 'autorizada']])
})

test('a Nota Gateway recusa o envio (4xx): a carta fica recusada com o motivo, e a ação responde ok com a lista', async () => {
  const c = await cenario('CARTA733R')
  operador(c)
  const rede = network()
  ngDasCartas(rede, { envio: () => Response.json([{ codigo: 'X1', mensagem: 'Nota inválida' }], { status: 422 }) })
  const r = await cartas.emitirCartaCorrecaoAction(c.notaId, TEXTO)
  assert.equal(r.ok, true)
  assert.deepEqual(r.cartas?.map(x => [x.situacao, x.motivoStatus]), [['recusada', 'Nota inválida']])
})

test('a Nota Gateway responde 500 no envio: a frase documentada vai entre parênteses, sem a causa interna', async () => {
  const c = await cenario('CARTA733500')
  operador(c)
  const rede = network()
  ngDasCartas(rede, { envio: () => new Response('Erro interno do servidor', { status: 500 }) })
  assert.equal(erroDe(await cartas.emitirCartaCorrecaoAction(c.notaId, TEXTO)),
    'Não deu para confirmar o envio (Nota Gateway com erro interno (500)) — reconsulte a carta em instantes')
  assert.equal((await cartasNoBanco(c.notaId))[0].situacao, 'pendente')
})

test('rede caída no envio: a tela recebe a frase sem a causa, a causa vai ao log e a carta fica pendente', async () => {
  const c = await cenario('CARTA733C')
  operador(c)
  const rede = network()
  rede.enviosCaidos = true
  const erros = capturarErros()
  assert.equal(erroDe(await cartas.emitirCartaCorrecaoAction(c.notaId, TEXTO)), NAO_ENVIADO)
  assert.ok(foiAoLog(erros, 'fetch failed'))
  assert.equal((await cartasNoBanco(c.notaId))[0].situacao, 'pendente')
})

test('a consulta falha depois do envio: a carta segue enviada, e a frase diz que a consulta falhou', async () => {
  const c = await cenario('CARTA733Q')
  operador(c)
  const rede = network()
  ngDasCartas(rede, { consulta: () => new Response('erro', { status: 500 }) })
  assert.equal(erroDe(await cartas.emitirCartaCorrecaoAction(c.notaId, TEXTO)),
    'Carta enviada, mas a consulta falhou (Falha ao consultar a carta de correção: HTTP 500) — reconsulte em instantes')
  assert.equal((await cartasNoBanco(c.notaId))[0].situacao, 'pendente')
})

test('erro de banco no insert da carta: a tela recebe a frase genérica, e a causa vai ao log', async () => {
  const c = await cenario('CARTA733B')
  operador(c)
  const rede = network()
  const correcao = `texto que falha no banco ${randomUUID()}`
  const desfazer = await falharInsertQuando(db, 'notas_fiscais_saida_cartas', `new.correcao = '${correcao}'`)
  const erros = capturarErros()
  try {
    assert.equal(erroDe(await cartas.emitirCartaCorrecaoAction(c.notaId, correcao)), GENERICA)
  } finally {
    await desfazer()
  }
  assert.ok(foiAoLog(erros, MENSAGEM_DA_FALHA))
  assert.equal(rede.chamadas, 0)
})

test('ambiente de produção fora do deploy de produção: a frase de ambiente, e a carta não fica pendente sem envio', async () => {
  const c = await cenario('CARTA733A', 'Producao')
  await db.update(notasFiscaisSaida).set({ ambiente: 'Producao' }).where(eq(notasFiscaisSaida.id, c.notaId))
  operador(c)
  const rede = network()
  const antes = process.env.VERCEL_ENV
  process.env.VERCEL_ENV = 'preview'
  try {
    assert.equal(erroDe(await cartas.emitirCartaCorrecaoAction(c.notaId, TEXTO)),
      'Fora da produção, a Nota Gateway só roda em homologação: troque o ambiente do grupo em Admin → Notas fiscais')
  } finally {
    if (antes === undefined) delete process.env.VERCEL_ENV
    else process.env.VERCEL_ENV = antes
  }
  assert.equal((await cartasNoBanco(c.notaId)).length, 0)
  assert.equal(rede.chamadas, 0)
})

test('variável presente e token gravado que não abre: a carta sai com a variável, sem log de decifrar', async () => {
  const c = await cenario('CARTA733K')
  await db.update(notagatewayConfig).set({ token: 'nao-e-cifra' }).where(eq(notagatewayConfig.grupoId, c.base.grupoId))
  operador(c)
  const rede = network()
  ngDasCartas(rede, {})
  const erros = capturarErros()
  const r = await cartas.emitirCartaCorrecaoAction(c.notaId, TEXTO)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.ok(rede.autorizacoes.length > 0, 'a Nota Gateway foi chamada')
  assert.deepEqual([...new Set(rede.autorizacoes)], ['Basic token-de-teste-nao-real'])
  assert.equal(foiAoLog(erros, 'Pacote cifrado malformado'), false)
})

test('sem configuração de emissão no grupo: a frase de configuração, sem log', async () => {
  const c = await cenario('CARTA733S')
  await db.delete(notagatewayConfig).where(eq(notagatewayConfig.grupoId, c.base.grupoId))
  operador(c)
  const erros = capturarErros()
  assert.equal(erroDe(await cartas.cartasDaNotaAction(c.notaId)), await fraseSemEmpresa(await cnpjIdDoGrupo(db, c.base.grupoId), 'Peça à administração'))
  assert.equal(erros.length, 0)
})

test('NF do 2º CNPJ com a configuração só do 1º: a frase de configuração, e a Nota Gateway não recebe nada', async () => {
  const c = await cenario('CARTA733CB')
  const cnpjB = await semearSegundoCnpj(db, c.base.grupoId)
  await db.update(notasFiscaisSaida).set({ cnpjGrupoId: cnpjB }).where(eq(notasFiscaisSaida.id, c.notaId))
  operador(c)
  const rede = network()
  ngDasCartas(rede)
  assert.equal(erroDe(await cartas.emitirCartaCorrecaoAction(c.notaId, TEXTO)),
    await fraseSemEmpresa(cnpjB, 'Peça à administração'))
  assert.equal(rede.chamadas, 0)
  assert.equal((await cartasNoBanco(c.notaId)).length, 0)
})

test('NF do 2º CNPJ com os dois CNPJs configurados: envia carta pela empresa do 2º e fica autorizada', async () => {
  const c = await cenario('CARTA733CC')
  const cnpjB = await semearSegundoCnpj(db, c.base.grupoId)
  await db.update(notasFiscaisSaida).set({ cnpjGrupoId: cnpjB }).where(eq(notasFiscaisSaida.id, c.notaId))
  const empresaB = `empresa-${cnpjB}`
  await db.insert(notagatewayConfig).values({ grupoId: c.base.grupoId, cnpjGrupoId: cnpjB, empresaId: empresaB })
  operador(c)
  const rede = network()
  const responder = ngDasCartas(rede).responder!
  const envios: string[] = []
  rede.responder = (metodo, caminho) => {
    if (metodo === 'POST' && caminho.endsWith('/nf-e/cartaCorrecao')) envios.push(caminho)
    return responder(metodo, caminho)
  }
  const r = await cartas.emitirCartaCorrecaoAction(c.notaId, TEXTO)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(envios, [`/v2/empresas/${empresaB}/nf-e/cartaCorrecao`])
  assert.deepEqual(r.cartas?.map(x => [x.numero, x.situacao]), [[1, 'autorizada']])
})

test('carta emitida de NF do 2º CNPJ grava na linha da carta o CNPJ da NF', async () => {
  const c = await cenario('CARTA733CL')
  const cnpjB = await semearSegundoCnpj(db, c.base.grupoId)
  await db.update(notasFiscaisSaida).set({ cnpjGrupoId: cnpjB }).where(eq(notasFiscaisSaida.id, c.notaId))
  await db.update(notagatewayConfig).set({ cnpjGrupoId: cnpjB }).where(eq(notagatewayConfig.grupoId, c.base.grupoId))
  operador(c)
  ngDasCartas(network())
  assert.equal((await cartas.emitirCartaCorrecaoAction(c.notaId, TEXTO)).ok, true)
  assert.equal((await cartasNoBanco(c.notaId))[0].cnpjGrupoId, cnpjB)
})

test('reconsultar com a rede caída: a tela recebe a frase genérica, e a causa vai ao log', async () => {
  const c = await cenario('CARTA733H')
  await c.carta('pendente', 1)
  operador(c)
  const rede = network()
  rede.caida = true
  const erros = capturarErros()
  assert.equal(erroDe(await cartas.reconsultarCartasAction(c.notaId)), GENERICA)
  assert.ok(foiAoLog(erros, 'fetch failed'))
})

test('descartar com a rede caída na consulta: a tela recebe a frase genérica, e a causa vai ao log', async () => {
  const c = await cenario('CARTA733X')
  const id = await c.carta('pendente', 1)
  await db.update(notasFiscaisSaidaCartas).set({ criadoEm: sql`now() - interval '1 hour'` }).where(eq(notasFiscaisSaidaCartas.id, id))
  operador(c)
  const rede = network()
  rede.caida = true
  const erros = capturarErros()
  assert.equal(erroDe(await cartas.descartarCartaAction(c.notaId, id)), GENERICA)
  assert.ok(foiAoLog(erros, 'fetch failed'))
})

test('descartar carta pendente antiga que a Nota Gateway não conhece (NFe0001): fica recusada com o motivo de envio não recebido', async () => {
  const c = await cenario('CARTA733Y')
  const id = await c.carta('pendente', 1)
  await db.update(notasFiscaisSaidaCartas).set({ criadoEm: sql`now() - interval '1 hour'` }).where(eq(notasFiscaisSaidaCartas.id, id))
  operador(c)
  const rede = network()
  ngDasCartas(rede, { consulta: naoEncontradaNaNg })
  const r = await cartas.descartarCartaAction(c.notaId, id)
  assert.equal(r.ok, true)
  assert.deepEqual(r.cartas?.map(x => x.situacao), ['recusada'])
  assert.equal((await cartasNoBanco(c.notaId))[0].motivoStatus, 'Descartada: o envio não chegou à Nota Gateway')
})

test('descartar carta pendente antiga com 404 sem o código NFe0001: a frase de falha da consulta, e a carta segue pendente', async () => {
  const c = await cenario('CARTA831D')
  const id = await c.carta('pendente', 1)
  await db.update(notasFiscaisSaidaCartas).set({ criadoEm: sql`now() - interval '1 hour'` }).where(eq(notasFiscaisSaidaCartas.id, id))
  operador(c)
  const rede = network()
  ngDasCartas(rede, { consulta: () => new Response(null, { status: 404 }) })
  assert.equal(erroDe(await cartas.descartarCartaAction(c.notaId, id)), 'Falha ao consultar a carta de correção: HTTP 404')
  assert.equal((await cartasNoBanco(c.notaId))[0].situacao, 'pendente')
})

test('reconsultar carta que a Nota Gateway ainda não conhece (NFe0001): ok, e a carta segue pendente sem frase de erro', async () => {
  const c = await cenario('CARTA831R')
  await c.carta('pendente', 1)
  operador(c)
  const rede = network()
  ngDasCartas(rede, { consulta: naoEncontradaNaNg })
  const r = await cartas.reconsultarCartasAction(c.notaId)
  assert.equal(r.ok, true)
  assert.deepEqual(r.cartas?.map(x => x.situacao), ['pendente'])
})

test('emitir com a carta ainda fora da consulta da Nota Gateway (NFe0001): ok, a carta fica pendente e o envio não se repete', async () => {
  const c = await cenario('CARTA831E')
  operador(c)
  const rede = network()
  let envios = 0
  ngDasCartas(rede, { envio: () => { envios++; return envioOk() }, consulta: naoEncontradaNaNg })
  const r = await cartas.emitirCartaCorrecaoAction(c.notaId, TEXTO)
  assert.equal(envios, 1)
  assert.equal(r.ok, true)
  assert.deepEqual(r.cartas?.map(x => [x.numero, x.situacao]), [[1, 'pendente']])
})

test('descartar carta que a Nota Gateway já tem: a frase de que existe lá, e a carta segue pendente', async () => {
  const c = await cenario('CARTA733Z')
  const id = await c.carta('pendente', 1)
  await db.update(notasFiscaisSaidaCartas).set({ criadoEm: sql`now() - interval '1 hour'` }).where(eq(notasFiscaisSaidaCartas.id, id))
  operador(c)
  const rede = network()
  ngDasCartas(rede, { consulta: () => Response.json({ status: 'Processando', motivoStatus: null }) })
  assert.equal(erroDe(await cartas.descartarCartaAction(c.notaId, id)),
    'A carta existe na Nota Gateway: não dá para descartar. Reconsulte para ver o status')
  assert.equal((await cartasNoBanco(c.notaId))[0].situacao, 'pendente')
})

test('id de nota que não é UUID: a mesma frase de nota não encontrada, sem o erro do banco com o SQL', async () => {
  const c = await cenario('CARTA733U')
  operador(c)
  const rede = network()
  const acoes = [
    () => cartas.cartasDaNotaAction('nao-e-uuid'),
    () => cartas.emitirCartaCorrecaoAction('nao-e-uuid', TEXTO),
    () => cartas.reconsultarCartasAction('nao-e-uuid'),
    () => cartas.descartarCartaAction('nao-e-uuid', randomUUID()),
  ]
  for (const acao of acoes) {
    const r = await acao()
    assert.equal(erroDe(r), 'Nota não encontrada')
  }
  assert.equal(rede.chamadas, 0)
})

test('id de carta que não é UUID no descartar: a frase de carta não encontrada', async () => {
  const c = await cenario('CARTA733W')
  operador(c)
  assert.equal(erroDe(await cartas.descartarCartaAction(c.notaId, 'nao-e-uuid')), 'Carta não encontrada')
})

test('carta de outra nota da mesma Conta, ou id que não existe: a mesma frase de carta não encontrada', async () => {
  const c = await cenario('CARTA733O')
  operador(c)
  const outra = await semearNotaDeCartas(db, c.base.grupoId, { sufixo: randomUUID(), chave: chaveSintetica(), cliente: {} })
  const daOutraNota = await outra.carta('pendente', 1)
  assert.equal(erroDe(await cartas.descartarCartaAction(c.notaId, daOutraNota)), 'Carta não encontrada')
  assert.equal(erroDe(await cartas.descartarCartaAction(c.notaId, randomUUID())), 'Carta não encontrada')
})

test('Conta B com a nota da Conta A ou com id que não existe: as 4 ações respondem a mesma frase, e a Conta A não muda', async () => {
  const a = await cenario('CARTA733IA')
  const b = await cenario('CARTA733IB')
  sessao = sessaoDe(b.base, 'aux_adm', b.aux)
  const rede = network()
  const acoes: ((notaId: string) => Promise<unknown>)[] = [
    notaId => cartas.cartasDaNotaAction(notaId),
    notaId => cartas.emitirCartaCorrecaoAction(notaId, TEXTO),
    notaId => cartas.reconsultarCartasAction(notaId),
    notaId => cartas.descartarCartaAction(notaId, randomUUID()),
  ]
  for (const acao of acoes) {
    const daOutraConta = await acao(a.notaId)
    const inexistente = await acao(randomUUID())
    assert.deepEqual(daOutraConta, inexistente)
    assert.equal(erroDe(daOutraConta as { ok: boolean; error?: string }), 'Nota não encontrada')
  }
  assert.equal((await cartasNoBanco(a.notaId)).length, 0)
  assert.equal(rede.chamadas, 0)
})
