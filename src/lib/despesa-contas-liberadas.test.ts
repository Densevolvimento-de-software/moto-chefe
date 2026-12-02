import { test } from 'node:test'
import assert from 'node:assert/strict'
import { idsContasLiberadas, linhasEmVigor, saidaEntraNaDespesa, type ContaLiberadaDespesa } from './despesa-contas-liberadas'

// Datas em meia-noite de Brasília (03:00Z): a liberação começa no dia, não em UTC.
const INICIO = new Date('2026-09-01T03:00:00.000Z')
const ANTES = new Date('2026-09-01T02:59:59.999Z')
const NO_INICIO = new Date('2026-09-01T03:00:00.000Z')
const DEPOIS = new Date('2026-09-02T15:00:00.000Z')

const BANCO_A = 'Banco A Empresas'
const BANCO_B = 'Banco B Empresas'

const CONTA_Z = 'conta-z-ficticia'
const CONTA_W = 'conta-w-ficticia'

// Por padrão a saída é de conta do CNPJ do grupo, o caso de hoje.
const saida = (banco: string, data: Date, extra: { contaId?: string; doCnpjDoGrupo?: boolean } = {}) =>
  ({ banco, contaId: extra.contaId ?? 'conta-do-grupo', doCnpjDoGrupo: extra.doCnpjDoGrupo ?? true, data })

const COM_INICIO: ContaLiberadaDespesa[] = [{ banco: BANCO_A, contaId: null, inicioEm: INICIO }]
const SEM_INICIO: ContaLiberadaDespesa[] = [{ banco: BANCO_A, contaId: null, inicioEm: null }]

test('conta liberada sem início: qualquer data entra', () => {
  assert.equal(saidaEntraNaDespesa(saida(BANCO_A, DEPOIS), SEM_INICIO), true)
})

test('conta liberada com início: saída depois do início entra', () => {
  assert.equal(saidaEntraNaDespesa(saida(BANCO_A, DEPOIS), COM_INICIO), true)
})

test('conta liberada com início: saída exatamente no início entra', () => {
  assert.equal(saidaEntraNaDespesa(saida(BANCO_A, NO_INICIO), COM_INICIO), true)
})

test('conta liberada com início: saída antes do início não entra', () => {
  assert.equal(saidaEntraNaDespesa(saida(BANCO_A, ANTES), COM_INICIO), false)
})

test('conta que não está na lista do grupo não entra', () => {
  assert.equal(saidaEntraNaDespesa(saida(BANCO_B, DEPOIS), SEM_INICIO), false)
})

test('grupo sem nenhuma conta liberada não aceita saída', () => {
  assert.equal(saidaEntraNaDespesa(saida(BANCO_A, DEPOIS), []), false)
})

// ─── liberação por conta, conta de outro CNPJ (#400) ─────────────────────────
const POR_CONTA: ContaLiberadaDespesa[] = [{ banco: BANCO_A, contaId: CONTA_Z, inicioEm: INICIO }]
const deOutroCnpj = (data: Date, contaId = CONTA_Z, banco = BANCO_A) => saida(banco, data, { contaId, doCnpjDoGrupo: false })

test('conta de outro CNPJ liberada por id: saída depois do início entra, no início entra', () => {
  assert.equal(saidaEntraNaDespesa(deOutroCnpj(DEPOIS), POR_CONTA), true)
  assert.equal(saidaEntraNaDespesa(deOutroCnpj(NO_INICIO), POR_CONTA), true)
})

test('conta de outro CNPJ liberada por id: saída antes do início não entra', () => {
  assert.equal(saidaEntraNaDespesa(deOutroCnpj(ANTES), POR_CONTA), false)
})

test('outra conta do mesmo banco, não liberada, não entra', () => {
  assert.equal(saidaEntraNaDespesa(deOutroCnpj(DEPOIS, CONTA_W), POR_CONTA), false)
})

test('linha por banco não alcança conta de outro CNPJ: vale o início da linha por conta', () => {
  const bancoEConta = [...SEM_INICIO, ...POR_CONTA]
  assert.equal(saidaEntraNaDespesa(deOutroCnpj(ANTES), bancoEConta), false)
  assert.equal(saidaEntraNaDespesa(deOutroCnpj(DEPOIS), bancoEConta), true)
})

test('linha por banco sozinha não traz conta de outro CNPJ', () => {
  assert.equal(saidaEntraNaDespesa(deOutroCnpj(DEPOIS), SEM_INICIO), false)
})

test('linha por conta não abre as outras contas do banco do CNPJ do grupo', () => {
  assert.equal(saidaEntraNaDespesa(saida(BANCO_A, DEPOIS), POR_CONTA), false)
})

test('conta do CNPJ do grupo também pode ser liberada por id, com o início da linha', () => {
  assert.equal(saidaEntraNaDespesa(saida(BANCO_A, ANTES, { contaId: CONTA_Z }), POR_CONTA), false)
  assert.equal(saidaEntraNaDespesa(saida(BANCO_A, DEPOIS, { contaId: CONTA_Z }), POR_CONTA), true)
})

test('conta do CNPJ do grupo com linha por conta E linha por banco: vale a união, a que começa mais cedo', () => {
  const cedo = [{ banco: BANCO_A, contaId: null, inicioEm: null }, { banco: BANCO_A, contaId: CONTA_Z, inicioEm: INICIO }]
  assert.equal(saidaEntraNaDespesa(saida(BANCO_A, ANTES, { contaId: CONTA_Z }), cedo), true)
  const tarde = [{ banco: BANCO_A, contaId: null, inicioEm: DEPOIS }, { banco: BANCO_A, contaId: CONTA_Z, inicioEm: INICIO }]
  assert.equal(saidaEntraNaDespesa(saida(BANCO_A, NO_INICIO, { contaId: CONTA_Z }), tarde), true)
  assert.equal(saidaEntraNaDespesa(saida(BANCO_A, NO_INICIO, { contaId: CONTA_W }), tarde), false)
})

test('ids liberados: só as linhas por conta, sem repetir', () => {
  assert.deepEqual(idsContasLiberadas([...SEM_INICIO, ...POR_CONTA, { banco: BANCO_B, contaId: CONTA_W, inicioEm: INICIO }]), [CONTA_Z, CONTA_W])
  assert.deepEqual(idsContasLiberadas(SEM_INICIO), [])
})

test('chave desligada: só a linha por banco vale; a linha por conta é ignorada', () => {
  const porBanco: ContaLiberadaDespesa = { banco: BANCO_A, contaId: null, inicioEm: null }
  const porConta: ContaLiberadaDespesa = { banco: BANCO_A, contaId: CONTA_Z, inicioEm: INICIO }
  const todas = [porBanco, porConta]
  assert.deepEqual(linhasEmVigor(todas, false), [porBanco])
  assert.deepEqual(idsContasLiberadas(linhasEmVigor(todas, false)), [])
  assert.deepEqual(linhasEmVigor([porConta], false), [])
  assert.deepEqual(linhasEmVigor([], false), [])
  assert.deepEqual(todas, [porBanco, porConta])
})

test('chave ligada: todas as linhas valem', () => {
  const todas: ContaLiberadaDespesa[] = [
    { banco: BANCO_A, contaId: null, inicioEm: null },
    { banco: BANCO_A, contaId: CONTA_Z, inicioEm: INICIO },
  ]
  assert.deepEqual(linhasEmVigor(todas, true), todas)
})
