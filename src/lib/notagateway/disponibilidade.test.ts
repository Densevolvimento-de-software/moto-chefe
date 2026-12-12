import { test } from 'node:test'
import assert from 'node:assert/strict'
import { disponibilidadeDoGrupo } from './disponibilidade'
import { tokenDaNotaGateway } from './token'

const AVISO_SEM_CONFIG = 'Emissão pelo MOVA não configurada neste grupo. Peça à administração.'
const AVISO_FALHA_LEITURA = 'Não deu para ler a configuração da Nota Gateway de Grupo X agora. Tente de novo em instantes. Se continuar, avise a equipe do MOVA.'

test('grupo configurado: emissão disponível, sem aviso', async () => {
  assert.deepEqual(await disponibilidadeDoGrupo('Grupo X', async () => ({ token: 't', empresaId: 'e', ambiente: 'Producao' }), false, false),
    { disponivel: true, ambiente: 'Producao', aviso: null })
})

test('grupo sem configuração, próprio grupo, sem ser vendedor: some sem aviso', async () => {
  assert.deepEqual(await disponibilidadeDoGrupo('Grupo X', async () => null, false, false), { disponivel: false, ambiente: null, aviso: null })
})

test('grupo sem configuração, próprio grupo, vendedor: recebe o aviso para pedir à administração', async () => {
  assert.deepEqual(await disponibilidadeDoGrupo('Grupo X', async () => null, true, false),
    { disponivel: false, ambiente: null, aviso: AVISO_SEM_CONFIG })
})

test('grupo de outro CNPJ sem configuração, sem ser vendedor: a opção aparece, sem aviso', async () => {
  assert.deepEqual(await disponibilidadeDoGrupo('Grupo X', async () => null, false, true),
    { disponivel: true, ambiente: null, aviso: null })
})

test('grupo de outro CNPJ sem configuração, vendedor: a opção aparece e o aviso também', async () => {
  assert.deepEqual(await disponibilidadeDoGrupo('Grupo X', async () => null, true, true),
    { disponivel: true, ambiente: null, aviso: AVISO_SEM_CONFIG })
})

test('falha ao ler a configuração vira aviso com o grupo, sem o texto do erro (#578)', async t => {
  t.mock.method(console, 'error', () => {})
  const r = await disponibilidadeDoGrupo('Grupo X', async () => { throw new Error('Unsupported state SEGREDO-123') }, false, false)
  assert.equal(r.disponivel, false)
  assert.equal(r.aviso, AVISO_FALHA_LEITURA)
  assert.doesNotMatch(r.aviso ?? '', /SEGREDO|Unsupported/)
})

test('falha ao ler a configuração segue bloqueando em grupo de outro CNPJ', async t => {
  t.mock.method(console, 'error', () => {})
  const r = await disponibilidadeDoGrupo('Grupo X', async () => { throw new Error('x') }, false, true)
  assert.equal(r.disponivel, false)
  assert.equal(r.aviso, AVISO_FALHA_LEITURA)
})

test('quem não configura a NF recebe a mesma frase da falha de leitura', async t => {
  t.mock.method(console, 'error', () => {})
  const r = await disponibilidadeDoGrupo('Grupo X', async () => { throw new Error('x') }, false, false)
  assert.equal(r.aviso, AVISO_FALHA_LEITURA)
})

test('variável NOTAGATEWAY_TOKEN ausente: aviso é a frase do servidor, sem pedir para salvar de novo (#628)', async () => {
  const antes = process.env.NOTAGATEWAY_TOKEN
  delete process.env.NOTAGATEWAY_TOKEN
  try {
    const r = await disponibilidadeDoGrupo('Grupo X', async () => { tokenDaNotaGateway(); return null }, true, false)
    assert.deepEqual(r, { disponivel: false, ambiente: null, aviso: 'Não deu para falar com a Nota Gateway agora: a configuração do servidor está incompleta. Avise a equipe do MOVA.' })
  } finally {
    if (antes !== undefined) process.env.NOTAGATEWAY_TOKEN = antes
  }
})

test('falha ao ler a configuração: mesma frase para qualquer papel, sem o texto do erro (D8)', async t => {
  const log = t.mock.method(console, 'error', () => {})
  for (const ehVendedor of [false, true]) {
    assert.deepEqual(await disponibilidadeDoGrupo('Grupo X', async () => { throw new Error('connection refused SEGREDO-789') }, ehVendedor, false), {
      disponivel: false,
      ambiente: null,
      aviso: AVISO_FALHA_LEITURA,
    })
  }
  assert.deepEqual(log.mock.calls.map(c => c.arguments), [
    ['[disponibilidade-ng] Leitura da configuração falhou:', 'Error'],
    ['[disponibilidade-ng] Leitura da configuração falhou:', 'Error'],
  ])
})
