import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  dataPadraoDoRelatorio,
  filtrarPorConciliacao,
  listaDoParametro,
  lojasDoFiltro,
  lojasPermitidas,
  podeImprimirRelatorioVendas,
  totalDoRelatorio,
} from './vendas-relatorio'

describe('podeImprimirRelatorioVendas', () => {
  test('admin geral, sócio (e o admin de rede, que chega como sócio) e aux_adm imprimem', () => {
    assert.equal(podeImprimirRelatorioVendas('admin_geral'), true)
    assert.equal(podeImprimirRelatorioVendas('admin_socio'), true)
    assert.equal(podeImprimirRelatorioVendas('aux_adm'), true)
  })

  test('vendedor e mecânico não imprimem, mesmo podendo abrir a lista de vendas', () => {
    assert.equal(podeImprimirRelatorioVendas('vendedor'), false)
    assert.equal(podeImprimirRelatorioVendas('mecanico'), false)
    assert.equal(podeImprimirRelatorioVendas(''), false)
  })
})

describe('lojasDoFiltro', () => {
  const permitidas = ['loja-a', 'loja-b']

  test('sem loja na URL ou com loja vazia, vale tudo o que a pessoa pode ver', () => {
    assert.deepEqual(lojasDoFiltro(undefined, permitidas), permitidas)
    assert.deepEqual(lojasDoFiltro('', permitidas), permitidas)
  })

  test('loja permitida na URL restringe a consulta; várias lojas permitidas valem juntas', () => {
    assert.deepEqual(lojasDoFiltro('loja-a', permitidas), ['loja-a'])
    assert.deepEqual(lojasDoFiltro('loja-a,loja-b', permitidas), ['loja-a', 'loja-b'])
  })

  test('loja fora das permitidas, sozinha ou misturada, cai nas permitidas: a URL não abre outra loja', () => {
    assert.deepEqual(lojasDoFiltro('loja-de-outra-conta', permitidas), permitidas)
    assert.deepEqual(lojasDoFiltro('loja-a,loja-de-outra-conta', permitidas), permitidas)
  })
})

describe('listaDoParametro', () => {
  test('separa a lista da URL por vírgula e ignora vazio', () => {
    assert.deepEqual(listaDoParametro('pendente,parcial'), ['pendente', 'parcial'])
    assert.deepEqual(listaDoParametro(''), [])
    assert.deepEqual(listaDoParametro(undefined), [])
  })
})

describe('filtrarPorConciliacao', () => {
  const pendente = { id: 'v1', valor: '1000', pagamentos: [], conciliadoValor: 0, pixConciliadoValor: 0, statusConciliacao: 'pendente' }
  const conciliada = { id: 'v2', valor: '1000', pagamentos: [], conciliadoValor: 0, pixConciliadoValor: 0, statusConciliacao: 'aprovado' }

  test('sem filtro, devolve todas as vendas', () => {
    assert.deepEqual(filtrarPorConciliacao([pendente, conciliada], []).map(v => v.id), ['v1', 'v2'])
  })

  test('com filtro, devolve só as vendas no status pedido (o mesmo cálculo da tabela da lista)', () => {
    assert.deepEqual(filtrarPorConciliacao([pendente, conciliada], ['pendente']).map(v => v.id), ['v1'])
    assert.deepEqual(filtrarPorConciliacao([pendente, conciliada], ['conciliada']).map(v => v.id), ['v2'])
  })
})

describe('totalDoRelatorio', () => {
  test('soma o valor das linhas impressas, com o valor em texto do banco', () => {
    assert.equal(totalDoRelatorio([{ valor: '100.50' }, { valor: '20' }]), 120.5)
    assert.equal(totalDoRelatorio([]), 0)
  })
})

describe('dataPadraoDoRelatorio', () => {
  test('recua 30 dias a partir do dia recebido e devolve yyyy-mm-dd', () => {
    assert.equal(dataPadraoDoRelatorio(new Date('2026-12-03T12:00:00Z')), '2026-11-03')
  })
})

describe('lojasPermitidas', () => {
  const doGrupo = ['loja-a', 'loja-b']

  test('admin geral e sócio veem todas as lojas do grupo ativo', () => {
    assert.deepEqual(lojasPermitidas({ papel: 'admin_geral', lojaId: null }, doGrupo), doGrupo)
    assert.deepEqual(lojasPermitidas({ papel: 'admin_socio', lojaId: null }, doGrupo), doGrupo)
  })

  test('aux_adm vê só a própria loja, mesmo com o grupo inteiro na lista', () => {
    assert.deepEqual(lojasPermitidas({ papel: 'aux_adm', lojaId: 'loja-b' }, doGrupo), ['loja-b'])
  })

  test('usuário sem loja e sem papel de admin não vê nenhuma loja', () => {
    assert.deepEqual(lojasPermitidas({ papel: 'aux_adm', lojaId: null }, doGrupo), [])
  })
})
