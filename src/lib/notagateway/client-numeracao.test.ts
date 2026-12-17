// Numeração da NF-e (série e próximo número) no cliente da Nota Gateway: a leitura que o cadastro da empresa traz, lida da mesma
// consulta do painel do CNPJ (PR11a), e a gravação dela, GET, troca de um ambiente, POST do objeto inteiro e releitura (PR11b, #628).
// Corpos sintéticos, no formato do exemplo da doc oficial (Consultar Empresa): `emissaoNFeProduto.ambienteProducao` e `ambienteHomologacao`.
import { afterEach, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { cadastroDaEmpresaNaNg, gravarNumeracaoNaNg, type ConfigNotaGateway } from './client'
import { cfgDeTeste as cfg, responderComFetch as responder, responderEmSequencia, restaurarFetch } from './fetch-de-teste'
import { comDeployDeProducao } from '@/test/deploy-de-producao'
import { capturarErros } from '@/test/capturar-erros'

// Os testes de gravação decidem pelo ambiente do deploy: parte de um deploy que não é o de produção, e a produção é pedida por teste.
let vercelEnvAntes: string | undefined
beforeEach(() => { vercelEnvAntes = process.env.VERCEL_ENV; process.env.VERCEL_ENV = 'preview' })
afterEach(() => {
  restaurarFetch()
  mock.restoreAll()
  if (vercelEnvAntes === undefined) delete process.env.VERCEL_ENV
  else process.env.VERCEL_ENV = vercelEnvAntes
})

const corpo = (emissaoNFeProduto: unknown) => JSON.stringify({ cnpj: '11111111000191', emissaoNFeProduto })

test('lê série e próximo número dos dois ambientes, com uma GET só', async () => {
  const pedidos = responder(200, corpo({
    ambienteProducao: { sequencialNFe: 25, serieNFe: '1', sequencialLoteNFe: 7 },
    ambienteHomologacao: { sequencialNFe: 3, serieNFe: '2', sequencialLoteNFe: 1 },
  }))
  assert.deepEqual((await cadastroDaEmpresaNaNg(cfg)).numeracao, {
    Producao: { serie: '1', proximoNumero: 25 },
    Homologacao: { serie: '2', proximoNumero: 3 },
  })
  assert.equal(pedidos.length, 1)
})

test('a série sai sem os espaços das pontas', async () => {
  responder(200, corpo({ ambienteProducao: { sequencialNFe: 5, serieNFe: ' 1 ' } }))
  assert.deepEqual((await cadastroDaEmpresaNaNg(cfg)).numeracao.Producao, { serie: '1', proximoNumero: 5 })
})

test('sem o bloco de emissão, ou com ele nulo, os dois ambientes vêm nulos', async () => {
  for (const emissao of [undefined, null]) {
    responder(200, corpo(emissao))
    assert.deepEqual((await cadastroDaEmpresaNaNg(cfg)).numeracao, { Producao: null, Homologacao: null })
  }
})

const NAO_CONFIGURADAS: [string, unknown][] = [
  ['ambiente ausente', {}],
  ['ambiente nulo', { ambienteProducao: null }],
  ['ambiente sem série nem número', { ambienteProducao: {} }],
  ['série vazia', { ambienteProducao: { sequencialNFe: 5, serieNFe: '' } }],
  ['série só com espaços', { ambienteProducao: { sequencialNFe: 5, serieNFe: '  ' } }],
  ['série que não é texto', { ambienteProducao: { sequencialNFe: 5, serieNFe: 1 } }],
  ['número zero', { ambienteProducao: { sequencialNFe: 0, serieNFe: '1' } }],
  ['número negativo', { ambienteProducao: { sequencialNFe: -3, serieNFe: '1' } }],
  ['número fracionário', { ambienteProducao: { sequencialNFe: 1.5, serieNFe: '1' } }],
  ['número em texto', { ambienteProducao: { sequencialNFe: '5', serieNFe: '1' } }],
  ['número nulo', { ambienteProducao: { sequencialNFe: null, serieNFe: '1' } }],
]

for (const [nome, emissao] of NAO_CONFIGURADAS) {
  test(`produção com ${nome} vem nula ("não configurada"), e a homologação segue lida`, async () => {
    responder(200, corpo({ ambienteHomologacao: { sequencialNFe: 9, serieNFe: '2' }, ...(emissao as object) }))
    assert.deepEqual((await cadastroDaEmpresaNaNg(cfg)).numeracao, { Producao: null, Homologacao: { serie: '2', proximoNumero: 9 } })
  })
}

// ─── Gravação (PR11b) ────────────────────────────────────────────────────────────────────────────────────────────────────────

const CNPJ = '11111111000191'
const cfgEmProducao: ConfigNotaGateway = { ...cfg, ambiente: 'Producao' }
const entrada = (serie: string, sequencialNFe: number, sequencialLoteNFe = 7) => ({ sequencialNFe, serieNFe: serie, sequencialLoteNFe })

/** A empresa como a NG a devolve: com campos que a doc não cita, para a gravação provar que os devolve todos. */
const empresaNaNg = (emissaoNFeProduto: unknown, extras: Record<string, unknown> = {}) => ({
  id: cfg.empresaId, cnpj: CNPJ, razaoSocial: 'Empresa Sintética Ltda', status: 'Habilitada', campoQueADocNaoCita: { a: [1, 2] }, emissaoNFeProduto, ...extras,
})
const respostaEmpresa = (emissao: unknown, extras?: Record<string, unknown>) => ({ status: 200, corpo: JSON.stringify(empresaNaNg(emissao, extras)) })

type Pedido = Parameters<typeof gravarNumeracaoNaNg>[1]
const pedido = (o: Partial<Pedido> = {}): Pedido => ({ cnpj: CNPJ, ambiente: 'Homologacao', serie: '2', proximoNumero: 10, esperado: { serie: '2', proximoNumero: 3 }, ...o })
const semBarreira = async () => null

test('A1: fora da produção, o pedido de produção é recusado sem nenhum fetch, mesmo com a credencial em homologação', async () => {
  const pedidos = responderEmSequencia([])
  const r = await gravarNumeracaoNaNg(cfg, pedido({ ambiente: 'Producao', serie: '1', proximoNumero: 40, esperado: { serie: '1', proximoNumero: 30 } }), semBarreira)
  assert.deepEqual(r, { tipo: 'barrada', barreira: { erro: 'A numeração de produção só é gravada no MOVA em produção.' } })
  assert.equal(pedidos.length, 0)
})

test('A2: fora da produção, a homologação de empresa que tem numeração de produção é recusada depois do GET e sem POST', async () => {
  const pedidos = responderEmSequencia([respostaEmpresa({ ambienteProducao: entrada('1', 30), ambienteHomologacao: entrada('2', 3) })])
  const r = await gravarNumeracaoNaNg(cfg, pedido(), semBarreira)
  assert.deepEqual(r, { tipo: 'barrada', barreira: { erro: 'Esta empresa tem numeração de produção. Fora da produção, o MOVA não grava a numeração dela.' } })
  assert.deepEqual(pedidos.map(p => p.init.method), ['GET'])
})

// A leitura da numeração de produção não pode falhar aberta: o que está lá e o MOVA não lê como numeração (formato novo da NG) conta como "tem".
const PRODUCAO_ILEGIVEL: [string, unknown][] = [
  ['série vazia', { sequencialNFe: 30, serieNFe: '' }],
  ['número em texto', { sequencialNFe: '30', serieNFe: '1' }],
  ['número zero', { sequencialNFe: 0, serieNFe: '1' }],
  ['objeto vazio', {}],
  ['formato que não é objeto', 'configurada'],
]
for (const [nome, producao] of PRODUCAO_ILEGIVEL) {
  test(`A2: fora da produção, produção com ${nome} (que o MOVA lê como "não configurada") também recusa a homologação`, async () => {
    const pedidos = responderEmSequencia([respostaEmpresa({ ambienteProducao: producao, ambienteHomologacao: entrada('2', 3) })])
    const r = await gravarNumeracaoNaNg(cfg, pedido(), semBarreira)
    assert.equal(r.tipo, 'barrada')
    assert.deepEqual(pedidos.map(p => p.init.method), ['GET'])
  })
}

const FRASE_OUTRA_EMPRESA = 'A empresa na Nota Gateway não é deste CNPJ. Confira a credencial.'
const FRASE_MUDOU = 'A numeração mudou na Nota Gateway desde que você abriu o painel. Confira os números e grave de novo.'
const FRASE_NAO_LIDO = 'Não deu para ler o cadastro da empresa na Nota Gateway agora. Tente de novo em alguns minutos.'

const metodos = (pedidos: { init: RequestInit }[]) => pedidos.map(p => p.init.method)
const corpoDe = (p: { init: RequestInit }) => JSON.parse(String(p.init.body)) as Record<string, unknown>

test('A2: fora da produção, a homologação de empresa sem numeração de produção grava', async () => {
  const pedidos = responderEmSequencia([
    respostaEmpresa({ ambienteProducao: null, ambienteHomologacao: entrada('2', 3) }),
    { status: 200, corpo: '{"empresaId":"x"}' },
    respostaEmpresa({ ambienteProducao: null, ambienteHomologacao: entrada('2', 10) }),
  ])
  assert.deepEqual(await gravarNumeracaoNaNg(cfg, pedido(), semBarreira), { tipo: 'gravada', numeracao: { serie: '2', proximoNumero: 10 } })
  assert.deepEqual(metodos(pedidos), ['GET', 'POST', 'GET'])
})

test('A3: em produção, a credencial em homologação grava a numeração de produção', async () => {
  const pedidos = responderEmSequencia([
    respostaEmpresa({ ambienteProducao: entrada('1', 30), ambienteHomologacao: entrada('2', 3) }),
    { status: 200, corpo: '{"empresaId":"x"}' },
    respostaEmpresa({ ambienteProducao: entrada('1', 123_456_789), ambienteHomologacao: entrada('2', 3) }),
  ])
  const r = await comDeployDeProducao(() => gravarNumeracaoNaNg(cfg, pedido({ ambiente: 'Producao', serie: '1', proximoNumero: 123_456_789, esperado: { serie: '1', proximoNumero: 30 } }), semBarreira))
  assert.deepEqual(r, { tipo: 'gravada', numeracao: { serie: '1', proximoNumero: 123_456_789 } })
  assert.deepEqual(metodos(pedidos), ['GET', 'POST', 'GET'])
})

test('credencial em produção, fora da produção: o cliente lança ForaDaProducao antes de qualquer fetch, também para a homologação', async () => {
  const pedidos = responderEmSequencia([])
  await assert.rejects(gravarNumeracaoNaNg(cfgEmProducao, pedido(), semBarreira), { name: 'Error', message: /Fora da produção/ })
  assert.equal(pedidos.length, 0)
})

const FORA_DE_ORDEM: [string, Record<string, unknown>][] = [
  ['CNPJ de outra empresa', { cnpj: '22222222000191' }],
  ['sem CNPJ', { cnpj: undefined }],
  ['sem id', { id: undefined }],
  ['id de outra empresa', { id: 'OUTRA-EMPRESA-789' }],
  ['id que não é texto', { id: 12345 }],
]
for (const [nome, extras] of FORA_DE_ORDEM) {
  test(`F1: GET com ${nome} recusa sem POST`, async () => {
    const pedidos = responderEmSequencia([respostaEmpresa({ ambienteHomologacao: entrada('2', 3) }, extras)])
    assert.deepEqual(await gravarNumeracaoNaNg(cfg, pedido(), semBarreira), { tipo: 'barrada', barreira: { erro: FRASE_OUTRA_EMPRESA } })
    assert.deepEqual(metodos(pedidos), ['GET'])
  })
}

test('F1: o CNPJ da NG com máscara é o mesmo CNPJ do grupo', async () => {
  responderEmSequencia([respostaEmpresa({ ambienteHomologacao: entrada('2', 3) }, { cnpj: '11.111.111/0001-91' }), { status: 200 }, respostaEmpresa({ ambienteHomologacao: entrada('2', 10) })])
  assert.equal((await gravarNumeracaoNaNg(cfg, pedido(), semBarreira)).tipo, 'gravada')
})

test('N10: o POST leva o objeto lido inteiro, com os campos que a doc não cita e o outro ambiente, trocando só a série e o número do ambiente pedido', async () => {
  const doGet = empresaNaNg({ ambienteProducao: entrada('1', 30, 8), ambienteHomologacao: { ...entrada('2', 3, 7), campoNovoDoAmbiente: true } }, { outroBloco: { x: [1] } })
  const pedidos = responderEmSequencia([
    { status: 200, corpo: JSON.stringify(doGet) },
    { status: 200, corpo: '{"empresaId":"x"}' },
    respostaEmpresa({ ambienteHomologacao: entrada('3', 123_456_789, 7) }),
  ])
  await comDeployDeProducao(() => gravarNumeracaoNaNg(cfg, pedido({ serie: '3', proximoNumero: 123_456_789 }), semBarreira))
  assert.equal(pedidos[1].url, 'https://api.notagateway.com.br/v2/empresas')
  assert.equal((pedidos[1].init.headers as Record<string, string>)['Content-Type'], 'application/json')
  assert.deepEqual(corpoDe(pedidos[1]), {
    ...doGet,
    emissaoNFeProduto: {
      ambienteProducao: entrada('1', 30, 8),
      ambienteHomologacao: { sequencialNFe: 123_456_789, serieNFe: '3', sequencialLoteNFe: 7, campoNovoDoAmbiente: true },
    },
  })
})

test('N10: ambiente ainda não configurado (nulo) recebe só a série e o número; o outro segue como veio', async () => {
  const pedidos = responderEmSequencia([respostaEmpresa({ ambienteProducao: entrada('1', 30), ambienteHomologacao: null }), { status: 200 }, respostaEmpresa({ ambienteHomologacao: entrada('2', 1) })])
  await comDeployDeProducao(() => gravarNumeracaoNaNg(cfg, pedido({ serie: '2', proximoNumero: 1, esperado: null }), semBarreira))
  assert.deepEqual((corpoDe(pedidos[1]).emissaoNFeProduto), { ambienteProducao: entrada('1', 30), ambienteHomologacao: { serieNFe: '2', sequencialNFe: 1 } })
})

const HOMOLOGACAO_COM_3 = { ambienteProducao: null, ambienteHomologacao: entrada('2', 3) }

const ESPERADO_QUE_NAO_BATE: [string, unknown, unknown][] = [
  ['número diferente', { serie: '2', proximoNumero: 4 }, HOMOLOGACAO_COM_3],
  ['série diferente', { serie: '1', proximoNumero: 3 }, HOMOLOGACAO_COM_3],
  ['a tela mostrou "não configurada" e a NG já tem numeração', null, HOMOLOGACAO_COM_3],
  ['a tela mostrou numeração e a NG agora não tem', { serie: '2', proximoNumero: 3 }, { ambienteProducao: null, ambienteHomologacao: null }],
  ['pedido sem o campo (forjado)', undefined, HOMOLOGACAO_COM_3],
  ['pedido com número em texto (forjado)', { serie: '2', proximoNumero: '3' }, HOMOLOGACAO_COM_3],
  ['pedido com texto no lugar da numeração (forjado)', '2/3', HOMOLOGACAO_COM_3],
]
for (const [nome, esperado, naNg] of ESPERADO_QUE_NAO_BATE) {
  test(`C2: esperado que não bate com o lido (${nome}) recusa com a numeração de agora, sem POST`, async () => {
    const pedidos = responderEmSequencia([respostaEmpresa(naNg)])
    const r = await gravarNumeracaoNaNg(cfg, pedido({ esperado: esperado as Pedido['esperado'] }), semBarreira)
    const atual = (naNg as typeof HOMOLOGACAO_COM_3).ambienteHomologacao ? { serie: '2', proximoNumero: 3 } : null
    assert.deepEqual(r, { tipo: 'barrada', barreira: { erro: FRASE_MUDOU, atual } })
    assert.deepEqual(metodos(pedidos), ['GET'])
  })
}

test('C2: esperado "não configurada" bate com o ambiente sem numeração, e a gravação segue', async () => {
  const pedidos = responderEmSequencia([respostaEmpresa({ ambienteProducao: null, ambienteHomologacao: null }), { status: 200 }, respostaEmpresa({ ambienteHomologacao: entrada('2', 1) })])
  assert.equal((await gravarNumeracaoNaNg(cfg, pedido({ serie: '2', proximoNumero: 1, esperado: null }), semBarreira)).tipo, 'gravada')
  assert.deepEqual(metodos(pedidos), ['GET', 'POST', 'GET'])
})

// Numeração que a NG tem e o MOVA não lê: o painel mostrou "não configurada" e o esperado é null, mas ali há um valor. Não é "não há nada".
const ILEGIVEL_NO_AMBIENTE: [string, unknown][] = [
  ['série vazia com número', { sequencialNFe: 5, serieNFe: '' }],
  ['número em texto', { sequencialNFe: '5', serieNFe: '1' }],
  ['número fracionário', { sequencialNFe: 1.5, serieNFe: '1' }],
  ['formato que não é objeto', 'configurada'],
]
for (const [nome, ambiente] of ILEGIVEL_NO_AMBIENTE) {
  test(`numeração do ambiente ilegível (${nome}) não vira "não configurada": recusa sem POST`, async () => {
    const pedidos = responderEmSequencia([respostaEmpresa({ ambienteProducao: null, ambienteHomologacao: ambiente })])
    assert.deepEqual(await gravarNumeracaoNaNg(cfg, pedido({ esperado: null }), semBarreira), { tipo: 'barrada', barreira: { erro: FRASE_NAO_LIDO } })
    assert.deepEqual(metodos(pedidos), ['GET'])
  })
}

test('ambiente com os valores em branco da NG (série vazia e número zero) conta como "não configurada"', async () => {
  responderEmSequencia([respostaEmpresa({ ambienteProducao: null, ambienteHomologacao: { sequencialNFe: 0, serieNFe: '' } }), { status: 200 }, respostaEmpresa({ ambienteHomologacao: entrada('2', 1) })])
  assert.equal((await gravarNumeracaoNaNg(cfg, pedido({ serie: '2', proximoNumero: 1, esperado: null }), semBarreira)).tipo, 'gravada')
})

test('C2: a numeração pedida já é a que a NG tem: nada a gravar, sem POST e sem consultar o banco', async () => {
  const pedidos = responderEmSequencia([respostaEmpresa(HOMOLOGACAO_COM_3)])
  let consultas = 0
  const r = await gravarNumeracaoNaNg(cfg, pedido({ serie: '2', proximoNumero: 3 }), async () => { consultas++; return null })
  assert.deepEqual(r, { tipo: 'igual', numeracao: { serie: '2', proximoNumero: 3 } })
  assert.deepEqual(metodos(pedidos), ['GET'])
  assert.equal(consultas, 0)
})

test('C2: série com zeros à esquerda na NG ("002") é a mesma série "2" do pedido: nada a gravar, sem POST', async () => {
  const pedidos = responderEmSequencia([respostaEmpresa({ ambienteProducao: null, ambienteHomologacao: entrada('002', 3) })])
  const r = await gravarNumeracaoNaNg(cfg, pedido({ serie: '2', proximoNumero: 3, esperado: { serie: '002', proximoNumero: 3 } }), semBarreira)
  assert.deepEqual(r, { tipo: 'igual', numeracao: { serie: '2', proximoNumero: 3 } })
  assert.deepEqual(metodos(pedidos), ['GET'])
})

test('C3: a conferência do banco roda depois do GET e antes do POST, com a numeração e a UF lidas; recusa dela não deixa o POST sair', async () => {
  const pedidos = responderEmSequencia([respostaEmpresa(HOMOLOGACAO_COM_3, { endereco: { uf: ' mg ' } })])
  const vistos: { pedidosAteAli: number; lido: unknown }[] = []
  const r = await gravarNumeracaoNaNg(cfg, pedido(), async lido => {
    vistos.push({ pedidosAteAli: pedidos.length, lido })
    return { erro: 'Há uma nota em envio neste CNPJ. Espere ela terminar e tente de novo.' }
  })
  assert.deepEqual(r, { tipo: 'barrada', barreira: { erro: 'Há uma nota em envio neste CNPJ. Espere ela terminar e tente de novo.' } })
  assert.deepEqual(vistos, [{ pedidosAteAli: 1, lido: { atual: { serie: '2', proximoNumero: 3 }, uf: 'MG' } }])
  assert.deepEqual(metodos(pedidos), ['GET'])
})

test('C3: as frases a confirmar também seguram o POST', async () => {
  const pedidos = responderEmSequencia([respostaEmpresa(HOMOLOGACAO_COM_3)])
  const r = await gravarNumeracaoNaNg(cfg, pedido(), async () => ({ confirmar: ['frase'] }))
  assert.deepEqual(r, { tipo: 'barrada', barreira: { confirmar: ['frase'] } })
  assert.deepEqual(metodos(pedidos), ['GET'])
})

test('C3: erro lançado pela conferência do banco sai sem POST', async () => {
  const pedidos = responderEmSequencia([respostaEmpresa(HOMOLOGACAO_COM_3)])
  await assert.rejects(gravarNumeracaoNaNg(cfg, pedido(), async () => { throw new Error('banco fora') }), /banco fora/)
  assert.deepEqual(metodos(pedidos), ['GET'])
})

const PEDIDO_OK = { status: 200, corpo: '{"empresaId":"x"}' }
const DEPOIS = respostaEmpresa({ ambienteProducao: null, ambienteHomologacao: entrada('2', 10) })
const ANTES = respostaEmpresa(HOMOLOGACAO_COM_3)
const PEDIDA = { serie: '2', proximoNumero: 10 }

test('F2: POST sem resposta (rede) e releitura com o número pedido: gravada, com um POST só', async () => {
  const pedidos = responderEmSequencia([ANTES, { falha: new TypeError('fetch failed') }, DEPOIS])
  const log = capturarErros()
  assert.deepEqual(await gravarNumeracaoNaNg(cfg, pedido(), semBarreira), { tipo: 'gravada', numeracao: PEDIDA })
  assert.deepEqual(metodos(pedidos), ['GET', 'POST', 'GET'])
  assert.equal(log.length, 1)
})

test('F2: POST sem resposta e releitura com o número de antes: sem_resposta, sem repetir o POST', async () => {
  const pedidos = responderEmSequencia([ANTES, { falha: new TypeError('fetch failed') }, ANTES])
  capturarErros()
  assert.deepEqual(await gravarNumeracaoNaNg(cfg, pedido(), semBarreira), { tipo: 'sem_resposta' })
  assert.deepEqual(metodos(pedidos), ['GET', 'POST', 'GET'])
})

test('F2: POST sem resposta e releitura que falha: sem_resposta', async () => {
  const pedidos = responderEmSequencia([ANTES, { falha: new TypeError('fetch failed') }, { status: 500 }])
  capturarErros()
  assert.deepEqual(await gravarNumeracaoNaNg(cfg, pedido(), semBarreira), { tipo: 'sem_resposta' })
  assert.deepEqual(metodos(pedidos), ['GET', 'POST', 'GET'])
})

test('F2: POST que estoura o tempo limite e releitura com o número pedido: gravada', async () => {
  const pedidos = responderEmSequencia([ANTES, 'pendurar', DEPOIS])
  capturarErros()
  assert.deepEqual(await gravarNumeracaoNaNg(cfg, pedido(), semBarreira, 20), { tipo: 'gravada', numeracao: PEDIDA })
  assert.deepEqual(metodos(pedidos), ['GET', 'POST', 'GET'])
})

test('F2: POST que estoura o tempo limite e releitura que também não responde: sem_resposta', async () => {
  const pedidos = responderEmSequencia([ANTES, 'pendurar', 'pendurar'])
  capturarErros()
  assert.deepEqual(await gravarNumeracaoNaNg(cfg, pedido(), semBarreira, 20), { tipo: 'sem_resposta' })
  assert.deepEqual(metodos(pedidos), ['GET', 'POST', 'GET'])
})

test('F3: POST 400 é recusada, sem reler: nada foi alterado', async () => {
  const pedidos = responderEmSequencia([ANTES, { status: 400, corpo: '{"Message":"The request is invalid."}' }])
  assert.deepEqual(await gravarNumeracaoNaNg(cfg, pedido(), semBarreira), { tipo: 'recusada_pela_ng' })
  assert.deepEqual(metodos(pedidos), ['GET', 'POST'])
})

test('F3: os outros 4xx do POST (401, 403, 404, 429) seguem recusados, sem reler', async () => {
  for (const status of [401, 403, 404, 429]) {
    const pedidos = responderEmSequencia([ANTES, { status }])
    assert.deepEqual(await gravarNumeracaoNaNg(cfg, pedido(), semBarreira), { tipo: 'recusada_pela_ng' }, String(status))
    assert.deepEqual(metodos(pedidos), ['GET', 'POST'], String(status))
  }
})

test('F3: POST 408 (tempo esgotado no caminho) não prova que a NG não recebeu: relê e decide, como o 5xx', async () => {
  responderEmSequencia([ANTES, { status: 408 }, DEPOIS])
  assert.deepEqual(await gravarNumeracaoNaNg(cfg, pedido(), semBarreira), { tipo: 'gravada', numeracao: PEDIDA })
  const pedidos = responderEmSequencia([ANTES, { status: 408 }, ANTES])
  assert.deepEqual(await gravarNumeracaoNaNg(cfg, pedido(), semBarreira), { tipo: 'sem_resposta' })
  assert.deepEqual(metodos(pedidos), ['GET', 'POST', 'GET'])
})

test('F3: POST 500 relê e decide: com o número pedido é gravada, com o de antes é sem_resposta', async () => {
  responderEmSequencia([ANTES, { status: 500, corpo: 'Erro interno do servidor.' }, DEPOIS])
  assert.deepEqual(await gravarNumeracaoNaNg(cfg, pedido(), semBarreira), { tipo: 'gravada', numeracao: PEDIDA })
  const pedidos = responderEmSequencia([ANTES, { status: 500, corpo: 'Erro interno do servidor.' }, ANTES])
  assert.deepEqual(await gravarNumeracaoNaNg(cfg, pedido(), semBarreira), { tipo: 'sem_resposta' })
  assert.deepEqual(metodos(pedidos), ['GET', 'POST', 'GET'])
})

test('F4: POST 200 e releitura com outro número é sem_resposta; só a série igual e o número igual contam como gravada', async () => {
  for (const relida of [{ ambienteHomologacao: entrada('2', 11) }, { ambienteHomologacao: entrada('1', 10) }, { ambienteHomologacao: null }, {}]) {
    responderEmSequencia([ANTES, PEDIDO_OK, respostaEmpresa(relida)])
    assert.deepEqual(await gravarNumeracaoNaNg(cfg, pedido(), semBarreira), { tipo: 'sem_resposta' }, JSON.stringify(relida))
  }
  responderEmSequencia([ANTES, PEDIDO_OK, DEPOIS])
  assert.deepEqual(await gravarNumeracaoNaNg(cfg, pedido(), semBarreira), { tipo: 'gravada', numeracao: PEDIDA })
})

test('F4: releitura com a série pedida e zeros à esquerda ("002" para "2") e o número pedido é gravada', async () => {
  responderEmSequencia([ANTES, PEDIDO_OK, respostaEmpresa({ ambienteProducao: null, ambienteHomologacao: entrada('002', 10) })])
  assert.deepEqual(await gravarNumeracaoNaNg(cfg, pedido(), semBarreira), { tipo: 'gravada', numeracao: PEDIDA })
})

test('GET que falha, estoura o tempo limite ou não traz um objeto: recusa com a frase fixa, sem POST', async () => {
  for (const resposta of [{ status: 500, corpo: 'erro' }, { falha: new TypeError('fetch failed') }, 'pendurar' as const, { status: 200, corpo: '[]' }, { status: 200, corpo: 'texto solto' }]) {
    const pedidos = responderEmSequencia([resposta])
    capturarErros()
    assert.deepEqual(await gravarNumeracaoNaNg(cfg, pedido(), semBarreira, 20), { tipo: 'barrada', barreira: { erro: FRASE_NAO_LIDO } }, JSON.stringify(resposta))
    assert.deepEqual(metodos(pedidos), ['GET'])
  }
})

test('N11: erro da NG com o token e o empresaId no corpo não chega ao retorno nem ao console', async () => {
  const corpoComSegredos = `empresa ${cfg.empresaId} negada para ${cfg.token} em /v2/empresas/${cfg.empresaId}`
  const log = capturarErros()
  const retornos: unknown[] = []
  for (const sequencia of [
    [{ status: 400, corpo: corpoComSegredos }],
    [ANTES, { status: 400, corpo: corpoComSegredos }],
    [ANTES, { status: 500, corpo: corpoComSegredos }, { status: 500, corpo: corpoComSegredos }],
    [ANTES, { falha: new Error(corpoComSegredos) }, { falha: new Error(corpoComSegredos) }],
    [ANTES, { status: 200, corpo: corpoComSegredos }, { status: 500, corpo: corpoComSegredos }],
  ]) {
    responderEmSequencia(sequencia)
    retornos.push(await gravarNumeracaoNaNg(cfg, pedido(), semBarreira))
  }
  const tudo = JSON.stringify(retornos) + log.map(l => l.map(String).join(' ')).join('\n')
  assert.ok(!tudo.includes(cfg.token) && !tudo.includes(cfg.empresaId), tudo)
  assert.equal(retornos.length, 5)
})

test('o retorno da gravação não leva o objeto da empresa nem a resposta do POST', async () => {
  responderEmSequencia([ANTES, PEDIDO_OK, DEPOIS])
  const r = await gravarNumeracaoNaNg(cfg, pedido(), semBarreira)
  assert.deepEqual(r, { tipo: 'gravada', numeracao: PEDIDA })
  assert.ok(!JSON.stringify(r).includes('Empresa Sintética'))
})

// Id da empresa (#940): a NG devolve o GUID em minúsculas e a credencial pode ter sido colada em maiúsculas (ou o contrário).
const GUID_MAIUSCULAS = '6F1E2A3B-4C5D-4E6F-8A9B-0C1D2E3F4A5B'
const GUID_MINUSCULAS = '6f1e2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b'
const OUTRO_GUID = '7A1E2A3B-4C5D-4E6F-8A9B-0C1D2E3F4A5B'
const cfgComId = (empresaId: string): ConfigNotaGateway => ({ ...cfg, empresaId })
const empresaComId = (id: string, cnpj = CNPJ) => respostaEmpresa({ ambienteHomologacao: entrada('2', 3) }, { id, cnpj })
const respostaDaGravacao = { status: 200, corpo: '{"empresaId":"x"}' }

test('#940: credencial em maiúsculas e NG devolvendo o mesmo id em minúsculas grava a numeração', async () => {
  const pedidos = responderEmSequencia([empresaComId(GUID_MINUSCULAS), respostaDaGravacao, respostaEmpresa({ ambienteHomologacao: entrada('2', 10) }, { id: GUID_MINUSCULAS })])
  assert.equal((await gravarNumeracaoNaNg(cfgComId(GUID_MAIUSCULAS), pedido(), semBarreira)).tipo, 'gravada')
  assert.deepEqual(metodos(pedidos), ['GET', 'POST', 'GET'])
})

test('#940: credencial em minúsculas e NG devolvendo o mesmo id em maiúsculas grava a numeração', async () => {
  const pedidos = responderEmSequencia([empresaComId(GUID_MAIUSCULAS), respostaDaGravacao, respostaEmpresa({ ambienteHomologacao: entrada('2', 10) }, { id: GUID_MAIUSCULAS })])
  assert.equal((await gravarNumeracaoNaNg(cfgComId(GUID_MINUSCULAS), pedido(), semBarreira)).tipo, 'gravada')
  assert.deepEqual(metodos(pedidos), ['GET', 'POST', 'GET'])
})

test('#940: id realmente diferente (outro GUID, mesmo com caixa igual à da credencial) continua barrado sem POST', async () => {
  const pedidos = responderEmSequencia([empresaComId(OUTRO_GUID.toLowerCase())])
  assert.deepEqual(await gravarNumeracaoNaNg(cfgComId(GUID_MAIUSCULAS), pedido(), semBarreira), { tipo: 'barrada', barreira: { erro: FRASE_OUTRA_EMPRESA } })
  assert.deepEqual(metodos(pedidos), ['GET'])
})

test('#940: mesmo id com caixa diferente, mas CNPJ de outro CNPJ, continua barrado sem POST', async () => {
  const pedidos = responderEmSequencia([empresaComId(GUID_MINUSCULAS, '22222222000191')])
  assert.deepEqual(await gravarNumeracaoNaNg(cfgComId(GUID_MAIUSCULAS), pedido(), semBarreira), { tipo: 'barrada', barreira: { erro: FRASE_OUTRA_EMPRESA } })
  assert.deepEqual(metodos(pedidos), ['GET'])
})
