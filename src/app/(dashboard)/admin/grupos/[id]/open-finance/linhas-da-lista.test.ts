// Regra pura da lista de contas do Open Finance do grupo (#634, PR3a-2 B): rótulo, titular, conta sumida no dia de Brasília e hora da
// última leitura. Sem banco: a casca entrega as linhas guardadas e o que o MOVA sabe de cada CNPJ.
import test from 'node:test'
import assert from 'node:assert/strict'
import type { ContaGuardada, TitularConhecido } from '@/lib/open-finance-contas'
import { respostaDoPedido } from '@/lib/open-finance-por-conta'
import { resumoDaLista } from './linhas-da-lista'

const CNPJ_DA_REDE = '11222333000181'
const CNPJ_DE_FORA = '45997418000153'
const CPF = '52998224725'
const VISTA = new Date('2026-12-16T20:19:00Z')

// Sem resposta gravada: o que a leitura cria (as colunas de resposta nascem em "Não", sem `respondido_em`).
const conta = (o: Partial<ContaGuardada> = {}): ContaGuardada =>
  ({ id: 'a', banco: 'Banco Ficticio', tipo: 'corrente', final: '2468', titularDocumento: null, vistaEm: VISTA, ausenteDesde: null,
    pix: false, despesa: false, despesaDesde: null, pixCustoTaxa: '0.000000', respondidoEm: null, ...o })
const respondida = (o: Partial<ContaGuardada> = {}) => conta({ respondidoEm: VISTA, ...o })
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

// Cenário 24 (puro): o que a tela escreve no lugar das perguntas, e o que ela começa respondido.
test('conta corrente nova: com perguntas, sem nada escolhido e com o estado "nova, sem resposta"', () => {
  const l = primeira(conta())
  assert.equal(l.estado, 'nova_sem_resposta')
  assert.equal(l.semPerguntas, null)
  assert.equal(l.guardadas, null)
  assert.deepEqual(l.resposta, { despesa: null, desde: null, pix: null, custo: '0,00' })
})

test('conta corrente respondida: a tela começa com o que está gravado, a data em AAAA-MM-DD e o custo em % com vírgula', () => {
  const l = primeira(respondida({ despesa: true, despesaDesde: '2026-01-01', pix: true, pixCustoTaxa: '0.008000' }))
  assert.equal(l.estado, 'respondida')
  assert.equal(l.guardadas, null)
  assert.deepEqual(l.resposta, { despesa: true, desde: '2026-01-01', pix: true, custo: '0,80' })
  assert.deepEqual(primeira(respondida()).resposta, { despesa: false, desde: null, pix: false, custo: '0,00' })
})

test('poupança e cartão: uma frase no lugar das perguntas, mesmo respondidos, e sem Sim/Não', () => {
  for (const [tipo, frase] of [['poupanca', 'poupança fica fora'], ['cartao', 'aparece em Cartões']] as const) {
    const l = primeira(respondida({ tipo }))
    assert.equal(l.estado, 'sem_perguntas')
    assert.equal(l.semPerguntas, frase)
    assert.equal(l.guardadas, null)
  }
})

test('conta sumida: as respostas guardadas em texto, sem perguntas; a sem resposta e a "Não" dizem "Não entra"', () => {
  const sumida = { ausenteDesde: VISTA }
  const completa = primeira(respondida({ ...sumida, despesa: true, despesaDesde: '2026-01-01', pix: true, pixCustoTaxa: '0.008000' }))
  assert.equal(completa.estado, 'sumiu')
  assert.equal(completa.semPerguntas, null)
  assert.deepEqual(completa.guardadas, { despesa: 'Sim, desde 01/01/2026 (guardado)', pix: 'Sim, custo 0,80% (guardado)' })
  assert.deepEqual(primeira(respondida({ ...sumida, despesa: true })).guardadas?.despesa, 'Sim (guardado)')
  assert.deepEqual(primeira(respondida(sumida)).guardadas, { despesa: 'Não entra', pix: 'Não entra' })
  assert.deepEqual(primeira(conta(sumida)).guardadas, { despesa: 'Não entra', pix: 'Não entra' })
})

test('titular de outra Rede: "Não entra" nas duas perguntas, sem perguntas e sem as respostas guardadas', () => {
  const l = primeira(respondida({ titularDocumento: CNPJ_DE_FORA, despesa: true, despesaDesde: '2026-01-01' }), conhecidos([CNPJ_DE_FORA, { tipo: 'outra_rede', rede: 'Rede Outra' }]))
  assert.equal(l.estado, 'titular_outra_rede')
  assert.deepEqual(l.guardadas, { despesa: 'Não entra', pix: 'Não entra' })
  assert.equal(l.semPerguntas, null)
})

test('titular da própria Rede e titular fora do MOVA seguem com as perguntas', () => {
  const rede = primeira(conta({ titularDocumento: CNPJ_DA_REDE }), conhecidos([CNPJ_DA_REDE, { tipo: 'rede', razaoSocial: null }]))
  const fora = primeira(conta({ titularDocumento: CNPJ_DE_FORA }))
  assert.deepEqual([rede.estado, rede.guardadas, fora.estado, fora.guardadas], ['nova_sem_resposta', null, 'nova_sem_resposta', null])
})

test('a ordem dos estados é a do servidor: poupança sumida segue "fora" e titular de outra Rede sumido segue "Não entra"', () => {
  const poupanca = primeira(respondida({ tipo: 'poupanca', ausenteDesde: VISTA }))
  assert.deepEqual([poupanca.estado, poupanca.semPerguntas, poupanca.guardadas], ['sem_perguntas', 'poupança fica fora', null])
  const alheia = primeira(respondida({ titularDocumento: CNPJ_DE_FORA, ausenteDesde: VISTA, despesa: true }), conhecidos([CNPJ_DE_FORA, { tipo: 'outra_rede', rede: 'Rede Outra' }]))
  assert.deepEqual([alheia.estado, alheia.guardadas], ['titular_outra_rede', { despesa: 'Não entra', pix: 'Não entra' }])
})

// Tela e servidor decidem pela mesma regra: a linha só tem Sim/Não quando um pedido certo seria aceito por `respostaDoPedido`.
test('a tela oferece as perguntas exatamente quando o servidor aceita responder, em todas as combinações de tipo, sumida, respondida e titular', () => {
  const alheio = conhecidos([CNPJ_DE_FORA, { tipo: 'outra_rede', rede: 'Rede Outra' }])
  for (const tipo of ['corrente', 'poupanca', 'cartao'] as const) {
    for (const ausenteDesde of [null, VISTA]) {
      for (const respondidoEm of [null, VISTA]) {
        for (const titularDocumento of [null, CNPJ_DE_FORA]) {
          const c = conta({ tipo, ausenteDesde, respondidoEm, titularDocumento })
          const l = primeira(c, alheio)
          const servidorAceita = respostaDoPedido({ despesa: false, pix: false }, { ...c, titularDeOutraRede: titularDocumento !== null }, { pix: null, despesa: null }).ok
          assert.equal(l.semPerguntas === null && l.guardadas === null, servidorAceita, JSON.stringify({ tipo, sumida: !!ausenteDesde, respondida: !!respondidoEm, alheio: !!titularDocumento }))
        }
      }
    }
  }
})
