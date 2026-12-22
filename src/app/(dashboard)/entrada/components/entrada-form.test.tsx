// Entrada (#686): tirar motos marcadas da lista "Motos importadas" antes de registrar.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import * as XLSX from 'xlsx'
import { montarDom } from '@/test/montar-dom'

const { dom, desmontar } = montarDom()
after(desmontar)

// O que cada "Registrar entrada" mandou ao servidor, e por qual action.
type Envio = { lojaId: string; motos: { chassi: string; modeloId: string }[]; fiscais?: { chassi: string; emitente: { nfNumero: string } }[]; statusNaEntrada?: string; cnpjComprador?: string }
const enviados: { action: 'lote' | 'nota' | 'manual'; dados: Envio }[] = []
let respostaDoEnvio: { success?: string; error?: string } = { success: 'ok' }
// Segura a resposta para o teste olhar a tela enquanto o registro está sendo enviado.
let segurarEnvio: Promise<void> = Promise.resolve()
const registrarEntradaLote = async (dados: Envio) => { enviados.push({ action: 'lote', dados }); await segurarEnvio; return respostaDoEnvio }
const registrarEntradaNota = async (dados: Envio) => { enviados.push({ action: 'nota', dados }); return respostaDoEnvio }
const registrarEntrada = async (dados: Envio) => { enviados.push({ action: 'manual', dados }); return respostaDoEnvio }
// Conferência de peças: o item da nota já tem peça no catálogo, então a linha entra sem correção.
const carregarConferenciaPecas = async () => ({
  conferencia: { pecas: [{ id: 'p1', nome: 'Carregador', valor: '50.00' }], sugestoes: ['p1'], notaJaLancada: null },
})
const carregarConferenciaPlanilhaPecas = async () => ({
  conferencia: { pecas: [{ id: 'p1', nome: 'Carregador', valor: '50.00' }], sugestoes: ['p1'], planilhaJaLancada: null },
})
const acoesMock = mock.module('../actions', { namedExports: {
  registrarEntrada, registrarEntradaLote, registrarEntradaNota, carregarConferenciaPecas, carregarConferenciaPlanilhaPecas,
} })

// Aviso com "Desfazer": guarda o botão do último aviso e quais avisos foram fechados.
type Acao = { label: string; onClick: () => void }
const avisos: { mensagem: string; acao?: Acao; id?: string }[] = []
const fechados: (string | undefined)[] = []
// Avisos de sucesso: a importação do XML termina com um deles.
const sucessos: string[] = []
// Avisos de erro (toast.error): o erro do campo do comprador não pode aparecer aqui.
const erros: string[] = []
const toast = Object.assign(
  (mensagem: string, opcoes?: { action?: Acao; id?: string }) => { avisos.push({ mensagem, acao: opcoes?.action, id: opcoes?.id }) },
  { success: (m: string) => { sucessos.push(m) }, error: (m: string) => { erros.push(m) }, warning: () => {}, dismiss: (id?: string) => { fechados.push(id) } },
)
const toastMock = mock.module('sonner', { namedExports: { toast } })
after(() => { acoesMock.restore(); toastMock.restore() })

const raizes: { unmount(): void }[] = []
afterEach(async () => {
  const { act } = await import('react')
  await act(async () => { for (const r of raizes.splice(0)) r.unmount() })
  document.body.innerHTML = ''
  enviados.length = 0
  respostaDoEnvio = { success: 'ok' }
  segurarEnvio = Promise.resolve()
  avisos.length = 0
  fechados.length = 0
  sucessos.length = 0
  erros.length = 0
})

const modelos = [
  { id: 'm-r10', modelo: 'R10', marca: 'MotoChefe' },
  { id: 'm-x12', modelo: 'X12', marca: 'MotoChefe' },
  { id: 'm-giga', modelo: 'GIGA', marca: 'MotoChefe' },
]

// CNPJs do grupo inventados (dígitos sem dono real).
type CnpjDoTeste = { id: string; cnpj: string; razaoSocial: string | null }
const UM_CNPJ: CnpjDoTeste[] = [{ id: 'cn1', cnpj: '11222333000181', razaoSocial: 'Exemplo Motos Centro Ltda' }]
const DOIS_CNPJS: CnpjDoTeste[] = [...UM_CNPJ, { id: 'cn2', cnpj: '44555666000177', razaoSocial: null }]
const LOJA_UNICA = [{ id: 'l1', nome: 'Loja Centro' }]
const DUAS_LOJAS = [...LOJA_UNICA, { id: 'l2', nome: 'Loja Norte' }]

// NF-e mínima: motos nas Informações Complementares, um <det> de moto (NCM 8711) e, se pedido,
// um de peça. Chassis e números são fictícios.
const detMoto = (qtd: number) => `<det nItem="1"><prod><cProd>GIGA</cProd><xProd>GIGA MOTO CHEFE</xProd><NCM>87116000</NCM><CFOP>5405</CFOP><uCom>UN</uCom><qCom>${qtd}.0000</qCom><vUnCom>6400.00</vUnCom><vProd>6400.00</vProd></prod><imposto><ICMS><ICMS60><orig>4</orig><CST>60</CST></ICMS60></ICMS></imposto></det>`
const detPeca = `<det nItem="2"><prod><cProd>CARR</cProd><xProd>Carregador 60V</xProd><NCM>85044010</NCM><CFOP>5102</CFOP><uCom>UN</uCom><qCom>1.0000</qCom><vUnCom>50.00</vUnCom><vProd>50.00</vProd></prod><imposto><ICMS><ICMS00><orig>0</orig><CST>00</CST></ICMS00></ICMS></imposto></det>`
function notaXml(nNF: string, chassis: string[], comPeca = false) {
  const infCpl = chassis.map(c => `GIGA C/ BAU 1000W ${c} QS60V30H${c.slice(-8)} AZUL`).join(';')
  return `<?xml version="1.0"?><nfeProc><NFe><infNFe Id="NFe${nNF.padStart(44, '0')}"><ide><nNF>${nNF}</nNF></ide>` +
    `<emit><CNPJ>00000000000191</CNPJ><xNome>Fabrica Teste</xNome></emit>${detMoto(chassis.length)}${comPeca ? detPeca : ''}` +
    `<infAdic><infCpl>${infCpl}</infCpl></infAdic></infNFe></NFe></nfeProc>`
}
const linha = (nf: string, modelo: string, chassi: string) => ({ 'NF ENTRADA': nf, MODELO: modelo, CHASSI: chassi, MOTOR: `M${chassi}`, COR: 'PRETO', 'PREÇO': '1000' })
// A lista do protótipo aprovado: NF 43440 com R10 (3) e X12 (2), NF 43512 com GIGA (2).
const PLANILHA = [
  linha('43440', 'R10', 'R1'), linha('43440', 'R10', 'R2'), linha('43440', 'R10', 'R3'),
  linha('43440', 'X12', 'X1'), linha('43440', 'X12', 'X2'),
  linha('43512', 'GIGA', 'G1'), linha('43512', 'GIGA', 'G2'),
]

async function esperar(condicao: () => boolean) {
  const { act } = await import('react')
  for (let i = 0; i < 50 && !condicao(); i++) await act(async () => { await new Promise(r => setTimeout(r, 5)) })
  assert.ok(condicao(), 'a tela não chegou ao estado esperado')
}

async function montar(apelidos: { nome: string; canonico: string }[] = [], cnpjs: CnpjDoTeste[] = [], lojas = LOJA_UNICA) {
  const React = (await import('react')).default
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { EntradaForm } = await import('./entrada-form')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const raiz = createRoot(container)
  raizes.push(raiz)
  await act(async () => {
    raiz.render(React.createElement(EntradaForm, { modelos, lojas, cnpjs, apelidos, podeMudarPreco: true }))
  })
}

async function montarComPlanilha(linhas = PLANILHA) {
  await montar()
  await carregarPlanilha(linhas)
}

async function enviarArquivos(seletor: string, arquivos: File[]) {
  const { act } = await import('react')
  const input = document.querySelector<HTMLInputElement>(seletor)
  assert.ok(input)
  Object.defineProperty(input, 'files', { value: arquivos, configurable: true })
  await act(async () => { input.dispatchEvent(new dom.window.Event('change', { bubbles: true })) })
}

async function carregarXml(xml: string, motosNaLista: number) {
  const antes = sucessos.length
  await enviarArquivos('input[accept=".xml"]', [new dom.window.File([xml], 'nota.xml', { type: 'text/xml' })])
  await esperar(() => sucessos.length > antes)
  assert.equal(titulo(), `Motos importadas (${motosNaLista})`)
}

async function escolherLoja(id = 'l1') {
  const { act } = await import('react')
  const loja = document.querySelector<HTMLSelectElement>('select[required]')
  assert.ok(loja)
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, 'value')?.set
    setter?.call(loja, id)
    loja.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
  })
}

async function carregarPlanilha(linhas: object[]) {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(linhas), 'Motos')
  const arquivo = new dom.window.File([XLSX.write(wb, { type: 'array', bookType: 'xlsx' })], 'motos.xlsx')
  await enviarArquivos('input[accept=".xlsx,.xls"]', [arquivo])
  await esperar(() => !!titulo()?.startsWith(`Motos importadas (${linhas.length})`))
}

const titulo = () => [...document.querySelectorAll('h3')].map(h => h.textContent?.trim() ?? '').find(t => t.startsWith('Motos importadas'))
const botao = (inicio: string) => [...document.querySelectorAll('button')].find(b => b.textContent?.trim().startsWith(inicio))
const caixa = (rotulo: string) => document.querySelector<HTMLInputElement>(`input[type=checkbox][aria-label="${rotulo}"]`)
const linhaDe = (chassi: string) => caixa(`Marcar ${chassi}`)?.closest('tr')
const textoDaTela = () => document.body.textContent ?? ''

async function clicar(el: Element | null | undefined) {
  const { act } = await import('react')
  assert.ok(el, 'elemento não encontrado')
  await act(async () => { (el as HTMLElement).click() })
}

test('sem nada marcado, "Excluir selecionadas (0)" fica desabilitado ao lado do Limpar', async () => {
  await montarComPlanilha()
  const excluir = botao('Excluir selecionadas')
  assert.equal(excluir?.textContent?.trim(), 'Excluir selecionadas (0)')
  assert.ok((excluir as HTMLButtonElement).disabled)
  assert.ok(botao('Limpar'))
  assert.match(textoDaTela(), /Marque as motos e clique em Excluir selecionadas\./)
})

test('marcar uma moto destaca a linha; excluir tira só ela e as contagens acompanham', async () => {
  await montarComPlanilha()
  await clicar(caixa('Marcar R2'))
  assert.ok(caixa('Marcar R2')?.checked)
  assert.match(linhaDe('R2')?.className ?? '', /bg-destructive/)
  assert.doesNotMatch(linhaDe('R1')?.className ?? '', /bg-destructive/)
  assert.equal(botao('Excluir selecionadas')?.textContent?.trim(), 'Excluir selecionadas (1)')

  await clicar(botao('Excluir selecionadas'))

  assert.equal(titulo(), 'Motos importadas (6)')
  assert.equal(caixa('Marcar R2'), null)
  assert.ok(caixa('Marcar R1') && caixa('Marcar R3'))
  assert.match(textoDaTela(), /NF 43440\s*4 motos/)
  assert.match(textoDaTela(), /R10\s*2 un\./)
  assert.equal(botao('Registrar entrada')?.textContent?.trim(), 'Registrar entrada (6 motos)')
  assert.equal(botao('Excluir selecionadas')?.textContent?.trim(), 'Excluir selecionadas (0)')
})

test('a caixa do modelo marca todas dele; desmarcar uma deixa a do modelo indeterminada', async () => {
  await montarComPlanilha()
  const doModelo = () => caixa('Marcar todas as X12 da NF 43440')
  await clicar(doModelo())
  assert.ok(caixa('Marcar X1')?.checked && caixa('Marcar X2')?.checked)
  assert.ok(!caixa('Marcar R1')?.checked)
  assert.ok(doModelo()?.checked && !doModelo()?.indeterminate)
  assert.equal(botao('Excluir selecionadas')?.textContent?.trim(), 'Excluir selecionadas (2)')

  await clicar(caixa('Marcar X1'))
  assert.ok(doModelo()?.indeterminate && !doModelo()?.checked)

  await clicar(doModelo())
  await clicar(botao('Excluir selecionadas'))
  assert.equal(titulo(), 'Motos importadas (5)')
  assert.equal(doModelo(), null, 'o bloco X12 sumiu')
  assert.equal(caixa('Marcar X1'), null)
  assert.match(textoDaTela(), /NF 43440\s*3 motos/)
})

test('Desfazer devolve as motos tiradas na mesma ordem', async () => {
  await montarComPlanilha()
  await clicar(caixa('Marcar R1'))
  await clicar(caixa('Marcar G2'))
  await clicar(botao('Excluir selecionadas'))
  assert.equal(titulo(), 'Motos importadas (5)')

  const aviso = avisos.at(-1)
  assert.equal(aviso?.mensagem, '2 motos tiradas da lista.')
  assert.equal(aviso?.acao?.label, 'Desfazer')
  const { act } = await import('react')
  await act(async () => { aviso?.acao?.onClick() })

  assert.equal(titulo(), 'Motos importadas (7)')
  const ordem = [...document.querySelectorAll<HTMLInputElement>('input[aria-label^="Marcar "]:not([aria-label^="Marcar todas"])')].map(c => c.getAttribute('aria-label'))
  assert.deepEqual(ordem, ['Marcar R1', 'Marcar R2', 'Marcar R3', 'Marcar X1', 'Marcar X2', 'Marcar G1', 'Marcar G2'])
  assert.equal(botao('Registrar entrada')?.textContent?.trim(), 'Registrar entrada (7 motos)')
})

const LISTA_VAZIA = 'Nenhuma moto na lista. Carregue os XMLs ou a planilha de novo.'

test('excluir todas troca a lista pelo aviso de lista vazia e esconde o Registrar; Desfazer traz de volta', async () => {
  await montarComPlanilha()
  for (const rotulo of ['Marcar todas as R10 da NF 43440', 'Marcar todas as X12 da NF 43440', 'Marcar todas as GIGA da NF 43512']) {
    await clicar(caixa(rotulo))
  }
  await clicar(botao('Excluir selecionadas (7)'))
  assert.equal(titulo(), undefined)
  assert.match(textoDaTela(), new RegExp(LISTA_VAZIA))
  assert.equal(botao('Registrar entrada'), undefined)
  assert.equal(avisos.at(-1)?.mensagem, '7 motos tiradas da lista.')

  const { act } = await import('react')
  await act(async () => { avisos.at(-1)?.acao?.onClick() })
  assert.equal(titulo(), 'Motos importadas (7)')
  assert.doesNotMatch(textoDaTela(), new RegExp(LISTA_VAZIA))
})

test('o aviso de lista vazia não aparece antes de carregar nada nem depois de registrar', async () => {
  await montar()
  assert.doesNotMatch(textoDaTela(), new RegExp(LISTA_VAZIA))
  await carregarPlanilha(PLANILHA)
  await escolherLoja()
  await clicar(botao('Registrar entrada'))
  await esperar(() => titulo() === undefined)
  assert.doesNotMatch(textoDaTela(), new RegExp(LISTA_VAZIA))
})

test('Limpar tira todas com Desfazer, como o excluir; Desfazer devolve a lista e as fichas fiscais', async () => {
  await montar()
  await carregarXml(notaXml('111', ['TESTE0000GG000001', 'TESTE0000GG000002']), 2)
  await clicar(botao('Limpar'))
  assert.equal(titulo(), undefined)
  assert.equal(avisos.at(-1)?.mensagem, '2 motos tiradas da lista.')
  assert.equal(avisos.at(-1)?.acao?.label, 'Desfazer')

  const { act } = await import('react')
  await act(async () => { avisos.at(-1)?.acao?.onClick() })
  assert.equal(titulo(), 'Motos importadas (2)')

  await escolherLoja()
  await clicar(botao('Registrar entrada'))
  await esperar(() => enviados.length === 1)
  assert.deepEqual(enviados[0].dados.fiscais?.map(f => f.chassi), ['TESTE0000GG000001', 'TESTE0000GG000002'])
})

test('planilha nova fecha o Desfazer pendente, para ele não devolver motos numa lista nova', async () => {
  await montarComPlanilha()
  await clicar(caixa('Marcar R1'))
  await clicar(botao('Excluir selecionadas'))
  const idDoAviso = avisos.at(-1)?.id
  assert.ok(idDoAviso)

  await carregarPlanilha(PLANILHA.slice(0, 3))
  assert.ok(fechados.includes(idDoAviso), 'o aviso com Desfazer foi fechado')
})

test('planilha nova desmarca o que estava marcado', async () => {
  await montarComPlanilha()
  await clicar(caixa('Marcar R1'))
  await carregarPlanilha(PLANILHA.slice(0, 3))
  assert.ok(!caixa('Marcar R1')?.checked)
  assert.equal(botao('Excluir selecionadas')?.textContent?.trim(), 'Excluir selecionadas (0)')
})

test('"Registrar entrada" envia só as motos que ficaram na lista', async () => {
  await montarComPlanilha()
  await clicar(caixa('Marcar todas as GIGA da NF 43512'))
  await clicar(botao('Excluir selecionadas'))

  await escolherLoja()
  await clicar(botao('Registrar entrada'))
  await esperar(() => enviados.length === 1)

  assert.equal(enviados[0].dados.lojaId, 'l1')
  assert.deepEqual(enviados[0].dados.motos.map(m => m.chassi), ['R1', 'R2', 'R3', 'X1', 'X2'])
})

test('depois do Desfazer nada fica marcado, nem a marca feita depois da exclusão', async () => {
  await montarComPlanilha()
  await clicar(caixa('Marcar R1'))
  await clicar(botao('Excluir selecionadas'))
  await clicar(caixa('Marcar R2'))

  const { act } = await import('react')
  await act(async () => { avisos.at(-1)?.acao?.onClick() })

  assert.equal(botao('Excluir selecionadas')?.textContent?.trim(), 'Excluir selecionadas (0)')
  assert.ok(!caixa('Marcar R1')?.checked && !caixa('Marcar R2')?.checked)
})

test('XML excluído e a NF certa importada depois: a ficha fiscal enviada é só a da NF que ficou', async () => {
  await montar()
  await carregarXml(notaXml('111', ['TESTE0000GG000001']), 1)
  await clicar(caixa('Marcar TESTE0000GG000001'))
  await clicar(botao('Excluir selecionadas'))
  await carregarXml(notaXml('222', ['TESTE0000GG000001']), 1)

  await escolherLoja()
  await clicar(botao('Registrar entrada'))
  await esperar(() => enviados.length === 1)

  assert.deepEqual(enviados[0].dados.fiscais?.map(f => [f.chassi, f.emitente.nfNumero]), [['TESTE0000GG000001', '222']])
})

test('XML acrescentado depois de marcar não muda o que está marcado; excluir tira só a marcada', async () => {
  await montar()
  await carregarXml(notaXml('111', ['TESTE0000GG000001', 'TESTE0000GG000002']), 2)
  await clicar(caixa('Marcar TESTE0000GG000002'))
  await carregarXml(notaXml('222', ['TESTE0000GG000003']), 3)

  assert.ok(caixa('Marcar TESTE0000GG000002')?.checked)
  assert.ok(!caixa('Marcar TESTE0000GG000003')?.checked)
  await clicar(botao('Excluir selecionadas (1)'))

  await escolherLoja()
  await clicar(botao('Registrar entrada'))
  await esperar(() => enviados.length === 1)
  assert.deepEqual(enviados[0].dados.motos.map(m => m.chassi), ['TESTE0000GG000001', 'TESTE0000GG000003'])
  assert.deepEqual(enviados[0].dados.fiscais?.map(f => f.chassi), ['TESTE0000GG000001', 'TESTE0000GG000003'])
})

test('nota com motos e peças: o registro da nota leva só as motos que ficaram e as fichas delas', async () => {
  await montar()
  await carregarXml(notaXml('333', ['TESTE0000GG000001', 'TESTE0000GG000002'], true), 2)
  await clicar(caixa('Marcar TESTE0000GG000001'))
  await clicar(botao('Excluir selecionadas'))
  await escolherLoja()
  await esperar(() => botao('Registrar entrada')?.textContent?.trim() === 'Registrar entrada (1 moto e 1 peça)')

  await clicar(botao('Registrar entrada'))
  await esperar(() => enviados.length === 1)
  assert.equal(enviados[0].action, 'nota')
  assert.deepEqual(enviados[0].dados.motos.map(m => m.chassi), ['TESTE0000GG000002'])
  assert.deepEqual(enviados[0].dados.fiscais?.map(f => f.chassi), ['TESTE0000GG000002'])
})

test('erro do servidor no registro: a lista fica como estava, sem as motos excluídas', async () => {
  respostaDoEnvio = { error: 'Falhou' }
  await montarComPlanilha()
  await clicar(caixa('Marcar G1'))
  await clicar(botao('Excluir selecionadas'))
  await escolherLoja()
  await clicar(botao('Registrar entrada'))
  await esperar(() => enviados.length === 1 && botao('Registrar entrada') !== undefined && !botao('Registrar entrada')?.textContent?.includes('Registrando'))

  assert.equal(titulo(), 'Motos importadas (6)')
  assert.equal(caixa('Marcar G1'), null)
  assert.equal(botao('Registrar entrada')?.textContent?.trim(), 'Registrar entrada (6 motos)')
})

test('enquanto registra, Excluir e Limpar ficam travados e o Desfazer some', async () => {
  let soltar = () => {}
  segurarEnvio = new Promise(r => { soltar = r })
  await montarComPlanilha()
  await clicar(caixa('Marcar R1'))
  await clicar(botao('Excluir selecionadas'))
  const idDoAviso = avisos.at(-1)?.id
  await clicar(caixa('Marcar R2'))
  await escolherLoja()
  await clicar(botao('Registrar entrada'))
  await esperar(() => enviados.length === 1)

  assert.ok((botao('Excluir selecionadas') as HTMLButtonElement).disabled, 'Excluir travado')
  assert.ok((botao('Limpar') as HTMLButtonElement).disabled, 'Limpar travado')
  assert.ok(fechados.includes(idDoAviso), 'Desfazer fechado')

  const { act } = await import('react')
  await act(async () => { soltar() })
})

test('planilha e depois o XML das mesmas motos: a moto não se repete e a ficha fiscal do XML vai no registro', async () => {
  await montarComPlanilha([linha('111', 'GIGA', 'TESTE0000GG000001')])
  await carregarXml(notaXml('111', ['TESTE0000GG000001']), 1)

  await escolherLoja()
  await clicar(botao('Registrar entrada'))
  await esperar(() => enviados.length === 1)
  assert.deepEqual(enviados[0].dados.motos.map(m => m.chassi), ['TESTE0000GG000001'])
  assert.deepEqual(enviados[0].dados.fiscais?.map(f => [f.chassi, f.emitente.nfNumero]), [['TESTE0000GG000001', '111']])
})

test('Desfazer clicado durante o envio não devolve a moto', async () => {
  let soltar = () => {}
  segurarEnvio = new Promise(r => { soltar = r })
  await montarComPlanilha()
  await clicar(caixa('Marcar R1'))
  await clicar(botao('Excluir selecionadas'))
  const desfazer = avisos.at(-1)?.acao
  await escolherLoja()
  await clicar(botao('Registrar entrada'))
  await esperar(() => enviados.length === 1)

  const { act } = await import('react')
  await act(async () => { desfazer?.onClick() })
  assert.equal(titulo(), 'Motos importadas (6)')

  await act(async () => { soltar() })
  await esperar(() => titulo() === undefined)
  assert.equal(enviados[0].dados.motos.length, 6)
})

test('com uma moto só, o botão diz "Registrar entrada (1 moto)"', async () => {
  await montarComPlanilha()
  for (const rotulo of ['Marcar todas as R10 da NF 43440', 'Marcar todas as X12 da NF 43440', 'Marcar G1']) {
    await clicar(caixa(rotulo))
  }
  await clicar(botao('Excluir selecionadas (6)'))
  assert.equal(botao('Registrar entrada')?.textContent?.trim(), 'Registrar entrada (1 moto)')
  assert.match(textoDaTela(), /NF 43512\s*1 moto(?!s)/)
  assert.ok(botao('1 moto carregada da planilha'), 'contador do botão da planilha no singular')
})

test('Limpar, Desfazer e registrar: depois de gravar não aparece o aviso de lista vazia', async () => {
  await montarComPlanilha()
  await clicar(botao('Limpar'))
  const { act } = await import('react')
  await act(async () => { avisos.at(-1)?.acao?.onClick() })
  await escolherLoja()
  await clicar(botao('Registrar entrada'))
  await esperar(() => enviados.length === 1 && titulo() === undefined)
  assert.doesNotMatch(textoDaTela(), new RegExp(LISTA_VAZIA))
})

test('depois de um erro no registro, o Desfazer de uma nova exclusão devolve a moto', async () => {
  respostaDoEnvio = { error: 'Falhou' }
  await montarComPlanilha()
  await escolherLoja()
  await clicar(botao('Registrar entrada'))
  await esperar(() => enviados.length === 1 && !botao('Registrar entrada')?.textContent?.includes('Registrando'))

  await clicar(caixa('Marcar R1'))
  await clicar(botao('Excluir selecionadas'))
  assert.equal(titulo(), 'Motos importadas (6)')
  const { act } = await import('react')
  await act(async () => { avisos.at(-1)?.acao?.onClick() })
  assert.equal(titulo(), 'Motos importadas (7)')
})

// O sonner (2.0.8) trata um aviso com o id de outro já fechado pelo botão como atualização dele, e
// nada aparece: no navegador, depois de um Desfazer, a exclusão seguinte ficava sem aviso (Etapa 6).
test('cada exclusão abre um aviso novo, com id próprio, e fecha o anterior', async () => {
  await montarComPlanilha()
  await clicar(caixa('Marcar R1'))
  await clicar(botao('Excluir selecionadas'))
  const primeiro = avisos.at(-1)
  const { act } = await import('react')
  await act(async () => { primeiro?.acao?.onClick() })

  await clicar(caixa('Marcar R2'))
  await clicar(botao('Excluir selecionadas'))
  const segundo = avisos.at(-1)
  assert.ok(primeiro?.id && segundo?.id)
  assert.notEqual(segundo.id, primeiro.id)
  assert.ok(fechados.includes(primeiro.id), 'o aviso anterior foi fechado')
  assert.equal(segundo.acao?.label, 'Desfazer')
})

test('XML com apelido envia à action o id do modelo do catálogo', async () => {
  await montar([{ nome: 'A7', canonico: 'GIGA' }])
  const xml = notaXml('99007', ['TESTEALIAS000001']).replace('GIGA C/ BAU 1000W', 'A7 1000W')
  await carregarXml(xml, 1)
  await escolherLoja()
  await clicar(botao('Registrar entrada'))
  assert.deepEqual(enviados.map(e => ({
    action: e.action,
    lojaId: e.dados.lojaId,
    motos: e.dados.motos.map(m => ({ chassi: m.chassi, modeloId: m.modeloId })),
  })), [{
    action: 'lote', lojaId: 'l1', motos: [{ chassi: 'TESTEALIAS000001', modeloId: 'm-giga' }],
  }])
})

// Status na entrada (#10, variante 2 do protótipo): um campo para o lançamento inteiro, padrão Caixa.
const opcaoDoStatus = (rotulo: string) =>
  [...document.querySelectorAll('label')].find(l => l.textContent?.includes(rotulo))?.querySelector<HTMLInputElement>('input[type=radio]')
const SIM = 'Sim, estão na loja'
const NAO = 'Não, ainda estão no caminhão'
const AVISO_EM_TRANSPORTE = 'Todas as motos deste lançamento entram como Em transporte. Elas podem ser reservadas, mas não podem ser montadas, vendidas nem transferidas até alguém marcar a chegada.'
const avisoEmTransporte = () => [...document.querySelectorAll('p')].find(p => p.textContent?.trim() === AVISO_EM_TRANSPORTE)

// O select de modelo é o que oferece os modelos do catálogo.
const selectDoModelo = () => [...document.querySelectorAll('select')].find(s => [...s.options].some(o => o.value === 'm-giga'))

async function preencher(el: HTMLInputElement | HTMLSelectElement | null | undefined, valor: string) {
  const { act } = await import('react')
  assert.ok(el, 'campo não encontrado')
  const prototipo = el instanceof dom.window.HTMLSelectElement ? dom.window.HTMLSelectElement.prototype : dom.window.HTMLInputElement.prototype
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototipo, 'value')?.set?.call(el, valor)
    el.dispatchEvent(new dom.window.Event(el instanceof dom.window.HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
  })
}

test('o status na entrada começa em "Sim, estão na loja", sem o aviso, e o lote vai como Caixa', async () => {
  await montarComPlanilha()
  assert.ok(opcaoDoStatus(SIM)?.checked)
  assert.equal(opcaoDoStatus(NAO)?.checked, false)
  assert.equal(avisoEmTransporte(), undefined)

  await escolherLoja()
  await clicar(botao('Registrar entrada'))
  await esperar(() => enviados.length === 1)
  assert.equal(enviados[0].dados.statusNaEntrada, 'caixa')
})

test('"Não, ainda estão no caminhão" mostra o aviso em azul e o lote vai Em transporte', async () => {
  await montarComPlanilha()
  await clicar(opcaoDoStatus(NAO))
  assert.ok(opcaoDoStatus(NAO)?.checked)
  assert.match(avisoEmTransporte()?.className ?? '', /\btext-info\b/)

  await escolherLoja()
  await clicar(botao('Registrar entrada'))
  await esperar(() => enviados.length === 1)
  assert.equal(enviados[0].action, 'lote')
  assert.equal(enviados[0].dados.statusNaEntrada, 'em_transporte')
})

test('nota com peças marcada Em transporte vai Em transporte', async () => {
  await montar()
  await carregarXml(notaXml('444', ['TESTE0000GG000003'], true), 1)
  await clicar(opcaoDoStatus(NAO))
  await escolherLoja()
  await esperar(() => botao('Registrar entrada')?.textContent?.trim() === 'Registrar entrada (1 moto e 1 peça)')

  await clicar(botao('Registrar entrada'))
  await esperar(() => enviados.length === 1)
  assert.equal(enviados[0].action, 'nota')
  assert.equal(enviados[0].dados.statusNaEntrada, 'em_transporte')
})

test('entrada manual tem o mesmo campo e vai Em transporte', async () => {
  await montar()
  await clicar(botao('Entrada Manual'))
  await clicar(opcaoDoStatus(NAO))
  assert.ok(avisoEmTransporte())
  const campo = (seletor: string) => document.querySelector<HTMLInputElement>(seletor)
  await preencher(campo('input[placeholder="Ex: 12345"]'), '1010')
  await escolherLoja()
  await preencher(selectDoModelo(), 'm-giga')
  await preencher(campo('input[placeholder="0,00"]'), '640000')
  await preencher(campo('input[placeholder="Chassi"]'), 'MAN0001')

  await clicar(botao('Registrar entrada'))
  await esperar(() => enviados.length === 1)
  assert.equal(enviados[0].action, 'manual')
  assert.equal(enviados[0].dados.statusNaEntrada, 'em_transporte')
})

test('erro no registro mantém Em transporte; depois de gravar, o campo volta para "Sim, estão na loja"', async () => {
  await montarComPlanilha()
  await clicar(opcaoDoStatus(NAO))
  await escolherLoja()
  respostaDoEnvio = { error: 'falhou' }
  await clicar(botao('Registrar entrada'))
  await esperar(() => enviados.length === 1)
  await esperar(() => !botao('Registrando'))
  assert.ok(opcaoDoStatus(NAO)?.checked)

  respostaDoEnvio = { success: 'ok' }
  await clicar(botao('Registrar entrada'))
  await esperar(() => enviados.length === 2)
  await esperar(() => !!opcaoDoStatus(SIM)?.checked)
  assert.equal(avisoEmTransporte(), undefined)
})

// Campo "CNPJ comprador": o select que a label de mesmo rótulo aponta.
const campoDoCnpj = () => {
  const rotulo = [...document.querySelectorAll('label')].find(l => l.textContent?.trim() === 'CNPJ comprador *')
  return rotulo ? document.getElementById(rotulo.htmlFor) as HTMLSelectElement | null : null
}

test('grupo de 1 CNPJ: a planilha vinda do XML não mostra o campo nem o aviso, e o registro não leva o comprador', async () => {
  await montar([], UM_CNPJ)
  await carregarXml(notaXml('555', ['TESTE0000GG000010']), 1)
  assert.ok(!campoDoCnpj(), 'sem campo')
  assert.doesNotMatch(textoDaTela(), /No XML, o comprador/)
  await escolherLoja()
  await clicar(botao('Registrar entrada'))
  await esperar(() => enviados.length === 1)
  assert.equal(enviados[0].action, 'lote')
  assert.equal('cnpjComprador' in enviados[0].dados, false)
})

test('grupo de 1 CNPJ: a entrada manual não mostra o campo e o registro não leva o comprador', async () => {
  await montar([], UM_CNPJ)
  await clicar(botao('Entrada Manual'))
  assert.ok(!campoDoCnpj(), 'sem campo')
  const campo = (seletor: string) => document.querySelector<HTMLInputElement>(seletor)
  await preencher(campo('input[placeholder="Ex: 12345"]'), '1010')
  await escolherLoja()
  await preencher(selectDoModelo(), 'm-giga')
  await preencher(campo('input[placeholder="0,00"]'), '640000')
  await preencher(campo('input[placeholder="Chassi"]'), 'MAN0001')
  await clicar(botao('Registrar entrada'))
  await esperar(() => enviados.length === 1)
  assert.equal(enviados[0].action, 'manual')
  assert.equal('cnpjComprador' in enviados[0].dados, false)
})

const AJUDA_PLANILHA = 'A empresa do grupo que comprou estas motos, a mesma da NF de entrada. A NF de venda sai por ela. Vale para a planilha inteira: motos de outro comprador vão numa planilha à parte.'
const AJUDA_MANUAL = 'A empresa do grupo que comprou estas motos, a mesma da NF de entrada. A NF de venda sai por ela.'

test('2 CNPJs, planilha: o campo do comprador aparece logo abaixo da loja, antes de importar, com as opções razão · CNPJ', async () => {
  await montar([], DOIS_CNPJS)
  const campo = campoDoCnpj()
  assert.ok(campo, 'o campo do comprador aparece antes de importar a planilha')
  assert.equal(campo.getAttribute('aria-required'), null, 'antes de importar não é obrigatório')
  const loja = document.querySelector<HTMLSelectElement>('select[required]')
  assert.ok(loja)
  assert.ok(loja.parentElement?.nextElementSibling === campo.parentElement, 'o bloco do campo é o seguinte ao da loja')
  assert.deepEqual([...campo.options].map(o => o.textContent), [
    'Selecione o CNPJ...',
    'Exemplo Motos Centro Ltda · 11.222.333/0001-81',
    '44.555.666/0001-77',
  ])
  assert.ok(textoDaTela().includes(AJUDA_PLANILHA), 'a ajuda da planilha aparece')
})

const FRASE_ESCOLHER = 'Escolha o CNPJ comprador.'
const erroDoCnpj = () => campoDoCnpj()?.parentElement?.querySelector<HTMLElement>('[role="alert"]') ?? null

test('2 CNPJs, planilha sem moto de XML: Registrar sem escolher mostra o erro embaixo do campo e não chama a action', async () => {
  await montar([], DOIS_CNPJS)
  await carregarPlanilha(PLANILHA)
  await escolherLoja()
  await clicar(botao('Registrar entrada'))
  const campo = campoDoCnpj()
  assert.ok(campo)
  const alerta = erroDoCnpj()
  assert.ok(alerta, 'o erro aparece embaixo do campo')
  assert.equal(alerta.textContent, FRASE_ESCOLHER)
  assert.ok(campo.compareDocumentPosition(alerta) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING, 'o erro fica depois do campo')
  assert.equal(campo.getAttribute('aria-invalid'), 'true')
  assert.equal(campo.getAttribute('aria-required'), 'true', 'com moto de planilha o select diz que é obrigatório')
  assert.ok(campo.getAttribute('aria-describedby')?.split(' ').includes(alerta.id), 'o campo aponta para o erro')
  assert.equal(enviados.length, 0, 'a action não é chamada')
  assert.deepEqual(erros, [], 'nenhum toast de erro para esse caso')
})

test('escolher um CNPJ depois do erro apaga o erro', async () => {
  await montar([], DOIS_CNPJS)
  await carregarPlanilha(PLANILHA)
  await escolherLoja()
  await clicar(botao('Registrar entrada'))
  assert.ok(erroDoCnpj(), 'o erro apareceu antes da escolha')
  await preencher(campoDoCnpj(), 'cn2')
  assert.ok(!erroDoCnpj(), 'o erro some ao escolher')
  assert.equal(campoDoCnpj()?.getAttribute('aria-invalid'), 'false')
})

test('2 CNPJs, planilha sem escolha: Registrar leva o foco para o campo do comprador', async () => {
  await montar([], DOIS_CNPJS)
  await carregarPlanilha(PLANILHA)
  await escolherLoja()
  await clicar(botao('Registrar entrada'))
  assert.ok(document.activeElement === campoDoCnpj(), 'o foco vai para o select do comprador')
})

test('2 CNPJs, entrada manual sem escolha: Registrar leva o foco para o campo do comprador', async () => {
  await montar([], DOIS_CNPJS)
  await preencherEntradaManual()
  await clicar(botao('Registrar entrada'))
  assert.ok(document.activeElement === campoDoCnpj(), 'o foco vai para o select do comprador')
})

test('2 CNPJs, planilha: o registro da planilha leva o id do CNPJ escolhido', async () => {
  await montar([], DOIS_CNPJS)
  await carregarPlanilha(PLANILHA)
  await escolherLoja()
  await preencher(campoDoCnpj(), 'cn2')
  await clicar(botao('Registrar entrada'))
  await esperar(() => enviados.length === 1)
  assert.equal(enviados[0].action, 'lote')
  assert.equal(enviados[0].dados.cnpjComprador, 'cn2')
})

test('2 CNPJs, nota com peças: a moto de planilha leva o id do CNPJ escolhido na nota', async () => {
  await montar([], DOIS_CNPJS)
  await carregarXml(notaXml('444', ['TESTE0000GG000003'], true), 1)
  await carregarPlanilha(PLANILHA)
  await escolherLoja()
  await preencher(campoDoCnpj(), 'cn1')
  await esperar(() => botao('Registrar entrada')?.textContent?.trim() === 'Registrar entrada (7 motos e 1 peça)')
  await clicar(botao('Registrar entrada'))
  await esperar(() => enviados.length === 1)
  assert.equal(enviados[0].action, 'nota')
  assert.equal(enviados[0].dados.cnpjComprador, 'cn1')
})

const NOTA_CNPJ_XML = 'No XML, o comprador é o destinatário de cada nota: não precisa escolher.'

test('2 CNPJs, lista só de XML: o aviso fica no lugar do campo e o registro não leva o comprador escolhido antes', async () => {
  await montar([], DOIS_CNPJS)
  await preencher(campoDoCnpj(), 'cn2')
  await carregarXml(notaXml('555', ['TESTE0000GG000010']), 1)
  assert.ok(!campoDoCnpj(), 'sem campo quando a lista é só de XML')
  assert.ok(textoDaTela().includes(NOTA_CNPJ_XML), 'o aviso aparece no lugar do campo')
  await escolherLoja()
  await clicar(botao('Registrar entrada'))
  await esperar(() => enviados.length === 1)
  assert.equal(enviados[0].action, 'lote')
  assert.equal('cnpjComprador' in enviados[0].dados, false)
})

test('2 CNPJs, nota com peças só de XML: o registro da nota não leva o comprador escolhido antes', async () => {
  await montar([], DOIS_CNPJS)
  await preencher(campoDoCnpj(), 'cn2')
  await carregarXml(notaXml('444', ['TESTE0000GG000003'], true), 1)
  await escolherLoja()
  await esperar(() => botao('Registrar entrada')?.textContent?.trim() === 'Registrar entrada (1 moto e 1 peça)')
  await clicar(botao('Registrar entrada'))
  await esperar(() => enviados.length === 1)
  assert.equal(enviados[0].action, 'nota')
  assert.equal('cnpjComprador' in enviados[0].dados, false)
})

async function preencherEntradaManual() {
  await clicar(botao('Entrada Manual'))
  const campo = (seletor: string) => document.querySelector<HTMLInputElement>(seletor)
  await preencher(campo('input[placeholder="Ex: 12345"]'), '1010')
  await escolherLoja()
  await preencher(selectDoModelo(), 'm-giga')
  await preencher(campo('input[placeholder="0,00"]'), '640000')
  await preencher(campo('input[placeholder="Chassi"]'), 'MAN0001')
}

test('2 CNPJs, entrada manual: o campo fica no card logo depois da loja, com a ajuda do manual', async () => {
  await montar([], DOIS_CNPJS)
  await clicar(botao('Entrada Manual'))
  const campo = campoDoCnpj()
  assert.ok(campo, 'o campo aparece no manual')
  const loja = document.querySelector<HTMLSelectElement>('select[required]')
  assert.ok(loja)
  assert.ok(loja.parentElement?.nextElementSibling === campo.parentElement, 'o bloco do campo é o seguinte ao da loja')
  assert.match(campo.parentElement?.parentElement?.className ?? '', /sm:grid-cols-2/, 'o campo está no grid do card')
  assert.ok(textoDaTela().includes(AJUDA_MANUAL), 'a ajuda do manual aparece')
})

test('2 CNPJs, entrada manual sem escolha: Registrar mostra o erro embaixo do campo e não chama a action', async () => {
  await montar([], DOIS_CNPJS)
  await preencherEntradaManual()
  await clicar(botao('Registrar entrada'))
  const alerta = erroDoCnpj()
  assert.ok(alerta, 'o erro aparece embaixo do campo')
  assert.equal(alerta.textContent, FRASE_ESCOLHER)
  assert.equal(campoDoCnpj()?.getAttribute('aria-required'), 'true', 'no manual o select é obrigatório')
  assert.equal(enviados.length, 0, 'a action não é chamada')
  assert.deepEqual(erros, [])
})

test('2 CNPJs, entrada manual com escolha: o registro leva o id do CNPJ escolhido', async () => {
  await montar([], DOIS_CNPJS)
  await preencherEntradaManual()
  await preencher(campoDoCnpj(), 'cn2')
  await clicar(botao('Registrar entrada'))
  await esperar(() => enviados.length === 1)
  assert.equal(enviados[0].action, 'manual')
  assert.equal(enviados[0].dados.cnpjComprador, 'cn2')
})

test('trocar a loja de destino zera o CNPJ escolhido: o próximo Registrar pede a escolha de novo', async () => {
  await montar([], DOIS_CNPJS, DUAS_LOJAS)
  await carregarPlanilha(PLANILHA)
  await escolherLoja()
  await preencher(campoDoCnpj(), 'cn2')
  await preencher(document.querySelector<HTMLSelectElement>('select[required]'), 'l2')
  assert.equal(campoDoCnpj()?.value, '')
  await clicar(botao('Registrar entrada'))
  assert.ok(erroDoCnpj(), 'o erro aparece sem nova escolha')
  assert.equal(enviados.length, 0)
})

test('trocar de modo zera o CNPJ escolhido', async () => {
  await montar([], DOIS_CNPJS)
  await preencher(campoDoCnpj(), 'cn2')
  await clicar(botao('Entrada Manual'))
  assert.equal(campoDoCnpj()?.value, '')
  await preencher(campoDoCnpj(), 'cn1')
  await clicar(botao('Importar Planilha'))
  assert.equal(campoDoCnpj()?.value, '')
})

test('depois de um registro com sucesso o CNPJ escolhido volta vazio para a próxima entrada', async () => {
  await montar([], DOIS_CNPJS)
  await carregarPlanilha(PLANILHA)
  await escolherLoja()
  await preencher(campoDoCnpj(), 'cn2')
  await clicar(botao('Registrar entrada'))
  await esperar(() => enviados.length === 1 && !botao('Registrando'))
  assert.equal(campoDoCnpj()?.value, '')
  await carregarPlanilha(PLANILHA)
  await escolherLoja()
  await clicar(botao('Registrar entrada'))
  assert.ok(erroDoCnpj(), 'a próxima entrada pede a escolha')
  assert.equal(enviados.length, 1)
})

test('2 CNPJs, entrada manual com sucesso: o CNPJ escolhido volta vazio para a próxima entrada', async () => {
  await montar([], DOIS_CNPJS)
  await preencherEntradaManual()
  await preencher(campoDoCnpj(), 'cn2')
  await clicar(botao('Registrar entrada'))
  await esperar(() => enviados.length === 1 && !botao('Registrando'))
  assert.equal(enviados[0].action, 'manual')
  assert.equal(campoDoCnpj()?.value, '')
})

test('2 CNPJs, nota com peças com sucesso: o CNPJ escolhido volta vazio para a próxima entrada', async () => {
  await montar([], DOIS_CNPJS)
  await carregarXml(notaXml('444', ['TESTE0000GG000003'], true), 1)
  await carregarPlanilha(PLANILHA)
  await escolherLoja()
  await preencher(campoDoCnpj(), 'cn1')
  await esperar(() => botao('Registrar entrada')?.textContent?.trim() === 'Registrar entrada (7 motos e 1 peça)')
  await clicar(botao('Registrar entrada'))
  await esperar(() => enviados.length === 1 && !botao('Registrando'))
  assert.equal(enviados[0].action, 'nota')
  assert.equal(campoDoCnpj()?.value, '')
})

test('2 CNPJs, planilha: Limpar tira o erro do comprador que já apareceu', async () => {
  await montar([], DOIS_CNPJS)
  await carregarPlanilha(PLANILHA)
  await escolherLoja()
  await clicar(botao('Registrar entrada'))
  assert.ok(erroDoCnpj(), 'o erro aparece antes do Limpar')
  await clicar(botao('Limpar'))
  assert.ok(campoDoCnpj(), 'com a lista vazia o campo continua na tela')
  assert.ok(!erroDoCnpj(), 'Limpar tira o erro')
})

test('2 CNPJs, planilha: lista só de XML tira o erro, e a lista mista de volta não o repete sem novo Registrar', async () => {
  await montar([], DOIS_CNPJS)
  await carregarPlanilha(PLANILHA)
  await escolherLoja()
  await clicar(botao('Registrar entrada'))
  assert.ok(erroDoCnpj(), 'o erro aparece antes')
  await clicar(botao('Limpar'))
  await carregarXml(notaXml('555', ['TESTE0000GG000010']), 1)
  assert.ok(!campoDoCnpj(), 'lista só de XML: sem campo')
  await carregarPlanilha(PLANILHA)
  await carregarXml(notaXml('666', ['TESTE0000GG000011']), 8)
  assert.ok(campoDoCnpj(), 'lista mista: o campo volta')
  assert.ok(!erroDoCnpj(), 'o erro não volta sem novo Registrar')
  await clicar(botao('Registrar entrada'))
  assert.ok(erroDoCnpj(), 'um novo Registrar sem escolha mostra o erro de novo')
  assert.equal(enviados.length, 0)
})

// Nota com peças e nenhuma moto: sem <det> de moto e sem infCpl.
const notaSoDePecas = (nNF: string) => `<?xml version="1.0"?><nfeProc><NFe><infNFe Id="NFe${nNF.padStart(44, '0')}"><ide><nNF>${nNF}</nNF></ide>` +
  `<emit><CNPJ>00000000000191</CNPJ><xNome>Fabrica Teste</xNome></emit>${detPeca}</infNFe></NFe></nfeProc>`

async function carregarNotaSoDePecas(nNF: string) {
  await enviarArquivos('input[accept=".xml"]', [new dom.window.File([notaSoDePecas(nNF)], 'nota.xml', { type: 'text/xml' })])
  await esperar(() => botao('Registrar entrada')?.textContent?.trim() === 'Registrar entrada (0 motos e 1 peça)')
}

test('2 CNPJs, lista vazia e nota só com peças: o aviso de XML fica no lugar do campo', async () => {
  await montar([], DOIS_CNPJS)
  await escolherLoja()
  await carregarNotaSoDePecas('777')
  assert.ok(!campoDoCnpj(), 'sem campo: a nota de peças não tem moto para escolher')
  assert.ok(textoDaTela().includes(NOTA_CNPJ_XML), 'o aviso aparece no lugar do campo')
})

test('2 CNPJs, nota só com peças: o registro não leva o comprador escolhido antes do aviso', async () => {
  await montar([], DOIS_CNPJS)
  await escolherLoja()
  await preencher(campoDoCnpj(), 'cn2')
  await carregarNotaSoDePecas('777')
  await clicar(botao('Registrar entrada'))
  await esperar(() => enviados.length === 1)
  assert.equal(enviados[0].action, 'nota')
  assert.equal('cnpjComprador' in enviados[0].dados, false)
})

// ── CD (#631, PR4, ADR-0030): o servidor recusa peça no CD; a tela avisa antes, sem travar o botão ──
const COM_CD = [{ id: 'l1', nome: 'Loja Centro', tipo: 'loja' }, { id: 'cd', nome: 'CD Centro', tipo: 'cd' }]
const AVISO_NOTA_NO_CD = 'O CD só recebe motos. Marque as peças como "Não dar entrada" ou escolha uma loja.'
const AVISO_PLANILHA_NO_CD = 'O CD só recebe motos. Para dar entrada em peças, escolha uma loja.'
const avisoNaTela = (texto: string) => [...document.querySelectorAll('p')].find(p => p.textContent?.trim() === texto)

const naoDarEntrada = () => [...document.querySelectorAll<HTMLInputElement>('input[type=radio]')]
  .find(r => r.closest('label')?.textContent?.includes('Não dar entrada'))

async function notaComPecaNoDestino(destino: string) {
  await montar([], [], COM_CD)
  await carregarXml(notaXml('900', ['TESTE0000GG000050'], true), 1)
  await escolherLoja(destino)
  await esperar(() => textoDaTela().includes('Peças e acessórios da nota (1)'))
}

test('nota com peça a lançar e destino CD: o aviso aparece junto da conferência, e o botão não trava', async () => {
  await notaComPecaNoDestino('cd')
  assert.ok(avisoNaTela(AVISO_NOTA_NO_CD), 'o aviso aparece')
  assert.equal(botao('Registrar entrada')?.hasAttribute('disabled'), false, 'o botão segue habilitado: o servidor é quem recusa')
})

test('nota com peça e destino loja comum: sem aviso', async () => {
  await notaComPecaNoDestino('l1')
  assert.equal(avisoNaTela(AVISO_NOTA_NO_CD), undefined)
})

test('nota com peça e destino CD: o aviso some quando a peça vai para "Não dar entrada", e volta se ela voltar', async () => {
  await notaComPecaNoDestino('cd')
  await clicar(naoDarEntrada())
  assert.equal(avisoNaTela(AVISO_NOTA_NO_CD), undefined, 'todas as linhas em Não dar entrada: sem aviso')
  await clicar([...document.querySelectorAll<HTMLInputElement>('input[type=radio]')].find(r => r.closest('label')?.textContent?.includes('Peça do catálogo')))
  assert.ok(avisoNaTela(AVISO_NOTA_NO_CD), 'a linha voltou a entrar: o aviso volta')
})

test('nota só com motos e destino CD: sem aviso de peça', async () => {
  await montar([], [], COM_CD)
  await carregarXml(notaXml('901', ['TESTE0000GG000051']), 1)
  await escolherLoja('cd')
  assert.equal(avisoNaTela(AVISO_NOTA_NO_CD), undefined)
  assert.equal(avisoNaTela(AVISO_PLANILHA_NO_CD), undefined)
})

async function planilhaDePecasNoDestino(destino: string) {
  await montar([], [], COM_CD)
  await escolherLoja(destino)
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['CÓDIGO', 'DESCRIÇÃO', 'QUANTIDADE'], ['C1', 'Carregador', 1]]), 'Peças')
  const arquivo = new dom.window.File([XLSX.write(wb, { type: 'array', bookType: 'xlsx' })], 'pecas.xlsx')
  const entradas = [...document.querySelectorAll<HTMLInputElement>('input[accept=".xlsx,.xls"]')]
  const { act } = await import('react')
  const input = entradas.at(-1)
  assert.ok(input, 'a planilha de peças é o último campo de arquivo')
  Object.defineProperty(input, 'files', { value: [arquivo], configurable: true })
  await act(async () => { input.dispatchEvent(new dom.window.Event('change', { bubbles: true })) })
  await esperar(() => textoDaTela().includes('Peças e acessórios da planilha (1)'))
}

test('planilha de peças com itens e destino CD: o aviso aparece, e o botão não trava', async () => {
  await planilhaDePecasNoDestino('cd')
  assert.ok(avisoNaTela(AVISO_PLANILHA_NO_CD), 'o aviso aparece')
  assert.equal(botao('Registrar entrada (1 peças)')?.hasAttribute('disabled'), false)
})

test('planilha de peças com itens e destino loja comum: sem aviso', async () => {
  await planilhaDePecasNoDestino('l1')
  assert.equal(avisoNaTela(AVISO_PLANILHA_NO_CD), undefined)
})

test('planilha de peças e destino CD, sem itens carregados: sem aviso', async () => {
  await montar([], [], COM_CD)
  await escolherLoja('cd')
  assert.equal(avisoNaTela(AVISO_PLANILHA_NO_CD), undefined)
})
