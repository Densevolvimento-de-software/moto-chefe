// Regra pura da tela Liberação gradual (#364, B1): o que cada função mostra, como a lista filtra e o que a
// confirmação diz antes de gravar. Sem banco e sem React.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  agruparPorConta, EFEITO_DO_GRUPO, opcoesDeConta, filtrarGrupos, veGrupo,
  diasEmTodos, haDias, nomeLegivel, separarSobras,
  ESTADO_DO_PEDIDO, estadoNaTela, filtrarFuncoes, montarFuncoes, NOME_DO_ESTADO, situacao, textoDaConfirmacao,
  type FuncaoDaTela, type GrupoDaTela,
} from './liberacao-gradual-tela'
import { CHAVE_DOS_TESTES } from '@/test/semear-liberacao'
import type { LinhaLiberacao } from './liberacao-gradual-regra'

const AGORA = new Date('2026-12-01T15:00:00Z')
const LISTA = [
  { chave: CHAVE_DOS_TESTES, nome: 'Agenda nova' },
] as const
const f = (estado: FuncaoDaTela['estado'], marcados = 0, nome = 'Agenda de entregas'): FuncaoDaTela =>
  ({ chave: CHAVE_DOS_TESTES, nome, estado, idsMarcados: Array.from({ length: marcados }, (_, i) => `g${i}`), diasEmTodos: null })

test('função da lista do código sem linha no banco aparece desligada', () => {
  assert.deepEqual(montarFuncoes(LISTA, new Map(), new Set(), new Map(), AGORA), [{ chave: CHAVE_DOS_TESTES, nome: 'Agenda nova', estado: 'desligada', idsMarcados: [], diasEmTodos: null }])
})

test('grupos marcados contam só os que estão na lista da tela (inativo ou de Conta desativada fica fora)', () => {
  const linha: LinhaLiberacao = { estado: 'escolhidos', gruposEscolhidos: ['g1', 'g2', 'g-inativo'] }
  const [funcao] = montarFuncoes(LISTA, new Map([[CHAVE_DOS_TESTES, linha]]), new Set(['g1', 'g2', 'g3']), new Map(), AGORA)
  assert.equal(funcao.estado, 'escolhidos')
  assert.deepEqual(funcao.idsMarcados, ['g1', 'g2'])
})

test('estado na tela: todos; alguns só com grupo marcado; "escolhidos" vazio e desligada dizem ninguém', () => {
  assert.equal(estadoNaTela(f('todos')), 'todos')
  assert.equal(estadoNaTela(f('escolhidos', 3)), 'alguns')
  assert.equal(estadoNaTela(f('escolhidos', 0)), 'ninguem')
  assert.equal(estadoNaTela(f('desligada')), 'ninguem')
})

test('situação com as palavras do briefing: nunca "chave", "órfã" nem "escolhidos"', () => {
  assert.equal(situacao(f('desligada'), 30), 'Ninguém vê ainda')
  assert.equal(situacao(f('escolhidos', 0), 30), 'Ninguém vê ainda')
  assert.equal(situacao(f('todos'), 30), 'Todos veem')
  assert.equal(situacao(f('escolhidos', 4), 30), '4 de 30 grupos veem')
  assert.equal(situacao(f('escolhidos', 1), 30), '1 de 30 grupos vê')
  for (const t of Object.values(NOME_DO_ESTADO)) assert.doesNotMatch(t, /chave|órfã|escolhidos/i)
  assert.deepEqual(NOME_DO_ESTADO, { ninguem: 'Ninguém vê ainda', alguns: 'Alguns grupos veem', todos: 'Todos veem' })
})

test('filtro da lista: por estado, por busca sem acento e sem maiúscula, e os dois juntos', () => {
  const lista = [f('todos', 0, 'Pedido com vários itens'), f('escolhidos', 2, 'Agenda de entregas'), f('desligada', 0, 'Função de teste')]
  const nomes = (r: FuncaoDaTela[]) => r.map(x => x.nome)
  assert.deepEqual(nomes(filtrarFuncoes(lista, { estado: '', busca: '' })), ['Pedido com vários itens', 'Agenda de entregas', 'Função de teste'])
  assert.deepEqual(nomes(filtrarFuncoes(lista, { estado: 'alguns', busca: '' })), ['Agenda de entregas'])
  assert.deepEqual(nomes(filtrarFuncoes(lista, { estado: 'ninguem', busca: '' })), ['Função de teste'])
  assert.deepEqual(nomes(filtrarFuncoes(lista, { estado: '', busca: 'FUNCAO' })), ['Função de teste'])
  assert.deepEqual(nomes(filtrarFuncoes(lista, { estado: 'todos', busca: 'agenda' })), [])
})

test('confirmação de ligar para todos: diz o efeito em até 30 segundos e que grupo novo também vê', () => {
  const t = textoDaConfirmacao('todos', f('escolhidos', 4), 30)
  assert.deepEqual(t, {
    titulo: 'Ligar Agenda de entregas para todos?',
    texto: 'Os 30 grupos passam a ver a função em até 30 segundos. Grupo novo também vai ver.',
    botao: 'Ligar para todos', enviando: 'Ligando',
  })
  assert.match(textoDaConfirmacao('todos', f('desligada'), 1).texto, /^O grupo passa a ver a função em até 30 segundos/)
})

test('confirmação de desligar: avisa que os grupos marcados são desmarcados só quando há grupo marcado', () => {
  const comGrupos = textoDaConfirmacao('desligar', f('escolhidos', 4), 30)
  assert.equal(comGrupos.titulo, 'Desligar Agenda de entregas?')
  assert.equal(comGrupos.texto, 'Ninguém mais vê a função, em até 30 segundos. Os grupos ligados hoje são desmarcados.')
  assert.deepEqual([comGrupos.botao, comGrupos.enviando], ['Desligar', 'Desligando'])
  assert.equal(textoDaConfirmacao('desligar', f('todos'), 30).texto, 'Ninguém mais vê a função, em até 30 segundos. Para voltar, é só ligar de novo.')
})

test('cada confirmação pede à action o estado certo', () => {
  assert.deepEqual(ESTADO_DO_PEDIDO, { todos: 'todos', desligar: 'desligada' })
})

test('frase de falha: com motivo do servidor e sem ele, sempre dizendo que nada mudou', async () => {
  const { fraseDaFalha } = await import('./liberacao-gradual-tela')
  assert.equal(fraseDaFalha('Sem permissão'), 'Não deu para salvar: Sem permissão. Nada mudou. Tente de novo.')
  assert.equal(fraseDaFalha('Todos os grupos já veem esta função.'), 'Não deu para salvar: Todos os grupos já veem esta função. Nada mudou. Tente de novo.')
  assert.equal(fraseDaFalha(), 'Não deu para salvar. Nada mudou. Tente de novo.')
})

// ---- Grupos na folha (B2) ----
const G = (id: string, nome: string, contaId: string, contaNome: string): GrupoDaTela => ({ id, nome, contaId, contaNome })
const GRUPOS = [
  G('a1', 'Aurora Litoral', 'A', 'Rede Aurora Motos'), G('a2', 'Aurora Serra', 'A', 'Rede Aurora Motos'),
  G('v1', 'Volt Urbano Centro', 'V', 'Volt Urbano'), G('t1', 'Trilha Verde Sul', 'T', 'Trilha Verde'),
]
const comMarcados = (estado: FuncaoDaTela['estado'], ids: string[]): FuncaoDaTela => ({ chave: CHAVE_DOS_TESTES, nome: 'Agenda', estado, idsMarcados: ids, diasEmTodos: null })
const SEM_FILTRO = { contaId: '', ve: '' as const, busca: '' }
const ids = (gs: GrupoDaTela[]) => gs.map(g => g.id)

test('um grupo vê a função quando ela está em "todos" ou em "escolhidos" com ele marcado', () => {
  assert.equal(veGrupo(comMarcados('todos', []), 'a1'), true)
  assert.equal(veGrupo(comMarcados('escolhidos', ['a1']), 'a1'), true)
  assert.equal(veGrupo(comMarcados('escolhidos', ['a1']), 'a2'), false)
  assert.equal(veGrupo(comMarcados('desligada', ['a1']), 'a1'), false)
})

test('filtro de grupos: por Conta, por quem vê ou não vê, e por busca no nome do grupo ou da Conta', () => {
  const fn = comMarcados('escolhidos', ['a1', 'v1'])
  assert.deepEqual(ids(filtrarGrupos(GRUPOS, fn, SEM_FILTRO)), ['a1', 'a2', 'v1', 't1'])
  assert.deepEqual(ids(filtrarGrupos(GRUPOS, fn, { ...SEM_FILTRO, contaId: 'A' })), ['a1', 'a2'])
  assert.deepEqual(ids(filtrarGrupos(GRUPOS, fn, { ...SEM_FILTRO, ve: 'sim' })), ['a1', 'v1'])
  assert.deepEqual(ids(filtrarGrupos(GRUPOS, fn, { ...SEM_FILTRO, ve: 'nao' })), ['a2', 't1'])
  assert.deepEqual(ids(filtrarGrupos(GRUPOS, fn, { ...SEM_FILTRO, busca: 'SERRA' })), ['a2'])
  assert.deepEqual(ids(filtrarGrupos(GRUPOS, fn, { ...SEM_FILTRO, busca: 'urbano' })), ['v1'], 'acha pelo nome da Conta')
  assert.deepEqual(ids(filtrarGrupos(GRUPOS, fn, { contaId: 'A', ve: 'sim', busca: 'aurora' })), ['a1'])
})

test('com a função em "todos", todo grupo vê: "Só quem não vê" não acha ninguém', () => {
  assert.deepEqual(ids(filtrarGrupos(GRUPOS, comMarcados('todos', []), { ...SEM_FILTRO, ve: 'nao' })), [])
  assert.equal(filtrarGrupos(GRUPOS, comMarcados('todos', []), { ...SEM_FILTRO, ve: 'sim' }).length, 4)
})

test('grupos agrupados por Conta na ordem em que as Contas aparecem; opções do filtro de Conta com o nome', () => {
  const agrupado = agruparPorConta(GRUPOS)
  assert.deepEqual(agrupado.map(c => [c.contaNome, ids(c.grupos)]), [['Rede Aurora Motos', ['a1', 'a2']], ['Volt Urbano', ['v1']], ['Trilha Verde', ['t1']]])
  assert.deepEqual(opcoesDeConta(GRUPOS), [{ id: 'A', nome: 'Rede Aurora Motos' }, { id: 'V', nome: 'Volt Urbano' }, { id: 'T', nome: 'Trilha Verde' }])
  assert.deepEqual(agruparPorConta([]), [])
})

test('a frase do efeito do grupo cita os 30 segundos e que desligar tira a visão', () => {
  assert.equal(EFEITO_DO_GRUPO, 'O grupo que você ligar passa a ver a função em até 30 segundos. Se desligar, ele deixa de ver.')
})

test('filtro de quem vê: o grupo que acabou de ser mexido (em foco) fica na lista mesmo fora do filtro; os outros filtros valem', () => {
  const fn = comMarcados('escolhidos', ['a1'])
  const emFoco = new Set(['a2', 't1'])
  assert.deepEqual(ids(filtrarGrupos(GRUPOS, fn, { ...SEM_FILTRO, ve: 'sim' }, emFoco)), ['a1', 'a2', 't1'], 'a2 e t1 não veem, mas estão em foco')
  assert.deepEqual(ids(filtrarGrupos(GRUPOS, fn, { ...SEM_FILTRO, ve: 'nao' }, new Set(['a1']))), ['a1', 'a2', 'v1', 't1'])
  assert.deepEqual(ids(filtrarGrupos(GRUPOS, fn, { contaId: 'A', ve: 'sim', busca: '' }, emFoco)), ['a1', 'a2'], 'a Conta continua valendo')
  assert.deepEqual(ids(filtrarGrupos(GRUPOS, fn, { ...SEM_FILTRO, ve: 'sim', busca: 'serra' }, emFoco)), ['a2'], 'a busca continua valendo')
})

// ---- #365: há quantos dias em "todos" e o que saiu do código ----
const dias = (n: number) => new Date(AGORA.getTime() - n * 86_400_000)

test('dias em "todos": dias inteiros de Brasília, não de UTC, e nunca negativo', () => {
  assert.equal(diasEmTodos(dias(12), AGORA), 12)
  assert.equal(diasEmTodos(AGORA, AGORA), 0)
  assert.equal(diasEmTodos(dias(1), AGORA), 1)
  // 19/11 às 23h30 em Brasília é 02h30 de 20/11 em UTC: no dia 21/11 já são 2 dias, e a conta em UTC daria 1.
  assert.equal(diasEmTodos(new Date('2026-11-20T02:30:00Z'), new Date('2026-11-21T12:00:00Z')), 2)
  // O outro lado da virada: às 23h30 de Brasília de 21/11 já é 22/11 em UTC, e o dia de hoje ainda é 21/11.
  assert.equal(diasEmTodos(new Date('2026-11-20T12:00:00Z'), new Date('2026-11-22T02:30:00Z')), 1)
  assert.equal(diasEmTodos(new Date('2026-12-05T12:00:00Z'), AGORA), 0)
})

test('"há N dias": desde hoje, há 1 dia, há N dias', () => {
  assert.equal(haDias(0), 'desde hoje')
  assert.equal(haDias(1), 'há 1 dia')
  assert.equal(haDias(12), 'há 12 dias')
})

test('situação em "todos" traz os dias; fora de "todos" não há contagem', () => {
  assert.equal(situacao({ ...f('todos'), diasEmTodos: 12 }, 30), 'Todos veem, há 12 dias')
  assert.equal(situacao({ ...f('todos'), diasEmTodos: 0 }, 30), 'Todos veem, desde hoje')
  assert.equal(situacao({ ...f('todos'), diasEmTodos: 1 }, 30), 'Todos veem, há 1 dia')
  assert.equal(situacao({ ...f('escolhidos', 4), diasEmTodos: null }, 30), '4 de 30 grupos veem')
  assert.equal(situacao(f('desligada'), 30), 'Ninguém vê ainda')
})

test('montarFuncoes: dias só no estado "todos"; desligada e escolhidos com "desde" antigo ficam sem contagem', () => {
  const desde = new Map([[CHAVE_DOS_TESTES, dias(12)]])
  const com = (linha: LinhaLiberacao) => montarFuncoes(LISTA, new Map([[CHAVE_DOS_TESTES, linha]]), new Set(), desde, AGORA)[0].diasEmTodos
  assert.equal(com({ estado: 'todos', gruposEscolhidos: [] }), 12)
  assert.equal(com({ estado: 'escolhidos', gruposEscolhidos: [] }), null)
  assert.equal(com({ estado: 'desligada', gruposEscolhidos: [] }), null)
})

test('nome legível da função que saiu do código: derivado da chave', () => {
  assert.equal(nomeLegivel('checklist_revisao'), 'Checklist revisao')
  assert.equal(nomeLegivel('simulador_parcelas_v1'), 'Simulador parcelas v1')
})

test('sobras: só o que o banco tem e a lista do código não tem, em ordem de chave; sem sobra, lista vazia', () => {
  assert.deepEqual(
    separarSobras(['simulador_parcelas_v1', CHAVE_DOS_TESTES, 'checklist_revisao'], LISTA),
    [{ chave: 'checklist_revisao', nome: 'Checklist revisao' }, { chave: 'simulador_parcelas_v1', nome: 'Simulador parcelas v1' }],
  )
  assert.deepEqual(separarSobras([CHAVE_DOS_TESTES], LISTA), [])
  assert.deepEqual(separarSobras([], LISTA), [])
})
