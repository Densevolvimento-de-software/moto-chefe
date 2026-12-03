import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { lerPedidoDeMeta, montarLinhasDoMes, podeDefinirMetas } from './metas-individuais'

const USUARIO = '6f1c2a8e-3b1d-4e7a-9c0f-2d5b8a7e1f00'
const pedido = (extra: Record<string, unknown> = {}) => ({ usuarioId: USUARIO, ano: 2026, mes: 12, valor: 15000, ...extra })

describe('quem pode definir a meta individual', () => {
  test('admin_geral e admin_socio definem; aux_adm, vendedor, mecânico e cargo não', () => {
    assert.equal(podeDefinirMetas('admin_geral'), true)
    assert.equal(podeDefinirMetas('admin_socio'), true)
    for (const papel of ['aux_adm', 'vendedor', 'mecanico', 'cargo']) assert.equal(podeDefinirMetas(papel), false, papel)
  })
})

describe('leitura do pedido de gravação', () => {
  test('campo a mais no pedido não entra: o resultado tem só usuário, ano, mês e valor', () => {
    const forjado = pedido({ grupoId: '11111111-1111-4111-8111-111111111111', atualizadoPor: 'x', id: 'y', criadoEm: '2000-01-01' })
    assert.deepEqual(lerPedidoDeMeta(forjado), { ok: true, pedido: { usuarioId: USUARIO, ano: 2026, mes: 12, valor: 15000 } })
  })

  test('usuário que não é um id válido recebe a mesma frase de vendedor não encontrado', () => {
    assert.deepEqual(lerPedidoDeMeta(pedido({ usuarioId: 'nao-e-uuid' })), { ok: false, erro: 'Vendedor não encontrado' })
    assert.deepEqual(lerPedidoDeMeta(pedido({ usuarioId: undefined })), { ok: false, erro: 'Vendedor não encontrado' })
  })

  test('valor vazio, nulo ou zero vira "sem meta" (apaga o mês)', () => {
    for (const valor of [null, undefined, '', 0]) {
      assert.deepEqual(lerPedidoDeMeta(pedido({ valor })), { ok: true, pedido: { usuarioId: USUARIO, ano: 2026, mes: 12, valor: null } }, String(valor))
    }
  })

  test('valor abaixo de meio centavo vira "sem meta" (apaga o mês), como o zero, e não chega ao banco como 0', () => {
    for (const valor of [0.004, 0.0049999, Number.MIN_VALUE]) {
      assert.deepEqual(lerPedidoDeMeta(pedido({ valor })), { ok: true, pedido: { usuarioId: USUARIO, ano: 2026, mes: 12, valor: null } }, String(valor))
    }
  })

  test('valor negativo, não numérico ou infinito é recusado', () => {
    for (const valor of [-1, Number.NaN, Number.POSITIVE_INFINITY, 'abc', true]) {
      assert.deepEqual(lerPedidoDeMeta(pedido({ valor })), { ok: false, erro: 'Meta inválida: informe um valor em reais, sem negativo' }, String(valor))
    }
  })

  test('valor com mais de dois decimais arredonda para centavos; acima do limite do banco é recusado', () => {
    assert.deepEqual(lerPedidoDeMeta(pedido({ valor: 1500.456 })), { ok: true, pedido: { usuarioId: USUARIO, ano: 2026, mes: 12, valor: 1500.46 } })
    assert.equal(lerPedidoDeMeta(pedido({ valor: 10_000_000_000 })).ok, false)
  })

  test('ano e mês fora do intervalo são recusados', () => {
    assert.deepEqual(lerPedidoDeMeta(pedido({ ano: 1999 })), { ok: false, erro: 'Ano inválido' })
    assert.deepEqual(lerPedidoDeMeta(pedido({ mes: 13 })), { ok: false, erro: 'Mês inválido' })
    assert.deepEqual(lerPedidoDeMeta(pedido({ mes: '3' })), { ok: false, erro: 'Mês inválido' })
  })

  test('entrada que não é um objeto é pedido inválido', () => {
    assert.deepEqual(lerPedidoDeMeta(null), { ok: false, erro: 'Pedido inválido' })
    assert.deepEqual(lerPedidoDeMeta('x'), { ok: false, erro: 'Pedido inválido' })
  })
})

describe('linhas da tela de metas do mês', () => {
  const vendedores = [{ id: 'v1', nome: 'Ana' }, { id: 'v2', nome: 'Bia' }]

  test('uma linha por vendedor do grupo: meta do mês e já vendido; sem meta fica null e sem venda fica 0', () => {
    const metas = new Map([['v1', 15000]])
    const vendidos = new Map([['v1', 9700]])
    assert.deepEqual(montarLinhasDoMes(vendedores, metas, vendidos), [
      { usuarioId: 'v1', nome: 'Ana', meta: 15000, vendido: 9700 },
      { usuarioId: 'v2', nome: 'Bia', meta: null, vendido: 0 },
    ])
  })

  test('meta ou venda de quem não está na lista do grupo não aparece', () => {
    const metas = new Map([['fora', 8000]])
    const vendidos = new Map([['fora', 500]])
    assert.deepEqual(montarLinhasDoMes(vendedores, metas, vendidos).map(l => l.meta), [null, null])
  })
})
