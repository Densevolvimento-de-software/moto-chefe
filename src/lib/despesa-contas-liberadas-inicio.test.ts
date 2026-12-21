// inicioDaContaNaDespesa: desde quando a conta entra em Despesas, pelas linhas do grupo (a saída em si fica em despesa-contas-liberadas.test.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inicioDaContaNaDespesa, type ContaLiberadaDespesa } from './despesa-contas-liberadas'

const CEDO = new Date('2026-09-01T03:00:00.000Z')
const TARDE = new Date('2026-09-10T03:00:00.000Z')

const doCnpj = { banco: 'Banco A', contaId: 'conta-1', doCnpjDoGrupo: true }
const deOutroCnpj = { ...doCnpj, doCnpjDoGrupo: false }
const porBanco = (inicioEm: Date | null, banco = 'Banco A'): ContaLiberadaDespesa => ({ banco, contaId: null, inicioEm })
const porConta = (inicioEm: Date | null, contaId = 'conta-1'): ContaLiberadaDespesa => ({ banco: 'Banco A', contaId, inicioEm })

test('sem nenhuma linha que a alcance, a conta não entra', () => {
  assert.deepEqual(inicioDaContaNaDespesa(doCnpj, []), { entra: false })
  assert.deepEqual(inicioDaContaNaDespesa(doCnpj, [porBanco(null, 'Banco B'), porConta(null, 'conta-2')]), { entra: false })
})

test('linha por banco sem início: entra desde o começo; com início: desde o início', () => {
  assert.deepEqual(inicioDaContaNaDespesa(doCnpj, [porBanco(null)]), { entra: true, inicioEm: null })
  assert.deepEqual(inicioDaContaNaDespesa(doCnpj, [porBanco(CEDO)]), { entra: true, inicioEm: CEDO })
})

test('banco e conta com inícios diferentes: vale o menor, em qualquer ordem das linhas', () => {
  assert.deepEqual(inicioDaContaNaDespesa(doCnpj, [porBanco(TARDE), porConta(CEDO)]), { entra: true, inicioEm: CEDO })
  assert.deepEqual(inicioDaContaNaDespesa(doCnpj, [porConta(CEDO), porBanco(TARDE)]), { entra: true, inicioEm: CEDO })
})

test('uma linha sem início vence as que têm início', () => {
  assert.deepEqual(inicioDaContaNaDespesa(doCnpj, [porBanco(CEDO), porConta(null)]), { entra: true, inicioEm: null })
  assert.deepEqual(inicioDaContaNaDespesa(doCnpj, [porConta(null), porBanco(CEDO)]), { entra: true, inicioEm: null })
})

test('conta de outro CNPJ não é alcançada pela linha por banco; só pela própria linha', () => {
  assert.deepEqual(inicioDaContaNaDespesa(deOutroCnpj, [porBanco(null)]), { entra: false })
  assert.deepEqual(inicioDaContaNaDespesa(deOutroCnpj, [porBanco(null), porConta(TARDE)]), { entra: true, inicioEm: TARDE })
})
