// Regra pura da gravação da Liberação gradual (#364): o que o servidor lê do pedido e o que decide gravar.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  lerPedidoDeEstado, lerPedidoDeGrupo, lerPedidoDeExclusao, MENSAGEM_FUNCAO_NO_CODIGO, planejarEstado, planejarGrupo,
  MENSAGEM_ESTADO_INVALIDO, MENSAGEM_FUNCAO_NAO_ENCONTRADA, MENSAGEM_GRUPO_NAO_ENCONTRADO,
  MENSAGEM_PEDIDO_INVALIDO, MENSAGEM_TODOS_JA_VEEM,
} from './liberacao-gradual-mudanca'
import { CHAVE_DOS_TESTES } from '@/test/semear-liberacao'
import { FORMATO_DA_CHAVE, LIBERACOES_GRADUAIS } from './liberacao-gradual-lista'
import type { LinhaLiberacao } from './liberacao-gradual-regra'

const CHAVE = CHAVE_DOS_TESTES
const G1 = randomUUID()
const G2 = randomUUID()
const linha = (estado: LinhaLiberacao['estado'], gruposEscolhidos: string[] = []): LinhaLiberacao => ({ estado, gruposEscolhidos })

test('pedido de estado: só chave e estado, campos a mais somem', () => {
  const r = lerPedidoDeEstado({ chave: CHAVE, estado: 'todos', desde: '2000-01-01', alteradoPor: 'x', grupoId: G1 })
  assert.deepEqual(r, { ok: true, pedido: { chave: CHAVE, estado: 'todos' } })
  assert.deepEqual(lerPedidoDeEstado({ chave: CHAVE, estado: 'desligada' }), { ok: true, pedido: { chave: CHAVE, estado: 'desligada' } })
})

test('pedido de estado: chave fora da lista, estado fora de todos/desligada e entrada torta são recusados', () => {
  assert.deepEqual(lerPedidoDeEstado({ chave: 'outra', estado: 'todos' }), { ok: false, erro: MENSAGEM_FUNCAO_NAO_ENCONTRADA })
  assert.deepEqual(lerPedidoDeEstado({ chave: 7, estado: 'todos' }), { ok: false, erro: MENSAGEM_FUNCAO_NAO_ENCONTRADA })
  for (const estado of ['escolhidos', 'x', '', null, 1]) {
    assert.deepEqual(lerPedidoDeEstado({ chave: CHAVE, estado }), { ok: false, erro: MENSAGEM_ESTADO_INVALIDO }, String(estado))
  }
  for (const torta of [null, undefined, 'texto', 3, []]) {
    assert.deepEqual(lerPedidoDeEstado(torta), { ok: false, erro: MENSAGEM_PEDIDO_INVALIDO }, String(torta))
  }
})

test('pedido de grupo: só chave, grupoId e ligado; campos a mais somem', () => {
  const r = lerPedidoDeGrupo({ chave: CHAVE, grupoId: G1, ligado: true, estado: 'todos', contaId: G2 })
  assert.deepEqual(r, { ok: true, pedido: { chave: CHAVE, grupoId: G1, ligado: true } })
})

test('pedido de grupo: chave fora da lista, id que não é uuid e ligado que não é booleano são recusados', () => {
  assert.deepEqual(lerPedidoDeGrupo({ chave: 'outra', grupoId: G1, ligado: true }), { ok: false, erro: MENSAGEM_FUNCAO_NAO_ENCONTRADA })
  for (const grupoId of ['abc', '', null, 5]) {
    assert.deepEqual(lerPedidoDeGrupo({ chave: CHAVE, grupoId, ligado: true }), { ok: false, erro: MENSAGEM_GRUPO_NAO_ENCONTRADO }, String(grupoId))
  }
  for (const ligado of ['true', 1, null, undefined]) {
    assert.deepEqual(lerPedidoDeGrupo({ chave: CHAVE, grupoId: G1, ligado }), { ok: false, erro: MENSAGEM_PEDIDO_INVALIDO }, String(ligado))
  }
  assert.deepEqual(lerPedidoDeGrupo(null), { ok: false, erro: MENSAGEM_PEDIDO_INVALIDO })
})

test('estado: ligar para todos muda e apaga os grupos marcados; repetir não muda nada', () => {
  assert.deepEqual(planejarEstado(undefined, { chave: CHAVE, estado: 'todos' }), { tipo: 'estado', de: 'desligada', para: 'todos', gruposApagados: 0 })
  assert.deepEqual(planejarEstado(linha('escolhidos', [G1, G2]), { chave: CHAVE, estado: 'todos' }), { tipo: 'estado', de: 'escolhidos', para: 'todos', gruposApagados: 2 })
  assert.deepEqual(planejarEstado(linha('todos'), { chave: CHAVE, estado: 'todos' }), { tipo: 'nada' })
})

test('estado: desligar apaga os grupos; sem linha ou já desligada não muda nada', () => {
  assert.deepEqual(planejarEstado(linha('escolhidos', [G1]), { chave: CHAVE, estado: 'desligada' }), { tipo: 'estado', de: 'escolhidos', para: 'desligada', gruposApagados: 1 })
  assert.deepEqual(planejarEstado(linha('todos'), { chave: CHAVE, estado: 'desligada' }), { tipo: 'estado', de: 'todos', para: 'desligada', gruposApagados: 0 })
  assert.deepEqual(planejarEstado(linha('escolhidos'), { chave: CHAVE, estado: 'desligada' }), { tipo: 'estado', de: 'escolhidos', para: 'desligada', gruposApagados: 0 })
  assert.deepEqual(planejarEstado(undefined, { chave: CHAVE, estado: 'desligada' }), { tipo: 'nada' })
  assert.deepEqual(planejarEstado(linha('desligada'), { chave: CHAVE, estado: 'desligada' }), { tipo: 'nada' })
})

test('grupo: marcar o primeiro grupo liga só para ele; marcar de novo ou desmarcar quem não está marcado não muda nada', () => {
  assert.deepEqual(planejarGrupo(undefined, { chave: CHAVE, grupoId: G1, ligado: true }), { tipo: 'grupo', de: 'desligada', ligado: true })
  assert.deepEqual(planejarGrupo(linha('desligada'), { chave: CHAVE, grupoId: G1, ligado: true }), { tipo: 'grupo', de: 'desligada', ligado: true })
  assert.deepEqual(planejarGrupo(linha('escolhidos', [G2]), { chave: CHAVE, grupoId: G1, ligado: true }), { tipo: 'grupo', de: 'escolhidos', ligado: true })
  assert.deepEqual(planejarGrupo(linha('escolhidos', [G1]), { chave: CHAVE, grupoId: G1, ligado: true }), { tipo: 'nada' })
  assert.deepEqual(planejarGrupo(linha('escolhidos', [G2]), { chave: CHAVE, grupoId: G1, ligado: false }), { tipo: 'nada' })
  assert.deepEqual(planejarGrupo(undefined, { chave: CHAVE, grupoId: G1, ligado: false }), { tipo: 'nada' })
})

test('grupo: tirar o último grupo mantém a função em "escolhidos"', () => {
  assert.deepEqual(planejarGrupo(linha('escolhidos', [G1]), { chave: CHAVE, grupoId: G1, ligado: false }), { tipo: 'grupo', de: 'escolhidos', ligado: false })
})

test('grupo: com a função ligada para todos o pedido é recusado, marcando ou desmarcando', () => {
  for (const ligado of [true, false]) {
    assert.deepEqual(planejarGrupo(linha('todos'), { chave: CHAVE, grupoId: G1, ligado }), { tipo: 'recusa', erro: MENSAGEM_TODOS_JA_VEEM })
  }
})

test('pedido de exclusão: só a chave; campos a mais somem', () => {
  assert.deepEqual(lerPedidoDeExclusao({ chave: 'checklist_revisao', estado: 'todos', grupoId: G1 }), { ok: true, pedido: { chave: 'checklist_revisao' } })
})

test('pedido de exclusão: chave que ainda está na lista do código é recusada', () => {
  assert.deepEqual(lerPedidoDeExclusao({ chave: CHAVE }), { ok: false, erro: MENSAGEM_FUNCAO_NO_CODIGO })
})

test('pedido de exclusão: chave fora do formato (vazia, enorme, NUL, controle, maiúscula, espaço, hífen) é "função não encontrada"', () => {
  const foraDoFormato = ['', '   ', 'a'.repeat(10_000), 'a'.repeat(65), 'sobra\u0000x', 'sobra\nx', 'sobra\tx', 'Sobra_x', 'sobra x', 'sobra-x', 'sobra;x', 'sóbra']
  for (const chave of foraDoFormato) {
    assert.deepEqual(lerPedidoDeExclusao({ chave }), { ok: false, erro: MENSAGEM_FUNCAO_NAO_ENCONTRADA }, JSON.stringify(chave).slice(0, 40))
  }
  assert.deepEqual(lerPedidoDeExclusao({ chave: 'a'.repeat(64) }), { ok: true, pedido: { chave: 'a'.repeat(64) } })
  assert.deepEqual(lerPedidoDeExclusao({ chave: 'simulador_parcelas_v1' }), { ok: true, pedido: { chave: 'simulador_parcelas_v1' } })
})

test('pedido de exclusão: chave que não é texto e entrada torta são recusadas', () => {
  for (const chave of [undefined, null, 7, {}, ['x']]) {
    assert.deepEqual(lerPedidoDeExclusao({ chave }), { ok: false, erro: MENSAGEM_FUNCAO_NAO_ENCONTRADA }, String(chave))
  }
  for (const torta of [null, undefined, 'texto', 3, []]) {
    assert.deepEqual(lerPedidoDeExclusao(torta), { ok: false, erro: MENSAGEM_PEDIDO_INVALIDO }, String(torta))
  }
})

// Chave da lista fora do formato viraria sobra que a exclusão recusa para sempre depois de sair do código.
test('toda chave da lista do código casa com o formato aceito na exclusão', () => {
  for (const { chave } of LIBERACOES_GRADUAIS) assert.match(chave, FORMATO_DA_CHAVE, chave)
})
