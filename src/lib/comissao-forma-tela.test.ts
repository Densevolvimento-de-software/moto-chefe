import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formaComEscolha, formaNaTela, opcoesDaTela, textoDaTrocaDeForma } from './comissao-forma-tela'

test('grupo sem nenhuma linha aparece sem forma, desde o início, sem troca pendente', () => {
  assert.deepEqual(formaNaTela([], '2026-12'), {
    atual: 'Sem forma', desde: 'Desde o início', pendente: null, escolhaInicial: 'sem_forma', formaDeHoje: 'sem_forma',
  })
})

test('forma vigente mostra desde qual mês vale', () => {
  assert.deepEqual(formaNaTela([{ vigenciaInicio: '2026-10', forma: 'forma_2' }], '2026-12'), {
    atual: 'Forma 2 (líquido da comissão)', desde: 'Desde outubro de 2026', pendente: null, escolhaInicial: 'forma_2', formaDeHoje: 'forma_2',
  })
})

test('troca pendente aparece com o mês em que vale; o diálogo começa nela', () => {
  const r = formaNaTela([
    { vigenciaInicio: '2026-10', forma: 'forma_2' },
    { vigenciaInicio: '2027-01', forma: 'forma_1' },
  ], '2026-12')
  assert.equal(r.pendente, 'A partir de janeiro de 2027: Forma 1 (valor cheio das motos)')
  assert.equal(r.escolhaInicial, 'forma_1')
  assert.equal(r.formaDeHoje, 'forma_2')
})

test('descrição das formas só fala do que esta entrega: a escolha fica guardada, sem prometer painel ou Folha', () => {
  const t = textoDaTrocaDeForma('Maringá', '2027-01')
  assert.equal(t.opcoes[1].descricao, 'Base da comissão: valor cheio das motos.')
  assert.equal(t.opcoes[2].descricao, 'Base da comissão: valor líquido, descontadas as taxas de cartão.')
  assert.doesNotMatch(t.opcoes.map(o => o.descricao).join(' '), /Painel|Folha|estimad/)
})

test('escolha da forma de hoje sobre uma pendência tira a pendência; outra forma mostra a troca do mês', () => {
  const comPendente = formaNaTela([{ vigenciaInicio: '2027-01', forma: 'forma_1' }], '2026-12')
  assert.deepEqual(formaComEscolha(comPendente, 'sem_forma', '2027-01'), {
    atual: 'Sem forma', desde: 'Desde o início', pendente: null, escolhaInicial: 'sem_forma', formaDeHoje: 'sem_forma',
  })
  assert.equal(formaComEscolha(comPendente, 'forma_2', '2027-01').pendente, 'A partir de janeiro de 2027: Forma 2 (líquido da comissão)')
  assert.equal(formaComEscolha(comPendente, undefined, '2027-01'), comPendente)
})

test('texto da troca: título com o nome do grupo, aviso do mês e as três opções', () => {
  const t = textoDaTrocaDeForma('Maringá', '2027-01')
  assert.equal(t.titulo, 'Trocar a forma da comissão de Maringá?')
  assert.equal(t.aviso, 'Vale a partir de janeiro de 2027. Os meses passados não mudam.')
  assert.deepEqual(t.opcoes.map(o => o.forma), ['sem_forma', 'forma_1', 'forma_2'])
  assert.equal(t.opcoes[1].rotulo, 'Forma 1 (valor cheio das motos)')
  assert.equal(t.rotuloEnviar, 'Confirmar troca')
})

test('cada grupo leva a própria forma e o próprio simulador, na mesma linha da consulta', () => {
  const grupos = [
    { id: 'g1', nome: 'Maringá', contaNome: 'Conta A', ligada: true, simuladorLigado: true, linhas: [] },
    { id: 'g2', nome: 'Londrina', contaNome: 'Conta A', ligada: false, simuladorLigado: false, linhas: [{ vigenciaInicio: '2026-10', forma: 'forma_2' as const }] },
  ]
  const [maringa, londrina] = opcoesDaTela(grupos, '2026-12')
  assert.equal(maringa.ligada, true)
  assert.equal(maringa.simuladorLigado, true)
  assert.equal(maringa.forma.atual, 'Sem forma')
  assert.equal(londrina.simuladorLigado, false)
  assert.equal(londrina.forma.atual, 'Forma 2 (líquido da comissão)')
})
