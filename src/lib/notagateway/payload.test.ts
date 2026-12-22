import { test } from 'node:test'
import assert from 'node:assert/strict'
import { difalDaVenda, montarNfeVendaMoto, type DadosVendaMoto, type RegraSaida } from './payload'
import { montarNotaComRegra } from '@/test/montar-nota-com-regra'
import { aplicarEdicao, conferirTributosComCodigo, padraoEditavel } from './tributacao-editada'
import { tributacaoDaNota } from './tributacao'
import { RecusaUsuario } from '@/lib/resultado-action'

// Regra do Sul de Minas, extraída das 198 notas que ele já emitiu pelo Bling.
const REGRA: RegraSaida = {
  naturezaOperacao: 'Venda de mercadoria com ST',
  cfopInterno: '5405',
  cstIcmsInterno: '60',
  cfopInterestadual: '6404',
  cstIcmsInterestadual: '00',
  aliquotaIcmsInterestadual: '12.00',
  cstPis: '01',
  aliquotaPis: '0.6500',
  cstCofins: '01',
  aliquotaCofins: '3.0000',
  cstIpi: '99',
  cstIbsCbs: '000',
  classTribIbsCbs: '000001',
  crt: 3,
  origemFixa: '0',
}

// Espelha a NF 002470 real: BOB da Q.P.A, cliente em MG.
const VENDA: DadosVendaMoto = {
  idExterno: 'mova-venda-abc123',
  ambiente: 'Homologacao',
  ufEmitente: 'MG',
  cliente: {
    tipoPessoa: 'F',
    nome: 'BRUNA MARIA ASSIS DA SILVA',
    cpfCnpj: '35281765043',
    email: 'bruna@exemplo.com',
    telefone: '35999998888',
    endereco: { uf: 'MG', cidade: 'Varginha', logradouro: 'Rua A', numero: '10', bairro: 'Centro', cep: '37000000' },
  },
  moto: {
    // Ficha da nota de entrada — é ela que manda no nome e na classificação.
    xProd: 'BOB MOTO CHEFE',
    codigo: 'BOB MOTO CHEFE',
    ncm: '87116000',
    cest: '2600100',
    unidade: 'UN',
    origem: '4',
  },
  valor: 8725.85,
  pagamentos: [{ tipo: 'PagamentoInstantaneoPix', valor: 8725.85 }],
}

test('venda dentro de MG usa CFOP 5405 e CST 60', () => {
  const p = montarNotaComRegra(VENDA, REGRA)
  assert.equal(p.itens[0].cfop, '5405')
  assert.equal(p.itens[0].impostos.icms.situacaoTributaria, '60')
  assert.equal(p.naturezaOperacao, 'Venda de mercadoria com ST')
  assert.equal(p.tipoOperacao, 'Saida')
  assert.equal(p.finalidade, 'Normal')
})

test('venda para fora da UF vira CFOP 6404 com ICMS destacado', () => {
  const p = montarNotaComRegra(
    { ...VENDA, cliente: { ...VENDA.cliente, endereco: { ...VENDA.cliente.endereco, uf: 'SP', cidade: 'Campinas' } } },
    REGRA,
  )
  assert.equal(p.itens[0].cfop, '6404')
  assert.equal(p.itens[0].impostos.icms.situacaoTributaria, '00')
  assert.equal(p.itens[0].impostos.icms.aliquota, 12)
})

test('o nome fiscal é o LITERAL da nota de entrada, nunca o comercial', () => {
  const p = montarNotaComRegra(
    { ...VENDA, moto: { ...VENDA.moto, xProd: 'MOTOCICLETA ELETRICA SCOOTER FANTON' } },
    REGRA,
  )
  assert.equal(p.itens[0].descricao, 'MOTOCICLETA ELETRICA SCOOTER FANTON')
})

test('origemFixa vence a origem da moto quando preenchida', () => {
  const p = montarNotaComRegra(VENDA, REGRA)
  // A moto entrou com origem 4, mas a regra fixa 0 — é o que o Bling faz hoje.
  assert.equal(p.itens[0].impostos.icms.origem, 0)
})

test('sem origemFixa, usa a origem real da moto', () => {
  const p = montarNotaComRegra(VENDA, { ...REGRA, origemFixa: null })
  assert.equal(p.itens[0].impostos.icms.origem, 4)
})

test('NCM e CEST vêm da ficha da moto, não da regra', () => {
  const p = montarNotaComRegra(VENDA, REGRA)
  assert.equal(p.itens[0].ncm, '87116000')
  assert.equal(p.itens[0].cest, '2600100')
  assert.equal(p.itens[0].unidadeMedida, 'UN')
})

test('PIS, COFINS e IBS/CBS saem da regra', () => {
  const p = montarNotaComRegra(VENDA, REGRA)
  assert.equal(p.itens[0].impostos.pis.situacaoTributaria, '01')
  assert.equal(p.itens[0].impostos.pis.porAliquota?.aliquota, 0.65)
  assert.equal(p.itens[0].impostos.cofins.situacaoTributaria, '01')
  assert.equal(p.itens[0].impostos.cofins.porAliquota?.aliquota, 3)
  assert.equal(p.itens[0].impostos.ibsCbs?.classificacaoTributaria, '000001')
})

test('moto é sempre quantidade 1 e o valor da venda é o unitário', () => {
  const p = montarNotaComRegra(VENDA, REGRA)
  assert.equal(p.itens[0].quantidade, 1)
  assert.equal(p.itens[0].valorUnitario, 8725.85)
})

test('ambiente vai no payload — é o que separa teste de nota valendo', () => {
  assert.equal(montarNotaComRegra(VENDA, REGRA).ambienteEmissao, 'Homologacao')
  assert.equal(montarNotaComRegra({ ...VENDA, ambiente: 'Producao' }, REGRA).ambienteEmissao, 'Producao')
})

test('recusa moto sem NCM em vez de emitir nota incompleta', () => {
  assert.throws(
    () => montarNotaComRegra({ ...VENDA, moto: { ...VENDA.moto, ncm: '' } }, REGRA),
    /sem ficha fiscal/i,
  )
})

test('recusa venda sem pagamento que feche com o valor', () => {
  assert.throws(
    () => montarNotaComRegra({ ...VENDA, pagamentos: [{ tipo: 'PagamentoInstantaneoPix', valor: 100 }] }, REGRA),
    /pagamento/i,
  )
})

test('CEST vazio não vai como string vazia — a SEFAZ rejeita', () => {
  const p = montarNotaComRegra({ ...VENDA, moto: { ...VENDA.moto, cest: '' } }, REGRA)
  assert.equal('cest' in p.itens[0], false)
})

test('com IBPT na regra, manda o total aproximado de tributos (Lei da Transparência)', () => {
  const p = montarNotaComRegra({ ...VENDA, valor: 12990, pagamentos: [{ tipo: 'Dinheiro', valor: 12990 }] },
    { ...REGRA, ibptFederal: '31.60', ibptEstadual: '12.00' })
  // Valores conferidos na NF 3003 de homologação: 4104,84 + 1558,80 = 5663,64.
  assert.deepEqual(p.itens[0].impostos.percentualAproximadoTributos, {
    detalhado: {
      percentualFederal: 31.6, valorFederal: 4104.84,
      percentualEstadual: 12, valorEstadual: 1558.8,
      percentualMunicipal: 0, valorMunicipal: 0,
      valorTotal: 5663.64,
    },
    fonte: 'IBPT',
  })
})

test('sem IBPT na regra, a nota sai sem o total de tributos', () => {
  const p = montarNotaComRegra(VENDA, { ...REGRA, ibptFederal: null, ibptEstadual: null })
  assert.equal(p.itens[0].impostos.percentualAproximadoTributos, undefined)
})

test('PIS, COFINS e IPI levam a alíquota dentro de porAliquota', () => {
  const { pis, cofins, ipi } = montarNotaComRegra(VENDA, REGRA).itens[0].impostos
  assert.deepEqual(pis, { situacaoTributaria: '01', porAliquota: { aliquota: 0.65 } })
  assert.deepEqual(cofins, { situacaoTributaria: '01', porAliquota: { aliquota: 3 } })
  assert.deepEqual(ipi, { situacaoTributaria: '99', porAliquota: { aliquota: 0 } })
})

// Homologação de 22/12/2026 (#844): o IPI editado para 53 saiu sem `porAliquota` (a edição conferida zera a alíquota do código que não a usa) e
// o XML da NF não teve o grupo <IPI>; as NFs de novembro, com `porAliquota: { aliquota: 0 }`, levavam <IPI><IPINT><CST>53</CST>.
for (const cst of ['53', '51']) {
  test(`IPI editado para o CST ${cst}, que não usa alíquota, sai com porAliquota 0`, () => {
    const padrao = tributacaoDaNota(VENDA, REGRA)
    const conferida = conferirTributosComCodigo(padraoEditavel(padrao), { cstIpi: cst })
    assert.ok(conferida.ok)
    assert.equal(conferida.edicao.aliquotaIpi, '', 'a edição conferida zera a alíquota do código que não a usa')
    const { ipi } = montarNfeVendaMoto(VENDA, aplicarEdicao(padrao, conferida.edicao)).itens[0].impostos
    assert.deepEqual(ipi, { situacaoTributaria: cst, porAliquota: { aliquota: 0 } })
  })
}

test('IPI com CST e alíquota vazia na tributação leva porAliquota 0; o PIS sem alíquota segue sem porAliquota', () => {
  const nota = { ...tributacaoDaNota(VENDA, REGRA), cstIpi: '99', aliquotaIpi: '', cstPis: '07', aliquotaPis: '' }
  const { ipi, pis } = montarNfeVendaMoto(VENDA, nota).itens[0].impostos
  assert.deepEqual(ipi, { situacaoTributaria: '99', porAliquota: { aliquota: 0 } })
  assert.deepEqual(pis, { situacaoTributaria: '07' })
})

test('sem CST de IPI na regra, o bloco de IPI não vai', () => {
  const p = montarNotaComRegra(VENDA, { ...REGRA, cstIpi: null })
  assert.equal(p.itens[0].impostos.ipi, undefined)
})

test('moto importada direto (origem 1) sai com origem 2', () => {
  const p = montarNotaComRegra({ ...VENDA, moto: { ...VENDA.moto, origem: '1' } }, { ...REGRA, origemFixa: null })
  assert.equal(p.itens[0].impostos.icms.origem, 2)
})

test('nota de homologação nunca manda e-mail ao cliente; produção manda', () => {
  assert.equal(montarNotaComRegra({ ...VENDA, ambiente: 'Homologacao' }, REGRA).enviarPorEmail, false)
  assert.equal(montarNotaComRegra({ ...VENDA, ambiente: 'Producao' }, REGRA).enviarPorEmail, true)
})

const CLIENTE_PJ = { ...VENDA.cliente, tipoPessoa: 'J' as const, nome: 'LOCADORA TESTE LTDA', cpfCnpj: '11222333000181' }

test('comprador PJ: o indicador de contribuinte do ICMS sai do cadastro, com a IE quando contribuinte', () => {
  const contrib = montarNotaComRegra({ ...VENDA, cliente: { ...CLIENTE_PJ, indicadorIe: 'contribuinte', inscricaoEstadual: '0623079040081' } }, REGRA)
  assert.equal(contrib.cliente.indicadorContribuinteICMS, 'Contribuinte')
  assert.equal(contrib.cliente.inscricaoEstadual, '0623079040081')

  const isento = montarNotaComRegra({ ...VENDA, cliente: { ...CLIENTE_PJ, indicadorIe: 'isento' } }, REGRA)
  // Conferido em homologação (NF 408, 15/10/2026): 'Isento' sai no XML como indIEDest 2.
  assert.equal(isento.cliente.indicadorContribuinteICMS, 'Isento')
  assert.equal('inscricaoEstadual' in isento.cliente, false)

  const nao = montarNotaComRegra({ ...VENDA, cliente: { ...CLIENTE_PJ, indicadorIe: 'nao_contribuinte' } }, REGRA)
  assert.equal(nao.cliente.indicadorContribuinteICMS, 'NaoContribuinte')
  assert.equal('inscricaoEstadual' in nao.cliente, false)
})

test('ciclomotor leva o grupo veiculoNovo no item; sem ele, o item sai como antes', () => {
  const veiculo = {
    tipoOperacao: 'VendaConcessionaria', chassi: '9C2ABC12345678901',
    cor: { codigo: '11', descricao: 'PRETA', denatran: 'Preta' },
    potenciaMotor: '1.36', cilindradas: '0', pesoLiquido: 0.085, pesoBruto: 0.235, numeroSerie: '45678901',
    tipoCombustivel: '07', numeroMotor: 'MT1', capacidadeMaximaTracao: 0.235, distanciaEixos: '1300',
    anoModelo: 2026, anoFabricacao: 2026, tipoPintura: 'S', tipoVeiculo: '02', especie: 'Passageiro',
    condicaoVin: 'Normal', condicao: 'Acabado', codigoMarcaModelo: '012345', lotacao: 2, restricao: 'NaoHa',
  }
  const com = montarNotaComRegra({ ...VENDA, moto: { ...VENDA.moto, veiculo } }, REGRA)
  assert.deepEqual(com.itens[0].veiculoNovo, veiculo)
  const sem = montarNotaComRegra(VENDA, REGRA)
  assert.equal('veiculoNovo' in sem.itens[0], false)
})

test('faturamento direto envia código IBGE em cidade e não inventa chaves NG', () => {
  const veiculo = { tipoOperacao: 'FaturamentoDiretoConsumidorFinal', chassi: '9C2ABC12345678901' } as DadosVendaMoto['moto']['veiculo']
  const p = montarNotaComRegra({
    ...VENDA,
    moto: { ...VENDA.moto, veiculo },
    transporte: {
      modalidade: 'TransporteProprioPorContaDoDestinatario',
      enderecoEntrega: {
        tipoPessoaDestinatario: 'F', cpfCnpjDestinatario: '35281765043',
        logradouro: 'Rua A', numero: '10', bairro: 'Centro', cidade: '3170701', uf: 'MG',
      },
    },
  }, REGRA)
  assert.deepEqual(p.transporte, {
    frete: { modalidade: 'TransporteProprioPorContaDoDestinatario' },
    enderecoEntrega: {
      tipoPessoaDestinatario: 'F', cpfCnpjDestinatario: '35281765043', pais: null,
      logradouro: 'Rua A', numero: '10', bairro: 'Centro', cidade: '3170701', uf: 'MG',
    },
  })
  assert.equal('codigoMunicipio' in p.transporte.enderecoEntrega, false)
})

test('tpOp de revenda preserva o tipo e não envia transporte: segue como antes', () => {
  const veiculo = { tipoOperacao: 'VendaConcessionaria', chassi: '9C2ABC12345678901' } as DadosVendaMoto['moto']['veiculo']
  const p = montarNotaComRegra({
    ...VENDA,
    moto: { ...VENDA.moto, veiculo },
    transporte: { modalidade: 'PorContaDoDestinatario' },
  }, REGRA)
  assert.equal(p.itens[0].veiculoNovo?.tipoOperacao, 'VendaConcessionaria')
  assert.equal('transporte' in p, false)
})

test('frete 9 mantém endereço no faturamento direto', () => {
  const veiculo = { tipoOperacao: 'FaturamentoDiretoConsumidorFinal', chassi: '9C2ABC12345678901' } as DadosVendaMoto['moto']['veiculo']
  const p = montarNotaComRegra({
    ...VENDA,
    moto: { ...VENDA.moto, veiculo },
    transporte: {
      modalidade: 'SemTransporte',
      enderecoEntrega: {
        tipoPessoaDestinatario: 'F', cpfCnpjDestinatario: '35281765043',
        logradouro: 'Rua A', numero: '10', bairro: 'Centro', cidade: '3170701', uf: 'MG',
      },
    },
  }, REGRA)
  assert.equal(p.transporte?.frete.modalidade, 'SemTransporte')
  assert.equal(p.transporte?.enderecoEntrega?.cidade, '3170701')
})

test('faturamento direto não monta payload sem transporte e endereço de entrega', () => {
  const veiculo = { tipoOperacao: 'FaturamentoDiretoConsumidorFinal', chassi: '9C2ABC12345678901' } as DadosVendaMoto['moto']['veiculo']
  assert.throws(() => montarNotaComRegra({ ...VENDA, moto: { ...VENDA.moto, veiculo } }, REGRA), /Selecione a modalidade do frete/)
})

// #247: o DIFAL vai no icms só na venda interestadual a quem não contribui. Origem 2, interestadual 4%.
const REGRA_DIFAL: RegraSaida = { ...REGRA, cstIcmsInterestadual: '00', aliquotaIcmsInterestadual: '4.00', origemFixa: '2' }
const PARA_SP: DadosVendaMoto = {
  ...VENDA,
  valor: 9900,
  pagamentos: [{ tipo: 'PagamentoInstantaneoPix', valor: 9900 }],
  cliente: { ...VENDA.cliente, endereco: { ...VENDA.cliente.endereco, uf: 'SP', cidade: 'Maringá' } },
  difal: { aliquotaInterna: 12, percentualFcp: 0 },
}
const CHAVES_DIFAL = [
  'baseCalculoUFDestinoDifal', 'aliquotaUFDestinoDifal', 'valorUFDestinoDifal', 'valorUFOrigemDifal', 'aliquotaInterestadualDifal',
  'percentualPartilhaInterestadualDifal', 'baseCalculoFundoCombatePobrezaDifal', 'percentualFCPDifal', 'valorFCPDifal',
]
const chavesDeDifal = (v: DadosVendaMoto, r: RegraSaida) =>
  Object.keys(montarNotaComRegra(v, r).itens[0].impostos.icms).filter(k => CHAVES_DIFAL.includes(k))

test('interestadual para não contribuinte manda o DIFAL no icms, com a interestadual da regra', () => {
  const icms = montarNotaComRegra(PARA_SP, REGRA_DIFAL).itens[0].impostos.icms
  assert.equal(icms.origem, 2)
  assert.equal(icms.aliquota, 4)
  assert.deepEqual(
    { ...icms, origem: undefined, situacaoTributaria: undefined },
    {
      origem: undefined, situacaoTributaria: undefined, aliquota: 4, baseCalculo: 9900,
      baseCalculoUFDestinoDifal: 9900, aliquotaUFDestinoDifal: 12, valorUFDestinoDifal: 792, valorUFOrigemDifal: 0,
      aliquotaInterestadualDifal: 4, percentualPartilhaInterestadualDifal: 100,
      baseCalculoFundoCombatePobrezaDifal: 9900, percentualFCPDifal: 0, valorFCPDifal: 0,
    },
  )
})

test('o FCP digitado entra no icms', () => {
  const icms = montarNotaComRegra({ ...PARA_SP, difal: { aliquotaInterna: 12, percentualFcp: 2 } }, REGRA_DIFAL).itens[0].impostos.icms
  assert.equal(icms.percentualFCPDifal, 2)
  assert.equal(icms.valorFCPDifal, 198)
})

test('venda dentro do estado não leva nenhum campo de DIFAL, mesmo com o dado digitado', () => {
  const interna = { ...PARA_SP, cliente: { ...PARA_SP.cliente, endereco: { ...PARA_SP.cliente.endereco, uf: 'MG' } } }
  assert.deepEqual(chavesDeDifal(interna, REGRA_DIFAL), [])
})

test('interestadual para contribuinte ou isento não leva DIFAL', () => {
  for (const indicadorIe of ['contribuinte', 'isento'] as const) {
    const v = { ...PARA_SP, cliente: { ...CLIENTE_PJ, indicadorIe, inscricaoEstadual: '0623079040081', endereco: PARA_SP.cliente.endereco } }
    assert.deepEqual(chavesDeDifal(v, REGRA_DIFAL), [], indicadorIe)
  }
})

test('sem o dado digitado o payload não inventa DIFAL (quem barra é a action)', () => {
  assert.deepEqual(chavesDeDifal({ ...PARA_SP, difal: undefined }, REGRA_DIFAL), [])
})

test('difalDaVenda: só a interestadual a não contribuinte exige e devolve o DIFAL lido', () => {
  const entrada = { aliquotaInterna: '12', fcp: '' }
  const complemento = 'Veja Admin → Notas fiscais'
  const aliquotaDaNota = REGRA_DIFAL.aliquotaIcmsInterestadual
  assert.deepEqual(difalDaVenda(PARA_SP, aliquotaDaNota, entrada, complemento), { ok: true, difal: { aliquotaInterna: 12, percentualFcp: 0 } })
  assert.equal(difalDaVenda(PARA_SP, aliquotaDaNota, undefined, complemento).ok, false)
  // Dentro do estado: nada a exigir e nada a levar, mesmo com entrada.
  const interna = { ...PARA_SP, cliente: { ...PARA_SP.cliente, endereco: { ...PARA_SP.cliente.endereco, uf: 'MG' } } }
  assert.deepEqual(difalDaVenda(interna, aliquotaDaNota, entrada, complemento), { ok: true })
  assert.deepEqual(difalDaVenda(interna, aliquotaDaNota, undefined, complemento), { ok: true })
})

test('difalDaVenda confere a alíquota interna contra a interestadual da nota, e sem ela não há como calcular', () => {
  const complemento = 'Veja Admin → Notas fiscais'
  assert.deepEqual(difalDaVenda(PARA_SP, '7', { aliquotaInterna: '6', fcp: '' }, complemento),
    { ok: false, erro: 'A alíquota interna (6%) é menor que a interestadual da nota (7%): confira o valor.' })
  assert.deepEqual(difalDaVenda(PARA_SP, '7', { aliquotaInterna: '18', fcp: '' }, complemento), { ok: true, difal: { aliquotaInterna: 18, percentualFcp: 0 } })
  for (const semAliquota of [null, '']) {
    const r = difalDaVenda(PARA_SP, semAliquota, { aliquotaInterna: '18', fcp: '' }, complemento)
    assert.equal(r.ok, false, JSON.stringify(semAliquota))
    assert.match(r.ok ? '' : r.erro, /sem a alíquota interestadual/)
  }
})

test('NCM vazio na ficha: a montagem recusa com a frase da ficha, que a tela mostra', () => {
  assert.throws(() => montarNotaComRegra({ ...VENDA, moto: { ...VENDA.moto, ncm: '' } }, REGRA), /Moto sem ficha fiscal \(NCM\) — confira a nota de entrada antes de emitir/)
})

test('pagamentos que não fecham com o valor: a montagem recusa com a soma, que a tela mostra', () => {
  assert.throws(() => montarNotaComRegra({ ...VENDA, pagamentos: [{ tipo: 'PagamentoInstantaneoPix', valor: 100 }] }, REGRA), /A soma dos pagamentos \(100\.00\) não fecha com o valor da venda \(8725\.85\)/)
})

test('faturamento direto com transporte sem modalidade: a montagem recusa com a frase do frete, como RecusaUsuario', () => {
  const veiculo = { tipoOperacao: 'FaturamentoDiretoConsumidorFinal', chassi: '9C2ABC12345678901' } as DadosVendaMoto['moto']['veiculo']
  assert.throws(
    () => montarNotaComRegra({ ...VENDA, moto: { ...VENDA.moto, veiculo }, transporte: { modalidade: '' } as DadosVendaMoto['transporte'] }, REGRA),
    (e: unknown) => e instanceof RecusaUsuario && e.message === 'Selecione a modalidade do frete.',
  )
})
