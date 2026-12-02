// Folha do orçamento de peças (#423): regra pura, sem banco nem data atual.
import test from 'node:test'
import assert from 'node:assert/strict'
import { dadosDaFolhaGravada, folhaOrcamentoPecas, linhasDoOrcamento, nomeDoEmitente, totalDoOrcamento, type DadosDaFolha, type PecaDoOrcamento } from './orcamento-pecas'
import type { ItemLinha } from './itens-peca'

const capacete: PecaDoOrcamento = { id: 'p-1', nome: 'Capacete aberto', valor: '189.90', quantidadeEstoque: 3 }
const pneu: PecaDoOrcamento = { id: 'p-2', nome: 'Pneu 3.00-10', valor: '0.10', quantidadeEstoque: 0 }
const pecas = [capacete, pneu]
const item = (campos: Partial<ItemLinha>): ItemLinha => ({ id: 'i', pecaId: 'p-1', quantidade: '1', valor: '', ...campos })
const gestor = { podeDefinirPreco: true }
const vendedor = { podeDefinirPreco: false }

const dados = (campos: Partial<DadosDaFolha> = {}): DadosDaFolha => ({
  razaoSocial: 'Grupo Exemplo Motos Ltda',
  loja: { nome: 'Loja Centro', endereco: 'Rua das Palmeiras, 100' },
  numero: 12,
  hoje: '2026-12-02',
  cliente: 'Maria',
  linhas: linhasDoOrcamento([item({ quantidade: '2' })], pecas, gestor),
  ...campos,
})

test('vendedor orça pelo catálogo mesmo se o estado tiver valor digitado', () => {
  const [linha] = linhasDoOrcamento([item({ valor: '1,00' })], pecas, vendedor)
  assert.equal(linha.unitario, 189.9)
})

test('gestor: valor digitado vence o catálogo', () => {
  const [linha] = linhasDoOrcamento([item({ valor: '150,00', quantidade: '2' })], pecas, gestor)
  assert.deepEqual(linha, { nome: 'Capacete aberto', quantidade: 2, unitario: 150, subtotal: 300 })
})

test('linha sem peça, peça desconhecida ou quantidade zero fica fora', () => {
  const itens = [item({ pecaId: '' }), item({ pecaId: 'outra' }), item({ quantidade: '0' }), item({ pecaId: 'p-2', quantidade: '3' })]
  assert.deepEqual(linhasDoOrcamento(itens, pecas, gestor).map(l => l.nome), ['Pneu 3.00-10'])
})

test('total é a soma dos subtotais, com centavos', () => {
  const linhas = linhasDoOrcamento([item({ pecaId: 'p-2', quantidade: '3' }), item({ pecaId: 'p-2', valor: '0,20' })], pecas, gestor)
  assert.equal(totalDoOrcamento(linhas), 0.5)
})

test('folha traz emitente, loja, endereço, data, cliente, itens, total, validade e aviso', () => {
  const html = folhaOrcamentoPecas(dados())
  for (const trecho of [
    'Grupo Exemplo Motos Ltda', 'Loja Centro', 'Rua das Palmeiras, 100', 'Orçamento de peças', '02/12/2026', 'Maria',
    'Capacete aberto', 'R$ 189,90', 'R$ 379,80', 'Válido por 7 dias, a partir de 02/12/2026', 'Orçamento, não é venda nem reserva de estoque',
  ]) assert.ok(html.replace(/\s/g, ' ').includes(trecho), trecho)
})

test('cliente vazio vira "Não informado"', () => {
  assert.match(folhaOrcamentoPecas(dados({ cliente: '   ' })), /Não informado/)
})

test('sem loja a folha sai sem a linha da loja e do endereço', () => {
  const html = folhaOrcamentoPecas(dados({ loja: null }))
  assert.doesNotMatch(html, /Loja Centro|Rua das Palmeiras/)
  assert.match(html, /Grupo Exemplo Motos Ltda/)
})

test('nome de peça, cliente, emitente e loja saem escapados', () => {
  const ataque = '<script>alert(1)</script>"'
  const html = folhaOrcamentoPecas(dados({
    razaoSocial: ataque, cliente: ataque, loja: { nome: ataque, endereco: ataque },
    linhas: linhasDoOrcamento([item({})], [{ ...capacete, nome: ataque }], gestor),
  }))
  assert.doesNotMatch(html, /<script/)
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;&quot;'))
})

test('folha sem logo, documento, pagamento e sem cor fixa: toda cor é var(--x)', () => {
  const html = folhaOrcamentoPecas(dados())
  assert.doesNotMatch(html, /<img|CPF|CNPJ|pagamento|#[0-9a-f]{3,8}\b|rgb\(|oklch\(|hsl\(/i)
  assert.match(html, /var\(--foreground\)/)
})

test('a folha traz o número do orçamento ao lado da data', () => {
  assert.match(folhaOrcamentoPecas(dados({ numero: 1234 })).replace(/\s+/g, ' '), /Nº 1234 · 02\/12\/2026/)
})

test('valor de 3 casas: o total é a soma do que a folha mostra, linha a linha', () => {
  const linhas = linhasDoOrcamento([item({ valor: '1,005', quantidade: '3' })], pecas, gestor)
  assert.equal(linhas[0].unitario * linhas[0].quantidade, 3)
  assert.equal(linhas[0].subtotal, 3)
  assert.equal(totalDoOrcamento(linhas), 3)
})

test('emitente é a razão social do grupo; sem ela, o nome do grupo', () => {
  assert.equal(nomeDoEmitente({ razaoSocial: 'Grupo Exemplo Ltda', nome: 'Exemplo' }), 'Grupo Exemplo Ltda')
  assert.equal(nomeDoEmitente({ razaoSocial: null, nome: 'Exemplo' }), 'Exemplo')
  assert.equal(nomeDoEmitente({ razaoSocial: '  ', nome: 'Exemplo' }), 'Exemplo')
})

// O mesmo HTML vai para a prévia (celular estreito) e para o papel A4: o CSS tem de servir às duas larguras.
test('folha: em tela estreita o padding encolhe; a coluna Peça não quebra palavra letra a letra', () => {
  const css = folhaOrcamentoPecas(dados()).split('</style>')[0]
  assert.match(css, /@media \(max-width: ?480px\)\s*\{[^}]*body\{padding:16px/)
  assert.doesNotMatch(css, /overflow-wrap:anywhere[^}]*\}\s*th/, 'anywhere deixa a célula encolher até 1 letra')
  assert.match(css, /th,td\{[^}]*overflow-wrap:break-word/)
})

test('folha: o total usa a cor de sucesso do tema (variável), como no protótipo', () => {
  assert.match(folhaOrcamentoPecas(dados()), /\.total td:last-child\{[^}]*color:var\(--success\)/)
})

test('loja com endereço em branco: a folha mostra a loja e não deixa linha vazia', () => {
  const html = folhaOrcamentoPecas(dados({ loja: { nome: 'Loja Centro', endereco: '   ' } }))
  assert.match(html, /Loja Centro/)
  assert.doesNotMatch(html, /<div class="mut">\s*<\/div>/)
})

test('folha em tela estreita: palavra comprida da peça quebra dentro da célula em vez de estourar a tabela', () => {
  const css = folhaOrcamentoPecas(dados()).split('</style>')[0]
  assert.match(css, /@media \(max-width: ?480px\)\s*\{[^@]*td:first-child\{[^}]*overflow-wrap:anywhere/)
})

test('orçamento gravado vira a mesma folha: valores gravados, data da última alteração em Brasília', () => {
  const gravado = {
    numero: 12, razaoSocial: 'Grupo Exemplo Motos Ltda', lojaNome: 'Loja Centro', lojaEndereco: 'Rua das Palmeiras, 100', clienteNome: 'Maria',
    alteradoEm: new Date('2026-12-03T01:30:00Z'), // 22h30 do dia 02 em Brasília
    itens: [{ descricao: 'Capacete aberto', quantidade: 2, valorUnitario: '150.00' }],
  }
  assert.deepEqual(dadosDaFolhaGravada(gravado), dados({ hoje: '2026-12-02', linhas: [{ nome: 'Capacete aberto', quantidade: 2, unitario: 150, subtotal: 300 }] }))
  assert.equal(dadosDaFolhaGravada({ ...gravado, clienteNome: null }).cliente, '')
})
