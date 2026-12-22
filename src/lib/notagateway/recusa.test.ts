import { test } from 'node:test'
import assert from 'node:assert/strict'
import { campoDaRecusa, codigosDaRecusa, fraseDaRecusa, gruposDaRecusa, recusaApontaIeDoCliente, telaDaRecusa } from './recusa'

test('lê o código da SEFAZ no início do motivo, com qualquer separador', () => {
  assert.deepEqual(codigosDaRecusa('237 - Rejeição: CPF do destinatário inválido'), ['237'])
  assert.deepEqual(codigosDaRecusa('778: Rejeição: Informado NCM inexistente'), ['778'])
})

test('lê os códigos da Nota Gateway, com letras, inclusive vários na mesma recusa', () => {
  assert.deepEqual(codigosDaRecusa('Código: GW7324\r\nDescrição: O CFOP do produto deve conter apenas números.'), ['GW7324'])
  assert.deepEqual(
    codigosDaRecusa('Nota Gateway recusou a nota: Código: CEST001\r\nDescrição: x; Código: _0006\r\nDescrição: y'),
    ['CEST001', '_0006'],
  )
})

test('motivo sem código não inventa um', () => {
  assert.deepEqual(codigosDaRecusa('Nota Gateway recusou a nota: sem detalhe'), [])
  assert.deepEqual(codigosDaRecusa(null), [])
})

test('cada código abre o grupo que o corrige', () => {
  assert.deepEqual(gruposDaRecusa('237 - Rejeição: CPF do destinatário inválido'), ['comprador'])
  assert.deepEqual(gruposDaRecusa('728 - Rejeição: NF-e sem informação da IE do destinatário'), ['comprador'])
  assert.deepEqual(gruposDaRecusa('778 - Rejeição: Informado NCM inexistente'), ['moto'])
  assert.deepEqual(gruposDaRecusa('Código: CEST001\r\nDescrição: CEST com 7 dígitos'), ['moto'])
  assert.deepEqual(gruposDaRecusa('Código: GW7324\r\nDescrição: O CFOP do produto deve conter apenas números.'), ['empresa'])
  assert.deepEqual(gruposDaRecusa('481 - Rejeição: Código Regime Tributário do emitente diverge do cadastro na SEFAZ'), ['empresa'])
})

test('CFOP × UF (523, 732, 733) abre comprador e empresa: costuma ser a UF do comprador', () => {
  for (const c of ['523', '732', '733']) assert.deepEqual(gruposDaRecusa(`${c} - Rejeição`), ['comprador', 'empresa'], c)
})

test('código desconhecido ou ausente abre os grupos editáveis', () => {
  assert.deepEqual(gruposDaRecusa('999 - Rejeição: Erro não catalogado'), ['comprador', 'moto'])
  assert.deepEqual(gruposDaRecusa('sem código'), ['comprador', 'moto'])
})

test('o "Por quê?" diz a causa em linguagem de loja, sem travessão', () => {
  assert.equal(fraseDaRecusa('237 - Rejeição: CPF do destinatário inválido'), 'O CPF do cliente está errado.')
  assert.equal(fraseDaRecusa('Código: GW7324\r\nDescrição: O CFOP do produto deve conter apenas números.'), 'O CFOP do produto está num formato que a nota não aceita.')
  assert.equal(fraseDaRecusa('302 - Uso Denegado'), 'A Inscrição Estadual do cliente está com problema na SEFAZ.')
})

test('código sem frase devolve nulo: a tela mostra o motivo como veio', () => {
  assert.equal(fraseDaRecusa('999 - Rejeição: Erro não catalogado'), null)
  assert.equal(fraseDaRecusa(null), null)
})

test('a tela da recusa: campos só quando há o que corrigir no cadastro (#347)', () => {
  const t = (motivo: string) => telaDaRecusa({ status: 'Negada', motivoStatus: motivo })
  assert.deepEqual(t('237 - Rejeição: CPF do destinatário inválido'), { tipo: 'corrigir', abertos: ['comprador'], empresa: false })
  assert.deepEqual(t('523 - Rejeição: CFOP'), { tipo: 'corrigir', abertos: ['comprador'], empresa: true })
  assert.deepEqual(t('999 - Rejeição: Erro não catalogado'), { tipo: 'corrigir', abertos: ['comprador', 'moto'], empresa: false })
  assert.deepEqual(t('Código: GW7324\r\nDescrição: x'), { tipo: 'empresa' })
  assert.deepEqual(t('302 - Uso Denegado'), { tipo: 'denegada_cliente' })
  assert.deepEqual(t('303 - Uso Denegado'), { tipo: 'denegada_cliente' })
  assert.deepEqual(t('301 - Uso Denegado'), { tipo: 'denegada_empresa' })
})

test('denegada sem código conhecido não abre campos: só emite a nova nota (#347)', () => {
  assert.deepEqual(telaDaRecusa({ status: 'Denegada', motivoStatus: null }), { tipo: 'denegada' })
  assert.deepEqual(telaDaRecusa({ status: 'Denegada', motivoStatus: 'Uso denegado' }), { tipo: 'denegada' })
})

test('539 abre a tela do número já usado, sem campos (#347)', () => {
  assert.deepEqual(telaDaRecusa({ status: 'Negada', motivoStatus: '539 - Rejeição: Duplicidade de NF-e, com diferença na Chave de Acesso' }), { tipo: 'duplicidade' })
})

const M841 = 'Código: 841\r\nDescrição: Codigo do tipo de veiculo inexistente. [nItem:1]'

test('841, 842 e 843 abrem o veículo quando a moto tem RENAVE (#673)', () => {
  assert.deepEqual(gruposDaRecusa(M841, true), ['veiculo'])
  assert.deepEqual(gruposDaRecusa('842 - Rejeição: Código da espécie de Veículo inexistente', true), ['veiculo'])
  assert.deepEqual(gruposDaRecusa('843 - Rejeição: Código da espécie de Veículo incompatível com o tipo do Veículo', true), ['veiculo'])
  assert.deepEqual(telaDaRecusa({ status: 'Negada', motivoStatus: M841 }, true), { tipo: 'corrigir', abertos: ['veiculo'], empresa: false })
})

test('moto sem RENAVE recusada com 841 cai nos grupos editáveis, sem veículo (#673)', () => {
  assert.deepEqual(gruposDaRecusa(M841, false), ['comprador', 'moto'])
  assert.deepEqual(telaDaRecusa({ status: 'Negada', motivoStatus: M841 }), { tipo: 'corrigir', abertos: ['comprador', 'moto'], empresa: false })
})

test('841 junto com recusa de empresa mantém o veículo aberto e marca a empresa (#673)', () => {
  const motivo = `${M841}; Código: GW7324\r\nDescrição: x`
  assert.deepEqual(telaDaRecusa({ status: 'Negada', motivoStatus: motivo }, true), { tipo: 'corrigir', abertos: ['veiculo'], empresa: true })
})

test('código desconhecido com RENAVE continua abrindo cliente e moto; o veículo fica fechado (#673)', () => {
  assert.deepEqual(gruposDaRecusa('999 - Rejeição: Erro não catalogado', true), ['comprador', 'moto'])
})

test('frases de 841, 842 e 843 sem travessão (#673)', () => {
  for (const c of ['841', '842', '843']) {
    const f = fraseDaRecusa(`${c} - Rejeição: x`)
    assert.ok(f, c)
    assert.ok(!f.includes('—'), c)
  }
  assert.match(fraseDaRecusa('841 - x') ?? '', /tipo de veículo/)
})

// Motivo no formato "código - texto", com o texto do título do artigo 223093 da base de conhecimento da Nota Gateway.
const M806 = '806 - Rejeição: Operação com ICMS-ST sem informação do CEST'

test('806 (ICMS-ST sem CEST) abre só a moto, onde o CEST se corrige (#17)', () => {
  assert.deepEqual(telaDaRecusa({ status: 'Negada', motivoStatus: M806 }), { tipo: 'corrigir', abertos: ['moto'], empresa: false })
})

test('o "Por quê?" do 806 diz que falta o CEST da moto (#17)', () => {
  assert.equal(fraseDaRecusa(M806), 'Falta o CEST da moto.')
})

test('a recusa aponta a IE do cliente só nos códigos 210, 728 e 690, venham da SEFAZ ou da Nota Gateway (#842)', () => {
  for (const motivo of ['210 - Rejeição: IE do destinatário inválida', '728 - Rejeição: IE do destinatário não informada', '690: Rejeição: indicador de IE', 'Código: 210\r\nDescrição: x']) {
    assert.equal(recusaApontaIeDoCliente(motivo), true, motivo)
  }
  for (const motivo of ['237 - Rejeição: CPF do destinatário inválido', '806 - Rejeição: sem CEST', '209 - Rejeição: IE do emitente inválida', '302 - Uso denegado: IE do destinatário', null, '']) {
    assert.equal(recusaApontaIeDoCliente(motivo), false, String(motivo))
  }
})

// Recusa de CFOP e de imposto com a tributação editável (#847): o que a configuração fiscal dizia vira a Tributação da nota.
const M678 = '678 - Rejeição: CFOP não combina com a tributação'
const MGW3331 = 'Código: GW3331\r\nDescrição: A tributação de ICMS não é aceita.'
const MGW3332 = 'Código: GW3332\r\nDescrição: A tributação de PIS não é aceita.'

test('com a tributação editável, a recusa de CFOP ou de código de imposto abre a Tributação e não a empresa (#847)', () => {
  for (const motivo of [M678, MGW3331, MGW3332]) {
    assert.deepEqual(gruposDaRecusa(motivo, false, true), ['tributacao'], motivo)
    assert.deepEqual(telaDaRecusa({ status: 'Negada', motivoStatus: motivo }, false, true), { tipo: 'corrigir', abertos: ['tributacao'], empresa: false }, motivo)
  }
})

test('com a tributação editável, 523, 732 e 733 abrem o comprador e a Tributação, sem a empresa (#847)', () => {
  for (const c of ['523', '732', '733']) {
    assert.deepEqual(gruposDaRecusa(`${c} - Rejeição`, false, true), ['comprador', 'tributacao'], c)
    assert.deepEqual(telaDaRecusa({ status: 'Negada', motivoStatus: `${c} - Rejeição` }, false, true), { tipo: 'corrigir', abertos: ['comprador', 'tributacao'], empresa: false }, c)
  }
})

test('sem a tributação editável a recusa de CFOP e de imposto fica como hoje, para a configuração (#847)', () => {
  assert.deepEqual(gruposDaRecusa(M678), ['empresa'])
  assert.deepEqual(gruposDaRecusa(M678, false, false), ['empresa'])
  assert.deepEqual(gruposDaRecusa('523 - Rejeição', false, false), ['comprador', 'empresa'])
  assert.deepEqual(telaDaRecusa({ status: 'Negada', motivoStatus: M678 }, false, false), { tipo: 'empresa' })
  assert.deepEqual(telaDaRecusa({ status: 'Negada', motivoStatus: '523 - Rejeição' }, false, false), { tipo: 'corrigir', abertos: ['comprador'], empresa: true })
})

test('IE e regime da empresa seguem para a configuração com a tributação editável (#847)', () => {
  for (const motivo of ['209 - Rejeição: IE do emitente', '481 - Rejeição: regime do emitente']) {
    assert.deepEqual(gruposDaRecusa(motivo, false, true), ['empresa'], motivo)
    assert.deepEqual(telaDaRecusa({ status: 'Negada', motivoStatus: motivo }, false, true), { tipo: 'empresa' }, motivo)
  }
})

test('recusa de CFOP junto com a da IE da empresa abre a Tributação e marca a empresa (#847)', () => {
  const motivo = 'Código: GW7324\r\nDescrição: x; Código: 209\r\nDescrição: y'
  assert.deepEqual(gruposDaRecusa(motivo, false, true), ['tributacao', 'empresa'])
  assert.deepEqual(telaDaRecusa({ status: 'Negada', motivoStatus: motivo }, false, true), { tipo: 'corrigir', abertos: ['tributacao'], empresa: true })
})

const MOTIVOS_NCM_CEST = ['806 - Rejeição: ICMS-ST sem CEST', '446 - Rejeição: CEST', '471 - Rejeição: NCM', '777 - Rejeição: NCM', '778 - Rejeição: NCM', 'Código: CEST001\r\nDescrição: x', 'Código: NCM001\r\nDescrição: x', 'Código: E008\r\nDescrição: x', 'Código: GW99223\r\nDescrição: x']

test('com a tributação editável, a recusa de NCM ou CEST abre a Tributação, porque a ficha da moto não se corrige pela recusa (#847)', () => {
  for (const motivo of MOTIVOS_NCM_CEST) {
    assert.deepEqual(gruposDaRecusa(motivo, false, true), ['tributacao'], motivo)
    assert.deepEqual(telaDaRecusa({ status: 'Negada', motivoStatus: motivo }, false, true), { tipo: 'corrigir', abertos: ['tributacao'], empresa: false }, motivo)
  }
})

test('sem a tributação editável, a recusa de NCM ou CEST segue no grupo da moto, como hoje (#847)', () => {
  for (const motivo of MOTIVOS_NCM_CEST) {
    assert.deepEqual(gruposDaRecusa(motivo), ['moto'], motivo)
    assert.deepEqual(gruposDaRecusa(motivo, false, false), ['moto'], motivo)
    assert.deepEqual(telaDaRecusa({ status: 'Negada', motivoStatus: motivo }, false, false), { tipo: 'corrigir', abertos: ['moto'], empresa: false }, motivo)
  }
})

test('o código de barras (891, 892) só se corrige trocando o NCM ou o CEST: com a chave abre a Tributação, sem a chave a moto (#847)', () => {
  for (const motivo of ['891 - Rejeição: GTIN x NCM', '892 - Rejeição: GTIN x CEST']) {
    assert.deepEqual(gruposDaRecusa(motivo, false, true), ['tributacao'], motivo)
    assert.deepEqual(telaDaRecusa({ status: 'Negada', motivoStatus: motivo }, false, true), { tipo: 'corrigir', abertos: ['tributacao'], empresa: false }, motivo)
    assert.deepEqual(gruposDaRecusa(motivo), ['moto'], motivo)
    assert.deepEqual(gruposDaRecusa(motivo, false, false), ['moto'], motivo)
    assert.deepEqual(telaDaRecusa({ status: 'Negada', motivoStatus: motivo }, false, false), { tipo: 'corrigir', abertos: ['moto'], empresa: false }, motivo)
  }
})

test('com a tributação editável, o código desconhecido abre o comprador e a Tributação, não a ficha da moto; sem a chave abre a moto (#847)', () => {
  for (const motivo of ['999 - Rejeição: Erro não catalogado', 'sem código']) {
    for (const renave of [false, true]) {
      assert.deepEqual(gruposDaRecusa(motivo, renave, true), ['comprador', 'tributacao'], `${motivo} renave=${renave}`)
      assert.deepEqual(telaDaRecusa({ status: 'Negada', motivoStatus: motivo }, renave, true), { tipo: 'corrigir', abertos: ['comprador', 'tributacao'], empresa: false }, `${motivo} renave=${renave}`)
    }
    assert.deepEqual(gruposDaRecusa(motivo, false, false), ['comprador', 'moto'], motivo)
    assert.deepEqual(telaDaRecusa({ status: 'Negada', motivoStatus: motivo }, false, false), { tipo: 'corrigir', abertos: ['comprador', 'moto'], empresa: false }, motivo)
  }
})

test('o campo que a recusa aponta: CEST, NCM, CFOP e o código de ICMS, PIS e COFINS; IE da empresa, código sem campo e sem código não apontam nenhum (#847)', () => {
  const campo = campoDaRecusa
  for (const m of ['892 - Rejeição: GTIN incompatível com CEST', '806 - Rejeição: ICMS-ST sem CEST', '446 - Rejeição: CEST', 'Código: CEST001\r\nDescrição: x']) assert.equal(campo(m), 'cest', m)
  for (const m of ['891 - Rejeição: GTIN incompatível com a NCM', '471 - Rejeição: NCM', '777 - Rejeição: NCM', '778 - Rejeição: NCM', 'Código: NCM001\r\nDescrição: x', 'Código: E008\r\nDescrição: x', 'Código: GW99223\r\nDescrição: x']) assert.equal(campo(m), 'ncm', m)
  for (const m of ['678 - Rejeição: CFOP', '518 - Rejeição: CFOP', 'Código: GW7324\r\nDescrição: x', 'Código: CFOP001\r\nDescrição: x', '523 - Rejeição', '732 - Rejeição', '733 - Rejeição']) assert.equal(campo(m), 'cfop', m)
  for (const m of ['Código: GW3331\r\nDescrição: x', 'Código: GW0901\r\nDescrição: x']) assert.equal(campo(m), 'cstIcms', m)
  assert.equal(campo('Código: GW3332\r\nDescrição: x'), 'cstPis')
  assert.equal(campo('Código: GW3333\r\nDescrição: x'), 'cstCofins')
  for (const m of ['209 - Rejeição: IE do emitente', '237 - Rejeição: CPF', '999 - Rejeição: Erro não catalogado', 'sem código', '']) assert.equal(campo(m), null, m)
  assert.equal(campo(null), null)
})

// O "Por quê?" com a tributação editável (#847): a tela abre a Tributação da nota, então a frase não manda para a configuração.
const MOTIVOS_DA_CONFIGURACAO = [
  '678 - Rejeição: CFOP', '518 - Rejeição: CFOP', 'Código: CFOP001\r\nDescrição: x', 'Código: GW3331\r\nDescrição: x',
  'Código: GW0901\r\nDescrição: x', 'Código: GW3332\r\nDescrição: x', 'Código: GW3333\r\nDescrição: x',
]

test('com a tributação editável, o "Por quê?" de CFOP e de imposto fala da nota e não da configuração (#847)', () => {
  for (const motivo of MOTIVOS_DA_CONFIGURACAO) {
    const frase = fraseDaRecusa(motivo, true)
    assert.ok(frase, motivo)
    assert.doesNotMatch(frase, /configura/i, motivo)
    assert.match(frase, /\bda nota\b/, motivo)
  }
})

test('sem a tributação editável, o "Por quê?" de CFOP e de imposto segue falando da configuração, como hoje (#847)', () => {
  for (const motivo of MOTIVOS_DA_CONFIGURACAO) {
    assert.match(fraseDaRecusa(motivo) ?? '', /configura/i, motivo)
    assert.equal(fraseDaRecusa(motivo, false), fraseDaRecusa(motivo), motivo)
  }
})

test('com a tributação editável, o "Por quê?" do código de barras (891, 892) diz que se corrige o NCM ou o CEST da nota (#847)', () => {
  assert.match(fraseDaRecusa('891 - Rejeição: GTIN', true) ?? '', /Corrija o NCM na tributação da nota\./)
  assert.match(fraseDaRecusa('892 - Rejeição: GTIN', true) ?? '', /Corrija o CEST na tributação da nota\./)
  assert.equal(fraseDaRecusa('891 - Rejeição: GTIN'), 'O código de barras da moto não combina com o NCM.')
  assert.equal(fraseDaRecusa('892 - Rejeição: GTIN', false), 'O código de barras da moto não combina com o CEST.')
})

test('com a tributação editável, o "Por quê?" dos outros códigos não muda (#847)', () => {
  for (const motivo of ['237 - Rejeição: CPF', '806 - Rejeição: CEST', 'Código: GW7324\r\nDescrição: x', '523 - Rejeição', '209 - Rejeição: IE do emitente']) {
    assert.equal(fraseDaRecusa(motivo, true), fraseDaRecusa(motivo), motivo)
  }
  assert.equal(fraseDaRecusa('999 - Rejeição: Erro não catalogado', true), null)
})
