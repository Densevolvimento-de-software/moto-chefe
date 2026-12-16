import { test } from 'node:test'
import assert from 'node:assert/strict'
import { conferirCredencialMp, credencialMpParaTela, type DependenciasCredencialMp } from './credencial'
import { ehRecusaDoMp, FRASES_MP } from './frases'
import { ErroMercadoPago } from './cliente'
import type { ContaMp } from './point'

const TOKEN = 'APP_USR-0000000000000000-000000-ficticio00000000000000000000-000000000'
const CNPJ = '11.222.333/0001-81'
const conta = (o: Partial<ContaMp> = {}): ContaMp => ({ id: '4820482', nickname: 'LOJA', tags: ['normal'], documento: '11222333000181', ...o })
const deps = (o: Partial<DependenciasCredencialMp> = {}): DependenciasCredencialMp => ({
  consultarConta: async () => conta(), contaDaMensalidade: async () => '999', producao: true, ...o,
})
const recusa = (erro: string) => ({ ok: false, erro })

test('token novo conferido vira plano de gravar, com a conta do /users/me', async () => {
  let consultado = ''
  const r = await conferirCredencialMp({ mpToken: `  ${TOKEN}  ` }, [CNPJ], deps({ consultarConta: async t => { consultado = t; return conta() } }))
  assert.deepEqual(r, { ok: true, plano: { acao: 'gravar', token: TOKEN, userId: '4820482', titularDocumento: '11222333000181', aviso: null } })
  assert.equal(consultado, TOKEN)
})

test('campo vazio (ou não texto) mantém o que está gravado, sem chamar o Mercado Pago', async () => {
  for (const mpToken of ['', '   ', undefined, 123, { token: TOKEN }]) {
    const r = await conferirCredencialMp({ mpToken }, [CNPJ], deps({ consultarConta: async () => { throw new Error('não devia chamar') } }))
    assert.deepEqual(r, { ok: true, plano: { acao: 'manter' } })
  }
})

test('remover vence o token, mas só com true de verdade', async () => {
  assert.deepEqual(await conferirCredencialMp({ mpRemover: true, mpToken: TOKEN }, [CNPJ], deps()), { ok: true, plano: { acao: 'remover' } })
  const r = await conferirCredencialMp({ mpRemover: 'true', mpToken: TOKEN }, [CNPJ], deps())
  assert.equal(r.ok && r.plano.acao, 'gravar')
})

// #126 (decisão do Luis): token colado com espaço ou quebra de linha é normalizado antes de qualquer uso.
test('token colado com quebra de linha, tab ou espaço no meio: normalizado antes de chamar o Mercado Pago', async () => {
  for (const colado of [`${TOKEN.slice(0, 20)}\n${TOKEN.slice(20)}`, `${TOKEN.slice(0, 20)}\r\n ${TOKEN.slice(20)}`, `\t${TOKEN.slice(0, 30)} ${TOKEN.slice(30)}\n`]) {
    let consultado = ''
    const r = await conferirCredencialMp({ mpToken: colado }, [CNPJ], deps({ consultarConta: async t => { consultado = t; return conta() } }))
    assert.deepEqual(r, { ok: true, plano: { acao: 'gravar', token: TOKEN, userId: '4820482', titularDocumento: '11222333000181', aviso: null } })
    assert.equal(consultado, TOKEN)
  }
})

test('token fora do formato depois de normalizado (curto, caractere fora do visível): frase, sem chamar o MP e sem log', async t => {
  const log = t.mock.method(console, 'error', () => {})
  for (const mpToken of ['curto', `${TOKEN}\u0000x`, `${TOKEN}çã`]) {
    let chamou = false
    const r = await conferirCredencialMp({ mpToken }, [CNPJ], deps({ consultarConta: async () => { chamou = true; return conta() } }))
    assert.deepEqual(r, recusa(FRASES_MP.formato))
    assert.equal(chamou, false)
  }
  assert.equal(log.mock.callCount(), 0)
})

test('401 e 403 do Mercado Pago: token recusado; o log não leva o token nem a mensagem do erro', async t => {
  const log = t.mock.method(console, 'error', () => {})
  for (const status of [401, 403]) {
    const r = await conferirCredencialMp({ mpToken: TOKEN }, [CNPJ], deps({ consultarConta: async () => { throw new ErroMercadoPago(`falhou com ${TOKEN}`, status) } }))
    assert.deepEqual(r, recusa(FRASES_MP.recusado))
  }
  const linhas = log.mock.calls.map(c => c.arguments.map(String).join(' '))
  assert.deepEqual(linhas, ['[credencial-mp] /users/me falhou: HTTP 401', '[credencial-mp] /users/me falhou: HTTP 403'])
})

test('Mercado Pago fora (5xx, 429, timeout, rede): frase de indisponível, log só com o nome do erro', async t => {
  const log = t.mock.method(console, 'error', () => {})
  const erros = [new ErroMercadoPago('x', 500), new ErroMercadoPago('x', 429), new DOMException(`t ${TOKEN}`, 'TimeoutError'), new TypeError(`falhou com Bearer ${TOKEN}`)]
  for (const e of erros) {
    const r = await conferirCredencialMp({ mpToken: TOKEN }, [CNPJ], deps({ consultarConta: async () => { throw e } }))
    assert.deepEqual(r, recusa(FRASES_MP.indisponivel))
  }
  const linhas = log.mock.calls.map(c => c.arguments.map(String).join(' '))
  assert.deepEqual(linhas, [
    '[credencial-mp] /users/me falhou: HTTP 500', '[credencial-mp] /users/me falhou: HTTP 429',
    '[credencial-mp] /users/me falhou: TimeoutError', '[credencial-mp] /users/me falhou: TypeError',
  ])
})

test('conta de teste: recusada em produção, aceita fora dela', async () => {
  const teste = async () => conta({ tags: ['normal', 'test_user'] })
  assert.deepEqual(await conferirCredencialMp({ mpToken: TOKEN }, [CNPJ], deps({ consultarConta: teste, producao: true })), recusa(FRASES_MP.teste))
  const fora = await conferirCredencialMp({ mpToken: TOKEN }, [CNPJ], deps({ consultarConta: teste, producao: false }))
  assert.equal(fora.ok && fora.plano.acao, 'gravar')
})

test('a conta da mensalidade do MOVA é recusada pela conta, não pelo texto do token', async () => {
  assert.deepEqual(await conferirCredencialMp({ mpToken: TOKEN }, [CNPJ], deps({ contaDaMensalidade: async () => '4820482' })), recusa(FRASES_MP.mensalidade))
  // Sem a mensalidade configurada, não há com o que comparar.
  const semMensalidade = await conferirCredencialMp({ mpToken: TOKEN }, [CNPJ], deps({ contaDaMensalidade: async () => null }))
  assert.equal(semMensalidade.ok && semMensalidade.plano.acao, 'gravar')
})

test('falha ao consultar a conta da mensalidade: indisponível, não aceita o token sem conferir', async t => {
  const log = t.mock.method(console, 'error', () => {})
  const r = await conferirCredencialMp({ mpToken: TOKEN }, [CNPJ], deps({ contaDaMensalidade: async () => { throw new ErroMercadoPago('x', 503) } }))
  assert.deepEqual(r, recusa(FRASES_MP.indisponivel))
  assert.deepEqual(log.mock.calls.map(c => c.arguments.map(String).join(' ')), ['[credencial-mp] conta da mensalidade falhou: HTTP 503'])
})

// Decisão do Luis (#51): CNPJ do titular diferente do grupo = só aviso.
test('titular com outro CNPJ grava com aviso; sem documento, sem aviso', async () => {
  // O documento do titular vai para o plano só com dígitos (0198), para a lista comparar depois.
  const outro = await conferirCredencialMp({ mpToken: TOKEN }, [CNPJ], deps({ consultarConta: async () => conta({ documento: '99.888.777/0001-00' }) }))
  assert.deepEqual(outro, { ok: true, plano: { acao: 'gravar', token: TOKEN, userId: '4820482', titularDocumento: '99888777000100', aviso: FRASES_MP.outroCnpj } })
  const semDoc = await conferirCredencialMp({ mpToken: TOKEN }, [CNPJ], deps({ consultarConta: async () => conta({ documento: null }) }))
  assert.deepEqual(semDoc.ok && semDoc.plano.acao === 'gravar' && [semDoc.plano.titularDocumento, semDoc.plano.aviso], [null, null])
})

test('a tela leva só se há credencial, os 3 últimos dígitos da conta e o aviso, nunca o documento', () => {
  assert.deepEqual(credencialMpParaTela('123454820482', '11222333000181', [CNPJ]), { mpConectado: true, mpFinal: '482', mpOutroCnpj: false })
  assert.deepEqual(credencialMpParaTela(null, null, [CNPJ]), { mpConectado: false, mpFinal: null, mpOutroCnpj: false })
})

// Decisão do Luis (#51): o aviso fica no diálogo, comparado na hora com o CNPJ do grupo; só o booleano vai à tela.
test('aviso de CNPJ: titular de outro CNPJ = true; sem documento ou mesmo CNPJ (com ou sem máscara) = false', () => {
  assert.equal(credencialMpParaTela('4820482', '99888777000100', [CNPJ]).mpOutroCnpj, true)
  assert.equal(credencialMpParaTela('4820482', '11222333000181', ['11222333000181']).mpOutroCnpj, false)
  assert.equal(credencialMpParaTela('4820482', null, [CNPJ]).mpOutroCnpj, false)
  assert.equal(JSON.stringify(credencialMpParaTela('4820482', '99888777000100', [CNPJ])).includes('99888777000100'), false)
})

// #126: nem o log nem a resposta levam o token ou pedaço dele (8 caracteres seguidos), nos erros do /users/me e da
// conta da mensalidade, com o erro trazendo o token na mensagem.
test('nenhum console nem resposta recebe o token ou pedaço dele, com o erro trazendo o token na mensagem', async t => {
  const saidas = (['log', 'info', 'warn', 'error'] as const).map(m => t.mock.method(console, m, () => {}))
  const colado = `${TOKEN.slice(0, 9)}\n${TOKEN.slice(9)}`
  const comToken = () => [new ErroMercadoPago(`falhou ${TOKEN}`, 401), new ErroMercadoPago(`x ${TOKEN}`, 500), new TypeError(`falhou com Bearer ${TOKEN}`), new DOMException(TOKEN, 'TimeoutError')]
  const respostas = []
  for (const e of comToken()) {
    respostas.push(await conferirCredencialMp({ mpToken: colado }, [CNPJ], deps({ consultarConta: async () => { throw e } })))
    respostas.push(await conferirCredencialMp({ mpToken: colado }, [CNPJ], deps({ contaDaMensalidade: async () => { throw e } })))
  }
  const escrito = saidas.flatMap(s => s.mock.calls.map(c => c.arguments.map(String).join(' '))).join('\n')
  assert.equal(saidas[3].mock.callCount(), 8, 'os 8 erros deviam ter sido logados')
  const tudo = `${escrito}\n${JSON.stringify(respostas)}`
  for (let i = 0; i + 8 <= TOKEN.length; i++) assert.equal(tudo.includes(TOKEN.slice(i, i + 8)), false, `pedaço ${i} do token no log ou na resposta`)
})

test('ehRecusaDoMp reconhece toda recusa do Mercado Pago e não o aviso de CNPJ nem frase de outro campo', () => {
  for (const [chave, frase] of Object.entries(FRASES_MP)) assert.equal(ehRecusaDoMp(frase), chave !== 'outroCnpj', chave)
  assert.equal(ehRecusaDoMp('Nome obrigatório'), false)
})

// #633: o grupo pode ter 2 CNPJs; o titular de qualquer um deles não avisa, só o de fora.
test('aviso de CNPJ compara com todos os CNPJs do grupo: titular de qualquer um deles não avisa (#633)', () => {
  const doGrupo = [CNPJ, '99.888.777/0001-00']
  assert.equal(credencialMpParaTela('4820482', '99888777000100', doGrupo).mpOutroCnpj, false)
  assert.equal(credencialMpParaTela('4820482', '11222333000181', doGrupo).mpOutroCnpj, false)
  assert.equal(credencialMpParaTela('4820482', '55444333000100', doGrupo).mpOutroCnpj, true)
})

// #632 (Q7): grupo ainda sem CNPJ não tem com qual comparar o titular; o aviso some, ao gravar e na lista.
test('grupo sem CNPJ: o titular do Mercado Pago não gera aviso, ao gravar nem na lista', async () => {
  const gravado = await conferirCredencialMp({ mpToken: TOKEN }, [], deps({ consultarConta: async () => conta({ documento: '99.888.777/0001-00' }) }))
  assert.deepEqual(gravado, { ok: true, plano: { acao: 'gravar', token: TOKEN, userId: '4820482', titularDocumento: '99888777000100', aviso: null } })
  assert.equal(credencialMpParaTela('4820482', '99888777000100', []).mpOutroCnpj, false)
})

// Ao gravar, como na lista: o titular de qualquer um dos CNPJs do grupo não avisa, o de fora avisa.
test('conferir a credencial compara o titular com todos os CNPJs do grupo', async () => {
  const doGrupo = [CNPJ, '99.888.777/0001-00']
  const avisoDe = (r: Awaited<ReturnType<typeof conferirCredencialMp>>) => (r.ok && r.plano.acao === 'gravar' ? r.plano.aviso : 'não gravou')
  for (const [documento, aviso] of [['99.888.777/0001-00', null], ['11.222.333/0001-81', null], ['55.444.333/0001-00', FRASES_MP.outroCnpj]] as const) {
    assert.equal(avisoDe(await conferirCredencialMp({ mpToken: TOKEN }, doGrupo, deps({ consultarConta: async () => conta({ documento }) }))), aviso, documento)
  }
})
