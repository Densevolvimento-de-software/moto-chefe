import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { conferirMesCorrente, conferirVendedoresDoLote, lerLoteDeMetas } from './metas-individuais-lote'

const A = '6f1c2a8e-3b1d-4e7a-9c0f-2d5b8a7e1f00'
const B = '7a2d3b9f-4c2e-4f8b-8d1a-3e6c9b8f2a11'
const C = '8b3e4c0a-5d3f-4a9c-9e2b-4f7d0c9a3b22'
const linha = (usuarioId: string, valor: unknown) => ({ usuarioId, valor })

describe('lote da tela de metas individuais: leitura', () => {
  test('campos de fora da linha (grupo, autor, papel) não entram no pedido: só vendedor e valor saem do navegador', () => {
    const lido = lerLoteDeMetas(2026, 12, [{ usuarioId: A, valor: 1000, grupoId: C, papel: 'admin_geral' }])
    assert.deepEqual(lido, { ok: true, pedidos: [{ usuarioId: A, ano: 2026, mes: 12, valor: 1000 }] })
  })

  test('caminho feliz: cada linha vira um pedido do mês da tela, na mesma ordem', () => {
    assert.deepEqual(lerLoteDeMetas(2026, 12, [linha(A, 120000), linha(B, 90000)]), { ok: true, pedidos: [
      { usuarioId: A, ano: 2026, mes: 12, valor: 120000 },
      { usuarioId: B, ano: 2026, mes: 12, valor: 90000 },
    ] })
  })

  test('valor vazio ou zero vira "sem meta" só para aquele vendedor; os outros valores ficam', () => {
    const lido = lerLoteDeMetas(2026, 12, [linha(A, ''), linha(B, 0), linha(C, 5000)])
    assert.deepEqual(lido, { ok: true, pedidos: [
      { usuarioId: A, ano: 2026, mes: 12, valor: null },
      { usuarioId: B, ano: 2026, mes: 12, valor: null },
      { usuarioId: C, ano: 2026, mes: 12, valor: 5000 },
    ] })
  })

  test('uma linha com valor inválido recusa o lote inteiro: nenhum pedido sai', () => {
    assert.deepEqual(lerLoteDeMetas(2026, 12, [linha(A, 1000), linha(B, -5), linha(C, 2000)]), {
      ok: false, erro: 'Meta inválida: informe um valor em reais, sem negativo',
    })
  })

  test('mês ou ano fora do intervalo recusa o lote', () => {
    assert.deepEqual(lerLoteDeMetas(2026, 13, [linha(A, 1000)]), { ok: false, erro: 'Mês inválido' })
    assert.deepEqual(lerLoteDeMetas(1999, 12, [linha(A, 1000)]), { ok: false, erro: 'Ano inválido' })
  })

  test('campo a mais numa linha não entra: o pedido tem só vendedor, ano, mês e valor', () => {
    const forjada = { usuarioId: A, valor: 1000, grupoId: C, atualizadoPor: 'outro' }
    assert.deepEqual(lerLoteDeMetas(2026, 12, [forjada]), { ok: true, pedidos: [{ usuarioId: A, ano: 2026, mes: 12, valor: 1000 }] })
  })

  test('lote que não é lista, ou repete o mesmo vendedor, recebe "Pedido inválido"', () => {
    assert.deepEqual(lerLoteDeMetas(2026, 12, 'x'), { ok: false, erro: 'Pedido inválido' })
    assert.deepEqual(lerLoteDeMetas(2026, 12, [linha(A, 1000), linha(A, 2000)]), { ok: false, erro: 'Pedido inválido' })
  })

  test('id de vendedor que não é um uuid recebe a frase de vendedor não encontrado', () => {
    assert.deepEqual(lerLoteDeMetas(2026, 12, [linha('nao-e-uuid', 1000)]), { ok: false, erro: 'Vendedor não encontrado' })
  })
})

describe('lote da tela de metas individuais: conferência dos vendedores', () => {
  test('todos os vendedores do lote são do grupo: o lote segue', () => {
    const lido = lerLoteDeMetas(2026, 12, [linha(A, 1000), linha(B, 2000)])
    assert.ok(lido.ok)
    assert.deepEqual(conferirVendedoresDoLote(lido.pedidos, [A, B, C]), { ok: true })
  })

  test('um vendedor que não é do grupo (outra Conta ou inexistente) recusa o lote com a mesma frase', () => {
    const lido = lerLoteDeMetas(2026, 12, [linha(A, 1000), linha(C, 2000)])
    assert.ok(lido.ok)
    assert.deepEqual(conferirVendedoresDoLote(lido.pedidos, [A, B]), { ok: false, erro: 'Vendedor não encontrado' })
  })
})

describe('lote da tela de metas individuais: só o mês corrente', () => {
  test('o mês corrente de Brasília passa', () => {
    assert.deepEqual(conferirMesCorrente({ ano: 2026, mes: 12 }, { ano: 2026, mes: 12 }), { ok: true })
  })

  test('mês anterior, mês seguinte e o mesmo mês de outro ano são recusados com a mesma frase', () => {
    const frase = { ok: false, erro: 'Só dá para gravar a meta do mês corrente' }
    assert.deepEqual(conferirMesCorrente({ ano: 2026, mes: 11 }, { ano: 2026, mes: 12 }), frase)
    assert.deepEqual(conferirMesCorrente({ ano: 2027, mes: 1 }, { ano: 2026, mes: 12 }), frase)
    assert.deepEqual(conferirMesCorrente({ ano: 2025, mes: 12 }, { ano: 2026, mes: 12 }), frase)
  })
})
