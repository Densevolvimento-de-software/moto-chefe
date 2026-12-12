import { test } from 'node:test'
import assert from 'node:assert/strict'
import { configDaNotaExistente, configDaNotaPorCnpj } from './emissor-da-nota'
import type { ConfigNotaGateway } from './client'
import { RecusaUsuario } from '@/lib/resultado-action'

const cfg = (empresaId: string): ConfigNotaGateway => ({ token: 't', empresaId, ambiente: 'Producao' })
const emissor = { cnpjGrupoId: 'cnpj-entrada', cfg: cfg('E') }

const ADMIN = 'Veja Admin → Notas fiscais'

test('nota do próprio emissor usa a config dele', async () => {
  assert.equal((await configDaNotaExistente('cnpj-entrada', emissor, async () => { throw new Error('não consulta') }, ADMIN)).empresaId, 'E')
})

test('nota de outro CNPJ da Conta usa a config desse CNPJ, não a do emissor (#552)', async () => {
  const lidos: string[] = []
  const r = await configDaNotaExistente('cnpj-loja', emissor, async cnpj => { lidos.push(cnpj); return cfg('L') }, ADMIN)
  assert.equal(r.empresaId, 'L')
  assert.deepEqual(lidos, ['cnpj-loja'])
})

test('CNPJ da nota sem config: recusa com o aviso de quem pode configurar, sem mandar o vendedor à tela de Notas fiscais', async () => {
  await assert.rejects(configDaNotaExistente('cnpj-loja', emissor, async () => null, 'Peça à administração'), /NF anterior por outro CNPJ.* Peça à administração$/)
  await assert.rejects(configDaNotaExistente('cnpj-loja', emissor, async () => null, ADMIN), /NF anterior por outro CNPJ.* Veja Admin → Notas fiscais$/)
})

test('NF anterior por outro CNPJ sem configuração: a frase de consultar a nota vai à tela', async () => {
  await assert.rejects(
    configDaNotaExistente('cnpj-outro', emissor, async () => null, ADMIN),
    (e: unknown) => e instanceof RecusaUsuario && /Esta venda tem uma NF anterior por outro CNPJ da Conta, sem emissão configurada para consultá-la\. Veja Admin/.test(e.message),
  )
})

test('NF sem CNPJ gravado: recusa com RecusaUsuario, sem consultar config nenhuma', async () => {
  await assert.rejects(configDaNotaExistente(null, emissor, async () => { throw new Error('não consulta') }, ADMIN), RecusaUsuario)
})

test('configDaNotaPorCnpj: CNPJ nulo recusa com a frase de nota sem CNPJ, sem consultar config', async () => {
  await assert.rejects(
    configDaNotaPorCnpj(null, async () => { throw new Error('não consulta') }, ADMIN),
    (e: unknown) => e instanceof RecusaUsuario && e.message === 'Esta nota está sem o CNPJ gravado. Avise a equipe do MOVA.',
  )
})

test('configDaNotaPorCnpj: CNPJ da nota sem config recusa com a frase de configuração, sem usar outra config', async () => {
  await assert.rejects(
    configDaNotaPorCnpj('cnpj-b', async () => null, ADMIN),
    (e: unknown) => e instanceof RecusaUsuario && /^Emissão pelo MOVA não configurada para este grupo\. Veja Admin/.test(e.message),
  )
})

test('configDaNotaPorCnpj: devolve a config do CNPJ da nota, lida pelo id dele', async () => {
  const lidos: string[] = []
  const r = await configDaNotaPorCnpj('cnpj-b', async cnpj => { lidos.push(cnpj); return cfg('B') }, ADMIN)
  assert.equal(r.empresaId, 'B')
  assert.deepEqual(lidos, ['cnpj-b'])
})
