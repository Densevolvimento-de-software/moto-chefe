// Diálogo do orçamento de peças (#423, #424): montar, gravar ao gerar a folha, imprimir. A action de gravar e as da
// venda são a fronteira de fora e contam chamadas; o resto roda de verdade.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { digitar } from '@/test/eventos-dom'
import { capturarImpressao } from '@/test/impressao-em-tela'
import { apertarEscape, botao, clicar, dialogoAberto, esperar, montarDialogo } from '@/test/dialogo-em-tela'
import { linhasDoOrcamento, nomeDoEmitente, type DadosDaFolha } from '@/lib/orcamento-pecas'
import type { PedidoOrcamento } from '@/lib/orcamento-pecas-pedido'

const { dom, desmontar: desmontarDom } = montarDom()
const impressao = capturarImpressao(dom)

const chamadas = mock.fn()
const acao = (nome: string) => async (...args: unknown[]) => { chamadas(nome, ...args); return { ok: false, erro: 'não usado' } }
const mocks = [
  mock.module('../actions', { namedExports: {
    registrarVendaPecaAction: acao('registrarVendaPecaAction'), editarVendaPecaAction: acao('editarVendaPecaAction'),
    carregarVendaPecaParaEdicaoAction: acao('carregarVendaPecaParaEdicaoAction'),
    criarPecaAction: acao('criarPecaAction'), atualizarPecaAction: acao('atualizarPecaAction'),
  } }),
  mock.module('../orcamento-actions', { namedExports: { gravarOrcamentoPecasAction: (pedido: PedidoOrcamento) => gravar(pedido) } }),
]

// O servidor devolve a folha do que gravou: aqui o mock a monta com a mesma função de linhas e o número 7.
type Resposta = { ok: true; dados: { id: string; numero: number; folha: DadosDaFolha } } | { ok: false; erro: string }
const respostaDoServidor = (pedido: PedidoOrcamento, podeDefinirPreco = true): Resposta => ({
  ok: true,
  dados: {
    id: 'o-1', numero: 7,
    folha: {
      numero: 7, razaoSocial: nomeDoEmitente({ razaoSocial: 'Grupo Exemplo Motos Ltda', nome: 'x' }),
      loja: { nome: 'Loja Centro', endereco: 'Rua das Palmeiras, 100' }, hoje: '2026-12-02', cliente: pedido.cliente,
      linhas: linhasDoOrcamento(pedido.itens.map((i, n) => ({ id: String(n), pecaId: i.pecaId, quantidade: String(i.quantidade), valor: i.valorUnitario == null ? '' : String(i.valorUnitario) })), PECAS, { podeDefinirPreco }),
    },
  },
})
let gravar = mock.fn(async (pedido: PedidoOrcamento): Promise<Resposta> => respostaDoServidor(pedido))
const pedidos = () => gravar.mock.calls.map(c => c.arguments[0])

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  gravar = mock.fn(async (pedido: PedidoOrcamento): Promise<Resposta> => respostaDoServidor(pedido))
  chamadas.mock.resetCalls()
  for (const desmontar of montados.splice(0)) await desmontar()
})
after(() => { for (const m of mocks) m.restore(); desmontarDom() })

const PECAS = [
  { id: 'p-1', nome: 'Retrovisor', valor: '50.00', quantidadeEstoque: 5 },
  { id: 'p-2', nome: 'Pedal', valor: '20.00', quantidadeEstoque: 1 },
]
const EMITENTE = { razaoSocial: 'Grupo Exemplo Motos Ltda', loja: { nome: 'Loja Centro', endereco: 'Rua das Palmeiras, 100' } }

async function montar(podeDefinirPreco: boolean, emitente: typeof EMITENTE | { razaoSocial: string; loja: null } = EMITENTE, lojaId: string | null = 'loja-1') {
  const { OrcamentoPecasDialog } = await import('./orcamento-pecas-dialog')
  const t = await montarDialogo(OrcamentoPecasDialog as never, { pecas: PECAS, podeDefinirPreco, emitente, lojaId } as never)
  montados.push(t.desmontar)
  await t.act(async () => { clicar(botao('Orçamento')); await esperar(50) })
  return t
}

// O formato de moeda usa espaço não separável: compara com espaço comum.
const tela = () => (document.body.textContent ?? '').replace(/\s/g, ' ')
const campoBusca = () => document.querySelector('input[placeholder="Digite o nome da peça…"]') as HTMLInputElement
const campoDe = (rotulo: string) => [...document.querySelectorAll('label')]
  .find(l => (l.textContent ?? '').trim() === rotulo)?.parentElement?.querySelector('input') as HTMLInputElement
const previa = () => document.querySelector('iframe[title="Folha do orçamento"]') as HTMLIFrameElement | null
type Teste = Awaited<ReturnType<typeof montar>>

async function escolherPeca(t: Teste, busca: string, nome: string) {
  await digitar(campoBusca(), busca)
  await t.act(async () => { clicar([...document.querySelectorAll('button')].find(b => (b.textContent ?? '').includes(nome))); await esperar(20) })
}
const gerarFolha = (t: Teste) => t.act(async () => { clicar(botao('Gerar folha')); await esperar(20) })

test('escolher a peça e a quantidade mostra subtotal e total ao vivo', async () => {
  const t = await montar(false)
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  await t.act(async () => { clicar(document.querySelector('button[aria-label="Aumentar quantidade"]')); await esperar(10) })
  assert.match(tela(), /Subtotal R\$ 100,00/)
  assert.match(tela(), /Total\s*R\$ 100,00/)
})

test('gestor: o valor já vem com o preço do catálogo; mudar mostra o ajuste; apagar volta ao catálogo', async () => {
  const t = await montar(true)
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  assert.equal(campoDe('Valor unit.').value, '50,00')
  assert.doesNotMatch(tela(), /Preço ajustado/)
  await digitar(campoDe('Valor unit.'), '4000')
  assert.match(tela(), /Preço ajustado \(catálogo: R\$ 50,00\)/)
  assert.match(tela(), /Subtotal R\$ 40,00/)
  await digitar(campoDe('Valor unit.'), '')
  assert.doesNotMatch(tela(), /Preço ajustado/)
  assert.match(tela(), /Subtotal R\$ 50,00/)
})

test('gestor: com o campo apagado, o placeholder mostra o preço do catálogo que vale', async () => {
  const t = await montar(true)
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  await digitar(campoDe('Valor unit.'), '')
  assert.equal(campoDe('Valor unit.').value, '')
  assert.equal(campoDe('Valor unit.').placeholder, '50,00')
})

test('gestor: o campo de valor só guarda centavos, nunca a 3ª casa decimal', async () => {
  const t = await montar(true)
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  await digitar(campoDe('Valor unit.'), '10,005')
  assert.equal(campoDe('Valor unit.').value, '100,05')
  assert.match(tela(), /Subtotal R\$ 100,05/)
})

test('gestor: trocar a peça não leva o preço ajustado da anterior', async () => {
  const t = await montar(true)
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  await digitar(campoDe('Valor unit.'), '4000')
  await t.act(async () => { clicar(document.querySelector('button[title="Trocar peça"]')); await esperar(20) })
  await escolherPeca(t, 'Pedal', 'Pedal')
  assert.equal(campoDe('Valor unit.').value, '20,00')
  assert.doesNotMatch(tela(), /Preço ajustado/)
})

test('vendedor: valor travado no catálogo, sem campo; a folha sai com o preço do catálogo', async () => {
  const t = await montar(false)
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  assert.ok(!campoDe('Valor unit.'), 'vendedor não tem campo de valor')
  assert.match(document.querySelector('[aria-label="Valor travado no preço do catálogo"]')!.textContent!.replace(/\s/g, ' '), /R\$ 50,00/)
  await gerarFolha(t)
  assert.match(previa()!.srcdoc.replace(/\s/g, ' '), /R\$ 50,00/)
  assert.deepEqual(pedidos()[0].itens, [{ pecaId: 'p-1', quantidade: 1 }], 'vendedor não manda valor')
})

test('quantidade: só dígitos, no máximo 4, e o botão de menos para em 1', async () => {
  const t = await montar(false)
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  assert.equal((document.querySelector('button[aria-label="Diminuir quantidade"]') as HTMLButtonElement).disabled, true)
  await digitar(campoDe('Qtd'), '1e99999')
  assert.equal(campoDe('Qtd').value, '1999')
  assert.equal((document.querySelector('button[aria-label="Aumentar quantidade"]') as HTMLButtonElement).disabled, false)
})

test('sem saldo suficiente avisa e deixa gerar a folha', async () => {
  const t = await montar(false)
  await escolherPeca(t, 'Pedal', 'Pedal')
  await digitar(campoDe('Qtd'), '3')
  assert.match(tela(), /Sem saldo na loja \(disponível: 1\)/)
  assert.equal((botao('Gerar folha') as HTMLButtonElement).disabled, false)
})

test('vazio: gerar folha desabilitado e o texto diz o que fazer; com a peça escolhida habilita', async () => {
  const t = await montar(false)
  assert.equal((botao('Gerar folha') as HTMLButtonElement).disabled, true)
  assert.match(tela(), /Nenhum item ainda\. Escolha uma peça para começar\./)
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  assert.equal((botao('Gerar folha') as HTMLButtonElement).disabled, false)
})

test('seletor sem "Cadastrar nova peça"', async () => {
  await montar(false)
  await digitar(campoBusca(), 'zzz')
  assert.match(tela(), /Nenhuma peça com esse nome\./)
  assert.doesNotMatch(tela(), /Cadastrar/)
})

test('o nome da loja aparece no diálogo; sem loja o diálogo abre igual', async () => {
  await montar(false)
  assert.match(tela(), /Loja: Loja Centro/)
  await montados.pop()!()
  await montar(false, { razaoSocial: 'Grupo Exemplo Motos Ltda', loja: null })
  assert.match(tela(), /Novo orçamento de peças/)
  assert.doesNotMatch(tela(), /Loja:/)
})

test('gerar grava e a folha sai com o número do servidor, emitente, loja, endereço, cliente e total', async () => {
  const t = await montar(false)
  await digitar(document.querySelector('input[placeholder="Nome do cliente"]') as HTMLInputElement, 'Maria')
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  await gerarFolha(t)
  assert.equal(gravar.mock.callCount(), 1)
  assert.deepEqual(pedidos()[0], { lojaId: 'loja-1', cliente: 'Maria', itens: [{ pecaId: 'p-1', quantidade: 1 }] })
  const folha = previa()!.srcdoc.replace(/\s/g, ' ')
  for (const trecho of ['Grupo Exemplo Motos Ltda', 'Loja Centro', 'Rua das Palmeiras, 100', 'Maria', 'Retrovisor', 'R$ 50,00', 'Nº 7']) assert.ok(folha.includes(trecho), trecho)
  assert.match(folha, /:root \{ --foreground:/)
  assert.match(tela(), /Orçamento nº 7 gravado/)
})

test('a folha gravada não tem "Voltar e editar": só imprimir e fechar; fechar limpa o diálogo', async () => {
  const t = await montar(false)
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  await gerarFolha(t)
  assert.equal(botao('Voltar e editar'), undefined)
  assert.ok(botao('Imprimir / Salvar PDF') && botao('Fechar'))
  await t.act(async () => { clicar(botao('Fechar')); await esperar(400) })
  await t.act(async () => { clicar(botao('Orçamento')); await esperar(50) })
  assert.match(tela(), /Nenhum item ainda/)
})

test('gestor: o valor ajustado vai ao servidor; campo apagado não manda valor', async () => {
  const t = await montar(true)
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  await digitar(campoDe('Valor unit.'), '4000')
  await gerarFolha(t)
  assert.deepEqual(pedidos()[0].itens, [{ pecaId: 'p-1', quantidade: 1, valorUnitario: 40 }])
  await t.act(async () => { clicar(botao('Fechar')); await esperar(400) })
  await t.act(async () => { clicar(botao('Orçamento')); await esperar(50) })
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  await digitar(campoDe('Valor unit.'), '')
  await gerarFolha(t)
  assert.deepEqual(pedidos()[1].itens, [{ pecaId: 'p-1', quantidade: 1 }])
})

test('gestor: digitar ou colar 3 casas não cria 3ª casa; o que vai ao servidor é o valor do campo, em centavos', async () => {
  const t = await montar(true)
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  await digitar(campoDe('Valor unit.'), '1,005')
  assert.equal(campoDe('Valor unit.').value, '10,05')
  await gerarFolha(t)
  assert.deepEqual(pedidos()[0].itens, [{ pecaId: 'p-1', quantidade: 1, valorUnitario: 10.05 }])
})

test('enquanto grava: botões desabilitados, "Gravando…", Escape não fecha e o duplo clique grava uma vez', async () => {
  let liberar!: () => void
  gravar = mock.fn(async (pedido: PedidoOrcamento) => { await new Promise<void>(ok => { liberar = ok }); return respostaDoServidor(pedido) })
  const t = await montar(false)
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  await t.act(async () => { const gerar = botao('Gerar folha'); clicar(gerar); clicar(gerar); await esperar(20) })
  assert.equal((botao('Gravando…') as HTMLButtonElement).disabled, true)
  assert.equal((botao('Cancelar') as HTMLButtonElement).disabled, true)
  await t.act(async () => { apertarEscape(); await esperar(50) })
  assert.equal(dialogoAberto(), true, 'Escape não fecha enquanto grava')
  assert.equal(gravar.mock.callCount(), 1)
  await t.act(async () => { liberar(); await esperar(20) })
  assert.match(tela(), /Orçamento nº 7 gravado/)
})

test('recusa do servidor aparece na tela, com os itens e o cliente mantidos e o botão de volta', async () => {
  gravar = mock.fn(async () => ({ ok: false as const, erro: 'Peça não encontrada' }))
  const t = await montar(false)
  await digitar(document.querySelector('input[placeholder="Nome do cliente"]') as HTMLInputElement, 'Maria')
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  await gerarFolha(t)
  assert.equal(document.querySelector('[role="alert"]')!.textContent, 'Peça não encontrada')
  assert.equal(previa(), null)
  assert.equal((document.querySelector('input[placeholder="Nome do cliente"]') as HTMLInputElement).value, 'Maria')
  assert.match(tela(), /Retrovisor/)
  assert.equal((botao('Gerar folha') as HTMLButtonElement).disabled, false)
})

test('falha de rede (a action lança): mensagem genérica na tela, itens mantidos', async () => {
  gravar = mock.fn(async () => { throw new Error('segredo do servidor') })
  const t = await montar(false)
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  await gerarFolha(t)
  assert.match(document.querySelector('[role="alert"]')!.textContent!, /Não foi possível gravar o orçamento/)
  assert.doesNotMatch(tela(), /segredo do servidor/)
  assert.match(tela(), /Retrovisor/)
})

test('sem loja resolvida: avisa "Escolha a loja", não deixa gerar e não chama o servidor', async () => {
  const t = await montar(false, EMITENTE, null)
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  assert.match(tela(), /Escolha a loja para gravar o orçamento/)
  assert.equal((botao('Gerar folha') as HTMLButtonElement).disabled, true)
  await gerarFolha(t)
  assert.equal(gravar.mock.callCount(), 0)
})

test('a prévia é um iframe sem scripts: sandbox sem allow-scripts', async () => {
  const t = await montar(false)
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  await gerarFolha(t)
  const tokens = (previa()!.getAttribute('sandbox') ?? '').split(/\s+/)
  assert.ok(previa()!.hasAttribute('sandbox'), 'sem sandbox o HTML da folha rodaria script')
  assert.ok(!tokens.includes('allow-scripts'))
})

test('imprimir abre 1 janela com a mesma folha da prévia, mais o pedido de impressão', async () => {
  const t = await montar(false)
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  await gerarFolha(t)
  const previaHtml = previa()!.srcdoc.replace(/\s/g, ' ')
  await t.act(async () => { clicar(botao('Imprimir / Salvar PDF')); await esperar(20) })
  assert.equal(impressao.janelas.length, 1)
  const papel = await impressao.papel()
  assert.match(papel, /window\.print\(\)/)
  assert.equal(papel.replace(/<script>.*?<\/script>/, ''), previaHtml)
})

// Layout de verdade só o navegador mostra (Etapa 6); aqui fica a estrutura que o protótipo exige no celular:
// botões lado a lado (linha, não coluna invertida) e o total na própria barra, antes dos botões.
test('rodapé: botões em linha e o total na barra, antes dos botões', async () => {
  const t = await montar(false)
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  const rodape = document.querySelector('[data-slot="dialog-footer"]')!
  assert.ok(rodape.classList.contains('flex-row'), 'botões lado a lado no celular')
  assert.ok(!rodape.classList.contains('flex-col-reverse'), 'sem coluna invertida (jogava o total para baixo dos botões)')
  const filhos = [...rodape.children]
  assert.match(filhos[0].textContent!.replace(/\s/g, ' '), /Total\s*R\$ 50,00/)
  assert.deepEqual(filhos.slice(1).map(f => f.textContent!.trim()), ['Cancelar', 'Gerar folha'])
})

test('fechar e abrir de novo começa limpo', async () => {
  const t = await montar(false)
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  await t.act(async () => { clicar(botao('Cancelar')); await esperar(400) })
  await t.act(async () => { clicar(botao('Orçamento')); await esperar(50) })
  assert.match(tela(), /Nenhum item ainda/)
})

test('gerar e imprimir só chamam a action de gravar o orçamento: nenhuma da venda nem criar peça', async () => {
  const t = await montar(true)
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  await gerarFolha(t)
  await t.act(async () => { clicar(botao('Imprimir / Salvar PDF')); await esperar(20) })
  assert.equal(gravar.mock.callCount(), 1)
  assert.equal(chamadas.mock.callCount(), 0)
})
