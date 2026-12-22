import { test } from 'node:test'
import assert from 'node:assert/strict'
import { blocosDoSeletor, filtrarBlocos, iniciaisDoGrupo, linhaCinzaDoGrupo, urlAposTrocarGrupo } from './blocos-seletor'

const g = (id: string, contaId: string, extra = {}) => ({ id, nome: id, cor: null, contaId, contaNome: 'Conta ' + contaId, cidade: null, sigla: null, cnpj: '00000000000191', lojas: [] as string[], ...extra })

test('só a própria Conta: um bloco sem título', () => {
  const blocos = blocosDoSeletor([g('a', 'X'), g('b', 'X')], 'X')
  assert.deepEqual(blocos.map(b => b.titulo), [null])
  assert.deepEqual(blocos[0].grupos.map(x => x.id), ['a', 'b'])
})

test('admin_rede com grupo liberado: Sua conta e Acesso concedido, a Conta dona ao lado só no de fora', () => {
  const blocos = blocosDoSeletor([g('liberado', 'Y'), g('casa', 'X')], 'X')
  assert.deepEqual(blocos.map(b => b.titulo), ['Sua conta', 'Acesso concedido'])
  assert.deepEqual(blocos[0].grupos.map(x => [x.id, x.mostrarConta]), [['casa', false]])
  assert.deepEqual(blocos[1].grupos.map(x => [x.id, x.mostrarConta]), [['liberado', true]])
})

test('admin_geral (sem Conta): um bloco por Conta, em ordem de nome', () => {
  const blocos = blocosDoSeletor([g('b1', 'B', { contaNome: 'Beta' }), g('a1', 'A', { contaNome: 'Alfa' }), g('b2', 'B', { contaNome: 'Beta' })], null)
  assert.deepEqual(blocos.map(b => [b.titulo, b.grupos.map(x => x.id)]), [['Alfa', ['a1']], ['Beta', ['b1', 'b2']]])
  const soUm = blocosDoSeletor([g('Ipatinga', 'I', { contaNome: 'Ipatinga' })], null)
  assert.equal(soUm[0].titulo, 'Ipatinga', 'Conta de um grupo com o mesmo nome também leva título: sem ele, parece da Conta de cima')
  assert.ok(blocos.every(b => b.grupos.every(x => !x.mostrarConta)), 'a Conta já está no título')
})

test('busca por nome, Conta, cidade ou parte do CNPJ, sem acento; bloco vazio some', () => {
  const blocos = blocosDoSeletor([
    g('Ipatinga', 'A', { contaNome: 'Rede', cidade: 'Ipatinga' }),
    g('Teófilo Otoni', 'B', { contaNome: 'Vale', cnpj: '12345678000199' }),
  ], null)
  const ids = (q: string) => filtrarBlocos(blocos, q).flatMap(b => b.grupos.map(x => x.id))
  assert.deepEqual(ids('teofilo'), ['Teófilo Otoni'])
  assert.deepEqual(ids('rede'), ['Ipatinga'])
  assert.deepEqual(ids('IPAT'), ['Ipatinga'])
  assert.deepEqual(ids('12.345'), ['Teófilo Otoni'])
  const comLoja = blocosDoSeletor([g('Sul de Minas', 'S', { cidade: 'Pouso Alegre', lojas: ['Varginha', 'Lavras'] })], null)
  assert.deepEqual(filtrarBlocos(comLoja, 'varg').flatMap(b => b.grupos.map(x => x.id)), ['Sul de Minas'], 'acha pelo nome da loja')
  assert.deepEqual(ids(''), ['Ipatinga', 'Teófilo Otoni'])
  assert.deepEqual(filtrarBlocos(blocos, 'zzz'), [])
})

// #632: o grupo pode nascer sem CNPJ (0253). Ele segue achado pelo nome e não aparece na busca por números.
test('grupo sem CNPJ: a busca por números não quebra nem o acha; pelo nome ele segue achado', () => {
  const blocos = blocosDoSeletor([g('Novo', 'A', { cnpj: null }), g('Antigo', 'A', { cnpj: '12345678000199' })], null)
  const ids = (q: string) => filtrarBlocos(blocos, q).flatMap(b => b.grupos.map(x => x.id))
  assert.deepEqual(ids('12.345'), ['Antigo'])
  assert.deepEqual(ids('nov'), ['Novo'])
})

test('iniciais: duas palavras; uma palavra, duas letras; número no fim entra', () => {
  assert.equal(iniciaisDoGrupo('LOOP - Contagem'), 'LC')
  assert.equal(iniciaisDoGrupo('caratinga'), 'CA')
  assert.equal(iniciaisDoGrupo('Coronel Fabriciano 2'), 'CF2')
  assert.equal(iniciaisDoGrupo('Grupo Teste BH'), 'GB')
  assert.equal(iniciaisDoGrupo('Grupo Teste 292'), 'GT', 'número longo fica de fora')
})

// #691: com sigla, a linha cinza é a sigla (mais a loja achada pela busca); sem, segue como antes.
test('linha cinza: com sigla mostra a sigla; sem sigla, a Conta de fora, a loja achada e a cidade', () => {
  const comSigla = { ...g('Sul de Minas', 'S', { sigla: 'SM', cidade: 'Pouso Alegre', lojas: ['Varginha'] }), mostrarConta: true }
  const semSigla = { ...g('Loop', 'L', { cidade: 'Teófilo Otoni', lojas: ['Caratinga'], contaNome: 'Rede' }), mostrarConta: true }
  assert.equal(linhaCinzaDoGrupo(comSigla, ''), 'SM')
  assert.equal(linhaCinzaDoGrupo(comSigla, 'varg'), 'SM, Loja Varginha', 'com sigla, a loja achada pela busca segue')
  const lojaIgualAoGrupo = { ...g('MotoChefe Recife', 'M', { sigla: 'REC', lojas: ['MotoChefe Recife'] }), mostrarConta: false }
  assert.equal(linhaCinzaDoGrupo(lojaIgualAoGrupo, 'rec'), 'REC', 'loja com o nome do grupo não repete na linha')
  assert.equal(linhaCinzaDoGrupo(semSigla, ''), 'Rede, Teófilo Otoni', 'sem sigla: Conta de fora e cidade, como hoje')
  assert.equal(linhaCinzaDoGrupo(semSigla, 'cara'), 'Rede, Loja Caratinga', 'sem sigla: a loja achada pela busca segue')
})

test('busca acha o grupo pela sigla, sem acento nem maiúscula', () => {
  const blocos = blocosDoSeletor([g('Sul de Minas', 'S', { sigla: 'SM' }), g('Loop', 'L')], null)
  const ids = (q: string) => filtrarBlocos(blocos, q).flatMap(b => b.grupos.map(x => x.id))
  assert.deepEqual(ids('sm'), ['Sul de Minas'])
  assert.deepEqual(ids('Sm'), ['Sul de Minas'])
  assert.deepEqual(ids('loo'), ['Loop'], 'sem sigla, a busca segue pelo nome')
})

// #981: a query string guarda ids de loja e de mecânico do grupo anterior. A entrada é um URL
// completo, com query e hash, que é o que o navegador tem na hora da troca.
test('depois de trocar de grupo, a URL é só o caminho da tela', () => {
  const tela = (endereco: string) => urlAposTrocarGrupo(new URL(`http://localhost${endereco}`))
  assert.equal(tela('/ordens-servico?loja=11111111-1111-1111-1111-111111111111&mecanico=22222222-2222-2222-2222-222222222222#x'), '/ordens-servico')
  assert.equal(tela('/dashboard'), '/dashboard')
  assert.equal(tela('/vendas/abc?aba=nf'), '/vendas/abc', 'tela de registro mantém o caminho, como antes')
})
