import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseMotosInfCpl, mapearModelo, extrairDaNfe, extrairItensDePeca, ehCfopDeRemessa } from './nfe-entrada'
import { extrairFiscalDaNfe, ligarFichasAosChassis } from './nfe-fiscal'
import { NOTA_PECAS_COM_CEST, NOTA_PECAS_MISTA, NOTA_PECAS_REMESSA, NOTA_PECAS_SEM_CEST } from '../test/nfe-pecas-sintetica'

// infCpl reais das notas de amostra (FSist).
const NF_1 = 'JETMAX 1000W LYDAE3936T1205576 JYX1000W260580054 VERMELHO;Valor de ICMS credito presumido: R$ 85,03'
const NF_SOMA = 'SOMA 1000W MCBRSOMA251031042 BRANCO;SOMA 1000W MCBRSOMA251030131 CINZA;SOMA 1000W MCBRSOMA251024145 PRETO;;;'
const NF_GIGA = 'GIGA C/ BAU 1000W LA2025SA120001282 QS60V30H25121806153 AZUL'

test('1 moto com motor; ignora a linha de ICMS', () => {
  const m = parseMotosInfCpl(NF_1)
  assert.equal(m.length, 1)
  assert.deepEqual(m[0], { modelo: 'JETMAX', chassi: 'LYDAE3936T1205576', motor: 'JYX1000W260580054', cor: 'VERMELHO' })
})

test('moto SEM motor (SOMA) e ignora os ";;;" vazios', () => {
  const m = parseMotosInfCpl(NF_SOMA)
  assert.equal(m.length, 3)
  assert.deepEqual(m[0], { modelo: 'SOMA', chassi: 'MCBRSOMA251031042', motor: '', cor: 'BRANCO' })
  assert.equal(m[2].cor, 'PRETO')
})

test('modelo com espaço no nome (GIGA C/ BAU)', () => {
  const m = parseMotosInfCpl(NF_GIGA)
  assert.equal(m.length, 1)
  assert.deepEqual(m[0], { modelo: 'GIGA C/ BAU', chassi: 'LA2025SA120001282', motor: 'QS60V30H25121806153', cor: 'AZUL' })
})

// NF 41296: a fábrica passou a marcar a variante entre a potência e o chassi.
// Sem tratar, "(RC)" era lido como chassi, o chassi virava motor e o motor sumia.
const NF_X12_RC = 'X12 1000W (RC) HL5TCAH3XT9W50420 10ZW6073316YA26190420 CARBONO;X12 1000W (RC) HL5TCAH32T9W50413 10ZW6073316YA26190413 CARBONO;Valor de ICMS credito presumido: R$ 646,44'
// Mesma variante colada na potência, como aparece em notas antigas do mesmo fornecedor.
const NF_X12_RC_COLADO = 'X12 1000W(RC) HL5TCAH3XS9W71248 10ZW6073316YA25181248 PRETO'
// NF 41360: cor com duas palavras — "cor = último token" perdia o "AZUL".
const NF_ROMA = 'ROMA 3000W HL5TCAH37T9W50049 12ZW6073316YA260190085 AZUL TURQUESA'
// NF 40743: número de motor com barra — não pode ser confundido com cor.
const NF_BIG_TRI = 'BIG TRI 1000W XL2026042062 HRD48/60V1000W202604120315 BRANCO'
// NF 41171: duas motos de modelos diferentes na mesma nota.
const NF_LUX = 'LUX 1000W R5XWL6315TM050036 MDKA60V1000W2605000036 MARFIM;TITAN 1000W R5XWL6325TM050188 MDKA60V1000W2605000188 CINZA'

test('variante entre parênteses não vira chassi (NF 41296)', () => {
  const m = parseMotosInfCpl(NF_X12_RC)
  assert.equal(m.length, 2)
  assert.deepEqual(m[0], {
    modelo: 'X12',
    chassi: 'HL5TCAH3XT9W50420',
    motor: '10ZW6073316YA26190420',
    cor: 'CARBONO',
  })
  assert.equal(m[1].chassi, 'HL5TCAH32T9W50413')
})

test('variante colada na potência ainda identifica a moto', () => {
  const m = parseMotosInfCpl(NF_X12_RC_COLADO)
  assert.equal(m.length, 1)
  assert.deepEqual(m[0], {
    modelo: 'X12',
    chassi: 'HL5TCAH3XS9W71248',
    motor: '10ZW6073316YA25181248',
    cor: 'PRETO',
  })
})

test('cor com duas palavras não é cortada (NF 41360)', () => {
  const m = parseMotosInfCpl(NF_ROMA)
  assert.deepEqual(m[0], {
    modelo: 'ROMA',
    chassi: 'HL5TCAH37T9W50049',
    motor: '12ZW6073316YA260190085',
    cor: 'AZUL TURQUESA',
  })
})

test('motor com barra continua sendo motor (NF 40743)', () => {
  const m = parseMotosInfCpl(NF_BIG_TRI)
  assert.deepEqual(m[0], {
    modelo: 'BIG TRI',
    chassi: 'XL2026042062',
    motor: 'HRD48/60V1000W202604120315',
    cor: 'BRANCO',
  })
})

test('modelos diferentes na mesma nota (NF 41171)', () => {
  const m = parseMotosInfCpl(NF_LUX)
  assert.equal(m.length, 2)
  assert.deepEqual(m[0], { modelo: 'LUX', chassi: 'R5XWL6315TM050036', motor: 'MDKA60V1000W2605000036', cor: 'MARFIM' })
  assert.deepEqual(m[1], { modelo: 'TITAN', chassi: 'R5XWL6325TM050188', motor: 'MDKA60V1000W2605000188', cor: 'CINZA' })
})

// Notas do mesmo fornecedor SEM a potência no texto. A potência vive no
// cadastro de Modelos (modelos.potencia_w), não na nota — então ela não pode
// ser a âncora do parser. Antes disso, estas notas vinham com ZERO motos.
const NF_BOB = 'BOB MC172922511892941 CINZA;BOB MC172922512890248 CINZA'   // NF 334/347
const NF_X12_SEM_POTENCIA = 'X12 MCBRX122602090055 VERMELHO'              // NF 365
const NF_X12_POTENCIA_COLADA = 'X12-1000W MCBRX122602110077 AZUL'         // NF 359
const NF_JET_NFC = 'JET C/ NFC LA2026SA040008735 BRANCO'                  // NF 360
const NF_X12_TRACO = 'X12- HL5TCAH31S9W61210 10ZW6073316YA25171210 PRETO' // NF 365

test('nota sem potência no texto (NF 334/347)', () => {
  const m = parseMotosInfCpl(NF_BOB)
  assert.equal(m.length, 2)
  assert.deepEqual(m[0], { modelo: 'BOB', chassi: 'MC172922511892941', motor: '', cor: 'CINZA' })
  assert.equal(m[1].chassi, 'MC172922512890248')
})

test('modelo sem potência, uma palavra (NF 365)', () => {
  assert.deepEqual(parseMotosInfCpl(NF_X12_SEM_POTENCIA)[0], {
    modelo: 'X12', chassi: 'MCBRX122602090055', motor: '', cor: 'VERMELHO',
  })
})

test('potência colada no modelo (NF 359)', () => {
  const m = parseMotosInfCpl(NF_X12_POTENCIA_COLADA)
  assert.deepEqual(m[0], { modelo: 'X12-1000W', chassi: 'MCBRX122602110077', motor: '', cor: 'AZUL' })
  // o de-para resolve o sufixo de potência contra o cadastro
  assert.equal(mapearModelo(m[0].modelo, ['X12']), 'X12')
})

test('modelo com barra e sem potência (NF 360)', () => {
  const m = parseMotosInfCpl(NF_JET_NFC)
  assert.deepEqual(m[0], { modelo: 'JET C/ NFC', chassi: 'LA2026SA040008735', motor: '', cor: 'BRANCO' })
  assert.equal(mapearModelo(m[0].modelo, ['JET']), 'JET')
})

test('modelo terminado em traço, com motor (NF 365)', () => {
  const m = parseMotosInfCpl(NF_X12_TRACO)
  assert.deepEqual(m[0], {
    modelo: 'X12-', chassi: 'HL5TCAH31S9W61210', motor: '10ZW6073316YA25171210', cor: 'PRETO',
  })
  assert.equal(mapearModelo(m[0].modelo, ['X12']), 'X12')
})

// NF 40916/40730: chassi só de dígitos, sem nenhuma letra.
const NF_JOY = 'JOY SUPER 800W 172922506150880 LM60V800W2025062700300 BRANCO'
// NF 40743/40957: a variante aparece com o parêntese aberto e não fechado.
const NF_RP_ABERTO = 'X12 1000W (RP HL5TCAH39T9W50781 10ZW6073316YA26190781 CARBONO'

test('chassi só de dígitos (NF 40916)', () => {
  assert.deepEqual(parseMotosInfCpl(NF_JOY)[0], {
    modelo: 'JOY SUPER', chassi: '172922506150880', motor: 'LM60V800W2025062700300', cor: 'BRANCO',
  })
})

test('variante com parêntese não fechado não entra no modelo (NF 40743)', () => {
  assert.deepEqual(parseMotosInfCpl(NF_RP_ABERTO)[0], {
    modelo: 'X12', chassi: 'HL5TCAH39T9W50781', motor: '10ZW6073316YA26190781', cor: 'CARBONO',
  })
})

// NF de 21/10: variante antes da potência e cor com a segunda cor entre parênteses.
const NF_X11_COR_PARENTESES = 'X11-12 (RC) 3000W HL5TCAH32T9W54171 12ZW6073316YA26194171 CINZA(BRANCO);X11-12 (RP) 3000W HL5TCAH30T9W54069 12ZW6073316YA26194069 PRETO(AMARELO)'

test('cor com parênteses não descarta a moto (NF de 21/10)', () => {
  assert.deepEqual(parseMotosInfCpl(NF_X11_COR_PARENTESES), [
    { modelo: 'X11-12', chassi: 'HL5TCAH32T9W54171', motor: '12ZW6073316YA26194171', cor: 'CINZA(BRANCO)' },
    { modelo: 'X11-12', chassi: 'HL5TCAH30T9W54069', motor: '12ZW6073316YA26194069', cor: 'PRETO(AMARELO)' },
  ])
})

test('linha de ICMS continua sendo descartada', () => {
  assert.deepEqual(parseMotosInfCpl('Valor de ICMS credito presumido: R$ 646,44'), [])
})

const MODELOS = ['BOB', 'GIGA', 'JET', 'JETMAX', 'SOMA', 'MC20', 'MC20 MINI']

test('de-para: match exato', () => {
  assert.equal(mapearModelo('SOMA', MODELOS), 'SOMA')
  assert.equal(mapearModelo('jetmax', MODELOS), 'JETMAX')
})

test('de-para: prefixo — GIGA C/ BAU vira GIGA', () => {
  assert.equal(mapearModelo('GIGA C/ BAU', MODELOS), 'GIGA')
})

test('de-para: exato não é encurtado — MC20 MINI fica MC20 MINI', () => {
  assert.equal(mapearModelo('MC20 MINI', MODELOS), 'MC20 MINI')
})

test('de-para: JETMAX não vira JET (palavra inteira)', () => {
  assert.equal(mapearModelo('JETMAX', MODELOS), 'JETMAX')
})

test('de-para: sem correspondência devolve null', () => {
  assert.equal(mapearModelo('MODELO INEXISTENTE ZZZ', MODELOS), null)
})

test('extrairDaNfe pega nNF e conta quantidade dos produtos', () => {
  const xml = '<xml><ide><nNF>40898</nNF></ide><det><prod><qCom>1.0000</qCom></prod></det>' +
    `<infAdic><infCpl>${NF_1}</infCpl></infAdic></xml>`
  const r = extrairDaNfe(xml)
  assert.equal(r.nNF, '40898')
  assert.equal(r.qtdProdutos, 1)
  assert.equal(parseMotosInfCpl(r.infCpl).length, r.qtdProdutos)
})

// NF 41671/41700 (ago/2026): a fábrica passou a escrever "JET MAX" com espaço,
// mas o cadastro é "JETMAX". Sem casar ignorando o espaço, o fallback de prefixo
// derrubava as 33 motos para o modelo "JET", que também existe.
test('de-para: JET MAX (com espaço) casa com JETMAX, não com JET', () => {
  assert.equal(mapearModelo('JET MAX', MODELOS), 'JETMAX')
  assert.equal(mapearModelo('JET MAX 1000W', MODELOS), 'JETMAX')
})

test('de-para: espaço a mais/a menos casa nos dois sentidos', () => {
  assert.equal(mapearModelo('MC20MINI', MODELOS), 'MC20 MINI')
  assert.equal(mapearModelo('BIGTRI', ['BIG TRI', 'BIG']), 'BIG TRI')
})

// --- Itens de peça (#341) ---
// Forma da NF 43837 (capacetes): o mesmo cProd em cores diferentes, uCom PECAS.
function det(n: number, p: { cProd: string; xProd: string; ncm: string; uCom?: string; qCom: string; vUnCom: string }) {
  return `<det nItem="${n}"><prod><cProd>${p.cProd}</cProd><cEAN>SEM GTIN</cEAN><xProd>${p.xProd}</xProd><NCM>${p.ncm}</NCM><CFOP>6102</CFOP><uCom>${p.uCom ?? 'PECAS'}</uCom><qCom>${p.qCom}</qCom><vUnCom>${p.vUnCom}</vUnCom></prod><imposto><ICMS><ICMS00><orig>1</orig><CST>00</CST></ICMS00></ICMS></imposto></det>`
}
const nota = (...dets: string[]) => `<nfeProc><NFe><infNFe Id="NFe${'1'.repeat(44)}"><ide><nNF>43837</nNF></ide>${dets.join('')}<infAdic><infCpl></infCpl></infAdic></infNFe></NFe></nfeProc>`
const CAPACETE = 'CAPACETE PARA USO DESTINADO A CICLISTA FEITO COM ABS + EPS COM REGULAGEM DE AJUSTE COM PROTECAO SUPERIOR'

test('itens de peça: nota de capacetes (forma da 43837) devolve as 5 linhas e 12 unidades, com código repetido', () => {
  const xml = nota(
    det(1, { cProd: '26102A', xProd: 'CAPACETE ABS SEM PROTETOR AURICULAR, PRETO', ncm: '65069900', qCom: '1.0000', vUnCom: '32.6100000000' }),
    det(2, { cProd: '26102A', xProd: 'CAPACETE ABS SEM PROTECAO AURICULAR - CINZA CLARO', ncm: '65069900', qCom: '2.0000', vUnCom: '32.6100000000' }),
    det(3, { cProd: '26302', xProd: `${CAPACETE}, BRANCO`, ncm: '65069900', qCom: '4.0000', vUnCom: '32.6100000000' }),
    det(4, { cProd: '26302', xProd: `${CAPACETE}, PRETO`, ncm: '65069900', qCom: '4.0000', vUnCom: '32.6100000000' }),
    det(5, { cProd: '26302', xProd: `${CAPACETE}, AZUL`, ncm: '65069900', qCom: '1.0000', vUnCom: '32.6100000000' }),
  )
  const itens = extrairItensDePeca(xml)
  assert.deepEqual(itens[0], { codigo: '26102A', nomeXml: 'CAPACETE ABS SEM PROTETOR AURICULAR, PRETO', nomeLegivel: 'CAPACETE ABS SEM PROTETOR AURICULAR, PRETO', unidade: 'PECAS', quantidade: 1, quantidadeInteira: true, custoUnitario: 32.61, ncm: '65069900', cest: '', origem: '1', cfop: '6102' })
  assert.deepEqual(itens.map(i => [i.codigo, i.quantidade]), [['26102A', 1], ['26102A', 2], ['26302', 4], ['26302', 4], ['26302', 1]])
  assert.equal(itens.reduce((s, i) => s + i.quantidade, 0), 12)
})

test('itens de peça: nota só de motos (NCM 8711) não devolve nada', () => {
  const xml = nota(
    det(1, { cProd: 'BOB', xProd: 'BOB 1000W', ncm: '87116000', uCom: 'UN', qCom: '5.0000', vUnCom: '6500.00' }),
    det(2, { cProd: 'PITICA', xProd: 'PITICA 500W', ncm: '87116000', uCom: 'UNID', qCom: '3.0000', vUnCom: '4200.00' }),
  )
  assert.deepEqual(extrairItensDePeca(xml), [])
})

test('itens de peça: nota mista devolve só as linhas que não são moto, inclusive peça de moto (8714)', () => {
  const xml = nota(
    det(1, { cProd: 'X12', xProd: 'X12 MOTO CHEFE', ncm: '87116000', uCom: 'UN', qCom: '2.0000', vUnCom: '7000.00' }),
    det(2, { cProd: 'RET-01', xProd: 'RETROVISOR ESQUERDO', ncm: '87141000', uCom: 'UN', qCom: '10.0000', vUnCom: '15.50' }),
    det(3, { cProd: '26302', xProd: `${CAPACETE}, AZUL`, ncm: '65069900', qCom: '1.0000', vUnCom: '32.61' }),
  )
  assert.deepEqual(extrairItensDePeca(xml).map(i => i.codigo), ['RET-01', '26302'])
})

test('itens de peça: quantidade 1,5 sai como está e marcada como não inteira', () => {
  const [item] = extrairItensDePeca(nota(det(1, { cProd: 'FIO', xProd: 'FIO 2,5MM', ncm: '85444900', uCom: 'M', qCom: '1.5000', vUnCom: '3.00' })))
  assert.equal(item.quantidade, 1.5)
  assert.equal(item.quantidadeInteira, false)
})

test('itens de peça: nomeXml sai igual ao x_prod da ficha fiscal das motos (mesmo leitor)', () => {
  const xml = nota(det(1, { cProd: '26302', xProd: '  CAPACETE AZUL ', ncm: '65069900', qCom: '1.0000', vUnCom: '32.61' }))
  assert.equal(extrairItensDePeca(xml)[0].nomeXml, extrairFiscalDaNfe(xml)[0].descricao)
})

test('itens de peça: nomeLegivel decodifica as entidades do XML; nomeXml fica como veio', () => {
  const [item] = extrairItensDePeca(nota(det(1, { cProd: 'K1', xProd: 'KIT PARAFUSO &amp; PORCA 1&#47;2 &quot;M8&quot;', ncm: '73181500', qCom: '1.0000', vUnCom: '5.00' })))
  assert.equal(item.nomeXml, 'KIT PARAFUSO &amp; PORCA 1&#47;2 &quot;M8&quot;')
  assert.equal(item.nomeLegivel, 'KIT PARAFUSO & PORCA 1/2 "M8"')
})

test('itens de peça: linha sem qCom sai com quantidade 0 marcada como não inteira, para a conferência destacar', () => {
  const xml = nota(det(1, { cProd: 'X', xProd: 'ITEM SEM QUANTIDADE', ncm: '65069900', qCom: '', vUnCom: '1.00' }))
  const [item] = extrairItensDePeca(xml)
  assert.equal(item.quantidade, 0)
  assert.equal(item.quantidadeInteira, false)
})

test('motor com aspas da medida da roda não vira cor', () => {
  assert.deepEqual(parseMotosInfCpl('FAMILY 350W TESTEFAM00000004 TSTM0348V350W24"99990001 AMARELO'), [
    { modelo: 'FAMILY', chassi: 'TESTEFAM00000004', motor: 'TSTM0348V350W24"99990001', cor: 'AMARELO' },
  ])
})

// Dados sintéticos: os espaços impedem que cada pedaço seja reconhecido como chassi.
const NF_B3_PARTIDO = 'B3 750W TST9000 0101 SYN9 48V20 750W FF 0901 S1 CINZA;' +
  'B3 750W TST9000 0102 SYN9 48V20 750W FF 0902 S1 CINZA;' +
  'B3 750W TST9000 0103 SYN9 48V20 750W FF 0903 S1 PRETO;' +
  'B3 750W TST9000 0104 SYN9 48V20 750W FF 0904 S1 PRETO;' +
  'Valor de ICMS credito presumido: R$ 100,00'

test('chassi e motor quebrados por espaço (dados sintéticos)', () => {
  const m = parseMotosInfCpl(NF_B3_PARTIDO)
  assert.equal(m.length, 4)
  assert.deepEqual(m[0], { modelo: 'B3', chassi: 'TST90000101', motor: 'SYN948V20750WFF0901S1', cor: 'CINZA' })
  assert.deepEqual(m.map(x => x.chassi), ['TST90000101', 'TST90000102', 'TST90000103', 'TST90000104'])
  assert.deepEqual(m.map(x => x.cor), ['CINZA', 'CINZA', 'PRETO', 'PRETO'])
})

test('chassi partido: a potência solta não se junta ao chassi', () => {
  // "750W" + "TST9000" também daria 11 caracteres com dígito; não pode virar chassi.
  assert.equal(parseMotosInfCpl('B3 750W TST9000 0101 CINZA')[0].chassi, 'TST90000101')
  assert.equal(parseMotosInfCpl('B3 750W TST9000 0101 CINZA')[0].motor, '')
})

test('chassi partido: lê o infCpl real da NF 44474', () => {
  assert.deepEqual(parseMotosInfCpl('B3 750W MMS2608 0276 TOS7 48V20 750W FF 0047 S1 CINZA'), [
    { modelo: 'B3', chassi: 'MMS26080276', motor: 'TOS748V20750WFF0047S1', cor: 'CINZA' },
  ])
})

test('chassi partido: recusa um ano no lugar do número sequencial', () => {
  for (const ano of ['1900', '2026', '2099']) {
    assert.deepEqual(parseMotosInfCpl(`B3 750W MMS2608 ${ano} TOS7 48V20 750W FF 0047 S1 CINZA`), [])
  }
  for (const sequencial of ['1899', '2100']) {
    assert.equal(
      parseMotosInfCpl(`B3 750W MMS2608 ${sequencial} TOS7 48V20 750W FF 0047 S1 CINZA`)[0]?.chassi,
      `MMS2608${sequencial}`,
    )
  }
})

test('chassi partido: exige três letras, quatro dígitos e quatro sequenciais', () => {
  for (const partes of ['MM2608 0276', 'MMS260 0276', 'MMS2608 276', 'MMS2608 00276']) {
    assert.deepEqual(parseMotosInfCpl(`B3 750W ${partes} TOS7 48V20 750W FF 0047 S1 CINZA`), [], partes)
  }
})

test('apelido liga cada chassi à ficha correta entre dois itens de moto', () => {
  const xml = '<nfeProc><NFe><infNFe><ide><nNF>99005</nNF></ide>' +
    '<det nItem="1"><prod><cProd>MT-STYLE</cProd><xProd>STYLE ELETRICA</xProd>' +
    '<NCM>87116000</NCM><qCom>4.0000</qCom><vUnCom>1000.00</vUnCom></prod></det>' +
    '<det nItem="2"><prod><cProd>MT-GIGA</cProd><xProd>GIGA ELETRICA</xProd>' +
    '<NCM>87116000</NCM><qCom>1.0000</qCom><vUnCom>2000.00</vUnCom></prod></det>' +
    `<infAdic><infCpl>${NF_B3_PARTIDO};GIGA TESTEGIGA0000005 AZUL</infCpl></infAdic></infNFe></NFe></nfeProc>`
  const r = extrairDaNfe(xml)
  const motos = parseMotosInfCpl(r.infCpl)
  assert.equal(motos.length, r.qtdProdutos)
  const fichas = extrairFiscalDaNfe(xml)
  const semApelido = ligarFichasAosChassis(motos, fichas, ['STYLE', 'GIGA'])
  assert.equal(semApelido.has('TST90000101'), false)
  const mapa = ligarFichasAosChassis(motos, fichas, ['STYLE', 'GIGA', { nome: 'B3', canonico: 'STYLE' }])
  assert.deepEqual(motos.map(m => [m.chassi, mapa.get(m.chassi)?.codigo, mapa.get(m.chassi)?.descricao]), [
    ['TST90000101', 'MT-STYLE', 'STYLE ELETRICA'],
    ['TST90000102', 'MT-STYLE', 'STYLE ELETRICA'],
    ['TST90000103', 'MT-STYLE', 'STYLE ELETRICA'],
    ['TST90000104', 'MT-STYLE', 'STYLE ELETRICA'],
    ['TESTEGIGA0000005', 'MT-GIGA', 'GIGA ELETRICA'],
  ])
})

// Dados inventados no formato da nota real: texto jurídico antes da 1ª moto e
// motos separadas por "#", sem ";" nenhum.
const TEXTO_INCENTIVO = 'TEXTO INVENTADO DE INCENTIVO FISCAL, SEM CHASSI. Valor de ICMS credito presumido: R$ 1,00.'
const numeroSintetico = (i: number) => String(i + 1).padStart(10, '0')
const MOTOS_HASH = Array.from({ length: 7 }, (_, i) =>
  `JET MAX 1000W TSTJM${numeroSintetico(i)} TSTMOT${numeroSintetico(i)} ${i % 2 ? 'PRETO' : 'VERMELHO'}`)
const motoEsperada = (i: number) => ({
  modelo: 'JET MAX',
  chassi: `TSTJM${numeroSintetico(i)}`,
  motor: `TSTMOT${numeroSintetico(i)}`,
  cor: i % 2 ? 'PRETO' : 'VERMELHO',
})

test('separador #: uma moto por item, com chassi, modelo, motor e cor', () => {
  const m = parseMotosInfCpl([TEXTO_INCENTIVO, ...MOTOS_HASH].join('#'))
  assert.deepEqual(m, MOTOS_HASH.map((_, i) => motoEsperada(i)))
})

test('separador #: o texto antes da 1ª moto não entra no modelo dela', () => {
  const m = parseMotosInfCpl([TEXTO_INCENTIVO, ...MOTOS_HASH].join('#'))
  assert.equal(m[0].modelo, 'JET MAX')
  assert.equal(m.some(x => x.modelo.includes('INCENTIVO')), false)
})

test('nota que mistura ; e # não perde moto', () => {
  const infCpl = [TEXTO_INCENTIVO, MOTOS_HASH[0], MOTOS_HASH[1]].join('#') + ';' + MOTOS_HASH[2]
  assert.deepEqual(parseMotosInfCpl(infCpl).map(x => x.chassi), [
    'TSTJM0000000001', 'TSTJM0000000002', 'TSTJM0000000003',
  ])
})

test('separador #: motos lidas batem com a soma dos qCom (nota inventada)', () => {
  // qCom agrupado: 4, 1 e 2 motos em três itens (7 no total).
  const dets = [4, 1, 2].map((q, i) => `<det nItem="${i + 1}"><prod><qCom>${q}.0000</qCom></prod></det>`).join('')
  const xml = `<nfeProc><NFe><infNFe><ide><nNF>99001</nNF></ide>${dets}` +
    `<infAdic><infCpl>${[TEXTO_INCENTIVO, ...MOTOS_HASH].join('#')}</infCpl></infAdic></infNFe></NFe></nfeProc>`
  const r = extrairDaNfe(xml)
  assert.equal(r.qtdProdutos, 7)
  assert.equal(parseMotosInfCpl(r.infCpl).length, r.qtdProdutos)
})

test('separador #: moto sem motor, modelo de 1 palavra e potência solta (formato real)', () => {
  const infCpl = [
    TEXTO_INCENTIVO,
    'X12 1000W TSTX120000000001 VERMELHO',
    'X12 1000W TSTX120000000002 PRETO',
    'X12 1000W TSTX120000000003 AZUL',
  ].join('#')
  assert.deepEqual(parseMotosInfCpl(infCpl), [
    { modelo: 'X12', chassi: 'TSTX120000000001', motor: '', cor: 'VERMELHO' },
    { modelo: 'X12', chassi: 'TSTX120000000002', motor: '', cor: 'PRETO' },
    { modelo: 'X12', chassi: 'TSTX120000000003', motor: '', cor: 'AZUL' },
  ])
})

// Nota inventada no formato da nota real de fornecedor (sem cor em lugar nenhum):
// motos separadas por ";", ";" vazios no meio e texto de endereço no fim.
const CHASSIS_JET_MAX = [1, 2, 3, 4, 5].map(i => `TSTJM${String(i).padStart(12, '0')}`)
const CHASSIS_X12 = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => `TSTX12${String(i).padStart(11, '0')}`)
const INFCPL_SEM_COR =
  ';' + [...CHASSIS_JET_MAX.map(c => `JET MAX 1000W ${c}`), ...CHASSIS_X12.map(c => `X12 1000W ${c}`)].join(';') +
  ';;;;ENDERECO DE COLETA:;;RUA: TESTE 1 - CIDADE'

test('moto sem cor entra com cor e motor vazios; modelo sem a potência (JET MAX, X12)', () => {
  const m = parseMotosInfCpl(INFCPL_SEM_COR)
  assert.equal(m.length, 14)
  assert.deepEqual(m[0], { modelo: 'JET MAX', chassi: CHASSIS_JET_MAX[0], motor: '', cor: '' })
  assert.deepEqual(m[5], { modelo: 'X12', chassi: CHASSIS_X12[0], motor: '', cor: '' })
  assert.equal(m.filter(x => x.modelo === 'JET MAX').length, 5)
  assert.equal(m.filter(x => x.modelo === 'X12').length, 9)
})

test('nota sem cor: motos lidas batem com a soma dos qCom (2 itens, 5 e 9)', () => {
  const dets = [5, 9].map((q, i) => `<det nItem="${i + 1}"><prod><qCom>${q}.0000</qCom></prod></det>`).join('')
  const xml = `<nfeProc><NFe><infNFe><ide><nNF>99002</nNF></ide>${dets}` +
    `<infAdic><infCpl>${INFCPL_SEM_COR}</infCpl></infAdic></infNFe></NFe></nfeProc>`
  const r = extrairDaNfe(xml)
  assert.equal(r.qtdProdutos, 14)
  assert.equal(parseMotosInfCpl(r.infCpl).length, r.qtdProdutos)
})

test('linhas de endereço e texto sem chassi não viram moto', () => {
  assert.deepEqual(parseMotosInfCpl('ENDERECO DE COLETA:;;RUA: TESTE 1 - CIDADE;Valor de ICMS credito presumido: R$ 85,03'), [])
})

test('chassi partido sem cor não vira moto (11 caracteres não cabem na regra do VIN)', () => {
  assert.deepEqual(parseMotosInfCpl('B3 750W TST9000 0101'), [])
})

test('sem cor, linha com token longo de dígitos não vira moto (chave de NF referenciada)', () => {
  assert.deepEqual(parseMotosInfCpl('Ref NFe ' + '1'.repeat(44)), [])
})

test('sem cor, número de pedido com 10 dígitos não vira moto', () => {
  assert.deepEqual(parseMotosInfCpl('PEDIDO COMPRA 1234567890'), [])
})

test('sem cor, token de 17 só com dígitos não vira moto', () => {
  assert.deepEqual(parseMotosInfCpl('JET MAX 1000W 12345678901234567'), [])
})

test('sem cor, chassi de 17 com letra e dígito continua entrando', () => {
  const chassi = 'TSTX12' + '0'.repeat(10) + 'A'
  assert.deepEqual(parseMotosInfCpl(`X12 1000W ${chassi}`), [
    { modelo: 'X12', chassi, motor: '', cor: '' },
  ])
})

// NF 635 (Q.P.A, 07/12/2026): o fornecedor separa as motos com "|", sem ";" nem "#". Lida só com
// ";" e "#", a nota virava 1 moto com a cor de ~300 caracteres, e a tela acusava 1 de 7.
const NF_635 = 'GIGA 1000W LA2025SA110008045 PRETO|JET MAX 1000W LYDAE3934T1207464 AZUL|' +
  'JET MAX 1000W LYDAE3932T1205373 AZUL|JET MAX 1000W LYDAE3937T1204042 BRANCO|' +
  'JET MAX 1000W LYDAE3939T1207539 BRANCO|X12 1000W HL5TCAH33S9W76257 PRETO|' +
  'X12 1000W HL5TCAH33S9W77764 PRETO|| |ENDERERECO DE COLETA:'

test('NF 635: "|" separa as 7 motos, cada uma com o seu modelo, chassi e cor', () => {
  assert.deepEqual(parseMotosInfCpl(NF_635, ['GIGA', 'JET MAX', 'X12']), [
    { modelo: 'GIGA', chassi: 'LA2025SA110008045', motor: '', cor: 'PRETO' },
    { modelo: 'JET MAX', chassi: 'LYDAE3934T1207464', motor: '', cor: 'AZUL' },
    { modelo: 'JET MAX', chassi: 'LYDAE3932T1205373', motor: '', cor: 'AZUL' },
    { modelo: 'JET MAX', chassi: 'LYDAE3937T1204042', motor: '', cor: 'BRANCO' },
    { modelo: 'JET MAX', chassi: 'LYDAE3939T1207539', motor: '', cor: 'BRANCO' },
    { modelo: 'X12', chassi: 'HL5TCAH33S9W76257', motor: '', cor: 'PRETO' },
    { modelo: 'X12', chassi: 'HL5TCAH33S9W77764', motor: '', cor: 'PRETO' },
  ])
})

// NF 169 (Caruaru): duas motos em cada trecho entre "#", com o mesmo modelo repetido (#556).
const NF_169 = 'Mercadoria comercializada por estabelecimento beneficiario do PRODEPE, conforme Lei n 11.675/1999 e Decreto n 21.959/1999, nos termos do Decreto Concessivo n 60.252, de 15 de janeiro de 2026.#BOB 1000W MC172922511892098 BRANCO BOB 1000W MC172922511892140 BRANCO #BOB 1000W MC172922511892375 CINZA BOB 1000W MC172922511892321 CINZA #BOB 1000W MC172922511890516 PRETO BOB 1000W MC172922511890668 PRETO #JET 1000W MCBRJET2601220180 BRANCO JET 1000W LA2025SA110009848 Branco #JET 1000W LA2025SA120000878 CINZA JET 1000W LA2025SA120000975 CINZA #JET 1000W LA2025SA110005740 Preto JET 1000W LA2025SA110006103 PRETO #JET MAX 1000W LYDAE3930T1205341 PRETO JET MAX 1000W LYDAE3932T1205079 PRETO #JOY SUPER 800W 172922506230208 BRANCO JOY SUPER 800W 172922506230101 BRANCO #JOY SUPER 800W 172922507010945 PRETO JOY SUPER 800W 172922506230176 PRETO#Trib aprox R$: 28.247,50 Federal, R$: 23.108,22 Estadual e R$: 0,00 Municipal Fonte: IBPT/empresometro.com.br   AA45DF'

const motoNf169 = (modelo: string, chassi: string, cor: string) => ({ modelo, chassi, motor: '', cor })

test('NF 169: duas motos por trecho viram 18 motos, cada uma com a sua cor (#556)', () => {
  assert.deepEqual(parseMotosInfCpl(NF_169), [
    motoNf169('BOB', 'MC172922511892098', 'BRANCO'),
    motoNf169('BOB', 'MC172922511892140', 'BRANCO'),
    motoNf169('BOB', 'MC172922511892375', 'CINZA'),
    motoNf169('BOB', 'MC172922511892321', 'CINZA'),
    motoNf169('BOB', 'MC172922511890516', 'PRETO'),
    motoNf169('BOB', 'MC172922511890668', 'PRETO'),
    motoNf169('JET', 'MCBRJET2601220180', 'BRANCO'),
    motoNf169('JET', 'LA2025SA110009848', 'Branco'),
    motoNf169('JET', 'LA2025SA120000878', 'CINZA'),
    motoNf169('JET', 'LA2025SA120000975', 'CINZA'),
    motoNf169('JET', 'LA2025SA110005740', 'Preto'),
    motoNf169('JET', 'LA2025SA110006103', 'PRETO'),
    motoNf169('JET MAX', 'LYDAE3930T1205341', 'PRETO'),
    motoNf169('JET MAX', 'LYDAE3932T1205079', 'PRETO'),
    motoNf169('JOY SUPER', '172922506230208', 'BRANCO'),
    motoNf169('JOY SUPER', '172922506230101', 'BRANCO'),
    motoNf169('JOY SUPER', '172922507010945', 'PRETO'),
    motoNf169('JOY SUPER', '172922506230176', 'PRETO'),
  ])
})

test('NF 169: a ficha fiscal liga cada uma das 18 motos pelo chassi (#556)', () => {
  const xml = nota(
    det(1, { cProd: 'BOB', xProd: 'BOB 1000W', ncm: '87116000', uCom: 'UN', qCom: '6.0000', vUnCom: '6500.00' }),
    det(2, { cProd: 'JET', xProd: 'JET 1000W', ncm: '87116000', uCom: 'UN', qCom: '6.0000', vUnCom: '4200.00' }),
    det(3, { cProd: 'JETMAX', xProd: 'JET MAX 1000W', ncm: '87116000', uCom: 'UN', qCom: '2.0000', vUnCom: '4800.00' }),
    det(4, { cProd: 'JOY', xProd: 'JOY SUPER 800W', ncm: '87116000', uCom: 'UN', qCom: '4.0000', vUnCom: '3900.00' }),
  )
  const motos = parseMotosInfCpl(NF_169)
  const mapa = ligarFichasAosChassis(motos, extrairFiscalDaNfe(xml), ['BOB', 'JET', 'JET MAX', 'JOY SUPER'])
  assert.deepEqual(motos.map(m => mapa.get(m.chassi)?.codigo), [
    ...Array(6).fill('BOB'), ...Array(6).fill('JET'), ...Array(2).fill('JETMAX'), ...Array(4).fill('JOY'),
  ])
})

test('trecho com duas motos sem potência solta: a 2ª moto começa no modelo repetido', () => {
  assert.deepEqual(parseMotosInfCpl('JET MAX MCBRJM2601220001 PRETO JET MAX MCBRJM2601220002 AZUL'), [
    { modelo: 'JET MAX', chassi: 'MCBRJM2601220001', motor: '', cor: 'PRETO' },
    { modelo: 'JET MAX', chassi: 'MCBRJM2601220002', motor: '', cor: 'AZUL' },
  ])
})

test('trecho com duas motos: cor de duas palavras não é cortada', () => {
  assert.deepEqual(parseMotosInfCpl('BOB 1000W MC172922511892001 AZUL TURQUESA BOB 1000W MC172922511892002 PRETO'), [
    { modelo: 'BOB', chassi: 'MC172922511892001', motor: '', cor: 'AZUL TURQUESA' },
    { modelo: 'BOB', chassi: 'MC172922511892002', motor: '', cor: 'PRETO' },
  ])
})

// NF 178: a JET MAX e a X12 estão no mesmo trecho, sem "#" entre elas. Modelos diferentes não
// repetem o nome antes do chassi, então só o catálogo de modelos diz onde a X12 começa.
const NF_178 = 'JET 1000W LA2025SA120000945 CINZA JET 1000W MCBRJET2601270044 PRETO #JET MAX 1000W LYDAE3939T1202714 AZUL JET MAX 1000W LYDAE3934T1203107 PRETO #JET MAX 1000W LYDAE3934T1205472 PRETO JET MAX 1000W LYDAE3934T1201888 VERMELHO #JET MAX 1000W LYDAE393XT1200177 VERMELHO X12 1000W HL5TCAH38S9W77873 CINZA #X12 1000W HL5TCAH31S9W77892 CINZA X12 1000W HL5TCAH3XS9W76529 VERMELHO #X12 1000W HL5TCAH30S9W76376 VERMELHO'
const MOTOS_NF_178 = [
  { modelo: 'JET', chassi: 'LA2025SA120000945', motor: '', cor: 'CINZA' },
  { modelo: 'JET', chassi: 'MCBRJET2601270044', motor: '', cor: 'PRETO' },
  { modelo: 'JET MAX', chassi: 'LYDAE3939T1202714', motor: '', cor: 'AZUL' },
  { modelo: 'JET MAX', chassi: 'LYDAE3934T1203107', motor: '', cor: 'PRETO' },
  { modelo: 'JET MAX', chassi: 'LYDAE3934T1205472', motor: '', cor: 'PRETO' },
  { modelo: 'JET MAX', chassi: 'LYDAE3934T1201888', motor: '', cor: 'VERMELHO' },
  { modelo: 'JET MAX', chassi: 'LYDAE393XT1200177', motor: '', cor: 'VERMELHO' },
  { modelo: 'X12', chassi: 'HL5TCAH38S9W77873', motor: '', cor: 'CINZA' },
  { modelo: 'X12', chassi: 'HL5TCAH31S9W77892', motor: '', cor: 'CINZA' },
  { modelo: 'X12', chassi: 'HL5TCAH3XS9W76529', motor: '', cor: 'VERMELHO' },
  { modelo: 'X12', chassi: 'HL5TCAH30S9W76376', motor: '', cor: 'VERMELHO' },
]

test('NF 178: a X12 colada à JET MAX no mesmo trecho vira moto própria (11 motos, com o catálogo)', () => {
  assert.deepEqual(parseMotosInfCpl(NF_178, ['JET', 'JET MAX', 'X12']), MOTOS_NF_178)
})

test('NF 178: modelo do catálogo sem espaço (JETMAX) separa a X12 do mesmo jeito', () => {
  assert.deepEqual(parseMotosInfCpl(NF_178, ['JET', 'JETMAX', 'X12']), MOTOS_NF_178)
})

test('NF 178: sem catálogo, o trecho misto segue inteiro e a conferência acusa 10 de 11', () => {
  assert.equal(parseMotosInfCpl(NF_178).length, 10)
})

// Emissor que põe "#" a cada 2 motos, sem olhar o modelo. Com contagem ímpar por modelo, um par
// mistura dois modelos (o 5º JET MAX com a 1ª X12 da NF 178). Na NF 169 as contagens eram pares.
const MOTOS_PARES = [
  ['ALFA', 'TSTA000000000001', 'AZUL'], ['ALFA', 'TSTA000000000002', 'PRETO'], ['ALFA', 'TSTA000000000003', 'CINZA'],
  ['BETA', 'TSTB000000000001', 'VERMELHO'], ['BETA', 'TSTB000000000002', 'BRANCO'],
  ['GAMA', 'TSTG000000000001', 'PRETO'],
  ['DELTA', 'TSTD000000000001', 'AZUL'], ['DELTA', 'TSTD000000000002', 'AZUL'], ['DELTA', 'TSTD000000000003', 'VERDE'], ['DELTA', 'TSTD000000000004', 'PRETO'],
] as const
const INFCPL_PARES = '#' + Array.from({ length: MOTOS_PARES.length / 2 }, (_, i) =>
  MOTOS_PARES.slice(2 * i, 2 * i + 2).map(([modelo, chassi, cor]) => `${modelo} 1000W ${chassi} ${cor}`).join(' ')).join('#') + '#'

test('emissor com "#" a cada 2 motos: modelos de contagem ímpar saem certos com o catálogo', () => {
  const esperadas = MOTOS_PARES.map(([modelo, chassi, cor]) => ({ modelo, chassi, motor: '', cor }))
  assert.deepEqual(parseMotosInfCpl(INFCPL_PARES, ['ALFA', 'BETA', 'GAMA', 'DELTA']), esperadas)
})

// Notas com rótulos ("Chassi: …; Motor: …"): o número do motor tem cara de chassi e não pode virar moto.
const INFCPL_ROTULOS = 'Marca: TESTE;Modelo: ALFA;Chassi: TSTR0000000000001;Motor: TSTM0000000000001;Categoria: autopropelido;Potencia: 1000 W;Cor: AZUL'

test('nota com rótulos: uma moto com o motor do rótulo Motor, e o número do motor não vira moto', () => {
  assert.deepEqual(parseMotosInfCpl(INFCPL_ROTULOS), [
    { modelo: 'ALFA', chassi: 'TSTR0000000000001', motor: 'TSTM0000000000001', cor: 'AZUL' },
  ])
})

test('nota com rótulos e duas motos: cada "Chassi:" abre uma moto', () => {
  const infCpl = 'Modelo: ALFA;Chassi: TSTR0000000000001;Motor: TSTM0000000000001;Cor: AZUL;' +
    'Modelo: BETA;Chassi: TSTR0000000000002;Motor: TSTM0000000000002;Cor: PRETO'
  assert.deepEqual(parseMotosInfCpl(infCpl), [
    { modelo: 'ALFA', chassi: 'TSTR0000000000001', motor: 'TSTM0000000000001', cor: 'AZUL' },
    { modelo: 'BETA', chassi: 'TSTR0000000000002', motor: 'TSTM0000000000002', cor: 'PRETO' },
  ])
})

test('nota com rótulos sem Motor: a moto sai com motor vazio', () => {
  assert.deepEqual(parseMotosInfCpl('Modelo: ALFA;Chassi: TSTR0000000000001;Cor: AZUL'), [
    { modelo: 'ALFA', chassi: 'TSTR0000000000001', motor: '', cor: 'AZUL' },
  ])
})

// --- NCM, CEST e origem por item (#992) ---
const fiscalDosItens = (xml: string) => extrairItensDePeca(xml).map(i => ({ codigo: i.codigo, ncm: i.ncm, cest: i.cest, origem: i.origem }))

test('itens de peça: nota com ST (ICMSSN202) traz NCM, CEST e origem de cada item', () => {
  assert.deepEqual(fiscalDosItens(NOTA_PECAS_COM_CEST), [
    { codigo: 'P-100', ncm: '87141000', cest: '0107600', origem: '2' },
    { codigo: 'P-200', ncm: '87149900', cest: '0107700', origem: '2' },
  ])
})

test('itens de peça: nota sem ST (ICMSSN102) não tem CEST, e a origem vem de cada item', () => {
  assert.deepEqual(fiscalDosItens(NOTA_PECAS_SEM_CEST), [
    { codigo: 'P-300', ncm: '87141000', cest: '', origem: '2' },
    { codigo: 'P-400', ncm: '87141000', cest: '', origem: '1' },
  ])
})

test('itens de peça: remessa (CFOP 6910 e 6949) lê os mesmos campos que a venda', () => {
  assert.deepEqual(fiscalDosItens(NOTA_PECAS_REMESSA), [
    { codigo: 'P-500', ncm: '87141000', cest: '0107600', origem: '2' },
    { codigo: 'P-600', ncm: '87141000', cest: '', origem: '2' },
  ])
})

// --- CFOP por item e nota de remessa (#993) ---
test('itens de peça: cada item traz o próprio CFOP (venda, venda com ST, remessa e nota mista)', () => {
  const cfops = (xml: string) => extrairItensDePeca(xml).map(i => [i.codigo, i.cfop])
  assert.deepEqual(cfops(NOTA_PECAS_COM_CEST), [['P-100', '6404'], ['P-200', '6404']])
  assert.deepEqual(cfops(NOTA_PECAS_SEM_CEST), [['P-300', '6102'], ['P-400', '6102']])
  assert.deepEqual(cfops(NOTA_PECAS_REMESSA), [['P-500', '6910'], ['P-600', '6949']])
  assert.deepEqual(cfops(NOTA_PECAS_MISTA), [['P-700', '6102'], ['P-800', '6910']])
})

test('remessa é só CFOP de saída terminado em 910 (bonificação) ou 949 (outra saída), com ou sem ponto', () => {
  for (const cfop of ['5910', '6910', '7910', '5949', '6949', '7949', '5.949', '6.910', ' 6949 ']) {
    assert.equal(ehCfopDeRemessa(cfop), true, cfop)
  }
  // Venda (inclusive com ST), outras saídas fora da lista (x.922 é venda para entrega futura), vazio e lixo atualizam o custo como sempre.
  for (const cfop of ['5102', '6102', '6404', '5405', '6922', '6900', '6911', '1910', '2949', '', '69', '69100', 'abcd', '6.9.10']) {
    assert.equal(ehCfopDeRemessa(cfop), false, `"${cfop}"`)
  }
})
