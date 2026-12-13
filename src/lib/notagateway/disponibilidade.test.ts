import { test } from 'node:test'
import assert from 'node:assert/strict'
import { disponibilidadeDoGrupo } from './disponibilidade'
import { tokenDaNotaGateway } from './token'
import { cnpjComRazao, fraseNaoPronto } from './frase-emissao'
import { cnpjDeTeste } from '@/test/semear-conta'

const emissor = { cnpj: cnpjDeTeste(), razaoSocial: 'Exemplo Motos Ltda' }
const AVISO_FALHA_LEITURA = `Não deu para ler a configuração da Nota Gateway de ${cnpjComRazao(emissor)} agora. Tente de novo em instantes. Se continuar, avise a equipe do MOVA.`
/** Leitor de faltas que não pode rodar: o botão só lê as faltas sem configuração, para o vendedor. */
const naoLeFaltas = async (): Promise<string[]> => { throw new Error('não deveria ler as faltas') }

test('grupo configurado: emissão disponível, sem aviso', async () => {
  assert.deepEqual(await disponibilidadeDoGrupo(emissor, async () => ({ token: 't', empresaId: 'e', ambiente: 'Producao' }), naoLeFaltas, false, false),
    { disponivel: true, ambiente: 'Producao', aviso: null })
})

test('grupo configurado, vendedor: emissão disponível, sem aviso e sem ler as faltas', async () => {
  assert.deepEqual(await disponibilidadeDoGrupo(emissor, async () => ({ token: 't', empresaId: 'e', ambiente: 'Producao' }), naoLeFaltas, true, false),
    { disponivel: true, ambiente: 'Producao', aviso: null })
})

test('grupo sem configuração, próprio grupo, sem ser vendedor: some sem aviso e sem ler as faltas', async () => {
  assert.deepEqual(await disponibilidadeDoGrupo(emissor, async () => null, naoLeFaltas, false, false), { disponivel: false, ambiente: null, aviso: null })
})

test('grupo sem configuração, próprio grupo, vendedor: recebe o que falta no CNPJ, na mesma frase da prévia', async () => {
  const faltas = ['sem empresa na Nota Gateway', 'sem regra fiscal']
  assert.deepEqual(await disponibilidadeDoGrupo(emissor, async () => null, async () => faltas, true, false),
    { disponivel: false, ambiente: null, aviso: fraseNaoPronto(emissor, faltas, false) })
})

test('grupo de outro CNPJ sem configuração, sem ser vendedor: a opção aparece, sem aviso', async () => {
  assert.deepEqual(await disponibilidadeDoGrupo(emissor, async () => null, naoLeFaltas, false, true),
    { disponivel: true, ambiente: null, aviso: null })
})

test('grupo de outro CNPJ sem configuração, vendedor: a opção aparece e o aviso também', async () => {
  const faltas = ['sem empresa na Nota Gateway']
  assert.deepEqual(await disponibilidadeDoGrupo(emissor, async () => null, async () => faltas, true, true),
    { disponivel: true, ambiente: null, aviso: fraseNaoPronto(emissor, faltas, false) })
})

test('falha ao ler a configuração vira aviso com o CNPJ, sem o texto do erro (#578)', async t => {
  t.mock.method(console, 'error', () => {})
  const r = await disponibilidadeDoGrupo(emissor, async () => { throw new Error('Unsupported state SEGREDO-123') }, naoLeFaltas, false, false)
  assert.equal(r.disponivel, false)
  assert.equal(r.aviso, AVISO_FALHA_LEITURA)
  assert.doesNotMatch(r.aviso ?? '', /SEGREDO|Unsupported/)
})

test('falha ao ler a configuração segue bloqueando em grupo de outro CNPJ', async t => {
  t.mock.method(console, 'error', () => {})
  const r = await disponibilidadeDoGrupo(emissor, async () => { throw new Error('x') }, naoLeFaltas, false, true)
  assert.equal(r.disponivel, false)
  assert.equal(r.aviso, AVISO_FALHA_LEITURA)
})

test('falha ao ler as faltas do vendedor sem configuração: o aviso de falha traz o CNPJ, sem o texto do erro, e o log nomeia as faltas', async t => {
  const log = t.mock.method(console, 'error', () => {})
  const r = await disponibilidadeDoGrupo(emissor, async () => null, async () => { throw new Error('connection refused SEGREDO-456') }, true, false)
  assert.deepEqual(r, { disponivel: false, ambiente: null, aviso: AVISO_FALHA_LEITURA })
  assert.doesNotMatch(r.aviso ?? '', /SEGREDO/)
  assert.deepEqual(log.mock.calls.map(c => c.arguments), [['[disponibilidade-ng] Leitura das faltas falhou:', 'Error']])
})

test('variável NOTAGATEWAY_TOKEN ausente: aviso é a frase do servidor, sem pedir para salvar de novo (#628)', async () => {
  const antes = process.env.NOTAGATEWAY_TOKEN
  delete process.env.NOTAGATEWAY_TOKEN
  try {
    const r = await disponibilidadeDoGrupo(emissor, async () => { tokenDaNotaGateway(); return null }, naoLeFaltas, true, false)
    assert.deepEqual(r, { disponivel: false, ambiente: null, aviso: 'Não deu para falar com a Nota Gateway agora: a configuração do servidor está incompleta. Avise a equipe do MOVA.' })
  } finally {
    if (antes !== undefined) process.env.NOTAGATEWAY_TOKEN = antes
  }
})

test('falha ao ler a configuração: a mesma frase com ou sem vendedor, e o log leva só o nome do erro', async t => {
  const log = t.mock.method(console, 'error', () => {})
  for (const ehVendedor of [false, true]) {
    assert.deepEqual(await disponibilidadeDoGrupo(emissor, async () => { throw new Error('connection refused SEGREDO-789') }, naoLeFaltas, ehVendedor, false), {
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
