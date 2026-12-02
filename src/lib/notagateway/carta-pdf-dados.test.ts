import { test } from 'node:test'
import assert from 'node:assert/strict'
import { montarCartaPdf, type EntradaCartaPdf } from './carta-pdf-dados'
import { CHAVE, XML, entrada } from '@/test/carta-pdf-sintetica'

function carta(e: EntradaCartaPdf = entrada) {
  const r = montarCartaPdf(e)
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  return (r as Extract<typeof r, { ok: true }>).carta
}

test('bloco da nota: modelo, série, número e mês/ano saem da chave; chave em grupos de 4', () => {
  const { nota } = carta()
  assert.equal(nota.modelo, '55')
  assert.equal(nota.serie, '001')
  assert.equal(nota.numero, '000.000.123')
  assert.equal(nota.mesAno, '10/26')
  assert.equal(nota.chave, '3526 1011 1111 1100 0191 5500 1000 0001 2311 2345 6780')
  assert.equal(nota.chaveDigitos, CHAVE)
})

test('bloco da carta: órgão, ambiente, status, protocolo e registro vêm do XML; data do evento da carta, em Brasília', () => {
  const { evento } = carta()
  assert.equal(evento.orgao, '35')
  assert.equal(evento.ambiente, 'HOMOLOGAÇÃO')
  assert.equal(evento.evento, '110110')
  assert.equal(evento.descricao, 'Carta de Correcao')
  assert.equal(evento.sequencia, '2')
  assert.equal(evento.status, '135 - Evento registrado e vinculado a NF-e')
  assert.equal(evento.protocolo, '135260000000001')
  assert.equal(evento.registro, '30/11/2026 16:09:53')
  assert.equal(evento.dataEvento, '30/11/2026 16:09:00')
})

test('XML sem tpAmb: o ambiente é o da carta, e produção não vira homologação', () => {
  const semAmbiente = XML.replaceAll('<tpAmb>2</tpAmb>', '')
  assert.equal(carta({ ...entrada, xml: semAmbiente }).evento.ambiente, 'HOMOLOGAÇÃO')
  assert.equal(carta({ ...entrada, xml: semAmbiente, carta: { ...entrada.carta, ambiente: 'Producao' } }).evento.ambiente, 'PRODUÇÃO')
})

test('tpAmb do XML vale mais que o ambiente da carta', () => {
  assert.equal(carta({ ...entrada, carta: { ...entrada.carta, ambiente: 'Producao' } }).evento.ambiente, 'HOMOLOGAÇÃO')
})

test('tpAmb 1 é produção', () => {
  const { evento } = carta({ ...entrada, xml: XML.replaceAll('<tpAmb>2</tpAmb>', '<tpAmb>1</tpAmb>') })
  assert.equal(evento.ambiente, 'PRODUÇÃO')
})

test('XML sem campos: órgão, sequência e protocolo caem para a chave e a carta; o resto vira "-"', () => {
  const xmlMinimo = `<retEnvEvento><retEvento><infEvento><cStat>135</cStat></infEvento></retEvento></retEnvEvento>`
  const { evento } = carta({ ...entrada, xml: xmlMinimo })
  assert.equal(evento.orgao, '35')
  assert.equal(evento.sequencia, '2')
  assert.equal(evento.protocolo, '135260000000001')
  assert.equal(evento.ambiente, 'HOMOLOGAÇÃO')
  assert.equal(evento.registro, '-')
  assert.equal(evento.status, '135')
})

test('procEventoNFe: texto da correção e condições de uso do XML valem mais que os da carta', () => {
  const xml = `<procEventoNFe><evento><infEvento><dhEvento>2026-11-30T16:09:00-03:00</dhEvento>
    <detEvento versao="1.00"><xCorrecao>Texto do XML</xCorrecao><xCondUso>Uso do XML</xCondUso></detEvento></infEvento></evento>
    <retEvento><infEvento><cStat>135</cStat><xMotivo>Evento registrado e vinculado a NF-e</xMotivo></infEvento></retEvento></procEventoNFe>`
  const c = carta({ ...entrada, xml })
  assert.equal(c.correcao, 'Texto do XML')
  assert.equal(c.condicoes, 'Uso do XML')
  assert.equal(c.evento.status, '135 - Evento registrado e vinculado a NF-e')
  assert.equal(c.evento.versao, '1.00')
})

test('sem condições de uso na NG nem no XML, usa o texto legal fixo', () => {
  const c = carta({ ...entrada, carta: { ...entrada.carta, condicoesUso: ' ' } })
  assert.match(c.condicoes, /^A Carta de Correcao e disciplinada pelo paragrafo 1o-A do art\. 7o do Convenio S\/N, de 15 de dezembro de 1970/)
  assert.match(c.condicoes, /III - a data de emissao ou de saida\.$/)
})

test('correção e condições da carta quando o XML não tem', () => {
  const c = carta()
  assert.equal(c.correcao, 'O modelo correto da moto é XYZ-2000.')
  assert.equal(c.condicoes, 'Condições da NG.')
})

test('emitente e destinatário formatados; endereço sem complemento vazio; IE do destinatário só se veio', () => {
  const c = carta()
  assert.deepEqual(c.emitente, {
    nome: 'EMITENTE TESTE LTDA', documento: '11.111.111/0001-91', endereco: 'Rua Um, 10, Sala 2', bairro: 'Centro',
    cep: '37.550-000', municipio: 'Pouso Alegre', fone: '(35) 3222-0000', uf: 'MG', ie: '123456789',
  })
  assert.deepEqual(c.destinatario, {
    nome: 'COMPRADOR TESTE', documento: '123.456.789-09', endereco: 'Rua Dois, 20', bairro: 'Jardim',
    cep: '37.500-000', municipio: 'Itajubá', fone: '(35) 99999-0000', uf: 'MG', ie: '987654321',
  })
  assert.equal(c.rodape, 'EMITENTE TESTE LTDA')
})

test('destinatário sem telefone, IE e complemento, ou com o payload malformado, não estoura', () => {
  const sem = carta({ ...entrada, destinatario: { nome: 'FULANO', cpfCnpj: '12345678909', endereco: { logradouro: 'Rua', numero: '1' } } })
  assert.equal(sem.destinatario.fone, '-')
  assert.equal(sem.destinatario.ie, '-')
  assert.equal(sem.destinatario.cep, '-')
  assert.equal(sem.destinatario.endereco, 'Rua, 1')
  for (const lixo of [null, 'texto', 42, [], { endereco: 'x' }]) {
    const c = carta({ ...entrada, destinatario: lixo })
    assert.equal(c.destinatario.nome, '-')
    assert.equal(c.destinatario.endereco, '-')
  }
})

test('emitente sem IE e sem telefone mostra "-"', () => {
  const c = carta({ ...entrada, emitente: { ...entrada.emitente, inscricaoEstadual: null, telefone: null } })
  assert.equal(c.emitente.ie, '-')
  assert.equal(c.emitente.fone, '-')
})

test('chave que não tem 44 dígitos: bloco da nota com "-" e sem código de barras', () => {
  const c = carta({ ...entrada, xml: XML.replace(CHAVE, '123'), carta: { ...entrada.carta, chaveAcesso: null } })
  assert.equal(c.nota.modelo, '-')
  assert.equal(c.nota.chaveDigitos, null)
})

test('XML vazio ou sem o evento: erro com mensagem do MOVA, sem o conteúdo', () => {
  for (const xml of ['', 'isto não é xml', '<a><b>segredo</b></a>']) {
    const r = montarCartaPdf({ ...entrada, xml })
    assert.equal(r.ok, false)
    assert.equal(r.ok ? '' : r.erro, 'O XML da carta veio em formato inesperado.')
  }
})
