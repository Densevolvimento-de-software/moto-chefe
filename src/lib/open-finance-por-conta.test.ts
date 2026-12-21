// Open Finance por conta (#634): estado da conta, entrada no PIX e em Despesas, custo e avisos, sem banco e sem data atual.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  avisosDaLoja, contaEntraEmDespesas, contaEntraNoPix, CUSTO_DA_CONTA_FORA_DA_FAIXA, custoDaContaDoCampo, despesaPedeLerDeNovo, diaDaSaida, estadoDaConta, FRASE_CONTA_SO_NAO, podeAvisar, soAceitaNao, FRASE_DESDE_QUANDO,
  FRASE_PEDIDO_INCOMPLETO, fraseDaTrava, janelasDeDespesas, janelasDoPix, janelasPorConta, respostaDoPedido, type ContaDeDespesas, type ContaDoGrupo, type ContaDoPix, type ContaDoSync, type ContaParaResponder, type GrupoComSim,
} from './open-finance-por-conta'
import { HISTORICO_DESDE } from './sync-incremental'

const RESPONDIDA = new Date('2026-12-01T12:00:00Z')
const SUMIU_DESDE = new Date('2026-12-05T12:00:00Z')

const conta = (o: Partial<ContaDoGrupo> = {}): ContaDoGrupo => ({
  banco: 'Banco A',
  final: '1234',
  tipo: 'corrente',
  pix: false,
  despesa: false,
  despesaDesde: null,
  respondidoEm: RESPONDIDA,
  ausenteDesde: null,
  titularDeOutraRede: false,
  travadaPix: false,
  travadaDespesa: false,
  ...o,
})

test('conta respondida e presente fica "respondida"', () => {
  assert.equal(estadoDaConta(conta()), 'respondida')
})

test('conta sem resposta e sem trava de outro grupo fica "nova_sem_resposta"', () => {
  assert.equal(estadoDaConta(conta({ respondidoEm: null })), 'nova_sem_resposta')
})

test('conta sem resposta com trava de outro grupo fica "travada_outro_grupo", e não "nova_sem_resposta"', () => {
  assert.equal(estadoDaConta(conta({ respondidoEm: null, travadaPix: true })), 'travada_outro_grupo')
  assert.equal(estadoDaConta(conta({ respondidoEm: null, travadaDespesa: true })), 'travada_outro_grupo')
})

test('conta respondida com trava de outro grupo continua "respondida" (o Sim daqui vale)', () => {
  assert.equal(estadoDaConta(conta({ pix: true, travadaPix: true })), 'respondida')
})

test('conta que sumiu da URL fica "sumiu", com as respostas guardadas', () => {
  assert.equal(estadoDaConta(conta({ ausenteDesde: SUMIU_DESDE, pix: true, despesa: true, despesaDesde: '2026-01-01' })), 'sumiu')
})

test('conta que sumiu sem resposta fica "sumiu", e não "nova_sem_resposta"', () => {
  assert.equal(estadoDaConta(conta({ ausenteDesde: SUMIU_DESDE, respondidoEm: null })), 'sumiu')
})

test('poupança e cartão ficam "sem_perguntas", mesmo com Sim gravado', () => {
  for (const tipo of ['poupanca', 'cartao']) {
    assert.equal(estadoDaConta(conta({ tipo, pix: true, despesa: true, despesaDesde: '2026-01-01' })), 'sem_perguntas', tipo)
  }
})

test('poupança que sumiu fica "sem_perguntas", e não "sumiu" (o aviso de sumida não vale para ela)', () => {
  assert.equal(estadoDaConta(conta({ tipo: 'poupanca', ausenteDesde: SUMIU_DESDE })), 'sem_perguntas')
})

test('conta de titular de outra Rede fica "titular_outra_rede", mesmo com Sim gravado', () => {
  assert.equal(estadoDaConta(conta({ titularDeOutraRede: true, pix: true, despesa: true, despesaDesde: '2026-01-01' })), 'titular_outra_rede')
})

test('conta de titular de outra Rede que sumiu fica "titular_outra_rede", e não "sumiu"', () => {
  assert.equal(estadoDaConta(conta({ titularDeOutraRede: true, ausenteDesde: SUMIU_DESDE, pix: true })), 'titular_outra_rede')
})

test('poupança de titular de outra Rede fica "titular_outra_rede", e não "sem_perguntas"', () => {
  assert.equal(estadoDaConta(conta({ tipo: 'poupanca', titularDeOutraRede: true })), 'titular_outra_rede')
})

test('conta de titular de outra Rede sem resposta, com trava, fica "titular_outra_rede", e não "travada_outro_grupo"', () => {
  assert.equal(estadoDaConta(conta({ titularDeOutraRede: true, respondidoEm: null, travadaPix: true })), 'titular_outra_rede')
})

test('PIX "Sim" em conta corrente respondida e presente entra no PIX', () => {
  assert.equal(contaEntraNoPix(conta({ pix: true })), true)
})

test('PIX "Não" fica fora do PIX, mesmo com Despesas "Sim"', () => {
  assert.equal(contaEntraNoPix(conta({ pix: false, despesa: true, despesaDesde: null })), false)
})

test('Despesas "Não" fica fora de Despesas, mesmo com PIX "Sim"', () => {
  assert.equal(contaEntraEmDespesas(conta({ pix: true, despesa: false }), '2026-12-10'), false)
})

test('conta nova, sem resposta, fica fora do PIX e de Despesas', () => {
  const nova = conta({ respondidoEm: null })
  assert.equal(contaEntraNoPix(nova), false)
  assert.equal(contaEntraEmDespesas(nova, '2026-12-10'), false)
})

test('conta que sumiu com PIX "Sim" fica fora do PIX', () => {
  assert.equal(contaEntraNoPix(conta({ pix: true, ausenteDesde: SUMIU_DESDE })), false)
})

test('conta de titular de outra Rede com PIX "Sim" fica fora do PIX', () => {
  assert.equal(contaEntraNoPix(conta({ pix: true, titularDeOutraRede: true })), false)
})

test('poupança com PIX "Sim" gravado fica fora do PIX', () => {
  assert.equal(contaEntraNoPix(conta({ tipo: 'poupanca', pix: true })), false)
})

test('PIX "Sim" de conta que já está em dois grupos segue no PIX (a trava vale só para resposta nova)', () => {
  assert.equal(contaEntraNoPix(conta({ pix: true, travadaPix: true })), true)
})

test('Despesas "Sim" de conta que já está em dois grupos segue em Despesas', () => {
  assert.equal(contaEntraEmDespesas(conta({ despesa: true, despesaDesde: null, travadaDespesa: true }), '2026-12-10'), true)
})

test('Despesas "Sim" com despesa_desde em 10/12: na véspera (09/12) fica fora', () => {
  assert.equal(contaEntraEmDespesas(conta({ despesa: true, despesaDesde: '2026-12-10' }), '2026-12-09'), false)
})

test('Despesas "Sim" com despesa_desde em 10/12: no dia (10/12) entra', () => {
  assert.equal(contaEntraEmDespesas(conta({ despesa: true, despesaDesde: '2026-12-10' }), '2026-12-10'), true)
})

test('Despesas "Sim" com despesa_desde em 10/12: depois do dia (11/12) entra', () => {
  assert.equal(contaEntraEmDespesas(conta({ despesa: true, despesaDesde: '2026-12-10' }), '2026-12-11'), true)
})

test('Despesas "Sim" com despesa_desde nulo entra em qualquer data, inclusive antes de 2026', () => {
  const c = conta({ despesa: true, despesaDesde: null })
  assert.equal(contaEntraEmDespesas(c, '2025-01-01'), true)
  assert.equal(contaEntraEmDespesas(c, '2026-12-09'), true)
})

test('poupança e cartão com Despesas "Sim" ficam fora de Despesas', () => {
  for (const tipo of ['poupanca', 'cartao']) {
    assert.equal(contaEntraEmDespesas(conta({ tipo, despesa: true, despesaDesde: null }), '2026-12-10'), false, tipo)
  }
})

test('conta que sumiu com Despesas "Sim" fica fora de Despesas', () => {
  assert.equal(contaEntraEmDespesas(conta({ despesa: true, ausenteDesde: SUMIU_DESDE }), '2026-12-10'), false)
})

test('conta de titular de outra Rede com Despesas "Sim" fica fora de Despesas', () => {
  assert.equal(contaEntraEmDespesas(conta({ despesa: true, titularDeOutraRede: true }), '2026-12-10'), false)
})

test('PIX "Sim" e Despesas "Não" entram só no PIX; o contrário entra só em Despesas', () => {
  const soPix = conta({ pix: true, despesa: false })
  assert.equal(contaEntraNoPix(soPix), true)
  assert.equal(contaEntraEmDespesas(soPix, '2026-12-10'), false)
  const soDespesa = conta({ pix: false, despesa: true, despesaDesde: null })
  assert.equal(contaEntraNoPix(soDespesa), false)
  assert.equal(contaEntraEmDespesas(soDespesa, '2026-12-10'), true)
})

test('custo da conta: "10" passa e vale 0,10 (no teto de 10%)', () => {
  assert.equal(custoDaContaDoCampo('10'), 0.1)
})

test('custo da conta: "10,01" é recusado (acima de 10%)', () => {
  assert.equal(custoDaContaDoCampo('10,01'), null)
})

test('custo da conta: "20" é recusado (acima de 10%)', () => {
  assert.equal(custoDaContaDoCampo('20'), null)
})

test('custo da conta: campo vazio vale 0', () => {
  assert.equal(custoDaContaDoCampo(''), 0)
})

test('custo da conta: "0,20" vira 0,002', () => {
  assert.equal(custoDaContaDoCampo('0,20'), 0.002)
})

test('custo da conta: negativo e texto ilegível são recusados', () => {
  for (const texto of ['-1', '-0,5', 'abc', '0,2%']) assert.equal(custoDaContaDoCampo(texto), null, texto)
})

const AVISO_NOVA_PIX = 'Conta nova no Open Finance, ainda sem resposta: Banco A, final 1234. Os PIX dela não aparecem aqui.'
const AVISO_NOVA_DESPESAS = 'Conta nova no Open Finance, ainda sem resposta: Banco A, final 1234. As saídas dela não aparecem aqui.'
const AVISO_SUMIU_PIX = 'Conta do Open Finance que não veio mais: Banco A, final 1234. Os PIX dela pararam de chegar.'
const AVISO_SUMIU_DESPESAS = 'Conta do Open Finance que não veio mais: Banco A, final 1234. As saídas dela pararam de chegar.'

test('conta nova gera aviso nas duas telas, cada uma com a sua frase', () => {
  const nova = [conta({ respondidoEm: null })]
  assert.deepEqual(avisosDaLoja('pix', nova), [AVISO_NOVA_PIX])
  assert.deepEqual(avisosDaLoja('despesas', nova), [AVISO_NOVA_DESPESAS])
})

test('conta que sumiu com PIX "Sim" gera aviso só na tela PIX', () => {
  const sumiu = [conta({ ausenteDesde: SUMIU_DESDE, pix: true })]
  assert.deepEqual(avisosDaLoja('pix', sumiu), [AVISO_SUMIU_PIX])
  assert.deepEqual(avisosDaLoja('despesas', sumiu), [])
})

test('conta que sumiu com Despesas "Sim" gera aviso só na tela Despesas', () => {
  const sumiu = [conta({ ausenteDesde: SUMIU_DESDE, despesa: true, despesaDesde: null })]
  assert.deepEqual(avisosDaLoja('despesas', sumiu), [AVISO_SUMIU_DESPESAS])
  assert.deepEqual(avisosDaLoja('pix', sumiu), [])
})

test('avisos saem com as contas novas antes das que sumiram, mesmo que a sumida venha primeiro na entrada', () => {
  const contas = [conta({ ausenteDesde: SUMIU_DESDE, pix: true }), conta({ respondidoEm: null, banco: 'Banco B', final: '5678' })]
  assert.deepEqual(avisosDaLoja('pix', contas), [
    'Conta nova no Open Finance, ainda sem resposta: Banco B, final 5678. Os PIX dela não aparecem aqui.',
    AVISO_SUMIU_PIX,
  ])
})

test('conta de titular de outra Rede não gera aviso, nem sem resposta nem sumida', () => {
  const contas = [
    conta({ titularDeOutraRede: true, respondidoEm: null }),
    conta({ titularDeOutraRede: true, ausenteDesde: SUMIU_DESDE, pix: true, despesa: true }),
  ]
  assert.deepEqual(avisosDaLoja('pix', contas), [])
  assert.deepEqual(avisosDaLoja('despesas', contas), [])
})

test('poupança e cartão não geram aviso, nem sem resposta nem sumidos', () => {
  const contas = [
    conta({ tipo: 'poupanca', respondidoEm: null }),
    conta({ tipo: 'cartao', ausenteDesde: SUMIU_DESDE, pix: true, despesa: true }),
  ]
  assert.deepEqual(avisosDaLoja('pix', contas), [])
  assert.deepEqual(avisosDaLoja('despesas', contas), [])
})

test('conta sem resposta nesta loja e com trava de outro grupo não gera aviso de conta nova', () => {
  assert.deepEqual(avisosDaLoja('pix', [conta({ respondidoEm: null, travadaPix: true })]), [])
})

test('conta respondida e presente não gera aviso', () => {
  assert.deepEqual(avisosDaLoja('pix', [conta({ pix: true })]), [])
})

test('conta sem final (nulo ou vazio): o aviso traz só o banco, em conta nova e em conta sumida', () => {
  for (const final of [null, '']) {
    assert.deepEqual(
      avisosDaLoja('pix', [conta({ respondidoEm: null, final })]),
      ['Conta nova no Open Finance, ainda sem resposta: Banco A. Os PIX dela não aparecem aqui.'],
      JSON.stringify(final),
    )
    assert.deepEqual(
      avisosDaLoja('pix', [conta({ ausenteDesde: SUMIU_DESDE, pix: true, final })]),
      ['Conta do Open Finance que não veio mais: Banco A. Os PIX dela pararam de chegar.'],
      JSON.stringify(final),
    )
  }
})

// C4: o pré-filtro da casca (que só pede titular e travas das candidatas) e `avisosDaLoja` decidem pela mesma regra: `podeAvisar` é a parte dela que não depende do titular nem das travas.
test('podeAvisar: a conta nova e a sumida com "Sim" nesta tela podem avisar; a respondida, a sumida sem "Sim" nesta tela, a poupança e o cartão não', () => {
  const nova = conta({ respondidoEm: null })
  const sumidaNoPix = conta({ ausenteDesde: SUMIU_DESDE, pix: true })
  const sumidaEmDespesas = conta({ ausenteDesde: SUMIU_DESDE, despesa: true })
  assert.deepEqual([podeAvisar('pix', nova), podeAvisar('despesas', nova)], [true, true])
  assert.deepEqual([podeAvisar('pix', sumidaNoPix), podeAvisar('despesas', sumidaNoPix)], [true, false])
  assert.deepEqual([podeAvisar('pix', sumidaEmDespesas), podeAvisar('despesas', sumidaEmDespesas)], [false, true])
  for (const naoAvisa of [conta({ pix: true }), conta({ ausenteDesde: SUMIU_DESDE }), conta({ tipo: 'poupanca', respondidoEm: null }), conta({ tipo: 'cartao', ausenteDesde: SUMIU_DESDE, pix: true, despesa: true })]) {
    for (const tela of ['pix', 'despesas'] as const) assert.equal(podeAvisar(tela, naoAvisa), false, `${tela} ${JSON.stringify(naoAvisa)}`)
  }
})

test('podeAvisar nunca corta o que `avisosDaLoja` avisaria: em todas as combinações, conta que gera aviso é conta que pode avisar', () => {
  for (const tela of ['pix', 'despesas'] as const) for (const tipo of ['corrente', 'poupanca', 'cartao'] as const) {
    for (const ausenteDesde of [null, SUMIU_DESDE]) for (const respondidoEm of [null, RESPONDIDA]) for (const pix of [false, true]) for (const despesa of [false, true]) {
      for (const titularDeOutraRede of [false, true]) for (const travadaPix of [false, true]) for (const travadaDespesa of [false, true]) {
        const c = conta({ tipo, ausenteDesde, respondidoEm, pix, despesa, titularDeOutraRede, travadaPix, travadaDespesa })
        if (avisosDaLoja(tela, [c]).length > 0) assert.equal(podeAvisar(tela, c), true, `${tela} ${JSON.stringify(c)}`)
      }
    }
  }
})

// ─── respostaDoPedido: o que o Salvar de uma conta aceita e grava ────────────────────────────────────────────────────

const NINGUEM: GrupoComSim = { pix: null, despesa: null }
const paraResponder = (o: Partial<ContaParaResponder> = {}): ContaParaResponder => {
  const { travadaPix: _p, travadaDespesa: _d, ...resto } = conta(o)
  return resto
}
const pedido = (o: Record<string, unknown> = {}) => ({ despesa: false, despesaDesde: '', pix: false, custo: '', ...o })
const recusa = (erro: string) => ({ ok: false, erro })
const grava = (resposta: object) => ({ ok: true, resposta })

test('pedido: despesa e PIX em "Não" gravam as duas respostas, sem custo novo', () => {
  assert.deepEqual(respostaDoPedido(pedido(), paraResponder({ respondidoEm: null }), NINGUEM), grava({ despesa: false, despesaDesde: null, pix: false }))
})

test('pedido: despesa "Sim" com a data grava o dia digitado, sem passar por Date', () => {
  assert.deepEqual(respostaDoPedido(pedido({ despesa: true, despesaDesde: '2026-12-01' }), paraResponder(), NINGUEM),
    grava({ despesa: true, despesaDesde: '2026-12-01', pix: false }))
})

test('pedido: data no futuro é aceita', () => {
  const r = respostaDoPedido(pedido({ despesa: true, despesaDesde: '2999-01-01' }), paraResponder(), NINGUEM)
  assert.deepEqual(r, grava({ despesa: true, despesaDesde: '2999-01-01', pix: false }))
})

test('pedido: ligar a despesa sem data, ou com data que não existe ou fora do formato, é recusado', () => {
  for (const despesaDesde of ['', null, undefined, '2026-02-30', '2026-13-01', '01/12/2026', 'ontem', 20261201]) {
    assert.deepEqual(respostaDoPedido(pedido({ despesa: true, despesaDesde }), paraResponder({ respondidoEm: null }), NINGUEM), recusa(FRASE_DESDE_QUANDO), String(despesaDesde))
  }
})

test('pedido: linha que já é "Sim" sem data pode ser salva sem data; a que tem data não volta a ficar sem', () => {
  const semData = paraResponder({ despesa: true, despesaDesde: null })
  assert.deepEqual(respostaDoPedido(pedido({ despesa: true }), semData, NINGUEM), grava({ despesa: true, despesaDesde: null, pix: false }))
  const comData = paraResponder({ despesa: true, despesaDesde: '2026-01-01' })
  assert.deepEqual(respostaDoPedido(pedido({ despesa: true }), comData, NINGUEM), recusa(FRASE_DESDE_QUANDO))
})

test('pedido: despesa "Não" apaga a data guardada e ignora a data do pedido, mesmo ilegível', () => {
  const r = respostaDoPedido(pedido({ despesa: false, despesaDesde: 'lixo' }), paraResponder({ despesa: true, despesaDesde: '2026-01-01' }), NINGUEM)
  assert.deepEqual(r, grava({ despesa: false, despesaDesde: null, pix: false }))
})

test('pedido: PIX "Sim" grava o custo em fração: "0,80" vira 0.008, vazio vira 0 e "10" vale 0.1', () => {
  const custo = (texto: string) => respostaDoPedido(pedido({ pix: true, custo: texto }), paraResponder(), NINGUEM)
  assert.deepEqual(custo('0,80'), grava({ despesa: false, despesaDesde: null, pix: true, pixCustoTaxa: '0.008' }))
  assert.deepEqual(custo(''), grava({ despesa: false, despesaDesde: null, pix: true, pixCustoTaxa: '0' }))
  assert.deepEqual(custo('10'), grava({ despesa: false, despesaDesde: null, pix: true, pixCustoTaxa: '0.1' }))
})

test('pedido: PIX "Sim" com custo fora de 0 a 10%, ilegível ou que não é texto é recusado', () => {
  for (const custo of ['10,01', '20', '-1', 'abc', '0,2%', 0.5, 5, null, undefined]) {
    assert.deepEqual(respostaDoPedido(pedido({ pix: true, custo }), paraResponder(), NINGUEM), recusa(CUSTO_DA_CONTA_FORA_DA_FAIXA), String(custo))
  }
})

test('pedido: PIX "Não" guarda o custo (não manda custo novo) e ignora o do pedido, mesmo recusável', () => {
  const r = respostaDoPedido(pedido({ pix: false, custo: '20' }), paraResponder({ pix: true }), NINGUEM)
  assert.deepEqual(r, grava({ despesa: false, despesaDesde: null, pix: false }))
})

test('pedido: "Sim" onde outro grupo já tem "Sim" é recusado com o nome dele, cada pergunta por si', () => {
  const soPix: GrupoComSim = { pix: 'Grupo H', despesa: null }
  assert.deepEqual(respostaDoPedido(pedido({ pix: true }), paraResponder(), soPix), recusa('Não salvo: esta conta já entra no PIX de Grupo H. Responda Não lá antes.'))
  assert.deepEqual(respostaDoPedido(pedido({ despesa: true, despesaDesde: '2026-12-01' }), paraResponder(), soPix),
    grava({ despesa: true, despesaDesde: '2026-12-01', pix: false }))
  const soDespesa: GrupoComSim = { pix: null, despesa: 'Grupo H' }
  assert.deepEqual(respostaDoPedido(pedido({ despesa: true, despesaDesde: '2026-12-01' }), paraResponder(), soDespesa),
    recusa('Não salvo: esta conta já entra em Despesas de Grupo H. Responda Não lá antes.'))
  assert.deepEqual(respostaDoPedido(pedido({ pix: true }), paraResponder(), soDespesa), grava({ despesa: false, despesaDesde: null, pix: true, pixCustoTaxa: '0' }))
})

test('pedido: "Não" onde outro grupo tem "Sim" é aceito (a trava só barra o "Sim")', () => {
  const r = respostaDoPedido(pedido(), paraResponder({ respondidoEm: null }), { pix: 'Grupo H', despesa: 'Grupo H' })
  assert.deepEqual(r, grava({ despesa: false, despesaDesde: null, pix: false }))
})

// N2 (3b-3): a tela manda "Não" na pergunta travada por outro grupo, porque ela não mostra Sim/Não. Esse "Não" é só de enchimento: o servidor mantém o valor guardado.
test('pedido: a pergunta travada por outro grupo mantém o "Sim" guardado (o "Não" da tela não o apaga); a outra segue o pedido', () => {
  const pixGuardado = paraResponder({ pix: true })
  assert.deepEqual(respostaDoPedido(pedido({ despesa: true, despesaDesde: '2026-12-01', pix: false }), pixGuardado, { pix: 'Grupo H', despesa: null }),
    grava({ despesa: true, despesaDesde: '2026-12-01', pix: true }))
  const despesaGuardada = paraResponder({ despesa: true, despesaDesde: '2026-01-01' })
  assert.deepEqual(respostaDoPedido(pedido({ despesa: false, pix: true, custo: '0,2' }), despesaGuardada, { pix: null, despesa: 'Grupo H' }),
    grava({ despesa: true, despesaDesde: '2026-01-01', pix: true, pixCustoTaxa: '0.002' }))
})

test('pedido: a pergunta travada guarda também o que não tem "Sim" (Não, sem data), e a não travada segue apagando com o "Não" do pedido', () => {
  assert.deepEqual(respostaDoPedido(pedido({ despesa: true, despesaDesde: '2026-12-01' }), paraResponder(), { pix: 'Grupo H', despesa: null }),
    grava({ despesa: true, despesaDesde: '2026-12-01', pix: false }))
  assert.deepEqual(respostaDoPedido(pedido(), paraResponder({ pix: true, despesa: true, despesaDesde: '2026-01-01' }), NINGUEM),
    grava({ despesa: false, despesaDesde: null, pix: false }))
})

test('pedido: pedir "Sim" na pergunta travada segue recusado, mesmo com o "Sim" já guardado na linha', () => {
  assert.deepEqual(respostaDoPedido(pedido({ pix: true }), paraResponder({ pix: true }), { pix: 'Grupo H', despesa: null }),
    recusa('Não salvo: esta conta já entra no PIX de Grupo H. Responda Não lá antes.'))
})

test('fraseDaTrava: a do PIX é a do protótipo aprovado', () => {
  assert.equal(fraseDaTrava('pix', 'Grupo Sul'), 'Não salvo: esta conta já entra no PIX de Grupo Sul. Responda Não lá antes.')
})

test('pedido: conta que sumiu só aceita "Não" (L2): "Sim" em qualquer pergunta é recusado com a frase, e nada é gravado', () => {
  const sumiu = paraResponder({ ausenteDesde: SUMIU_DESDE, pix: true, despesa: true, despesaDesde: '2026-10-01' })
  assert.equal(FRASE_CONTA_SO_NAO, 'Esta conta não veio na última leitura. Por enquanto, só dá para responder Não.')
  for (const p of [pedido({ despesa: true, despesaDesde: '2026-10-01' }), pedido({ pix: true, custo: '0,8' }), pedido({ despesa: true, despesaDesde: '2026-10-01', pix: true, custo: '0,8' })]) {
    assert.deepEqual(respostaDoPedido(p, sumiu, NINGUEM), recusa(FRASE_CONTA_SO_NAO), JSON.stringify(p))
  }
})

test('pedido: conta que sumiu aceita "Não" nas duas perguntas, apagando o "Desde" e guardando o custo (B2)', () => {
  const sumiu = paraResponder({ ausenteDesde: SUMIU_DESDE, pix: true, despesa: true, despesaDesde: '2026-10-01' })
  assert.deepEqual(respostaDoPedido(pedido(), sumiu, NINGUEM), grava({ despesa: false, despesaDesde: null, pix: false }))
})

// B1 (bots do #982): na conta que não veio, o "Não" é uma escolha da pessoa (a tela oferece Sim/Não nas duas perguntas, com o "Sim" desabilitado), e não o enchimento que ela manda
// numa pergunta travada de conta presente. A trava só barra o "Sim": o "Não" grava "Não" também na pergunta que outro grupo tem em "Sim", senão o "Sim" legado deste grupo ficaria calado.
test('pedido: conta que sumiu com "Sim" travado por outro grupo: o "Não" grava "Não" nas duas perguntas, e o "Sim" segue recusado com a frase do "só Não"', () => {
  const travas: GrupoComSim[] = [{ pix: 'Grupo H', despesa: null }, { pix: null, despesa: 'Grupo H' }, { pix: 'Grupo H', despesa: 'Grupo H' }]
  const guardadas = [{ pix: true, despesa: true, despesaDesde: '2026-10-01' }, { pix: true }, { despesa: true, despesaDesde: null }, { respondidoEm: null }]
  for (const trava of travas) {
    for (const g of guardadas) {
      const sumiu = paraResponder({ ausenteDesde: SUMIU_DESDE, ...g })
      const dados = JSON.stringify({ trava, g })
      assert.deepEqual(respostaDoPedido(pedido(), sumiu, trava), grava({ despesa: false, despesaDesde: null, pix: false }), dados)
      assert.deepEqual(respostaDoPedido(pedido({ pix: true, custo: '0,8' }), sumiu, trava), recusa(FRASE_CONTA_SO_NAO), dados)
      assert.deepEqual(respostaDoPedido(pedido({ despesa: true, despesaDesde: '2026-10-01' }), sumiu, trava), recusa(FRASE_CONTA_SO_NAO), dados)
    }
  }
})

// C3: a conta que não veio aceita só "Não", com ou sem "Sim" guardado, respondida ou nunca respondida: a tela e o servidor decidem por `soAceitaNao`.
test('soAceitaNao: só a corrente de titular da Rede que não veio, tenha ou não "Sim" guardado e resposta; a presente, a poupança, o cartão e a de outra Rede não', () => {
  for (const o of [{}, { respondidoEm: null }, { pix: true }, { despesa: true }, { pix: true, despesa: true, respondidoEm: null }]) {
    assert.equal(soAceitaNao(conta({ ausenteDesde: SUMIU_DESDE, ...o })), true, JSON.stringify(o))
  }
  for (const o of [{}, { respondidoEm: null }, { pix: true }, { travadaPix: true, respondidoEm: null }]) {
    assert.equal(soAceitaNao(conta(o)), false, `presente ${JSON.stringify(o)}`)
  }
  for (const o of [{ tipo: 'poupanca' as const }, { tipo: 'cartao' as const }, { titularDeOutraRede: true }]) {
    assert.equal(soAceitaNao(conta({ ausenteDesde: SUMIU_DESDE, pix: true, ...o })), false, JSON.stringify(o))
  }
})

test('pedido: conta que sumiu e nunca foi respondida aceita "Não" nas duas e grava a resposta; "Sim" forjado nela é recusado com a frase, como na que tinha "Sim"', () => {
  const nuncaRespondida = paraResponder({ ausenteDesde: SUMIU_DESDE, respondidoEm: null })
  assert.deepEqual(respostaDoPedido(pedido(), nuncaRespondida, NINGUEM), grava({ despesa: false, despesaDesde: null, pix: false }))
  for (const p of [pedido({ despesa: true, despesaDesde: '2026-10-01' }), pedido({ pix: true, custo: '0,8' }), pedido({ despesa: true, despesaDesde: '2026-10-01', pix: true, custo: '0,8' })]) {
    assert.deepEqual(respostaDoPedido(p, nuncaRespondida, NINGUEM), recusa(FRASE_CONTA_SO_NAO), JSON.stringify(p))
  }
})

test('pedido: conta que sumiu e o que não é pedido de "Sim" nem de "Não" segue recusado como pedido incompleto', () => {
  const sumiu = paraResponder({ ausenteDesde: SUMIU_DESDE, pix: true })
  for (const p of [null, 'texto', { ...pedido(), pix: 'true' }, { ...pedido(), despesa: 1 }]) {
    assert.deepEqual(respostaDoPedido(p, sumiu, NINGUEM), recusa(FRASE_PEDIDO_INCOMPLETO), JSON.stringify(p))
  }
})

test('pedido: poupança, cartão e conta de titular de outra Rede não recebem resposta, nem com "Sim" forjado', () => {
  for (const o of [{ tipo: 'poupanca' }, { tipo: 'cartao' }, { titularDeOutraRede: true }] as const) {
    assert.deepEqual(respostaDoPedido(pedido({ pix: true, despesa: true, despesaDesde: '2026-12-01' }), paraResponder(o), NINGUEM), recusa(FRASE_PEDIDO_INCOMPLETO), JSON.stringify(o))
  }
})

test('pedido: o que não é objeto, ou tem despesa ou PIX que não é booleano, é recusado como pedido incompleto', () => {
  for (const p of [null, undefined, 'texto', 7, [], { ...pedido(), pix: 'true' }, { ...pedido(), despesa: 1 }, { despesaDesde: '', custo: '' }]) {
    assert.deepEqual(respostaDoPedido(p, paraResponder(), NINGUEM), recusa(FRASE_PEDIDO_INCOMPLETO), JSON.stringify(p))
  }
})

test('pedido: campos a mais não entram na resposta', () => {
  const p = pedido({ pix: true, contaId: 'x', respondidoPor: 'y', legadoPix: true, titularDocumento: '1', vistaEm: 'z', contaMcpai: 'w' })
  assert.deepEqual(respostaDoPedido(p, paraResponder(), NINGUEM), grava({ despesa: false, despesaDesde: null, pix: true, pixCustoTaxa: '0' }))
})

// ─── janelasDoPix (PR5a): as contas que o PIX lê num grupo convertido e desde quando ─────────────────────────

const doPix = (id: string, o: Partial<ContaDoPix> = {}): ContaDoPix => ({ ...conta({ pix: true }), contaMcpai: id, pixLidoEm: null, ...o })
const janelas = (vivas: { id: string; subtype?: string }[], guardadas: ContaDoPix[]) => [...janelasDoPix(vivas, guardadas)]

test('janelas do PIX: conta "Sim" respondida e presente entra; sem marca lê desde o histórico', () => {
  assert.deepEqual(janelas([{ id: 'x' }], [doPix('x')]), [['x', HISTORICO_DESDE]])
})

test('janelas do PIX: com marca, a janela é a marca menos 30 dias', () => {
  assert.deepEqual(janelas([{ id: 'x' }], [doPix('x', { pixLidoEm: new Date('2026-12-18T12:00:00.000Z') })]), [['x', new Date('2026-11-18T12:00:00.000Z')]])
})

test('janelas do PIX: marca recente demais para a margem alcançar o histórico lê desde o histórico, e não antes dele', () => {
  assert.deepEqual(janelas([{ id: 'x' }], [doPix('x', { pixLidoEm: new Date('2025-01-10T00:00:00.000Z') })]), [['x', HISTORICO_DESDE]])
})

test('janelas do PIX: cada conta tem a janela da sua própria marca', () => {
  const lida = new Date('2026-12-18T12:00:00.000Z')
  assert.deepEqual(janelas([{ id: 'a' }, { id: 'b' }], [doPix('a', { pixLidoEm: lida }), doPix('b')]), [['a', new Date('2026-11-18T12:00:00.000Z')], ['b', HISTORICO_DESDE]])
})

test('janelas do PIX: a ordem de leitura é a da marca mais antiga para a mais nova, e a conta sem marca (a do histórico, mais demorada) por último', () => {
  const [velha, nova] = [new Date('2026-12-10T12:00:00.000Z'), new Date('2026-12-16T12:00:00.000Z')]
  const guardadas = [doPix('sem-marca'), doPix('recente', { pixLidoEm: nova }), doPix('antiga', { pixLidoEm: velha })]
  assert.deepEqual(janelas(guardadas.map(g => ({ id: g.contaMcpai })), guardadas).map(([id]) => id), ['antiga', 'recente', 'sem-marca'])
})

test('janelas do PIX: "Não", conta nova sem resposta e conta que sumiu ficam fora', () => {
  const fora = [doPix('nao', { pix: false }), doPix('nova', { pix: false, respondidoEm: null }), doPix('sumiu', { ausenteDesde: SUMIU_DESDE })]
  assert.deepEqual(janelas(fora.map(f => ({ id: f.contaMcpai })), fora), [])
})

test('janelas do PIX: poupança, cartão e titular de outra Rede ficam fora, mesmo com "Sim" guardado', () => {
  const fora = [doPix('poupanca', { tipo: 'poupanca' }), doPix('cartao', { tipo: 'cartao' }), doPix('outra', { titularDeOutraRede: true })]
  assert.deepEqual(janelas(fora.map(f => ({ id: f.contaMcpai })), fora), [])
})

test('janelas do PIX: poupança na leitura ao vivo fica fora, mesmo guardada como corrente', () => {
  assert.deepEqual(janelas([{ id: 'x', subtype: 'SAVINGS_ACCOUNT' }], [doPix('x')]), [])
  assert.deepEqual(janelas([{ id: 'x', subtype: 'CHECKING_ACCOUNT' }], [doPix('x')]), [['x', HISTORICO_DESDE]])
})

test('janelas do PIX: conta ao vivo sem linha guardada fica fora, e linha guardada que não veio ao vivo não é lida', () => {
  assert.deepEqual(janelas([{ id: 'sem-linha' }], [doPix('outra')]), [])
})

test('janelas do PIX: a trava de outro grupo não tira o "Sim" do grupo (a conta que já está nos dois grupos segue como hoje)', () => {
  assert.deepEqual(janelas([{ id: 'x' }], [doPix('x', { travadaPix: true })]), [['x', HISTORICO_DESDE]])
})

test('janelas por conta: a marca e a regra de entrada vêm de quem chama, não do PIX', () => {
  type ComMarcaPropria = ContaDoSync & { lidaEm: Date | null }
  const guardada = (id: string, o: Partial<ComMarcaPropria> = {}): ComMarcaPropria => ({ ...conta({ despesa: true }), contaMcpai: id, lidaEm: null, ...o })
  const lida = new Date('2026-12-18T12:00:00.000Z')
  const guardadas = [guardada('sem-marca'), guardada('com-marca', { lidaEm: lida }), guardada('so-pix', { despesa: false, pix: true, lidaEm: lida })]
  const janelasDaDespesa = janelasPorConta(guardadas.map(g => ({ id: g.contaMcpai })), guardadas, { entra: c => c.despesa, marca: c => c.lidaEm })
  assert.deepEqual([...janelasDaDespesa], [['com-marca', new Date('2026-11-18T12:00:00.000Z')], ['sem-marca', HISTORICO_DESDE]])
})

test('janelas por conta: o piso da conta só avança a janela, nunca a recua', () => {
  type ComPiso = ContaDoSync & { lidaEm: Date | null; piso: Date | null }
  const guardada = (id: string, o: Partial<ComPiso> = {}): ComPiso => ({ ...conta({ despesa: true }), contaMcpai: id, lidaEm: null, piso: null, ...o })
  const lida = new Date('2026-12-18T12:00:00.000Z')
  const guardadas = [
    guardada('piso-depois-da-marca', { lidaEm: lida, piso: new Date('2026-12-10T00:00:00.000Z') }),
    guardada('piso-antes-da-marca', { lidaEm: lida, piso: new Date('2026-10-01T00:00:00.000Z') }),
    guardada('sem-marca', { piso: new Date('2026-06-15T00:00:00.000Z') }),
    guardada('piso-antes-do-historico', { piso: new Date('2024-06-01T00:00:00.000Z') }),
  ]
  const lidas = janelasPorConta(guardadas.map(g => ({ id: g.contaMcpai })), guardadas, { entra: c => c.despesa, marca: c => c.lidaEm, piso: c => c.piso })
  assert.deepEqual(Object.fromEntries(lidas), {
    'piso-depois-da-marca': new Date('2026-12-10T00:00:00.000Z'),
    'piso-antes-da-marca': new Date('2026-11-18T12:00:00.000Z'),
    'sem-marca': new Date('2026-06-15T00:00:00.000Z'),
    'piso-antes-do-historico': HISTORICO_DESDE,
  })
})

// ─── Despesas pelas respostas por conta (PR6a) ───────────────────────────────

const deDespesas = (id: string, o: Partial<ContaDeDespesas> = {}): ContaDeDespesas => ({ ...conta({ despesa: true }), contaMcpai: id, despesaLidaEm: null, ...o })
const janelasDespesas = (guardadas: ContaDeDespesas[], completo = false) => [...janelasDeDespesas(guardadas.map(g => ({ id: g.contaMcpai })), guardadas, completo)]

test('janelas de Despesas: a conta "Sim" sem "Desde" nem marca lê o histórico; a marca dela (e só a de Despesas) vira a janela de 30 dias', () => {
  const lida = new Date('2026-12-18T12:00:00.000Z')
  assert.deepEqual(janelasDespesas([deDespesas('x')]), [['x', HISTORICO_DESDE]])
  // A marca do PIX da mesma conta não conta para Despesas.
  assert.deepEqual(janelasDespesas([{ ...deDespesas('x'), pixLidoEm: lida } as ContaDeDespesas]), [['x', HISTORICO_DESDE]])
  assert.deepEqual(janelasDespesas([deDespesas('x', { despesaLidaEm: lida })]), [['x', new Date('2026-11-18T12:00:00.000Z')]])
})

test('janelas de Despesas: o "Desde" é o piso da janela, na meia-noite UTC do dia dele (3h antes do dia de Brasília)', () => {
  // Sem marca: lê a partir do dia do "Desde", e não do histórico.
  assert.deepEqual(janelasDespesas([deDespesas('x', { despesaDesde: '2026-10-01' })]), [['x', new Date('2026-10-01T00:00:00.000Z')]])
  // Com marca que alcança antes do "Desde": o "Desde" segura. Com marca mais nova que o "Desde": vale a marca.
  const lida = new Date('2026-12-18T12:00:00.000Z')
  assert.deepEqual(janelasDespesas([deDespesas('x', { despesaDesde: '2026-12-10', despesaLidaEm: lida })]), [['x', new Date('2026-12-10T00:00:00.000Z')]])
  assert.deepEqual(janelasDespesas([deDespesas('x', { despesaDesde: '2026-10-01', despesaLidaEm: lida })]), [['x', new Date('2026-11-18T12:00:00.000Z')]])
})

test('janelas de Despesas: o modo completo ignora a marca de cada conta e mantém o "Desde"', () => {
  const lida = new Date('2026-12-18T12:00:00.000Z')
  const guardadas = [deDespesas('com-desde', { despesaDesde: '2026-10-01', despesaLidaEm: lida }), deDespesas('sem-desde', { despesaLidaEm: lida })]
  assert.deepEqual(janelasDespesas(guardadas, true), [['com-desde', new Date('2026-10-01T00:00:00.000Z')], ['sem-desde', HISTORICO_DESDE]])
})

test('janelas de Despesas: só "Sim" em Despesas numa conta respondida e presente entra (o "Sim" do PIX, a nova, a sumida, a poupança e o titular de outra Rede não)', () => {
  const fora = [
    deDespesas('so-pix', { despesa: false, pix: true }), deDespesas('nova', { respondidoEm: null, despesa: false }), deDespesas('sumida', { ausenteDesde: SUMIU_DESDE }),
    deDespesas('poupanca', { tipo: 'poupanca' }), deDespesas('outra', { titularDeOutraRede: true }),
  ]
  assert.deepEqual(janelasDespesas(fora), [])
})

test('dia da saída: data sem hora é o próprio dia; com hora é o dia de Brasília, 21h à meia-noite inclusive', () => {
  assert.equal(diaDaSaida('2026-12-10'), '2026-12-10')
  assert.equal(diaDaSaida('2026-12-10T01:00:00.000Z'), '2026-12-09') // 22h de Brasília do dia anterior
  assert.equal(diaDaSaida('2026-12-10T02:59:59.999Z'), '2026-12-09')
  assert.equal(diaDaSaida('2026-12-10T03:00:00.000Z'), '2026-12-10') // meia-noite de Brasília
  assert.equal(diaDaSaida('2026-12-10T03:10:00.000Z'), '2026-12-10')
  assert.equal(diaDaSaida('2026-12-10T00:10:00-03:00'), '2026-12-10')
  assert.equal(diaDaSaida('2026-12-09T23:50:00-03:00'), '2026-12-09')
})

test('dia da saída: a saída do dia do "Desde" entra nos dois formatos, e a das 22h do dia anterior não', () => {
  const c = conta({ despesa: true, despesaDesde: '2026-12-10' })
  assert.equal(contaEntraEmDespesas(c, diaDaSaida('2026-12-10')), true)
  assert.equal(contaEntraEmDespesas(c, diaDaSaida('2026-12-10T03:10:00.000Z')), true)
  assert.equal(contaEntraEmDespesas(c, diaDaSaida('2026-12-10T01:00:00.000Z')), false)
  assert.equal(contaEntraEmDespesas(c, diaDaSaida('2026-12-09')), false)
})

test('Salvar: a conta lê Despesas de novo quando passa a "Sim", ou quando o "Desde" fica mais cedo ou vazio', () => {
  const lerDeNovo = (antes: [boolean, string | null], depois: [boolean, string | null]) =>
    despesaPedeLerDeNovo({ despesa: antes[0], despesaDesde: antes[1] }, { despesa: depois[0], despesaDesde: depois[1] })
  assert.equal(lerDeNovo([false, null], [true, '2026-12-10']), true, 'Não para Sim')
  assert.equal(lerDeNovo([false, null], [true, null]), true, 'Não para Sim desde o começo')
  assert.equal(lerDeNovo([true, '2026-12-10'], [true, '2026-12-01']), true, '"Desde" mais cedo')
  assert.equal(lerDeNovo([true, '2026-12-10'], [true, null]), true, '"Desde" vazio (desde o começo)')
  assert.equal(lerDeNovo([true, '2026-12-10'], [true, '2026-12-10']), false, 'Sim para Sim, nada mudou (só o custo do PIX)')
  assert.equal(lerDeNovo([true, '2026-12-10'], [true, '2026-12-20']), false, '"Desde" mais tarde: o que já entrou fica')
  assert.equal(lerDeNovo([true, null], [true, '2026-12-20']), false, 'de "desde o começo" para uma data: mais tarde')
  assert.equal(lerDeNovo([true, null], [true, null]), false)
  assert.equal(lerDeNovo([true, '2026-12-10'], [false, null]), false, 'Sim para Não')
  assert.equal(lerDeNovo([false, null], [false, null]), false)
})
