import { test } from 'node:test'
import assert from 'node:assert/strict'
import { disponibilidadeDoGrupo } from './disponibilidade'
import { tokenDaNotaGateway } from './token'

const AVISO_SEM_CONFIG = 'Emissão pelo MOVA não configurada neste grupo. Peça à administração.'

test('grupo configurado: emissão disponível, sem aviso', async () => {
  assert.deepEqual(await disponibilidadeDoGrupo('Grupo X', async () => ({ token: 't', empresaId: 'e', ambiente: 'Producao' }), true, false, false),
    { disponivel: true, ambiente: 'Producao', aviso: null })
})

test('grupo sem configuração, próprio grupo, quem configura: some sem aviso', async () => {
  assert.deepEqual(await disponibilidadeDoGrupo('Grupo X', async () => null, true, false, false), { disponivel: false, ambiente: null, aviso: null })
})

test('grupo sem configuração, próprio grupo, quem não configura e não é vendedor: some sem aviso', async () => {
  assert.deepEqual(await disponibilidadeDoGrupo('Grupo X', async () => null, false, false, false), { disponivel: false, ambiente: null, aviso: null })
})

test('grupo sem configuração, próprio grupo, vendedor: recebe o aviso para pedir à administração', async () => {
  assert.deepEqual(await disponibilidadeDoGrupo('Grupo X', async () => null, false, true, false),
    { disponivel: false, ambiente: null, aviso: AVISO_SEM_CONFIG })
})

test('grupo de outro CNPJ sem configuração, quem não configura: a opção aparece, sem aviso', async () => {
  assert.deepEqual(await disponibilidadeDoGrupo('Grupo X', async () => null, false, false, true),
    { disponivel: true, ambiente: null, aviso: null })
})

test('grupo de outro CNPJ sem configuração, quem configura: a opção aparece, sem aviso', async () => {
  assert.deepEqual(await disponibilidadeDoGrupo('Grupo X', async () => null, true, false, true),
    { disponivel: true, ambiente: null, aviso: null })
})

test('grupo de outro CNPJ sem configuração, vendedor: a opção aparece e o aviso também', async () => {
  assert.deepEqual(await disponibilidadeDoGrupo('Grupo X', async () => null, false, true, true),
    { disponivel: true, ambiente: null, aviso: AVISO_SEM_CONFIG })
})

test('credencial que não decifra vira aviso com o grupo, sem o texto do erro (#578)', async () => {
  const r = await disponibilidadeDoGrupo('Grupo X', async () => { throw new Error('Unsupported state SEGREDO-123') }, true, false, false)
  assert.equal(r.disponivel, false)
  assert.equal(r.aviso, 'Credencial da Nota Gateway de Grupo X com problema. Salve de novo em Configuração → Notas Fiscais.')
  assert.doesNotMatch(r.aviso ?? '', /SEGREDO|Unsupported/)
})

test('credencial com problema segue bloqueando em grupo de outro CNPJ', async () => {
  const r = await disponibilidadeDoGrupo('Grupo X', async () => { throw new Error('x') }, false, false, true)
  assert.equal(r.disponivel, false)
  assert.equal(r.aviso, 'Credencial da Nota Gateway de Grupo X com problema. Peça a um administrador para salvar de novo em Configuração → Notas Fiscais.')
})

test('quem não configura a NF é orientado a pedir a um administrador', async () => {
  const r = await disponibilidadeDoGrupo('Grupo X', async () => { throw new Error('x') }, false, false, false)
  assert.equal(r.aviso, 'Credencial da Nota Gateway de Grupo X com problema. Peça a um administrador para salvar de novo em Configuração → Notas Fiscais.')
})

test('variável NOTAGATEWAY_TOKEN ausente: aviso é a frase do servidor, sem pedir para salvar de novo (#628)', async () => {
  const antes = process.env.NOTAGATEWAY_TOKEN
  delete process.env.NOTAGATEWAY_TOKEN
  try {
    const r = await disponibilidadeDoGrupo('Grupo X', async () => { tokenDaNotaGateway(); return null }, true, true, false)
    assert.deepEqual(r, { disponivel: false, ambiente: null, aviso: 'Não deu para falar com a Nota Gateway agora: a configuração do servidor está incompleta. Avise a equipe do MOVA.' })
  } finally {
    if (antes !== undefined) process.env.NOTAGATEWAY_TOKEN = antes
  }
})
