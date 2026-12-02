// Diálogo do orçamento de peças (#423): montar, gerar a folha, imprimir. Nada vai ao servidor: as actions são a
// fronteira de fora e todas contam chamadas; o resto roda de verdade.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { digitar } from '@/test/eventos-dom'
import { capturarImpressao } from '@/test/impressao-em-tela'
import { botao, clicar, esperar, montarDialogo } from '@/test/dialogo-em-tela'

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
]

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const desmontar of montados.splice(0)) await desmontar()
})
after(() => { for (const m of mocks) m.restore(); desmontarDom() })

const PECAS = [
  { id: 'p-1', nome: 'Retrovisor', valor: '50.00', quantidadeEstoque: 5 },
  { id: 'p-2', nome: 'Pedal', valor: '20.00', quantidadeEstoque: 1 },
]
const EMITENTE = { razaoSocial: 'Grupo Exemplo Motos Ltda', loja: { nome: 'Loja Centro', endereco: 'Rua das Palmeiras, 100' } }

async function montar(podeDefinirPreco: boolean, emitente: typeof EMITENTE | { razaoSocial: string; loja: null } = EMITENTE) {
  const { OrcamentoPecasDialog } = await import('./orcamento-pecas-dialog')
  const t = await montarDialogo(OrcamentoPecasDialog as never, { pecas: PECAS, podeDefinirPreco, emitente } as never)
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

test('a folha mostra emitente, loja, endereço, cliente e total; voltar e editar mantém os itens', async () => {
  const t = await montar(false)
  await digitar(document.querySelector('input[placeholder="Nome do cliente"]') as HTMLInputElement, 'Maria')
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  await gerarFolha(t)
  const folha = previa()!.srcdoc.replace(/\s/g, ' ')
  for (const trecho of ['Grupo Exemplo Motos Ltda', 'Loja Centro', 'Rua das Palmeiras, 100', 'Maria', 'Retrovisor', 'R$ 50,00']) assert.ok(folha.includes(trecho), trecho)
  assert.match(folha, /:root \{ --foreground:/)
  await t.act(async () => { clicar(botao('Voltar e editar')); await esperar(20) })
  assert.equal((document.querySelector('input[placeholder="Nome do cliente"]') as HTMLInputElement).value, 'Maria')
  assert.match(tela(), /Retrovisor/)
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

test('montar, gerar, voltar e imprimir não chamam nenhuma action (nem criar peça)', async () => {
  const t = await montar(true)
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  await gerarFolha(t)
  await t.act(async () => { clicar(botao('Imprimir / Salvar PDF')); await esperar(20) })
  await t.act(async () => { clicar(botao('Voltar e editar')); await esperar(20) })
  assert.equal(chamadas.mock.callCount(), 0)
})
