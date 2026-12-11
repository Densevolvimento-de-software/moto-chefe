import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { extractText } from 'unpdf'
import { montarCartaPdf, type CartaPdf } from './carta-pdf-dados'
import { gerarCartaPdf, posicoes } from './carta-pdf'
import { CHAVE, XML, entrada } from '@/test/carta-pdf-sintetica'
import { capturarErros } from '@/test/capturar-erros'

function dadosDaCarta(sobrescrever: Partial<typeof entrada> = {}): CartaPdf {
  const r = montarCartaPdf({ ...entrada, ...sobrescrever })
  assert.equal(r.ok, true)
  return (r as Extract<typeof r, { ok: true }>).carta
}

async function lerPdf(carta: CartaPdf) {
  const pdf = await gerarCartaPdf(carta)
  const { text, totalPages } = await extractText(new Uint8Array(pdf), { mergePages: true })
  return { pdf, text: text.replace(/\s+/g, ' '), totalPages }
}

test('o PDF é uma página A4 com os blocos do modelo, em ordem', async () => {
  const { pdf, text, totalPages } = await lerPdf(dadosDaCarta())
  assert.equal(pdf.subarray(0, 5).toString('latin1'), '%PDF-')
  assert.equal(totalPages, 1)
  assert.match(pdf.toString('latin1'), /\/MediaBox \[0 0 595\.28 841\.89\]/)
  const aparecem = [
    'CARTA DE CORREÇÃO ELETRÔNICA',
    'Não possui valor fiscal. Simples representação do evento indicado abaixo.',
    'CONSULTE A AUTENTICIDADE NO SITE DA SEFAZ AUTORIZADORA.',
    'NOTA FISCAL ELETRÔNICA', 'EMITENTE', 'DESTINATÁRIO / REMETENTE', 'CONDIÇÕES DE USO', 'CORREÇÃO',
  ]
  let ultima = -1
  for (const t of aparecem) {
    const i = text.indexOf(t, ultima + 1)
    assert.ok(i > ultima, `"${t}" fora de ordem ou ausente`)
    ultima = i
  }
})

test('o PDF traz número da NF, chave, protocolo, evento, texto da correção, emitente e destinatário', async () => {
  const { text } = await lerPdf(dadosDaCarta())
  for (const esperado of [
    '000.000.123', '3526 1011 1111 1100 0191 5500 1000 0001 2311 2345 6780', '135260000000001', '110110',
    '135 - Evento registrado e vinculado a NF-e', '30/11/2026 16:09:53', 'HOMOLOGAÇÃO',
    'O modelo correto da moto é XYZ-2000.', 'Condições da NG.',
    'EMITENTE TESTE LTDA', '11.111.111/0001-91', 'Rua Um, 10, Sala 2', 'Pouso Alegre',
    'COMPRADOR TESTE', '123.456.789-09', 'Itajubá',
  ]) assert.ok(text.includes(esperado), `faltou "${esperado}"`)
})

test('chave de 44 dígitos põe uma imagem (o código de barras) no PDF; sem chave, nenhuma', async () => {
  const com = await gerarCartaPdf(dadosDaCarta())
  assert.match(com.toString('latin1'), /\/Subtype \/Image/)
  const sem = await gerarCartaPdf(dadosDaCarta({ xml: XML.replace(CHAVE, '123'), carta: { ...entrada.carta, chaveAcesso: null } }))
  assert.doesNotMatch(sem.toString('latin1'), /\/Subtype \/Image/)
})

test('correção de 1000 caracteres cabe em uma página e o fim do texto aparece', async () => {
  const longa = Array.from({ length: 100 }, (_, i) => `palavra${i}`).join(' ').slice(0, 1000)
  const { text, totalPages } = await lerPdf(dadosDaCarta({ carta: { ...entrada.carta, correcao: longa } }))
  assert.equal(totalPages, 1)
  assert.ok(text.includes(longa.slice(-12)), 'o fim da correção foi cortado')
})

test('todos os rótulos dos quadros do modelo aparecem, com o valor da carta ao lado de "SEQUÊNCIA DO EVENTO"', async () => {
  const { text } = await lerPdf(dadosDaCarta())
  for (const rotulo of [
    'MODELO', 'SÉRIE', 'NÚMERO', 'MÊS / ANO DA EMISSÃO', 'CHAVE DE ACESSO',
    'ÓRGÃO', 'AMBIENTE', 'DATA / HORA DO EVENTO', 'EVENTO', 'DESCRIÇÃO DO EVENTO', 'SEQUÊNCIA DO EVENTO', 'VERSÃO DO EVENTO',
    'STATUS', 'PROTOCOLO', 'DATA / HORA DO REGISTRO',
    'NOME / RAZÃO SOCIAL', 'CNPJ / CPF', 'ENDEREÇO', 'BAIRRO / DISTRITO', 'CEP', 'MUNICÍPIO', 'FONE / FAX', 'UF', 'INSCRIÇÃO ESTADUAL',
  ]) assert.ok(text.includes(rotulo), `faltou o rótulo "${rotulo}"`)
  assert.match(text, /SEQUÊNCIA DO EVENTO\s+2\b/)
})

test('posicoes reparte a largura na proporção dos pesos, a partir do início, sem sobra nem vão', () => {
  assert.deepEqual(posicoes([1, 3], 400, 10), [{ x: 10, largura: 100 }, { x: 110, largura: 300 }])
  assert.deepEqual(posicoes([2], 50), [{ x: 0, largura: 50 }])
})

test('valor comprido (endereço de 120 caracteres) aparece inteiro: dado fiscal não é cortado com reticências', async () => {
  const logradouro = Array.from({ length: 15 }, (_, i) => `Trecho${i}`).join(' ') + ' Final'
  const endereco = `${logradouro}, 20`
  assert.ok(endereco.length >= 100)
  const destinatario = { ...(entrada.destinatario as object), endereco: { logradouro, numero: '20', bairro: 'Jardim', cep: '37500000', cidade: 'Itajubá', uf: 'MG' } }
  const { text, totalPages } = await lerPdf(dadosDaCarta({ destinatario }))
  assert.equal(totalPages, 1)
  assert.ok(text.includes(endereco), 'o endereço foi cortado')
  assert.ok(!text.includes('…') && !text.includes('...'))
})

test('falha ao gerar o código de barras não derruba o PDF: sai sem barras, com a chave em texto', async () => {
  const carta = dadosDaCarta()
  const pdf = await gerarCartaPdf(carta, async () => { throw new Error('barras quebradas') })
  const { text } = await extractText(new Uint8Array(pdf), { mergePages: true })
  assert.doesNotMatch(pdf.toString('latin1'), /\/Subtype \/Image/)
  assert.ok(text.replace(/\s+/g, ' ').includes(carta.nota.chave), 'a chave em texto some junto com as barras')
})

test('falha das barras fica registrada só com o nome do erro, sem a chave nem a mensagem', async () => {
  const registros = capturarErros()
  try {
    const carta = dadosDaCarta()
    await gerarCartaPdf(carta, async () => { throw new TypeError(`barras quebradas para ${carta.nota.chaveDigitos}`) })
    assert.equal(registros.length, 1)
    const log = JSON.stringify(registros)
    assert.ok(log.includes('TypeError'))
    assert.ok(!log.includes(String(carta.nota.chaveDigitos)) && !log.includes('barras quebradas'), `o log vazou: ${log}`)
  } finally {
    // O console.error mockado por capturarErros() volta ao normal; sem isto os próximos testes do arquivo ficam mudos.
    mock.restoreAll()
  }
})
