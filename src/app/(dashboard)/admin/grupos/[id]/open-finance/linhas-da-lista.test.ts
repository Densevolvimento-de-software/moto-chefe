// Regra pura da lista de contas do Open Finance do grupo (#634, PR3a-2 B): rótulo, titular, conta sumida no dia de Brasília e hora da
// última leitura. Sem banco: a casca entrega as linhas guardadas e o que o MOVA sabe de cada CNPJ.
import test from 'node:test'
import assert from 'node:assert/strict'
import type { ContaGuardada, TitularConhecido } from '@/lib/open-finance-contas'
import { resumoDaLista } from './linhas-da-lista'

const CNPJ_DA_REDE = '11222333000181'
const CNPJ_DE_FORA = '45997418000153'
const CPF = '52998224725'
const VISTA = new Date('2026-12-16T20:19:00Z')

const conta = (o: Partial<ContaGuardada> = {}): ContaGuardada =>
  ({ id: 'a', banco: 'Banco Ficticio', tipo: 'corrente', final: '2468', titularDocumento: null, vistaEm: VISTA, ausenteDesde: null, ...o })
const conhecidos = (...pares: [string, TitularConhecido][]) => new Map(pares)
const primeira = (c: ContaGuardada, c2: ReadonlyMap<string, TitularConhecido> = conhecidos()) => resumoDaLista([c], c2).linhas[0]

test('o rótulo traz banco, tipo e final; sem final, nada de "final"', () => {
  assert.equal(primeira(conta()).rotulo, 'Banco Ficticio · Corrente · final 2468')
  assert.equal(primeira(conta({ tipo: 'poupanca', final: '7744' })).rotulo, 'Banco Ficticio · Poupança · final 7744')
  assert.equal(primeira(conta({ tipo: 'cartao', final: '9911' })).rotulo, 'Banco Ficticio · Cartão de crédito · final 9911')
  assert.equal(primeira(conta({ final: null })).rotulo, 'Banco Ficticio · Corrente')
})

test('titular da própria Rede: razão social e o CNPJ com máscara; sem razão social, só o CNPJ', () => {
  const c = conta({ titularDocumento: CNPJ_DA_REDE })
  const l = primeira(c, conhecidos([CNPJ_DA_REDE, { tipo: 'rede', razaoSocial: 'Exemplo Motos Ltda' }]))
  assert.deepEqual([l.titular, l.titularDetalhe], ['Exemplo Motos Ltda', '11.222.333/0001-81'])
  const semRazao = primeira(c, conhecidos([CNPJ_DA_REDE, { tipo: 'rede', razaoSocial: null }]))
  assert.deepEqual([semRazao.titular, semRazao.titularDetalhe], ['11.222.333/0001-81', null])
})

test('titular de outra Rede: o nome da Rede e "titular de outra Rede", sem o CNPJ', () => {
  const l = primeira(conta({ titularDocumento: CNPJ_DE_FORA }), conhecidos([CNPJ_DE_FORA, { tipo: 'outra_rede', rede: 'Rede Outra' }]))
  assert.deepEqual([l.titular, l.titularDetalhe], ['Rede Outra', 'titular de outra Rede'])
})

test('titular fora do MOVA: só o CNPJ ou o CPF com máscara, sem rótulo nem nome', () => {
  const cnpj = primeira(conta({ titularDocumento: CNPJ_DE_FORA }))
  const cpf = primeira(conta({ titularDocumento: CPF }))
  assert.deepEqual([cnpj.titular, cnpj.titularDetalhe], ['45.997.418/0001-53', null])
  assert.deepEqual([cpf.titular, cpf.titularDetalhe], ['529.982.247-25', null])
})

test('titular que o banco não informou: "Não informado"', () => {
  const l = primeira(conta({ titularDocumento: null }))
  assert.deepEqual([l.titular, l.titularDetalhe], ['Não informado', null])
})

test('conta sumida às 23h30 de Brasília traz o dia de Brasília, e não o do UTC', () => {
  const ausenteDesde = new Date('2026-12-17T02:30:00Z')
  assert.equal(primeira(conta({ ausenteDesde })).sumiuEm, '16/12/2026')
  assert.equal(primeira(conta()).sumiuEm, null)
})

test('as contas sumidas ficam na lista e não entram na contagem de presentes', () => {
  const r = resumoDaLista([conta({ id: 'a' }), conta({ id: 'b', ausenteDesde: VISTA }), conta({ id: 'c' })], conhecidos())
  assert.deepEqual(r.linhas.map(l => l.id), ['a', 'b', 'c'])
  assert.equal(r.presentes, 2)
})

test('a última leitura é a mais nova entre as horas vistas e as de ausência, em Brasília, com "h" entre hora e minuto', () => {
  const r = resumoDaLista([
    conta({ id: 'a', vistaEm: new Date('2026-12-16T20:19:00Z') }),
    conta({ id: 'b', vistaEm: new Date('2026-12-15T10:00:00Z'), ausenteDesde: new Date('2026-12-17T02:30:00Z') }),
  ], conhecidos())
  assert.equal(r.ultimaLeitura, '16/12/2026 às 23h30')
  assert.equal(resumoDaLista([], conhecidos()).ultimaLeitura, null)
})
