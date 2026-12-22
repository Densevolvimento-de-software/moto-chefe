import { test } from 'node:test'
import assert from 'node:assert/strict'
import { linhaInicial, problemaDaLinha, avisoDaLinha, resumoDaLinha, paraGravacao, escolherPeca } from './conferencia-pecas'

const item = (p: Partial<{ quantidade: number; unidade: string; cfop: string }> = {}) => ({
  codigo: '26302', nomeXml: 'CAPACETE AZUL &amp; PRETO', nomeLegivel: 'CAPACETE AZUL & PRETO', unidade: p.unidade ?? 'PECAS',
  quantidade: p.quantidade ?? 2, quantidadeInteira: Number.isInteger(p.quantidade ?? 2) && (p.quantidade ?? 2) > 0, custoUnitario: 32.61, ncm: '65069900', cest: '', origem: '1', cfop: p.cfop ?? '6102',
})

// Catálogo da loja como a conferência o recebe (valor em texto, como o banco devolve). A p0 é cadastro antigo com preço zero.
const PECAS = [
  { id: 'p1', nome: 'Capacete azul', valor: '90.00' },
  { id: 'p2', nome: 'Luva', valor: '120.00' },
  { id: 'p0', nome: 'Peça antiga', valor: '0.00' },
]

// NCM, CEST e origem do item seguem na linha de gravação (#992).
const FISCAL = { ncm: '65069900', cest: '', origem: '1' }
const CFOP = '6102'

test('linha com sugestão começa no catálogo; sem sugestão, como peça nova com o nome legível', () => {
  assert.deepEqual(linhaInicial(item(), 'p1', PECAS), { item: item(), quantidade: '2', destino: 'catalogo', pecaId: 'p1', nome: '', preco: '', precoAtual: '90.00', precoPeca: '90.00' })
  assert.deepEqual(linhaInicial(item(), null, PECAS), { item: item(), quantidade: '2', destino: 'nova', pecaId: '', nome: 'CAPACETE AZUL & PRETO', preco: '', precoAtual: '', precoPeca: '' })
})

test('quantidade com decimal vem como está, e a linha fica com problema até corrigir', () => {
  const l = linhaInicial(item({ quantidade: 1.5 }), 'p1', PECAS)
  assert.equal(l.quantidade, '1,5')
  assert.equal(problemaDaLinha(l), 'A quantidade precisa ser um número inteiro maior que zero.')
  assert.equal(problemaDaLinha({ ...l, quantidade: '2' }), null)
})

test('peça nova sem preço, ou do catálogo sem peça escolhida, tem problema; "não dar entrada" nunca tem', () => {
  const nova = linhaInicial(item(), null, PECAS)
  assert.equal(problemaDaLinha(nova), 'Informe o preço de venda da peça nova.')
  assert.equal(problemaDaLinha({ ...nova, preco: '79.90' }), null)
  assert.equal(problemaDaLinha({ ...nova, nome: '  ', preco: '79.90' }), 'Informe o nome da peça nova.')
  assert.equal(problemaDaLinha({ ...nova, destino: 'catalogo' }), 'Escolha a peça do catálogo.')
  assert.equal(problemaDaLinha({ ...nova, destino: 'ignorar', quantidade: '1,5' }), null)
})

test('unidade de caixa ou kit gera aviso, que não impede gravar', () => {
  for (const unidade of ['CX', 'cx', 'KIT', 'CAIXA', 'PCT']) {
    assert.match(avisoDaLinha(linhaInicial(item({ unidade }), 'p1', PECAS)) ?? '', /confira quantas unidades entram/)
  }
  assert.equal(avisoDaLinha(linhaInicial(item({ unidade: 'UN' }), 'p1', PECAS)), null)
})

test('resumo diz o que vai acontecer com a linha', () => {
  const l = linhaInicial(item(), null, PECAS)
  assert.equal(resumoDaLinha(l, 'Loja Centro'), 'Vai cadastrar a peça e somar 2 unidades na Loja Centro.')
  assert.equal(resumoDaLinha({ ...l, destino: 'catalogo', pecaId: 'p1' }, 'Loja Centro', 'Capacete azul'), 'Vai somar 2 unidades em Capacete azul na Loja Centro.')
  assert.equal(resumoDaLinha({ ...l, destino: 'ignorar' }, 'Loja Centro'), 'Esta linha não entra no estoque.')
})

test('para gravar: pula "não dar entrada", converte quantidade e preço, e manda o xProd cru', () => {
  const nova = { ...linhaInicial(item(), null, PECAS), preco: '79.90', nome: ' Capacete azul ' }
  const cat = { ...linhaInicial(item({ quantidade: 4 }), 'p1', PECAS) }
  const fora = { ...linhaInicial(item(), null, PECAS), destino: 'ignorar' as const }
  assert.deepEqual(paraGravacao([nova, cat, fora]), [
    { codigo: '26302', nomeXml: 'CAPACETE AZUL &amp; PRETO', quantidade: 2, custoUnitario: 32.61, fiscal: FISCAL, cfop: CFOP, nova: { nome: 'Capacete azul', valor: 79.9 } },
    { codigo: '26302', nomeXml: 'CAPACETE AZUL &amp; PRETO', quantidade: 4, custoUnitario: 32.61, fiscal: FISCAL, cfop: CFOP, pecaId: 'p1' },
  ])
})

test('preço vem do campo de moeda ("79.90", em reais com ponto); quantidade digitada aceita vírgula ou ponto', () => {
  const nova = { ...linhaInicial(item(), null, PECAS), nome: 'X' }
  const valor = (preco: string) => (paraGravacao([{ ...nova, preco }])[0] as { nova: { valor: number } }).nova.valor
  assert.equal(valor('79.90'), 79.9)
  assert.equal(valor('1234.50'), 1234.5)
  assert.equal(problemaDaLinha({ ...nova, preco: '' }), 'Informe o preço de venda da peça nova.')
  assert.equal(problemaDaLinha({ ...nova, preco: '0.00' }), 'Informe o preço de venda da peça nova.')
  const qtd = (quantidade: string) => paraGravacao([{ ...nova, preco: '10.00', quantidade }])[0].quantidade
  assert.equal(qtd('3'), 3)
  assert.equal(problemaDaLinha({ ...nova, preco: '10.00', quantidade: '1.5' }), 'A quantidade precisa ser um número inteiro maior que zero.')
  assert.equal(problemaDaLinha({ ...nova, preco: '10.00', quantidade: '1,5' }), 'A quantidade precisa ser um número inteiro maior que zero.')
})

// --- Preço de venda da peça do catálogo na entrada (#993) ---
test('preço da peça escolhida: a linha nasce com o preço atual dela; trocar a peça troca o preço, e sem peça fica vazio', () => {
  assert.deepEqual(escolherPeca(PECAS, 'p2'), { pecaId: 'p2', precoAtual: '120.00', precoPeca: '120.00' })
  assert.deepEqual(escolherPeca(PECAS, ''), { pecaId: '', precoAtual: '', precoPeca: '' })
  // A sugestão pelo vínculo pode ser peça fora da lista (inativa): vira peça escolhida sem preço, que não muda.
  assert.deepEqual(escolherPeca(PECAS, 'fora-da-lista'), { pecaId: 'fora-da-lista', precoAtual: '', precoPeca: '' })
})

test('preço não mexido não vai para o servidor, nem escrito de outro jeito ("90" x "90.00")', () => {
  const cat = linhaInicial(item(), 'p1', PECAS)
  assert.equal('valor' in paraGravacao([cat])[0], false)
  assert.equal('valor' in paraGravacao([{ ...cat, precoPeca: '90' }])[0], false)
  assert.equal(problemaDaLinha({ ...cat, precoPeca: '90' }), null)
})

test('preço mexido vai com a peça escolhida, junto do custo da nota', () => {
  const cat = { ...linhaInicial(item(), 'p1', PECAS), precoPeca: '99.90' }
  assert.deepEqual(paraGravacao([cat]), [
    { codigo: '26302', nomeXml: 'CAPACETE AZUL &amp; PRETO', quantidade: 2, custoUnitario: 32.61, fiscal: FISCAL, cfop: CFOP, pecaId: 'p1', valor: 99.9 },
  ])
  assert.equal(problemaDaLinha(cat), null)
})

test('preço da peça do catálogo vazio, zero ou negativo trava a linha com a frase do preço de venda', () => {
  const cat = linhaInicial(item(), 'p1', PECAS)
  for (const precoPeca of ['', '0', '0.00', '-5']) {
    assert.equal(problemaDaLinha({ ...cat, precoPeca }), 'Informe o preço de venda.', `"${precoPeca}"`)
  }
})

test('peça de cadastro antigo com preço zero passa sem mexer, e mexer exige preço maior que zero', () => {
  const velha = linhaInicial(item(), 'p0', PECAS)
  assert.equal(problemaDaLinha(velha), null)
  assert.equal(problemaDaLinha({ ...velha, precoPeca: '' }), null)
  assert.equal('valor' in paraGravacao([velha])[0], false)
  assert.equal(problemaDaLinha({ ...velha, precoPeca: '15.00' }), null)
  assert.equal((paraGravacao([{ ...velha, precoPeca: '15.00' }])[0] as { valor: number }).valor, 15)
})

test('o preço do catálogo não vaza para a peça nova: virar "peça nova" usa o preço da nova, e a nova nunca manda `valor`', () => {
  const l = { ...linhaInicial(item(), 'p1', PECAS), precoPeca: '99.90', preco: '25.00', nome: 'Nova' }
  const [nova] = paraGravacao([{ ...l, destino: 'nova' }])
  assert.deepEqual((nova as { nova: unknown }).nova, { nome: 'Nova', valor: 25 })
  assert.equal('valor' in nova, false)
  assert.equal(problemaDaLinha({ ...l, destino: 'nova', preco: '' }), 'Informe o preço de venda da peça nova.')
})

test('"não dar entrada" ignora o preço mexido', () => {
  assert.equal(problemaDaLinha({ ...linhaInicial(item(), 'p1', PECAS), precoPeca: '', destino: 'ignorar' }), null)
  assert.deepEqual(paraGravacao([{ ...linhaInicial(item(), 'p1', PECAS), precoPeca: '99.90', destino: 'ignorar' }]), [])
})

test('nota de remessa (CFOP 6910 ou 6949) diz no resumo que o custo não muda; compra e "não dar entrada" não dizem', () => {
  const frase = 'Nota de remessa: o custo da peça não muda.'
  for (const cfop of ['6910', '6949']) {
    const l = linhaInicial(item({ cfop }), 'p1', PECAS)
    assert.equal(resumoDaLinha(l, 'Loja Centro', 'Capacete azul'), `Vai somar 2 unidades em Capacete azul na Loja Centro. ${frase}`)
    assert.equal(resumoDaLinha({ ...l, destino: 'nova' }, 'Loja Centro'), `Vai cadastrar a peça e somar 2 unidades na Loja Centro. ${frase}`)
    assert.equal(resumoDaLinha({ ...l, destino: 'ignorar' }, 'Loja Centro'), 'Esta linha não entra no estoque.')
  }
  for (const cfop of ['6102', '6404', '5405', '']) {
    assert.doesNotMatch(resumoDaLinha(linhaInicial(item({ cfop }), 'p1', PECAS), 'Loja Centro', 'X'), /remessa/)
  }
})
