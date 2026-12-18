// Conversão do Open Finance por conta (#634, PR 4a-2): a regra pura, sem banco nem rede. Os dados são sintéticos; o par da lista fixa
// do PIX vem do próprio código na hora do teste, para nenhum dado de cliente ser copiado para cá.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BANCO_NAO_INFORMADO, BANCOS_FORA_DO_PIX_POR_CNPJ, type ContaDaUrl } from './mcpai'
import {
  contaGuardadaNoJeitoDeHoje, conversaoConfere, liberacoesDasRespostas, respostasDaConversao,
  type ConfigDeHoje, type ForaDoGrupo, type Liberacoes, type RespostaGuardada, type RespostaProposta,
} from './open-finance-conversao'

const CNPJ = '00000000000191'
const OUTRO_CNPJ = '99999999000199'
const [[CNPJ_DA_LISTA, [BANCO_DA_LISTA]]] = Object.entries(BANCOS_FORA_DO_PIX_POR_CNPJ)
const AGORA = new Date('2026-09-10T15:00:00.000Z')

const conta = (id: string, o: Partial<ContaDaUrl> = {}): ContaDaUrl =>
  ({ id, tipo: 'BANK', item_id: `cred-${id}`, subtype: 'CHECKING_ACCOUNT', bank: 'Banco A', name: id, number: '12345-6', taxNumber: CNPJ, ...o })

// As mesmas contas do teste de característica do sync (mcpai-filtro-de-hoje.db.test.ts): o que o sync lê, a conversão responde "Sim".
const CONTAS: ContaDaUrl[] = [
  conta('c-cnpj'),
  conta('c-cnpj-poupanca', { subtype: 'SAVINGS_ACCOUNT' }),
  conta('c-cnpj-outro-banco', { bank: 'Banco C' }),
  conta('c-outro-id', { bank: 'Banco B', taxNumber: OUTRO_CNPJ }),
  conta('c-outro-solta', { bank: 'Banco B', taxNumber: OUTRO_CNPJ }),
  conta('c-cred-corrente', { bank: 'Banco X', taxNumber: OUTRO_CNPJ, item_id: 'cred-x' }),
  conta('c-cred-poupanca', { bank: 'Banco X', taxNumber: OUTRO_CNPJ, item_id: 'cred-x', subtype: 'SAVINGS_ACCOUNT' }),
  conta('c-sem-titular', { taxNumber: undefined }),
  { id: 'cartao-1', tipo: 'CREDIT', item_id: 'cred-c-cnpj', subtype: 'CREDIT_CARD', bank: 'Banco A', number: '4000' },
]

const HOJE: ConfigDeHoje = {
  ativo: true, chavePropria: true, cnpjUnico: CNPJ, contasPixIds: [], linhasDespesa: [], despesaContaOutroCnpj: true, custoPixTaxa: 0.002,
}
// As contas de CONTAS cujo titular é o OUTRO_CNPJ, que a casca marca como de outra Rede.
const DE_OUTRA_REDE = new Set(['c-outro-id', 'c-outro-solta', 'c-cred-corrente', 'c-cred-poupanca'])
const FORA: ForaDoGrupo = { contasDeOutraRede: new Set(), simEmOutroGrupo: { pix: new Set(), despesa: new Set() } }

function converter(contas: ContaDaUrl[], hoje: Partial<ConfigDeHoje> = {}, fora: Partial<ForaDoGrupo> = {}) {
  return respostasDaConversao({ contas, hoje: { ...HOJE, ...hoje }, fora: { ...FORA, ...fora }, agora: AGORA })
}

function respostasOk(contas: ContaDaUrl[], hoje: Partial<ConfigDeHoje> = {}, fora: Partial<ForaDoGrupo> = {}): RespostaProposta[] {
  const r = converter(contas, hoje, fora)
  assert.equal(r.ok, true, r.ok ? '' : `${r.motivos.join(',')} ${JSON.stringify(r.contagens)}`)
  return r.ok ? r.respostas : []
}

const resposta = (respostas: RespostaProposta[], id: string) => {
  const r = respostas.find(x => x.contaMcpai === id)
  assert.ok(r, `sem resposta para a conta ${id}`)
  return r
}
const comPix = (respostas: RespostaProposta[]) => respostas.filter(r => r.pix).map(r => r.contaMcpai).sort()
const comDespesa = (respostas: RespostaProposta[]) => respostas.filter(r => r.despesa).map(r => r.contaMcpai).sort()

const linhaPorBanco = (banco: string, inicioEm: Date | null) => ({ banco, contaId: null, inicioEm })
const linhaPorConta = (contaId: string, inicioEm: Date | null, banco = 'Banco B') => ({ banco, contaId, inicioEm })

// ─── PIX ─────────────────────────────────────────────────────────────────────

test('PIX: com ids do Editar grupo, só responde Sim o que o sync lê: o CNPJ do grupo, a conta por id e a corrente da conexão', () => {
  const respostas = respostasOk(CONTAS, { contasPixIds: ['c-outro-id', 'cred-x'] })
  assert.deepEqual(comPix(respostas), ['c-cnpj', 'c-cnpj-outro-banco', 'c-cred-corrente', 'c-outro-id'])
  // Poupança e cartão não têm perguntas: ficam sem resposta. As demais correntes respondem Não.
  assert.deepEqual(respostas.map(r => r.contaMcpai).sort(), ['c-cnpj', 'c-cnpj-outro-banco', 'c-cred-corrente', 'c-outro-id', 'c-outro-solta', 'c-sem-titular'])
  assert.deepEqual(respostas.filter(r => !r.pix).map(r => r.contaMcpai).sort(), ['c-outro-solta', 'c-sem-titular'])
})

test('PIX: a resposta Sim leva o custo do grupo; a Não deixa o custo guardado como está', () => {
  const respostas = respostasOk(CONTAS, { custoPixTaxa: 0.0035 })
  assert.equal(resposta(respostas, 'c-cnpj').pixCustoTaxa, '0.0035')
  assert.equal(resposta(respostas, 'c-outro-solta').pixCustoTaxa, null)
})

test('PIX: a conta corrente do CNPJ do grupo, que hoje entra, responde Sim', () => {
  const respostas = respostasOk([conta('conta-de-reserva')])
  assert.deepEqual(respostas.map(r => [r.contaMcpai, r.pix, r.despesa]), [['conta-de-reserva', true, false]])
})

test('PIX: a conta do CNPJ cujo banco está na lista fixa responde Não; outra conta do mesmo CNPJ responde Sim', () => {
  const respostas = respostasOk(
    [conta('c-na-lista', { bank: BANCO_DA_LISTA, taxNumber: CNPJ_DA_LISTA }), conta('c-fora-da-lista', { bank: 'Banco C', taxNumber: CNPJ_DA_LISTA })],
    { cnpjUnico: CNPJ_DA_LISTA },
  )
  assert.equal(resposta(respostas, 'c-na-lista').pix, false)
  assert.equal(resposta(respostas, 'c-fora-da-lista').pix, true)
})

test('PIX: grupo sem CNPJ único (vazio, com 2 ou mais CNPJs) responde Sim só nas contas por id', () => {
  const respostas = respostasOk(CONTAS, { cnpjUnico: '', contasPixIds: ['c-outro-id', 'cred-x'] })
  assert.deepEqual(comPix(respostas), ['c-cred-corrente', 'c-outro-id'])
})

test('PIX: conta que hoje fica fora responde Não, e a resposta existe (P1)', () => {
  const respostas = respostasOk(CONTAS)
  assert.deepEqual(resposta(respostas, 'c-outro-solta'), { contaMcpai: 'c-outro-solta', pix: false, pixCustoTaxa: null, despesa: false, despesaDesde: null })
})

test('PIX e Despesas: duas URLs da mesma Rede com as mesmas contas, cada grupo responde Sim nas contas do próprio CNPJ e Não nas do outro', () => {
  const contas = [conta('c-a'), conta('c-b', { bank: 'Banco B', taxNumber: OUTRO_CNPJ })]
  const grupoA = respostasOk(contas, { cnpjUnico: CNPJ, linhasDespesa: [linhaPorBanco('Banco A', null)] })
  const grupoB = respostasOk(contas, { cnpjUnico: OUTRO_CNPJ, linhasDespesa: [linhaPorBanco('Banco B', null)] })
  assert.deepEqual(grupoA.map(r => [r.contaMcpai, r.pix, r.despesa]), [['c-a', true, true], ['c-b', false, false]])
  assert.deepEqual(grupoB.map(r => [r.contaMcpai, r.pix, r.despesa]), [['c-a', false, false], ['c-b', true, true]])
})

// ─── Despesas ────────────────────────────────────────────────────────────────

test('Despesas: linha por banco sem início responde Sim desde o começo, nas contas do CNPJ daquele banco', () => {
  const respostas = respostasOk(CONTAS, { linhasDespesa: [linhaPorBanco('Banco A', null)] })
  assert.deepEqual(comDespesa(respostas), ['c-cnpj'])
  assert.equal(resposta(respostas, 'c-cnpj').despesaDesde, null)
})

test('Despesas: o dia de início é o de Brasília, não o de UTC (22h de 31/08 em Brasília já é 01/09 em UTC)', () => {
  const respostas = respostasOk(CONTAS, { linhasDespesa: [linhaPorBanco('Banco A', new Date('2026-09-01T01:00:00.000Z'))] })
  assert.equal(resposta(respostas, 'c-cnpj').despesaDesde, '2026-08-31')
})

test('Despesas: a meia-noite de Brasília é o próprio dia', () => {
  const respostas = respostasOk(CONTAS, { linhasDespesa: [linhaPorBanco('Banco A', new Date('2026-09-01T03:00:00.000Z'))] })
  assert.equal(resposta(respostas, 'c-cnpj').despesaDesde, '2026-09-01')
})

test('Despesas: com linha por banco e por conta na mesma conta, vale o dia do menor início', () => {
  const respostas = respostasOk(CONTAS, {
    linhasDespesa: [linhaPorBanco('Banco A', new Date('2026-09-10T03:00:00.000Z')), linhaPorConta('c-cnpj', new Date('2026-09-02T03:00:00.000Z'), 'Banco A')],
  })
  assert.equal(resposta(respostas, 'c-cnpj').despesaDesde, '2026-09-02')
})

test('Despesas: linha por conta de outro CNPJ responde Sim com a chave ligada e Não com a chave desligada', () => {
  const linhasDespesa = [linhaPorConta('c-outro-id', new Date('2026-09-02T03:00:00.000Z'))]
  const ligada = respostasOk(CONTAS, { linhasDespesa, despesaContaOutroCnpj: true })
  assert.deepEqual([resposta(ligada, 'c-outro-id').despesa, resposta(ligada, 'c-outro-id').despesaDesde], [true, '2026-09-02'])
  const desligada = respostasOk(CONTAS, { linhasDespesa, despesaContaOutroCnpj: false })
  assert.equal(resposta(desligada, 'c-outro-id').despesa, false)
})

test('Despesas: a linha por banco só responde Sim nas contas do CNPJ do grupo, e grupo sem CNPJ único só responde Sim pela linha por conta', () => {
  const respostas = respostasOk(CONTAS, { linhasDespesa: [linhaPorBanco('Banco A', null), linhaPorConta('c-outro-id', null)] })
  assert.deepEqual(comDespesa(respostas), ['c-cnpj', 'c-outro-id'])
  assert.equal(resposta(respostas, 'c-outro-solta').despesa, false)
  assert.deepEqual(comDespesa(respostasOk(CONTAS, { linhasDespesa: [linhaPorConta('c-outro-id', null)], cnpjUnico: '' })), ['c-outro-id'])
})

// ─── Recusas ─────────────────────────────────────────────────────────────────

test('sobra (P2): id do Editar grupo que não acha conta na URL recusa e conta quantos', () => {
  const r = converter(CONTAS, { contasPixIds: ['c-outro-id', 'id-que-sumiu', 'conexao-que-sumiu'] })
  assert.equal(r.ok, false)
  assert.deepEqual(!r.ok && r.motivos, ['sobra'])
  assert.equal(r.contagens.sobrasPix, 2)
})

test('sobra (P2): linha de Despesas por conta sem conta na URL recusa e conta quantas', () => {
  const r = converter(CONTAS, { linhasDespesa: [linhaPorConta('c-outro-id', null), linhaPorConta('conta-que-sumiu', null)] })
  assert.equal(r.ok, false)
  assert.deepEqual(!r.ok && r.motivos, ['sobra'])
  assert.equal(r.contagens.sobrasDespesa, 1)
})

test('sobra (P2): linha de Despesas por banco que não acha nenhuma conta corrente do CNPJ do grupo na URL recusa e conta quantas', () => {
  // 'Banco Z' não existe na URL; 'Banco B' só existe em conta de outro CNPJ (a linha por banco não a alcança); 'Banco A' acha a c-cnpj.
  const r = converter(CONTAS, { linhasDespesa: [linhaPorBanco('Banco A', null), linhaPorBanco('Banco Z', null), linhaPorBanco('Banco B', null)] })
  assert.equal(r.ok, false)
  assert.deepEqual(!r.ok && r.motivos, ['sobra'])
  assert.equal(r.contagens.sobrasDespesa, 2)
})

test('sobra (P2): linha por banco que só acharia a poupança do grupo é sobra, porque o sync não lê poupança', () => {
  const r = converter([conta('c-poupanca', { subtype: 'SAVINGS_ACCOUNT', bank: 'Banco S' }), conta('c-cnpj')], { linhasDespesa: [linhaPorBanco('Banco S', null)] })
  assert.equal(r.ok, false)
  assert.equal(r.contagens.sobrasDespesa, 1)
})

test('sobra (P2): grupo sem CNPJ único, a linha por banco não acha conta nenhuma e é sobra', () => {
  const r = converter(CONTAS, { cnpjUnico: '', linhasDespesa: [linhaPorBanco('Banco A', null)] })
  assert.equal(r.ok, false)
  assert.deepEqual(!r.ok && r.motivos, ['sobra'])
  assert.equal(r.contagens.sobrasDespesa, 1)
})

test('sobra (P2): linha por banco ignorada não existe: com a chave desligada, a linha por conta some e a por banco que acha conta segue valendo', () => {
  const r = converter(CONTAS, { despesaContaOutroCnpj: false, linhasDespesa: [linhaPorBanco('Banco A', null), linhaPorConta('conta-que-sumiu', null)] })
  assert.equal(r.ok, true)
})

test('sobra (P2): linha por conta ignorada pela chave desligada não é sobra', () => {
  const r = converter(CONTAS, { linhasDespesa: [linhaPorConta('conta-que-sumiu', null)], despesaContaOutroCnpj: false })
  assert.equal(r.ok, true)
})

test('sobra (P2): id que é só a conexão de uma conta da URL, ou a poupança, não é sobra', () => {
  assert.equal(converter(CONTAS, { contasPixIds: ['cred-x', 'c-cnpj-poupanca'] }).ok, true)
})

test('titular de outra Rede liberado hoje por id recusa (P3) e diz quantas contas', () => {
  const r = converter(CONTAS, { contasPixIds: ['c-outro-id'] }, { contasDeOutraRede: DE_OUTRA_REDE })
  assert.equal(r.ok, false)
  assert.deepEqual(!r.ok && r.motivos, ['titular_de_outra_rede'])
  assert.deepEqual([r.contagens.outraRede, r.contagens.divergentes], [1, 0])
})

test('titular de outra Rede liberado hoje em Despesas e no PIX conta uma conta só, sem divergência', () => {
  const r = converter(CONTAS, { contasPixIds: ['c-outro-id'], linhasDespesa: [linhaPorConta('c-outro-id', null)] }, { contasDeOutraRede: DE_OUTRA_REDE })
  assert.equal(r.ok, false)
  assert.deepEqual(!r.ok && r.motivos, ['titular_de_outra_rede'])
  assert.deepEqual([r.contagens.outraRede, r.contagens.divergentes], [1, 0])
})

test('titular de outra Rede que não entra hoje não recusa e fica sem resposta', () => {
  const respostas = respostasOk(CONTAS, {}, { contasDeOutraRede: DE_OUTRA_REDE })
  assert.equal(respostas.some(r => DE_OUTRA_REDE.has(r.contaMcpai)), false)
})

test('grupo inativo, sem URL própria ou com custo acima de 10% recusa (P4), sem número de conta', () => {
  for (const [hoje, motivo] of [
    [{ ativo: false }, 'grupo_inativo'],
    [{ chavePropria: false }, 'sem_url_propria'],
    [{ custoPixTaxa: 0.1001 }, 'custo_acima_do_teto'],
  ] as const) {
    const r = converter(CONTAS, hoje)
    assert.equal(r.ok, false, motivo)
    assert.deepEqual(!r.ok && r.motivos, [motivo])
  }
})

test('custo de exatamente 10% e custo zero convertem', () => {
  assert.equal(converter(CONTAS, { custoPixTaxa: 0.1 }).ok, true)
  assert.equal(converter(CONTAS, { custoPixTaxa: 0 }).ok, true)
})

test('"Sim" em outro grupo recusa (P7) só na pergunta em que a conta responderia Sim', () => {
  const simNoPix = { pix: new Set(['c-cnpj']), despesa: new Set<string>() }
  const r = converter(CONTAS, {}, { simEmOutroGrupo: simNoPix })
  assert.equal(r.ok, false)
  assert.deepEqual(!r.ok && r.motivos, ['sim_em_outro_grupo'])
  assert.equal(r.contagens.simEmOutroGrupo, 1)
  // A conta responde Não em Despesas: o "Sim" de Despesas lá fora não atrapalha.
  assert.equal(converter(CONTAS, {}, { simEmOutroGrupo: { pix: new Set(), despesa: new Set(['c-cnpj']) } }).ok, true)
})

test('sem nenhuma conta bancária na leitura recusa com o próprio motivo', () => {
  for (const contas of [[], [{ id: 'cartao-1', tipo: 'CREDIT' as const, item_id: 'cred-c-cnpj', subtype: 'CREDIT_CARD', bank: 'Banco A', number: '4000' }]]) {
    const r = converter(contas)
    assert.equal(r.ok, false)
    assert.deepEqual(!r.ok && r.motivos, ['sem_contas'])
  }
})

test('conta com id inválido (vazio ou com espaço) recusa com motivo próprio, não como "sem contas"', () => {
  for (const contas of [[conta('conta com espaço')], [conta('c-cnpj'), conta('')]]) {
    const r = converter(contas)
    assert.equal(r.ok, false)
    assert.deepEqual(!r.ok && r.motivos, ['leitura_invalida'])
    assert.equal(r.contagens.contas, 0)
  }
})

test('a recusa leva só contagens: nenhum id, número ou nome de conta', () => {
  const r = converter(CONTAS, { contasPixIds: ['id-que-sumiu'] })
  const saida = JSON.stringify(r)
  for (const segredo of ['id-que-sumiu', 'c-cnpj', 'Banco', '12345', CNPJ]) assert.equal(saida.includes(segredo), false, segredo)
})

// ─── conversaoConfere ────────────────────────────────────────────────────────

const liberacoes = (pix: string[], despesas: [string, string | null][]): Liberacoes => ({ pix: new Set(pix), despesas: new Map(despesas) })

test('conversaoConfere: iguais conferem, e a ordem não importa', () => {
  assert.deepEqual(conversaoConfere(liberacoes(['a', 'b'], [['a', null], ['b', '2026-09-01']]), liberacoes(['b', 'a'], [['b', '2026-09-01'], ['a', null]])), { confere: true, divergentes: 0 })
})

test('conversaoConfere: conta que entra no PIX de um lado só diverge, dos dois lados', () => {
  assert.deepEqual(conversaoConfere(liberacoes(['a', 'b'], []), liberacoes(['a'], [])), { confere: false, divergentes: 1 })
  assert.deepEqual(conversaoConfere(liberacoes(['a'], []), liberacoes(['a', 'b'], [])), { confere: false, divergentes: 1 })
})

test('conversaoConfere: Despesas com dia diferente, ou entrando de um lado só, diverge', () => {
  assert.equal(conversaoConfere(liberacoes([], [['a', '2026-09-01']]), liberacoes([], [['a', '2026-09-02']])).divergentes, 1)
  assert.equal(conversaoConfere(liberacoes([], [['a', null]]), liberacoes([], [['a', '2026-09-02']])).divergentes, 1)
  assert.equal(conversaoConfere(liberacoes([], [['a', null]]), liberacoes([], [])).divergentes, 1)
  assert.equal(conversaoConfere(liberacoes([], []), liberacoes([], [['a', null]])).divergentes, 1)
})

test('conversaoConfere: a conta que diverge no PIX e em Despesas conta uma vez', () => {
  assert.deepEqual(conversaoConfere(liberacoes(['a'], [['a', null]]), liberacoes([], [])), { confere: false, divergentes: 1 })
})

test('conversaoConfere: com os custos, a conta no PIX com custo diferente do de hoje do grupo diverge; custo igual escrito de outro jeito confere', () => {
  const pix = liberacoes(['a', 'b'], [])
  const custos = (a: string, b: string) => ({ esperado: 0.0025, gravados: new Map([['a', a], ['b', b]]) })
  assert.deepEqual(conversaoConfere(pix, pix, custos('0.002500', '0.0025')), { confere: true, divergentes: 0 })
  assert.deepEqual(conversaoConfere(pix, pix, custos('0.002500', '0.050000')), { confere: false, divergentes: 1 })
  assert.deepEqual(conversaoConfere(pix, pix, { esperado: 0.0025, gravados: new Map([['a', '0.002500']]) }), { confere: false, divergentes: 1 }, 'sem custo gravado')
  // O custo só importa para quem entra no PIX; e a conta que já diverge no PIX conta uma vez.
  assert.equal(conversaoConfere(liberacoes([], []), liberacoes([], []), custos('0', '0')).confere, true)
  assert.deepEqual(conversaoConfere(pix, liberacoes(['a'], []), custos('0.050000', '0.002500')), { confere: false, divergentes: 2 })
})

const guardada = (contaMcpai: string, o: Partial<RespostaGuardada> = {}): RespostaGuardada =>
  ({ contaMcpai, banco: 'Banco A', final: '1234', tipo: 'corrente', pix: false, despesa: false, despesaDesde: null, respondidoEm: AGORA, ausenteDesde: null, titularDeOutraRede: false, ...o })

test('liberacoesDasRespostas: lê as respostas guardadas como as telas da loja, e só entra a conta corrente respondida e presente', () => {
  const { pix, despesas } = liberacoesDasRespostas([
    guardada('sim', { pix: true, despesa: true, despesaDesde: '2026-09-01' }),
    guardada('desde-o-comeco', { despesa: true }),
    guardada('nao'),
    guardada('sem-resposta', { pix: true, respondidoEm: null }),
    guardada('sumiu', { pix: true, ausenteDesde: AGORA }),
    guardada('poupanca', { pix: true, tipo: 'poupanca' }),
    guardada('outra-rede', { pix: true, despesa: true, titularDeOutraRede: true }),
  ])
  assert.deepEqual([...pix], ['sim'])
  assert.deepEqual([...despesas], [['sim', '2026-09-01'], ['desde-o-comeco', null]])
})

test('a conversão que confere devolve o que entra hoje, para a casca conferir contra o que leu depois de gravar', () => {
  const r = converter(CONTAS)
  assert.ok(r.ok)
  assert.deepEqual([...r.deHoje.pix].sort(), comPix(r.respostas))
  assert.deepEqual([...r.deHoje.despesas.keys()].sort(), comDespesa(r.respostas))
  const lidas = liberacoesDasRespostas(r.respostas.map(x => guardada(x.contaMcpai, { pix: x.pix, despesa: x.despesa, despesaDesde: x.despesaDesde })))
  assert.equal(conversaoConfere(r.deHoje, lidas).confere, true)
})

// ─── Trava contra grupo não convertido (4d): o jeito de hoje de um grupo, avaliado sobre a conta guardada em outro ──────────────────────

const guardadaEm = (contaMcpai: string, o: Partial<Parameters<typeof contaGuardadaNoJeitoDeHoje>[0]> = {}) =>
  ({ contaMcpai, itemMcpai: `cred-${contaMcpai}`, titularDocumento: OUTRO_CNPJ, tipo: 'corrente', banco: 'Banco A', ...o })
const hojeDe = (o: Partial<ConfigDeHoje> = {}): ConfigDeHoje => ({ ...HOJE, ...o })
const entraHoje = (conta: ReturnType<typeof guardadaEm>, o: Partial<ConfigDeHoje> = {}) => contaGuardadaNoJeitoDeHoje(conta, hojeDe(o))

test('trava: a corrente do CNPJ único do grupo entra hoje no PIX, com ou sem URL própria; a de outro CNPJ, não', () => {
  assert.deepEqual(entraHoje(guardadaEm('x', { titularDocumento: CNPJ })), { pix: true, despesa: false })
  assert.equal(entraHoje(guardadaEm('x', { titularDocumento: CNPJ }), { chavePropria: false }).pix, true)
  assert.equal(entraHoje(guardadaEm('x')).pix, false)
  assert.equal(entraHoje(guardadaEm('x', { titularDocumento: null })).pix, false)
})

test('trava: grupo sem CNPJ único (vazio) só alcança a conta por id', () => {
  assert.equal(entraHoje(guardadaEm('x', { titularDocumento: CNPJ }), { cnpjUnico: '' }).pix, false)
  assert.equal(entraHoje(guardadaEm('x', { titularDocumento: CNPJ }), { cnpjUnico: '', contasPixIds: ['x'] }).pix, true)
})

test('trava: o id do Editar grupo vale pela conta e pela conexão, e só com URL própria', () => {
  assert.equal(entraHoje(guardadaEm('x'), { contasPixIds: ['x'] }).pix, true)
  assert.equal(entraHoje(guardadaEm('x'), { contasPixIds: ['cred-x'] }).pix, true)
  assert.equal(entraHoje(guardadaEm('x'), { contasPixIds: ['x', 'cred-x'], chavePropria: false }).pix, false)
  assert.equal(entraHoje(guardadaEm('x'), { contasPixIds: ['outra'] }).pix, false)
})

test('trava: linha sem conexão guardada (nula, de antes da 0264) não casa pelo id da conexão', () => {
  assert.equal(entraHoje(guardadaEm('x', { itemMcpai: null }), { contasPixIds: ['cred-x'] }).pix, false)
  assert.equal(entraHoje(guardadaEm('x', { itemMcpai: null }), { contasPixIds: ['x'] }).pix, true)
})

test('trava: poupança e cartão nunca entram hoje, nem pelo id nem pelo CNPJ', () => {
  for (const tipo of ['poupanca', 'cartao']) {
    assert.deepEqual(entraHoje(guardadaEm('x', { tipo, titularDocumento: CNPJ }), { contasPixIds: ['x', 'cred-x'], linhasDespesa: [linhaPorConta('x', null)] }), { pix: false, despesa: false }, tipo)
  }
})

test('trava: ignora a lista fixa do PIX (trava a mais, nunca a menos): a conta do banco da lista entra no PIX de hoje aqui, e na conversão não', () => {
  const daLista = guardadaEm('x', { titularDocumento: CNPJ_DA_LISTA, banco: BANCO_DA_LISTA })
  assert.equal(entraHoje(daLista, { cnpjUnico: CNPJ_DA_LISTA }).pix, true)
  assert.equal(resposta(respostasOk([conta('x', { bank: BANCO_DA_LISTA, taxNumber: CNPJ_DA_LISTA })], { cnpjUnico: CNPJ_DA_LISTA }), 'x').pix, false)
})

test('trava: Despesas pela linha por banco alcança só a conta do CNPJ do grupo naquele banco', () => {
  const linhasDespesa = [linhaPorBanco('Banco A', null)]
  assert.equal(entraHoje(guardadaEm('x', { titularDocumento: CNPJ }), { linhasDespesa }).despesa, true)
  assert.equal(entraHoje(guardadaEm('x', { titularDocumento: CNPJ, banco: 'Banco C' }), { linhasDespesa }).despesa, false)
  assert.equal(entraHoje(guardadaEm('x'), { linhasDespesa }).despesa, false)
})

// A leitura guarda `Banco não informado` na conta que só tem marketingName; o sync compara a linha por banco com o marketingName, que a linha guardada não tem.
test('trava: a conta guardada sem banco (só marketingName) casa com QUALQUER linha por banco de H, e só a do CNPJ de H; o banco guardado diferente da linha não casa', () => {
  const linhasDespesa = [linhaPorBanco('Banco X', null)]
  const semBanco = guardadaEm('x', { titularDocumento: CNPJ, banco: BANCO_NAO_INFORMADO })
  assert.equal(entraHoje(semBanco, { linhasDespesa }).despesa, true)
  assert.equal(entraHoje(guardadaEm('x', { titularDocumento: CNPJ, banco: 'Banco Y' }), { linhasDespesa }).despesa, false)
  assert.equal(entraHoje(guardadaEm('x', { titularDocumento: OUTRO_CNPJ, banco: BANCO_NAO_INFORMADO }), { linhasDespesa }).despesa, false, 'a linha por banco nunca alcança conta de outro CNPJ')
  assert.equal(entraHoje(guardadaEm('x', { titularDocumento: null, banco: BANCO_NAO_INFORMADO }), { linhasDespesa }).despesa, false)
  assert.equal(entraHoje(semBanco, { linhasDespesa: [] }).despesa, false, 'H sem linha por banco não trava')
  assert.equal(entraHoje(semBanco, { linhasDespesa, chavePropria: false }).despesa, true, 'a linha por banco do CNPJ de H vale sem URL própria, como no sync')
  assert.equal(entraHoje({ ...semBanco, tipo: 'poupanca' }, { linhasDespesa }).despesa, false)
})

// Só a trava (linha guardada) é larga; a conversão lê a conta ao vivo e compara a linha por banco com o nome que o sync vê (o marketingName).
test('conversão: a conta só com marketingName casa com a linha por banco que tem esse nome; com outro nome a linha sobra e a conversão recusa', () => {
  const soMarketing = conta('c-mkt', { bank: undefined, name: undefined, marketingName: 'Banco M' })
  assert.equal(resposta(respostasOk([soMarketing], { linhasDespesa: [linhaPorBanco('Banco M', null)] }), 'c-mkt').despesa, true)
  const outroNome = converter([soMarketing], { linhasDespesa: [linhaPorBanco('Banco X', null)] })
  assert.equal(outroNome.ok, false)
})

test('trava: a conta guardada sem banco não casa com a linha por conta de outra conta, e a linha por conta dela continua valendo', () => {
  const semBanco = guardadaEm('x', { titularDocumento: CNPJ, banco: BANCO_NAO_INFORMADO })
  assert.equal(entraHoje(semBanco, { linhasDespesa: [linhaPorConta('outra', null)] }).despesa, false)
  assert.equal(entraHoje(semBanco, { linhasDespesa: [linhaPorConta('x', null)] }).despesa, true)
})

test('trava: Despesas pela linha por conta alcança a conta de outro CNPJ com a chave ligada e com URL própria; desligada ou sem URL própria, não', () => {
  const linhasDespesa = [linhaPorConta('x', new Date('2026-09-02T03:00:00.000Z'))]
  assert.equal(entraHoje(guardadaEm('x'), { linhasDespesa }).despesa, true)
  assert.equal(entraHoje(guardadaEm('x'), { linhasDespesa, despesaContaOutroCnpj: false }).despesa, false)
  assert.equal(entraHoje(guardadaEm('x'), { linhasDespesa, chavePropria: false }).despesa, false)
  assert.equal(entraHoje(guardadaEm('y'), { linhasDespesa }).despesa, false)
})

test('trava: a conexão do Editar grupo não leva a conta a Despesas (só o id da conta vale lá)', () => {
  assert.equal(entraHoje(guardadaEm('x'), { contasPixIds: ['cred-x'], linhasDespesa: [linhaPorConta('cred-x', null)] }).despesa, false)
})
