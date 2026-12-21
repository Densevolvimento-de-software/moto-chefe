// Teste de banco (#634, PR6b): os avisos "conta nova / não veio mais" do topo da PIX e do Importar do Banco. Só o que a loja vê: a decisão de fluxo é a do sync
// (chave, conversão, URL própria), as travas de outro grupo e de outra Rede viram só "não avisa" (nada de nome), e a linha é do grupo E da Conta.
import { after, afterEach, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, semearGrupo } from '@/test/semear-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import { apagarRedesDoTeste, converterGrupoNaBase, novoId, semearLinha, semearRedeComAdmin, type Rede as RedeSemeada, type SementeDaConta } from '@/test/open-finance-sync-semente'

const urlDoBanco = process.env.TEST_DATABASE_URL
if (!urlDoBanco || !['localhost', '127.0.0.1'].includes(new URL(urlDoBanco).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = urlDoBanco
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)

const PREFIXO = 'AVLOJA'
const CHAVE = 'open_finance_por_conta'
const haDias = (n: number) => new Date(Date.now() - n * 86_400_000)

let db: typeof import('@/lib/db')['db']
let cifrar: typeof import('@/lib/cripto')['cifrar']
let avisosDaLojaDoGrupo: typeof import('./open-finance-sync-por-conta')['avisosDaLojaDoGrupo']
let urlDoSyncPorConta: typeof import('./open-finance-sync-por-conta')['urlDoSyncPorConta']
let salvarResposta: typeof import('./open-finance-respostas')['salvarResposta']
let soltarTrava: () => Promise<void>
before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ cifrar } = await import('@/lib/cripto'))
  ;({ avisosDaLojaDoGrupo, urlDoSyncPorConta } = await import('./open-finance-sync-por-conta'))
  ;({ salvarResposta } = await import('./open-finance-respostas'))
  soltarTrava = await travarChaveDeTeste()
})

const contaIds: string[] = []
beforeEach(async () => { await ligarLiberacao(db, CHAVE, 'todos') })
afterEach(async () => {
  mock.restoreAll()
  await desligarLiberacao(db, CHAVE)
})
after(async () => {
  await apagarRedesDoTeste(db, { contaIds, prefixo: PREFIXO, tabelasDoGrupo: ['log_acoes'] })
  await soltarTrava()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

type Rede = RedeSemeada & { usuario: string }
async function rede(rotulo: string, o: { url?: string | null } = {}): Promise<Rede> {
  const r = await semearRedeComAdmin(db, PREFIXO, rotulo, o)
  contaIds.push(r.contaId)
  return r
}
/** Outro grupo na mesma Rede, com URL própria. */
async function outroGrupo(r: Rede, rotulo: string) {
  const cnpj = cnpjDeTeste()
  const { grupoId } = await semearGrupo(db, r.contaId, { prefixo: PREFIXO, nome: `${rotulo} ${randomUUID().slice(0, 8)}`, cnpj })
  await db.execute(sql`update grupos set mcpai_endpoint_url = ${cifrar(`https://mcp.invalido.test/mcp/segredo-ficticio-${randomUUID()}`)} where id = ${grupoId}`)
  return { grupoId, contaId: r.contaId, cnpj }
}

const linha = (g: Pick<Rede, 'grupoId' | 'contaId'>, contaMcpai: string, o: SementeDaConta = {}) => semearLinha(db, g, contaMcpai, o)
const SUMIDA = (o: SementeDaConta = {}): SementeDaConta => ({ ausenteDesde: haDias(2), ...o })
const avisos = (g: Pick<Rede, 'grupoId' | 'contaId'>, tela: 'pix' | 'despesas') => avisosDaLojaDoGrupo({ id: g.grupoId, contaId: g.contaId }, tela)
const NOVA_PIX = (banco: string, final: string) => `Conta nova no Open Finance, ainda sem resposta: ${banco}, final ${final}. Os PIX dela não aparecem aqui.`
const NOVA_DESPESAS = (banco: string, final: string) => `Conta nova no Open Finance, ainda sem resposta: ${banco}, final ${final}. As saídas dela não aparecem aqui.`

test('E19: conta corrente nova, sem resposta, avisa nas duas telas com banco e final; depois que o Admin Geral responde, o aviso some', async () => {
  const g = await rede('g')
  await converterGrupoNaBase(db, g)
  const nova = novoId('nova')
  await linha(g, nova, { respondidoEm: null, banco: 'Banco Exemplo', final: '1234' })
  assert.deepEqual(await avisos(g, 'pix'), [NOVA_PIX('Banco Exemplo', '1234')])
  assert.deepEqual(await avisos(g, 'despesas'), [NOVA_DESPESAS('Banco Exemplo', '1234')])

  const [{ id }] = await db.execute(sql`select id from open_finance_contas where grupo_id = ${g.grupoId} and conta_mcpai = ${nova}`).then(r => (r as unknown as { rows: { id: string }[] }).rows)
  await salvarResposta({ grupoId: g.grupoId, linhaId: id, pedido: { despesa: false, pix: false }, usuarioId: g.usuario })
  assert.deepEqual(await avisos(g, 'pix'), [])
  assert.deepEqual(await avisos(g, 'despesas'), [])
})

test('E20: conta que não veio mais avisa só na tela em que tinha "Sim"; "Não" nas duas, ou sem resposta nenhuma, não avisa', async () => {
  const g = await rede('g')
  await converterGrupoNaBase(db, g)
  const [soPix, soDespesas, naoNasDuas, nuncaRespondida] = [novoId('sopix'), novoId('sodespesas'), novoId('naonasduas'), novoId('nunca')]
  await linha(g, soPix, SUMIDA({ pix: true, banco: 'Banco Exemplo', final: '1111' }))
  await linha(g, soDespesas, SUMIDA({ despesa: true, banco: 'Banco Exemplo', final: '2222' }))
  await linha(g, naoNasDuas, SUMIDA({ banco: 'Banco Exemplo', final: '3333' }))
  await linha(g, nuncaRespondida, SUMIDA({ respondidoEm: null, banco: 'Banco Exemplo', final: '4444' }))
  const AVISO = (final: string, frase: string) => `Conta do Open Finance que não veio mais: Banco Exemplo, final ${final}. ${frase}`
  assert.deepEqual(await avisos(g, 'pix'), [AVISO('1111', 'Os PIX dela pararam de chegar.')])
  assert.deepEqual(await avisos(g, 'despesas'), [AVISO('2222', 'As saídas dela pararam de chegar.')])
})

test('E19: a conta nova e a que não veio mais saem juntas, a nova primeiro', async () => {
  const g = await rede('g')
  await converterGrupoNaBase(db, g)
  await linha(g, novoId('sumida'), SUMIDA({ pix: true, banco: 'Banco Exemplo', final: '5678' }))
  await linha(g, novoId('nova'), { respondidoEm: null, banco: 'Banco Exemplo', final: '1234' })
  assert.deepEqual(await avisos(g, 'pix'), [
    NOVA_PIX('Banco Exemplo', '1234'),
    'Conta do Open Finance que não veio mais: Banco Exemplo, final 5678. Os PIX dela pararam de chegar.',
  ])
})

test('poupança e cartão sem resposta não avisam, nem sumidos; titular de loja de outra Rede não avisa, nova ou sumida', async () => {
  const outra = await rede('outra')
  const g = await rede('g')
  await converterGrupoNaBase(db, g)
  await linha(g, novoId('poupanca'), { tipo: 'poupanca', respondidoEm: null })
  await linha(g, novoId('cartao'), { tipo: 'cartao', respondidoEm: null })
  await linha(g, novoId('cartao-sumido'), SUMIDA({ tipo: 'cartao', pix: true, despesa: true }))
  await linha(g, novoId('titular-nova'), { respondidoEm: null, titularDocumento: outra.cnpj })
  await linha(g, novoId('titular-sumida'), SUMIDA({ pix: true, despesa: true, titularDocumento: outra.cnpj }))
  for (const tela of ['pix', 'despesas'] as const) assert.deepEqual(await avisos(g, tela), [], tela)
})

test('conta nova que outro grupo já tem em "Sim" (trava) não avisa, e nada do outro grupo sai no aviso', async () => {
  const g = await rede('g')
  const h = await outroGrupo(g, 'Grupo Vizinho Secreto')
  await converterGrupoNaBase(db, g)
  await converterGrupoNaBase(db, h)
  const [noPix, emDespesas, livre] = [novoId('nopix'), novoId('emdespesas'), novoId('livre')]
  await linha(h, noPix, { pix: true })
  await linha(h, emDespesas, { despesa: true })
  await linha(g, noPix, { respondidoEm: null, final: '1111' })
  await linha(g, emDespesas, { respondidoEm: null, final: '2222' })
  await linha(g, livre, { respondidoEm: null, final: '3333' })
  const visto = [...await avisos(g, 'pix'), ...await avisos(g, 'despesas')]
  assert.deepEqual(await avisos(g, 'pix'), [NOVA_PIX('Banco A', '3333')])
  assert.equal(JSON.stringify(visto).includes('Vizinho'), false)
})

test('a linha é do grupo E da Conta: a conta nova de outro grupo da mesma Rede, e a de outra Rede, não aparecem', async () => {
  const g = await rede('g')
  const h = await outroGrupo(g, 'h')
  const outraRede = await rede('outra-rede')
  await converterGrupoNaBase(db, g)
  await linha(h, novoId('de-h'), { respondidoEm: null })
  await linha(outraRede, novoId('de-outra-rede'), { respondidoEm: null })
  assert.deepEqual(await avisos(g, 'pix'), [])
  await linha(g, novoId('de-g'), { respondidoEm: null, final: '9999' })
  assert.deepEqual(await avisos(g, 'pix'), [NOVA_PIX('Banco A', '9999')])
})

test('E22: fora do fluxo novo (chave desligada, grupo sem conversão, sem URL própria) nenhum aviso, mesmo com contas sem resposta e sumidas', async () => {
  const semear = async (g: Pick<Rede, 'grupoId' | 'contaId'>) => {
    await linha(g, novoId('nova'), { respondidoEm: null })
    await linha(g, novoId('sumida'), SUMIDA({ pix: true, despesa: true }))
  }
  const convertido = await rede('convertido')
  await converterGrupoNaBase(db, convertido)
  await semear(convertido)
  const semConversao = await rede('sem-conversao')
  await semear(semConversao)
  const semUrl = await rede('sem-url', { url: null })
  await converterGrupoNaBase(db, semUrl)
  await semear(semUrl)

  for (const g of [convertido, semConversao, semUrl]) for (const tela of ['pix', 'despesas'] as const) {
    if (g === convertido) assert.equal((await avisos(g, tela)).length, 2, 'dentro do fluxo: a nova e a sumida avisam')
    else assert.deepEqual(await avisos(g, tela), [], `${g === semConversao ? 'sem conversão' : 'sem URL'} ${tela}`)
  }
  await desligarLiberacao(db, CHAVE)
  for (const tela of ['pix', 'despesas'] as const) assert.deepEqual(await avisos(convertido, tela), [], `chave desligada ${tela}`)
})

// C1: a página da loja não decifra nada. A URL gravada que não abre (chave mestra trocada, valor corrompido) derrubaria a PIX e a aba Lançamentos de Despesas por causa de um aviso; o
// aviso só precisa saber que o grupo está no fluxo novo, e a falha da chave continua aparecendo onde já aparecia: no sync, que decifra.
test('C1: grupo convertido com a URL própria gravada que não abre: os avisos saem sem lançar, e o sync segue falhando com a mensagem da chave', async () => {
  const g = await rede('g')
  await converterGrupoNaBase(db, g)
  await linha(g, novoId('nova'), { respondidoEm: null, banco: 'Banco Exemplo', final: '1234' })
  await linha(g, novoId('sumida'), SUMIDA({ pix: true, banco: 'Banco Exemplo', final: '5678' }))
  const chaveCerta = process.env.CERT_MASTER_KEY
  process.env.CERT_MASTER_KEY = 'd'.repeat(64)
  const cifradaComOutraChave = cifrar('https://mcp.invalido.test/mcp/segredo-ficticio-outra-chave')
  process.env.CERT_MASTER_KEY = chaveCerta
  await db.execute(sql`update grupos set mcpai_endpoint_url = ${cifradaComOutraChave} where id = ${g.grupoId}`)

  assert.deepEqual(await avisos(g, 'pix'), [
    NOVA_PIX('Banco Exemplo', '1234'),
    'Conta do Open Finance que não veio mais: Banco Exemplo, final 5678. Os PIX dela pararam de chegar.',
  ])
  assert.deepEqual(await avisos(g, 'despesas'), [NOVA_DESPESAS('Banco Exemplo', '1234')])
  await assert.rejects(urlDoSyncPorConta(g.grupoId), /não pôde ser aberta/)
})

// C4: o titular e as travas se consultam só das contas que podem avisar (`podeAvisar`), uma consulta a mais por conta; o grupo cheio de contas que não avisam custa o mesmo que o grupo sem conta.
test('C4: contas que não podem avisar nesta tela não pedem titular nem trava ao banco: o número de consultas é o do grupo sem conta nenhuma', async () => {
  const vazio = await rede('vazio')
  await converterGrupoNaBase(db, vazio)
  const cheio = await rede('cheio')
  await converterGrupoNaBase(db, cheio)
  await linha(cheio, novoId('poupanca'), { tipo: 'poupanca', respondidoEm: null })
  await linha(cheio, novoId('cartao'), SUMIDA({ tipo: 'cartao', pix: true, despesa: true }))
  await linha(cheio, novoId('respondida'), { pix: true })
  await linha(cheio, novoId('sumida-so-despesas'), SUMIDA({ despesa: true }))
  await linha(cheio, novoId('sumida-sem-sim'), SUMIDA())

  await avisos(vazio, 'pix') // esquenta a memória das liberações, que o primeiro pedido lê do banco
  const consultas = async (g: Pick<Rede, 'grupoId' | 'contaId'>) => {
    const espiao = mock.method(db, 'select')
    try {
      assert.deepEqual(await avisos(g, 'pix'), [])
      return espiao.mock.callCount()
    } finally {
      espiao.mock.restore()
    }
  }
  const doVazio = await consultas(vazio)
  assert.ok(doVazio > 0, 'o espião vê as consultas')
  assert.equal(await consultas(cheio), doVazio)
})

// B1 (bots do #982): a conta que não veio só aceita "Não" e a tela o oferece nas duas perguntas, inclusive na que outro grupo trava (o "Sim" legado deste grupo, ou o de um grupo ao lado). Esse "Não" é
// uma escolha, não o enchimento que a tela manda numa pergunta travada de conta presente: grava "Não" nesta linha (a trava só existe para barrar o "Sim" duplicado) e o aviso de que a conta sumiu some.
test('B1: conta que não veio com "Sim" travado por outro grupo: o "Não" grava "Não" nesta linha, o outro grupo fica intacto e o aviso some; na conta presente a pergunta travada segue mantendo o "Sim"', async () => {
  const g = await rede('g')
  const h = await outroGrupo(g, 'h')
  await converterGrupoNaBase(db, g)
  await converterGrupoNaBase(db, h)
  const idDe = async (grupoId: string, contaMcpai: string) => (await db.execute(sql`select id from open_finance_contas where grupo_id = ${grupoId} and conta_mcpai = ${contaMcpai}`).then(r => (r as unknown as { rows: { id: string }[] }).rows))[0].id
  const gravado = async (id: string) => (await db.execute(sql`select pix, despesa, despesa_desde::text as despesa_desde, legado_pix, legado_despesa, respondido_por from open_finance_contas where id = ${id}`).then(r => (r as unknown as { rows: Record<string, unknown>[] }).rows))[0]
  const salvarNao = (linhaId: string) => salvarResposta({ grupoId: g.grupoId, linhaId, pedido: { despesa: false, pix: false }, usuarioId: g.usuario })

  const sumida = novoId('sumida-travada')
  await linha(h, sumida, { pix: true, despesa: true, despesaDesde: '2026-11-01' })
  await linha(g, sumida, SUMIDA({ pix: true, legadoPix: true, despesa: true, legadoDespesa: true, despesaDesde: '2026-10-01', banco: 'Banco Exemplo', final: '5678' }))
  const [alvo, doOutro] = [await idDe(g.grupoId, sumida), await idDe(h.grupoId, sumida)]
  const outroAntes = await gravado(doOutro)
  assert.deepEqual(await avisos(g, 'pix'), ['Conta do Open Finance que não veio mais: Banco Exemplo, final 5678. Os PIX dela pararam de chegar.'])
  assert.deepEqual(await avisos(g, 'despesas'), ['Conta do Open Finance que não veio mais: Banco Exemplo, final 5678. As saídas dela pararam de chegar.'])

  await salvarNao(alvo)
  assert.deepEqual(await gravado(alvo), { pix: false, despesa: false, despesa_desde: null, legado_pix: true, legado_despesa: true, respondido_por: g.usuario })
  assert.deepEqual(await gravado(doOutro), outroAntes, 'a linha do outro grupo não muda')
  assert.deepEqual(await avisos(g, 'pix'), [])
  assert.deepEqual(await avisos(g, 'despesas'), [])

  const presente = novoId('presente-travada')
  await linha(h, presente, { pix: true })
  await linha(g, presente, { pix: true, legadoPix: true })
  const presenteId = await idDe(g.grupoId, presente)
  await salvarNao(presenteId)
  assert.equal((await gravado(presenteId)).pix, true, 'conta presente: o "Não" da tela na pergunta travada é só enchimento e não apaga o "Sim" guardado')
})
