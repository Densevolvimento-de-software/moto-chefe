import test from 'node:test'
import assert from 'node:assert/strict'
import { itensMarcadosNao, itensPendentes, sinalDoChecklist, sinalVisivel, type AssinaturaChecklist } from './checklist-pendencia'

// Datas literais (Brasília = UTC-3), para o teste não depender da função que ele testa.
const DESDE = new Date('2026-08-12T03:00:00.000Z') // 00:00 de 12/08/2026
const VENDA_DEPOIS = new Date('2026-09-01T15:00:00.000Z')
const VENDA_ANTES_DO_CORTE = new Date('2026-08-12T02:59:59.999Z') // 23:59:59 de 11/08/2026

type Resposta = 'ok' | 'nao' | 'na'
const respostas = (itens: Record<string, Resposta>, observacoes = '') => ({ itens, observacoes })
const digital = (r: unknown, assinadoEm: string): AssinaturaChecklist => ({ modo: 'digital', respostas: r, assinadoEm: new Date(assinadoEm) })
const papel = (assinadoEm: string): AssinaturaChecklist => ({ modo: 'papel', respostas: null, assinadoEm: new Date(assinadoEm) })

const COM_NAO = respostas({ 'Chave de ignição': 'ok', 'Freios em funcionamento': 'nao', 'Acelerador': 'ok' })
const DOIS_NAO = respostas({ 'Chave de ignição': 'nao', 'Freios em funcionamento': 'nao', 'Acelerador': 'ok' })
const SEM_NAO = respostas({ 'Chave de ignição': 'ok', 'Freios em funcionamento': 'na', 'Acelerador': 'ok' })

const sinal = (assinadas: AssinaturaChecklist[], naoAssinada = false, dataVenda = VENDA_DEPOIS) =>
  sinalDoChecklist({ desde: DESDE, dataVenda, assinadas, naoAssinada })

test('uma resposta NÃO numa checklist digital assinada vira pendência com a contagem', () => {
  assert.deepEqual(sinal([digital(COM_NAO, '2026-09-02T10:00:00Z')]), { tipo: 'pendencia', itensNao: 1 })
})

test('duas respostas NÃO somam na contagem da pendência', () => {
  assert.deepEqual(sinal([digital(DOIS_NAO, '2026-09-02T10:00:00Z')]), { tipo: 'pendencia', itensNao: 2 })
})

test('só OK e NA não geram pendência', () => {
  assert.equal(sinal([digital(SEM_NAO, '2026-09-02T10:00:00Z')]), null)
})

test('observação escrita que diz NÃO não gera pendência: só a resposta conta', () => {
  const comObservacao = respostas({ 'Chave de ignição': 'ok', 'Acelerador': 'ok' }, 'nao, precisa revisar')
  assert.equal(sinal([digital(comObservacao, '2026-09-02T10:00:00Z')]), null)
})

test('checklist refeita: vale a assinada mais recente, mesmo listada primeiro', () => {
  const antiga = digital(COM_NAO, '2026-09-01T10:00:00Z')
  const nova = digital(SEM_NAO, '2026-09-05T10:00:00Z')
  assert.equal(sinal([nova, antiga]), null)
})

test('checklist refeita: a assinada mais recente com NÃO gera pendência, mesmo com a antiga limpa', () => {
  const antiga = digital(SEM_NAO, '2026-09-01T10:00:00Z')
  const nova = digital(COM_NAO, '2026-09-05T10:00:00Z')
  assert.deepEqual(sinal([antiga, nova]), { tipo: 'pendencia', itensNao: 1 })
})

test('checklist assinada no papel mais recente que a digital vira aviso de papel, sem pendência', () => {
  const digitalComNao = digital(COM_NAO, '2026-09-01T10:00:00Z')
  const noPapel = papel('2026-09-05T10:00:00Z')
  assert.deepEqual(sinal([digitalComNao, noPapel]), { tipo: 'papel' })
})

test('checklist assinada só no papel vira aviso de papel', () => {
  assert.deepEqual(sinal([papel('2026-09-05T10:00:00Z')]), { tipo: 'papel' })
})

test('sem checklist assinada e com checklist ainda não assinada: aviso de não assinada', () => {
  assert.deepEqual(sinal([], true), { tipo: 'naoAssinada' })
})

test('checklist assinada com NÃO continua valendo quando há uma nova ainda não assinada', () => {
  assert.deepEqual(sinal([digital(COM_NAO, '2026-09-01T10:00:00Z')], true), { tipo: 'pendencia', itensNao: 1 })
})

test('sem nenhuma checklist: sem sinal', () => {
  assert.equal(sinal([], false), null)
})

test('respostas nulas ou em formato inesperado não geram pendência e não lançam erro', () => {
  for (const r of [null, {}, 'texto', { itens: 'x' }, { itens: null }]) {
    assert.equal(sinal([digital(r, '2026-09-02T10:00:00Z')]), null)
  }
})

test('venda de 12/08/2026 às 00:00 (Brasília) entra na regra', () => {
  const noCorte = new Date('2026-08-12T03:00:00.000Z')
  assert.deepEqual(sinal([digital(COM_NAO, '2026-08-12T15:00:00Z')], false, noCorte), { tipo: 'pendencia', itensNao: 1 })
})

test('venda de 11/08/2026 às 23:59 (Brasília) fica fora da regra', () => {
  assert.equal(sinal([digital(COM_NAO, '2026-08-11T15:00:00Z')], false, VENDA_ANTES_DO_CORTE), null)
})

const SINAL_PENDENCIA = { tipo: 'pendencia', itensNao: 1 } as const
const visivel = (over: Partial<Parameters<typeof sinalVisivel>[0]> = {}) => sinalVisivel({
  sinal: SINAL_PENDENCIA, papel: 'vendedor', usuarioId: 'vend-a', vendedorId: 'vend-a', liberada: true, ...over,
})

test('vendedor vê o sinal da própria venda', () => {
  assert.deepEqual(visivel(), SINAL_PENDENCIA)
})

test('vendedor não vê o sinal da venda de outro vendedor da mesma loja', () => {
  assert.equal(visivel({ vendedorId: 'vend-b' }), null)
})

test('aux_adm e admin veem o sinal de qualquer venda da loja', () => {
  assert.deepEqual(visivel({ papel: 'aux_adm', vendedorId: 'vend-b' }), SINAL_PENDENCIA)
  assert.deepEqual(visivel({ papel: 'admin_socio', vendedorId: 'vend-b' }), SINAL_PENDENCIA)
})

test('liberação desligada: sem sinal para nenhum papel', () => {
  assert.equal(visivel({ liberada: false }), null)
  assert.equal(visivel({ papel: 'aux_adm', liberada: false }), null)
})

test('sem sinal, nada aparece mesmo com a liberação ligada', () => {
  assert.equal(visivel({ sinal: null }), null)
})

const pendentes = (assinadas: AssinaturaChecklist[], dataVenda = VENDA_DEPOIS) =>
  itensPendentes({ desde: DESDE, dataVenda, assinadas })
const FREIOS = 'Freios em funcionamento'

test('itensMarcadosNao devolve os textos NÃO na ordem da checklist, não na ordem gravada', () => {
  assert.deepEqual(itensMarcadosNao(respostas({ 'Buzina': 'nao', 'Chave de ignição': 'nao', 'Acelerador': 'ok' })), ['Chave de ignição', 'Buzina'])
})

test('itensMarcadosNao deixa de fora OK e NA', () => {
  assert.deepEqual(itensMarcadosNao(respostas({ 'Ré': 'na', 'Lanterna': 'ok' })), [])
})

test('itensMarcadosNao põe no fim o texto que não está na checklist atual, como foi gravado', () => {
  assert.deepEqual(itensMarcadosNao(respostas({ 'Item antigo': 'nao', 'Buzina': 'nao' })), ['Buzina', 'Item antigo'])
})

test('itensMarcadosNao com formato inesperado devolve lista vazia e não lança erro', () => {
  for (const r of [null, {}, 'texto', { itens: 'x' }, { itens: null }]) {
    assert.deepEqual(itensMarcadosNao(r), [])
  }
})

test('itensMarcadosNao com itens em lista não conta nenhum NÃO: lista não é checklist', () => {
  assert.deepEqual(itensMarcadosNao({ itens: ['nao'] }), [])
})

test('itensPendentes lista os textos NÃO da checklist digital assinada', () => {
  assert.deepEqual(pendentes([digital(COM_NAO, '2026-09-02T10:00:00Z')]), [FREIOS])
})

test('itensPendentes na checklist refeita lista só os NÃO da mais recente', () => {
  const antiga = digital(respostas({ 'Buzina': 'nao' }), '2026-09-01T10:00:00Z')
  const nova = digital(respostas({ [FREIOS]: 'nao' }), '2026-09-05T10:00:00Z')
  assert.deepEqual(pendentes([antiga, nova]), [FREIOS])
})

test('itensPendentes com checklist em papel mais recente não lista nada', () => {
  assert.deepEqual(pendentes([digital(COM_NAO, '2026-09-01T10:00:00Z'), papel('2026-09-05T10:00:00Z')]), [])
})

test('itensPendentes de venda antes de 12/08 não lista nada', () => {
  assert.deepEqual(pendentes([digital(COM_NAO, '2026-08-11T15:00:00Z')], VENDA_ANTES_DO_CORTE), [])
})
