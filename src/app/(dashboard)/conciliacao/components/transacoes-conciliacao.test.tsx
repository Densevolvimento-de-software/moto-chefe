// Transações da /conciliacao (#51, PR6b, V2): a tabela do desktop e a lista do celular com a folha de baixo. Linha
// estornada sai com o valor riscado, o selo e "Não se vincula", sem Vincular nem Desvincular; o servidor também recusa
// (`cartaoNaoEstornado`, src/lib/cartao-status.db.test.ts). As actions são a fronteira de fora.
import { test, after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { DEPOIS_DA_ANIMACAO_MS, apertarEscape, botao, clicar, dialogoAberto, esperar, montarDialogo } from '@/test/dialogo-em-tela'
import type { LinhaNaTela } from '@/lib/conciliacao-linha-tela'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const desvincular = mock.fn(async (_id: string) => ({ ok: true as const, dados: undefined }))
const vincular = mock.fn(async (_id: string, _alvo: { tipo: string; id: string }) => ({ ok: true as const, dados: undefined }))
const SUGERIDA = {
  id: 'v9', tipo: 'moto', numero: 32001, clienteNome: 'Ana Reis', valor: '3550.00', dataVenda: '2026-11-06T12:00:00.000Z',
  formaPagamento: 'PIX', pagamentos: [{ tipo: 'pix', valor: 3550 }, { tipo: 'cartao_credito', valor: 100, parcelas: 1 }],
}
const sugeridas = mock.fn(async () => [SUGERIDA] as unknown[])
type Resultado = { ok: true; dados: unknown } | { ok: false; erro: string }
const forcadaDaLinha = mock.fn(async (_id: string): Promise<Resultado> => ({ ok: true, dados: null }))
const desfazerEDesvincular = mock.fn(async (_id: string, _visto?: unknown): Promise<Resultado> => ({ ok: true, dados: undefined }))
const erros: string[] = []
const sucessos: string[] = []
const mocks = [
  mock.module('../actions', {
    namedExports: {
      buscarVendasParaVincular: () => sugeridas(), buscarVendaManual: async () => [],
      vincularVendaAction: vincular, desvincularVendaAction: desvincular,
      forcadaDaLinhaAction: (c: string) => forcadaDaLinha(c), desfazerForcadaEDesvincularLinhaAction: (c: string, v?: unknown) => desfazerEDesvincular(c, v),
    },
  }),
  mock.module('sonner', { namedExports: { toast: { error: (m: string) => { erros.push(m) }, success: (m: string) => { sucessos.push(m) } } } }),
]
after(() => { for (const m of mocks) m.restore() })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const f of [desvincular, forcadaDaLinha, desfazerEDesvincular]) { f.mock.resetCalls(); f.mock.restore() }
  vincular.mock.resetCalls()
  erros.length = 0
  sucessos.length = 0
  sugeridas.mock.restore()
  for (const d of montados.splice(0)) await d()
})

const BASE: LinhaNaTela = {
  id: 'c1', data: '2026-11-06', operadora: 'Mercado Pago', tipo: 'pix', rotulo: 'PIX', credito: false, bandeira: '', portador: '',
  valor: 3550, liquido: 3514.5, nsu: null, estornada: false, alvo: null, cnpj: null,
}
const LINHAS: LinhaNaTela[] = [
  BASE,
  { ...BASE, id: 'c2', tipo: 'credito', rotulo: 'Cré 3x', credito: true, bandeira: 'visa', portador: 'MARIA S', valor: 8900, liquido: 8512.4,
    nsu: '123400009932', alvo: { id: 'v1', numero: 31902, clienteNome: 'Maria Souza', valor: '8900.00', tipo: 'moto' } },
  { ...BASE, id: 'c3', data: '2026-11-05', tipo: 'debito', rotulo: 'Déb', valor: 450, liquido: 446.4, estornada: true,
    alvo: { id: 'v2', numero: 31903, clienteNome: 'João Prado', valor: '450.00', tipo: 'moto' } },
]

async function montar(linhas: LinhaNaTela[] = LINHAS, podeVincular = true) {
  const { TransacoesConciliacao } = await import('./transacoes-conciliacao')
  const t = await montarDialogo(TransacoesConciliacao, { linhas, podeVincular })
  montados.push(t.desmontar)
  return t
}

const texto = (el: Node | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim()
const linhaDaTabela = (valor: string) => [...document.querySelectorAll('table tbody tr')].find(r => texto(r).includes(valor))
const itemDaLista = (valor: string) => [...document.querySelectorAll('ul[aria-label="Transações"] > li')].find(r => texto(r).includes(valor))
const botoes = (el: Element | undefined) => [...(el?.querySelectorAll('button') ?? [])].map(b => b.getAttribute('aria-label') ?? b.getAttribute('title') ?? texto(b))
const folha = () => document.querySelector('[data-slot="sheet-content"]')
const selos = (el: Element | null | undefined) => [...(el?.querySelectorAll('[data-slot="badge"]') ?? [])].map(texto)
const abrirFolha = (t: { act: (f: () => Promise<void>) => Promise<void> }, valor: string) =>
  t.act(async () => { clicar(itemDaLista(valor)!.querySelector('button')); await esperar(50) })

// Grupo de 2 CNPJs: o servidor manda o CNPJ de cada linha; com 1 CNPJ ele manda null (nenhuma tela mostra CNPJ, #633).
const CENTRO = { cnpj: '00.000.001/0001-00', lojas: 'Loja Centro' }
const BAIRRO = { cnpj: '00.000.002/0001-00', lojas: 'Loja Bairro' }
const COM_CNPJ: LinhaNaTela[] = LINHAS.map((l, i) => ({ ...l, cnpj: i === 1 ? BAIRRO : CENTRO }))

test('tabela de grupo de 2 CNPJs: a célula da operadora traz o CNPJ na 2ª linha e as lojas dele no title', async () => {
  await montar(COM_CNPJ)
  const operadora = (valor: string) => linhaDaTabela(valor)!.querySelectorAll('td')[1]
  assert.deepEqual([...operadora('R$ 3.550,00').childNodes].map(texto), ['Mercado Pago', '00.000.001/0001-00'])
  assert.deepEqual([operadora('R$ 3.550,00').getAttribute('title'), operadora('R$ 8.900,00').getAttribute('title')], ['Loja Centro', 'Loja Bairro'])
})

test('lista do celular de grupo de 2 CNPJs: a 2ª linha do item traz o CNPJ depois da operadora', async () => {
  await montar(COM_CNPJ)
  const segundaLinha = itemDaLista('R$ 8.900,00')!.querySelector('button')!.children[1]
  assert.deepEqual([...segundaLinha.children].map(texto), ['06/11', 'Mercado Pago', '00.000.002/0001-00'])
})

test('folha de grupo de 2 CNPJs: a linha CNPJ traz o número e as lojas embaixo', async () => {
  const t = await montar(COM_CNPJ)
  await abrirFolha(t, 'R$ 8.900,00')
  const valorDaFolha = (rotulo: string) => texto([...folha()!.querySelectorAll('span')].find(s => texto(s) === rotulo)?.nextElementSibling)
  assert.equal(valorDaFolha('CNPJ'), '00.000.002/0001-00Loja Bairro')
})

test('Vincular de grupo de 2 CNPJs: o diálogo traz o CNPJ da linha que o abriu, uma de cada CNPJ', async () => {
  const doBairro: LinhaNaTela = { ...BASE, id: 'c4', valor: 120, liquido: 118, cnpj: BAIRRO }
  for (const [linha, cnpj] of [[COM_CNPJ[0], CENTRO.cnpj], [doBairro, BAIRRO.cnpj]] as const) {
    const t = await montar([linha])
    const abrir = [...document.querySelector('table tbody tr')!.querySelectorAll('button')].find(b => texto(b) === 'Vincular')
    await t.act(async () => { clicar(abrir); await esperar(50) })
    const cabecalho = texto(document.querySelector('[data-slot="dialog-header"]'))
    assert.ok(cabecalho.includes(`Vendas das lojas do CNPJ ${cnpj}`), cabecalho)
    await t.desmontar()
  }
})

test('grupo de 1 CNPJ: a tabela, a lista e a folha não citam CNPJ', async () => {
  const t = await montar()
  await abrirFolha(t, 'R$ 8.900,00')
  assert.equal(texto(document.body).includes('CNPJ'), false)
})

test('tabela: pendente com Vincular; ligada com a venda e Desvincular; estornada riscada, com selo, a venda do estorno e sem botões', async () => {
  await montar()
  assert.deepEqual(botoes(linhaDaTabela('R$ 3.550,00')), ['Vincular'])
  assert.deepEqual(selos(linhaDaTabela('R$ 3.550,00')), ['PIX'])

  const ligada = linhaDaTabela('R$ 8.900,00')
  assert.ok(texto(ligada).includes('#31902, Maria'), texto(ligada))
  assert.deepEqual(botoes(ligada), ['Desvincular'])

  const estornada = linhaDaTabela('R$ 450,00')
  assert.deepEqual(botoes(estornada), [])
  assert.deepEqual([...estornada!.querySelectorAll('s')].map(texto), ['R$ 450,00', 'R$ 446,40'])
  assert.ok(texto(estornada).includes('Estornado'), texto(estornada))
  assert.ok(texto(estornada).includes('Não se vincula'), texto(estornada))
  assert.deepEqual(selos(estornada), ['Déb', 'Estornado'])
  // Decisão do Luis (19/11): a tabela mostra de qual venda foi o estorno, como a folha do celular.
  assert.ok(texto(estornada).includes('#31903, João'), texto(estornada))
})

test('celular: pendente com Vincular; ligada com o número; estornada riscada, com selo e "Não se vincula"', async () => {
  await montar()
  assert.deepEqual(botoes(itemDaLista('R$ 3.550,00')).slice(1), ['Vincular'])
  assert.deepEqual(selos(itemDaLista('R$ 3.550,00')), ['PIX'])

  const ligada = itemDaLista('R$ 8.900,00')
  assert.deepEqual(botoes(ligada).slice(1), ['Abrir detalhes'])
  assert.ok(texto(ligada).includes('#31902'), texto(ligada))

  const estornada = itemDaLista('R$ 450,00')
  assert.deepEqual(botoes(estornada).slice(1), ['Abrir detalhes'])
  assert.deepEqual([...estornada!.querySelectorAll('s')].map(texto), ['R$ 450,00'])
  assert.deepEqual(selos(estornada), ['Estornado'])
  assert.ok(texto(estornada).includes('Estornado') && texto(estornada).includes('Não se vincula'), texto(estornada))
})

test('folha da ligada: detalhes e Desvincular chama a action da linha', async () => {
  const t = await montar()
  await abrirFolha(t, 'R$ 8.900,00')
  assert.equal(texto(folha()?.querySelector('[data-slot="sheet-title"]')), 'R$ 8.900,00')
  for (const esperado of ['06/11/2026', 'Mercado Pago, visa', 'R$ 8.512,40', '123400009932', 'MARIA S', '#31902, Maria Souza']) {
    assert.ok(texto(folha()).includes(esperado), `${esperado} em: ${texto(folha())}`)
  }
  await t.clique('Desvincular da venda')
  assert.deepEqual(desvincular.mock.calls.map(c => c.arguments), [['c2']])
})

test('folha da estornada: selos, a venda e "Não se vincula", sem Desvincular nem Vincular', async () => {
  const t = await montar()
  await t.act(async () => { clicar(itemDaLista('R$ 450,00')!.querySelector('button')); await esperar(50) })
  assert.ok(texto(folha()).includes('#31903, João Prado'), texto(folha()))
  assert.ok(texto(folha()).includes('Não se vincula: o dinheiro voltou ao cliente.'), texto(folha()))
  assert.deepEqual(selos(folha()), ['Déb', 'Estornado'])
  assert.deepEqual(botoes(folha() ?? undefined).filter(b => /vincular/i.test(b)), [])
})

test('linha que sai do filtro depois da action fecha a folha; a que fica mostra o estado novo', async () => {
  const t = await montar()
  await t.act(async () => { clicar(itemDaLista('R$ 8.900,00')!.querySelector('button')); await esperar(50) })
  // "Todas": a linha continua, agora sem venda.
  await t.redesenhar({ linhas: LINHAS.map(l => (l.id === 'c2' ? { ...l, alvo: null } : l)), podeVincular: true })
  assert.ok(botoes(folha() ?? undefined).includes('Vincular'), texto(folha()))
  // "Conciliadas": a linha sai da lista.
  await t.act(async () => { await t.redesenhar({ linhas: LINHAS.filter(l => l.id !== 'c2'), podeVincular: true }); await esperar(DEPOIS_DA_ANIMACAO_MS) })
  assert.equal(folha(), null)
})

test('Vincular de dentro da folha: o diálogo abre com a folha ainda aberta e escolher a venda chama a action com o id da linha', async () => {
  const t = await montar()
  await abrirFolha(t, 'R$ 3.550,00')
  const vincularNaFolha = [...folha()!.querySelectorAll('button')].find(b => texto(b) === 'Vincular')
  await t.act(async () => { clicar(vincularNaFolha); await esperar(50) })
  assert.equal(texto(document.querySelector('[data-slot="dialog-title"]')), 'Vincular a uma venda')
  assert.ok(folha(), 'a folha continua aberta embaixo')
  const sugerida = [...document.querySelectorAll('[data-slot="dialog-content"] button')].find(b => texto(b).includes('Venda #32001'))
  await t.act(async () => { clicar(sugerida); await esperar(50) })
  assert.deepEqual(vincular.mock.calls.map(c => c.arguments), [['c1', { tipo: 'moto', id: 'v9' }]])
})

// O servidor só vincula para quem gere a conciliação (`podeGerirConciliacao`); quem abre a tela por outro caminho
// vê as linhas e as vendas ligadas, sem os botões.
test('sem permissão de gerir: nenhum Vincular nem Desvincular na tabela, na lista e na folha; a venda ligada aparece', async () => {
  const t = await montar(LINHAS, false)
  const naTabela = [...document.querySelectorAll('table tbody tr')].flatMap(r => botoes(r))
  assert.deepEqual(naTabela, [])
  assert.ok(texto(linhaDaTabela('R$ 8.900,00')).includes('#31902, Maria'), texto(linhaDaTabela('R$ 8.900,00')))
  const naLista = [...document.querySelectorAll('ul[aria-label="Transações"] > li')].map(r => botoes(r).slice(1))
  assert.deepEqual(naLista, [['Abrir detalhes'], ['Abrir detalhes'], ['Abrir detalhes']])
  for (const valor of ['R$ 3.550,00', 'R$ 8.900,00']) {
    await abrirFolha(t, valor)
    assert.deepEqual(botoes(folha() ?? undefined).filter(b => /vincular/i.test(b)), [], valor)
  }
})

// O caso mais comum: o estorno chega antes de alguém ligar a linha a uma venda.
test('estornada sem venda ligada: sem Vincular na tabela, na lista e na folha', async () => {
  const sozinha: LinhaNaTela = { ...BASE, id: 'c5', tipo: 'credito', rotulo: 'Cré', credito: true, valor: 199, liquido: 190, estornada: true }
  const t = await montar([sozinha])
  assert.deepEqual(botoes(linhaDaTabela('R$ 199,00')), [])
  assert.ok(texto(linhaDaTabela('R$ 199,00')).includes('Não se vincula'), texto(linhaDaTabela('R$ 199,00')))
  assert.deepEqual(botoes(itemDaLista('R$ 199,00')).slice(1), ['Abrir detalhes'])
  await abrirFolha(t, 'R$ 199,00')
  assert.ok(texto(folha()).includes('Não se vincula: o dinheiro voltou ao cliente.'), texto(folha()))
  assert.deepEqual(botoes(folha() ?? undefined).filter(b => /vincular/i.test(b)), [])
})

// #51 (PR6c): a linha pix da maquininha cobre o pagamento PIX da venda.
test('Vincular da linha pix: selo "PIX na maquininha" e a venda sugerida mostra o pagamento PIX dela', async () => {
  const t = await montar()
  const vincularDaTabela = [...linhaDaTabela('R$ 3.550,00')!.querySelectorAll('button')].find(b => texto(b) === 'Vincular')
  await t.act(async () => { clicar(vincularDaTabela); await esperar(50) })
  const dialogo = document.querySelector('[data-slot="dialog-content"]')
  assert.ok(texto(dialogo).includes('PIX na maquininha'), texto(dialogo))
  const sugerida = [...(dialogo?.querySelectorAll('button') ?? [])].find(b => texto(b).includes('Venda #32001'))
  assert.ok(texto(sugerida).includes('PIX R$ 3.550,00'), texto(sugerida))
  assert.ok(!texto(sugerida).includes('Crédito'), texto(sugerida))
})

test('Vincular da linha pix sem venda no valor: o vazio fala de PIX', async () => {
  sugeridas.mock.mockImplementation(async () => [])
  const t = await montar()
  const vincularDaTabela = [...linhaDaTabela('R$ 3.550,00')!.querySelectorAll('button')].find(b => texto(b) === 'Vincular')
  await t.act(async () => { clicar(vincularDaTabela); await esperar(50) })
  assert.ok(texto(document.querySelector('[data-slot="dialog-content"]')).includes('Nenhuma venda com PIX no valor exato encontrada.'))
})

// ─── #166, variante 2: a linha completa uma forçada parcial; Desvincular abre direto a confirmação ───────────────
const COMPLETA = 'Este PIX completa um pagamento marcado como recebido. Desfaça a forçada antes de desvincular.'
const RESUMO = { linhas: [{ valor: 1000, marcado: 600 }], cobre: 400 }
const TITULO = 'Esta linha completa um pagamento marcado como recebido'
const CAIXA = 'O pagamento PIX de R$ 1.000,00 da venda #31902 foi marcado como recebido com R$ 600,00. Este PIX cobre os R$ 400,00 que faltam.'
const DIALOGO = 'O pagamento PIX de R$ 1.000,00 da venda #31902 deixa de estar marcado como recebido, e esta linha fica livre para vincular de novo.'
const tela = () => (document.body.textContent ?? '').replace(/\s+/g, ' ')
const recusaComResumo = () => {
  desvincular.mock.mockImplementation(async () => ({ ok: false, erro: COMPLETA }) as never)
  forcadaDaLinha.mock.mockImplementation(async () => ({ ok: true, dados: RESUMO }))
}
const desvincularNaTabela = (t: { act: (f: () => Promise<void>) => Promise<void> }) =>
  t.act(async () => { clicar(linhaDaTabela('R$ 8.900,00')!.querySelector('button[title="Desvincular"]')); await esperar(80) })

test('tabela: a recusa abre direto o diálogo com os valores; confirmar desfaz e desvincula a linha', async () => {
  const t = await montar()
  recusaComResumo()
  await desvincularNaTabela(t)
  assert.equal(dialogoAberto(), true)
  for (const esperado of [TITULO, CAIXA, DIALOGO]) assert.ok(tela().includes(esperado), `${esperado} em: ${tela()}`)
  assert.deepEqual(forcadaDaLinha.mock.calls.map(c => c.arguments), [['c2']])
  assert.deepEqual(erros, [])
  assert.equal(desfazerEDesvincular.mock.callCount(), 0, 'só depois de confirmar')
  await t.clique('Desfazer e desvincular', 80)
  assert.deepEqual(desfazerEDesvincular.mock.calls.map(c => c.arguments), [['c2', RESUMO]], 'manda o resumo que mostrou, só para conferir')
  assert.deepEqual(sucessos, ['Forçada desfeita e linha desvinculada'])
  await t.act(async () => { await esperar(DEPOIS_DA_ANIMACAO_MS) })
  assert.equal(dialogoAberto(), false)
})

test('tabela: enquanto desfaz e desvincula, os botões travam e o Escape não fecha; a recusa vira toast', async () => {
  const t = await montar()
  recusaComResumo()
  let responder: (r: Resultado) => void = () => {}
  desfazerEDesvincular.mock.mockImplementation(() => new Promise<Resultado>(r => { responder = r }))
  await desvincularNaTabela(t)
  await t.clique('Desfazer e desvincular')
  assert.deepEqual([botao('Cancelar')?.disabled, botao('Desfazendo…')?.disabled], [true, true])
  await t.act(async () => { apertarEscape(); await esperar(50) })
  assert.equal(dialogoAberto(), true)
  await t.act(async () => { responder({ ok: false, erro: 'Conciliação não encontrada' }); await esperar(50) })
  assert.deepEqual(erros, ['Conciliação não encontrada'])
})

test('recusa sem resumo (a forçada já mudou): a frase da recusa vai para o toast e nenhum diálogo abre', async () => {
  const t = await montar()
  desvincular.mock.mockImplementation(async () => ({ ok: false, erro: COMPLETA }) as never)
  await desvincularNaTabela(t)
  assert.deepEqual(erros, [COMPLETA])
  assert.equal(dialogoAberto(), false)
})

test('folha: a recusa troca a folha pela confirmação; Cancelar volta aos detalhes; confirmar desfaz', async () => {
  const t = await montar()
  recusaComResumo()
  await abrirFolha(t, 'R$ 8.900,00')
  await t.clique('Desvincular da venda', 80)
  assert.equal(texto(folha()?.querySelector('[data-slot="sheet-title"]')), TITULO)
  for (const esperado of [CAIXA, DIALOGO]) assert.ok(texto(folha()).includes(esperado), texto(folha()))
  assert.ok(!texto(folha()).includes('123400009932'), 'os detalhes saem da folha')
  assert.equal(dialogoAberto(), false)
  await t.clique('Cancelar')
  assert.equal(texto(folha()?.querySelector('[data-slot="sheet-title"]')), 'R$ 8.900,00')
  await t.clique('Desvincular da venda', 80)
  await t.clique('Desfazer e desvincular', 80)
  assert.deepEqual(desfazerEDesvincular.mock.calls.map(c => c.arguments), [['c2', RESUMO]], 'manda o resumo que mostrou, só para conferir')
  assert.deepEqual(sucessos, ['Forçada desfeita e linha desvinculada'])
})

test('folha: enquanto desfaz e desvincula, os botões travam e o Escape não fecha a folha', async () => {
  const t = await montar()
  recusaComResumo()
  let responder: (r: Resultado) => void = () => {}
  desfazerEDesvincular.mock.mockImplementation(() => new Promise<Resultado>(r => { responder = r }))
  await abrirFolha(t, 'R$ 8.900,00')
  await t.clique('Desvincular da venda', 80)
  await t.clique('Desfazer e desvincular')
  assert.deepEqual([botao('Cancelar')?.disabled, botao('Desfazendo…')?.disabled], [true, true])
  await t.act(async () => { folha()!.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await esperar(DEPOIS_DA_ANIMACAO_MS) })
  assert.ok(folha(), 'a folha segue aberta')
  await t.act(async () => { responder({ ok: true, dados: undefined }); await esperar(50) })
  assert.deepEqual(sucessos, ['Forçada desfeita e linha desvinculada'])
})

test('erro inesperado ao desfazer (a action caiu): toast "Erro ao desvincular" e a confirmação fica para tentar de novo', async () => {
  const t = await montar()
  recusaComResumo()
  desfazerEDesvincular.mock.mockImplementation(async () => { throw new Error('rede') })
  await desvincularNaTabela(t)
  await t.clique('Desfazer e desvincular', 80)
  assert.deepEqual(erros, ['Erro ao desvincular'])
  assert.equal(dialogoAberto(), true)
  assert.equal(botao('Desfazer e desvincular')?.disabled, false)
})
