import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  dataPadraoDoRelatorio,
  filtrosDaLista,
  filtrarPorConciliacao,
  listaDoParametro,
  lojasDaListaDeVendas,
  escolhaDoChipDeLojas,
  lojasPermitidas,
  podeImprimirRelatorioVendas,
  TODAS_AS_LOJAS,
  totalDoRelatorio,
  veTodasAsLojas,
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

  test('com filtro, devolve só as vendas do status pedido, em dois casos', () => {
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

  test('aux_adm escolhe qualquer loja da lista do próprio grupo, como o estoque (459, 02/12)', () => {
    assert.deepEqual(lojasPermitidas({ papel: 'aux_adm', lojaId: 'loja-b' }, doGrupo), doGrupo)
  })

  test('vendedor vê só a própria loja, mesmo com o grupo inteiro na lista', () => {
    assert.deepEqual(lojasPermitidas({ papel: 'vendedor', lojaId: 'loja-b' }, doGrupo), ['loja-b'])
  })

  test('usuário sem loja e sem papel de admin nem aux_adm não vê nenhuma loja', () => {
    assert.deepEqual(lojasPermitidas({ papel: 'vendedor', lojaId: null }, doGrupo), [])
  })
})

describe('filtrosDaLista', () => {
  const agora = new Date('2026-12-03T12:00:00Z')
  const permitidas = ['loja-a', 'loja-b']

  test('sem período na URL, começa 30 dias antes de hoje', () => {
    assert.equal(filtrosDaLista({}, permitidas, agora).dataInicio, '2026-11-03')
  })

  test('com período na URL, usa o período da URL', () => {
    const f = filtrosDaLista({ de: '2026-10-01', ate: '2026-10-31' }, permitidas, agora)
    assert.equal(f.dataInicio, '2026-10-01')
    assert.equal(f.dataFim, '2026-10-31')
  })

  test('a loja vem da lista já escolhida; modelo e vendedor saem da URL', () => {
    const f = filtrosDaLista({ modelo: 'm1,m2', vendedor: 'v1' }, permitidas, agora)
    assert.deepEqual(f.lojaId, permitidas)
    assert.deepEqual(f.modeloId, ['m1', 'm2'])
    assert.deepEqual(f.vendedorId, ['v1'])
  })
})

describe('lojasDaListaDeVendas', () => {
  test('a escolha do chip vale', () => {
    assert.deepEqual(lojasDaListaDeVendas(['loja-irma'], 'loja-propria', ['loja-propria', 'loja-irma']), ['loja-irma'])
  })
  test('sem escolha, o padrão do chip é a própria loja: a lista não traz o grupo inteiro', () => {
    assert.deepEqual(lojasDaListaDeVendas([], 'loja-propria', ['loja-propria', 'loja-irma']), ['loja-propria'])
  })
  test('"Todas as lojas" na escolha é o escopo inteiro, mesmo com a própria loja como padrão', () => {
    assert.deepEqual(lojasDaListaDeVendas([TODAS_AS_LOJAS], 'loja-propria', ['loja-propria', 'loja-irma']), ['loja-propria', 'loja-irma'])
  })
  test('sem escolha e sem padrão (admin), vale o escopo inteiro', () => {
    assert.deepEqual(lojasDaListaDeVendas([], null, ['loja-a', 'loja-b']), ['loja-a', 'loja-b'])
  })
  test('"todas" junto de uma loja escolhida vence: a lista é o escopo inteiro', () => {
    assert.deepEqual(lojasDaListaDeVendas([TODAS_AS_LOJAS, 'loja-irma'], 'loja-propria', ['loja-propria', 'loja-irma']), ['loja-propria', 'loja-irma'])
  })
})

describe('veTodasAsLojas', () => {
  test('sócio, admin e aux_adm veem as lojas do escopo inteiro', () => {
    assert.equal(veTodasAsLojas('admin_geral'), true)
    assert.equal(veTodasAsLojas('admin_socio'), true)
    assert.equal(veTodasAsLojas('aux_adm'), true)
  })
  test('vendedor e mecânico ficam na própria loja', () => {
    assert.equal(veTodasAsLojas('vendedor'), false)
    assert.equal(veTodasAsLojas('mecanico'), false)
  })
})

describe('escolhaDoChipDeLojas', () => {
  test('escolher "Todas as lojas" deixa só ela, mesmo com uma loja marcada', () => {
    assert.deepEqual(escolhaDoChipDeLojas(['loja-propria'], ['loja-propria', TODAS_AS_LOJAS]), [TODAS_AS_LOJAS])
  })
  test('escolher uma loja com "Todas" marcada tira "Todas"', () => {
    assert.deepEqual(escolhaDoChipDeLojas([TODAS_AS_LOJAS], [TODAS_AS_LOJAS, 'loja-irma']), ['loja-irma'])
  })
  test('desmarcar tudo volta a vazio', () => {
    assert.deepEqual(escolhaDoChipDeLojas([TODAS_AS_LOJAS], []), [])
  })
})
