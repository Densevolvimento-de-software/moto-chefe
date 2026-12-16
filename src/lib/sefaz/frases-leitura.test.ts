// Frases da leitura da SEFAZ por CNPJ (#629): a ação (resposta do clique) e a tela (linha do CNPJ) usam as mesmas funções.
import test from 'node:test'
import assert from 'node:assert/strict'
import { avisosDaLeitura, fraseDoCstat, fraseDoUltimoErro, fraseSemCertificado } from './frases-leitura'

const A = { id: 'a', cnpj: '11222333000181', ativo: true }
const B = { id: 'b', cnpj: '45997418000153', ativo: true }
const C = { id: 'c', cnpj: '07526557000100', ativo: true }

test('1 CNPJ no grupo: a frase de sempre, sem citar CNPJ', () => {
  assert.equal(fraseSemCertificado([A], new Set(), 'a'), 'Este grupo não tem certificado digital cadastrado. Envie em /admin/notas-fiscais, no painel do CNPJ.')
})

test('2 CNPJs e o A1 só do outro: cita os dois CNPJs e diz que o do outro não serve', () => {
  assert.equal(
    fraseSemCertificado([A, B], new Set(['a']), 'b'),
    'O CNPJ 45.997.418/0001-53 não tem certificado digital. O grupo tem o de 11.222.333/0001-81, que não serve para ler as notas deste. Envie o certificado dele em /admin/notas-fiscais, no painel do CNPJ.',
  )
})

test('2 CNPJs e nenhum A1 no grupo: pede o certificado deste CNPJ', () => {
  assert.equal(fraseSemCertificado([A, B], new Set(), 'b'), 'O CNPJ 45.997.418/0001-53 não tem certificado digital cadastrado. Envie em /admin/notas-fiscais, no painel do CNPJ.')
})

// A ação lê a lista sem ordem e a tela a lê ordenada: o CNPJ citado não pode depender da ordem da lista.
test('3 CNPJs e o A1 em dois: cita o de menor número, qualquer que seja a ordem da lista', () => {
  for (const lista of [[A, B, C], [C, B, A], [B, A, C]]) {
    const frase = fraseSemCertificado(lista, new Set(['a', 'c']), 'b')
    assert.match(frase, /O grupo tem o de 07\.526\.557\/0001-00,/)
    assert.doesNotMatch(frase, /11\.222\.333/)
  }
})

// O A1 de um CNPJ inativo não ajuda quem lê (o protótipo só citava CNPJ ativo): a frase pede o certificado deste CNPJ.
test('o único A1 de outro CNPJ é de um CNPJ inativo: a frase não o cita e pede o certificado deste CNPJ', () => {
  assert.equal(
    fraseSemCertificado([A, { ...B, ativo: false }], new Set(['b']), 'a'),
    'O CNPJ 11.222.333/0001-81 não tem certificado digital cadastrado. Envie em /admin/notas-fiscais, no painel do CNPJ.',
  )
})

test('um inativo (menor número) e um ativo com A1: cita o ativo', () => {
  const frase = fraseSemCertificado([A, B, { ...C, ativo: false }], new Set(['a', 'c']), 'b')
  assert.match(frase, /O grupo tem o de 11\.222\.333\/0001-81,/)
  assert.doesNotMatch(frase, /07\.526\.557/)
})

test('o A1 do próprio CNPJ não conta como "o de outro": a frase pede o certificado, sem citar ninguém', () => {
  assert.equal(fraseSemCertificado([A, B], new Set(['b']), 'b'), 'O CNPJ 45.997.418/0001-53 não tem certificado digital cadastrado. Envie em /admin/notas-fiscais, no painel do CNPJ.')
})

// A tela de 1 CNPJ segue com o texto de hoje da página ("A tela pode estar desatualizada"); a linha do CNPJ troca só o sujeito.
test('cStat fora de 137/138: o texto de hoje da página, com o sujeito de quem chama', () => {
  assert.equal(
    fraseDoCstat(589, '15/12/2026 10:02', 'A tela'),
    'A SEFAZ respondeu cStat 589 em 15/12/2026 10:02, que não é um retorno normal (137/138) — a última leitura não trouxe nada. A tela pode estar desatualizada até isso ser resolvido.',
  )
  assert.match(fraseDoCstat(null, 'x', 'A lista deste CNPJ'), /^A SEFAZ respondeu cStat — em x,.* A lista deste CNPJ pode estar desatualizada até isso ser resolvido\.$/)
})

test('o erro gravado vira "Última sincronização falhou: ..."', () => {
  assert.equal(fraseDoUltimoErro('Falha de rede'), 'Última sincronização falhou: Falha de rede')
})

const em = new Date('2026-12-15T13:02:00Z')

test('avisos da linha: leitura normal, sem estado ou só com a janela gravada não avisam nada', () => {
  assert.deepEqual(avisosDaLeitura(null), [])
  assert.deepEqual(avisosDaLeitura({ ultimoCstat: 138, ultimoErro: null, atualizadoEm: em }), [])
  assert.deepEqual(avisosDaLeitura({ ultimoCstat: 137, ultimoErro: null, atualizadoEm: em }), [])
  // Linha criada pela janela sem nenhuma resposta da SEFAZ (ex.: CNPJ sem A1): não há cStat para reclamar.
  assert.deepEqual(avisosDaLeitura({ ultimoCstat: null, ultimoErro: null, atualizadoEm: em }), [])
})

test('avisos da linha: cStat fora de 137/138 vira um aviso, com a hora de Brasília', () => {
  assert.deepEqual(avisosDaLeitura({ ultimoCstat: 656, ultimoErro: null, atualizadoEm: em }), [
    { tipo: 'erro', texto: 'A SEFAZ recusou a última leitura deste CNPJ por consumo indevido (656). A lista dele pode estar desatualizada.' },
  ])
  assert.deepEqual(avisosDaLeitura({ ultimoCstat: 589, ultimoErro: null, atualizadoEm: em }), [
    { tipo: 'erro', texto: 'A SEFAZ respondeu cStat 589 em 15/12/2026 10:02, que não é um retorno normal (137/138) — a última leitura não trouxe nada. A lista deste CNPJ pode estar desatualizada até isso ser resolvido.' },
  ])
})

// A falha de rede grava a hora dela e deixa o cStat da resposta anterior: essa hora não é a da resposta da SEFAZ.
test('avisos da linha: com erro gravado, um aviso para cada, e o do cStat sai sem data', () => {
  assert.deepEqual(avisosDaLeitura({ ultimoCstat: 589, ultimoErro: 'Falha de rede', atualizadoEm: em }), [
    { tipo: 'alerta', texto: 'Última sincronização falhou: Falha de rede' },
    { tipo: 'erro', texto: 'A SEFAZ respondeu cStat 589, que não é um retorno normal (137/138) — a última leitura não trouxe nada. A lista deste CNPJ pode estar desatualizada até isso ser resolvido.' },
  ])
})
