import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { DadosVendaMoto, RegraSaida } from './payload'
import { montarNotaComRegra } from '@/test/montar-nota-com-regra'

/**
 * Retrato da nota (#841): o payload inteiro de três vendas, escrito à mão antes de a tributação sair
 * da montagem. Quem mexer em como a tributação é escolhida precisa reproduzir estes objetos, chave a chave.
 */

const BASE: DadosVendaMoto = {
  idExterno: 'mova-venda-retrato',
  ambiente: 'Homologacao',
  ufEmitente: 'MG',
  cliente: {
    tipoPessoa: 'F',
    nome: 'COMPRADOR SINTETICO',
    cpfCnpj: '111.222.333-44',
    email: 'comprador@exemplo.com',
    telefone: '(35) 99999-8888',
    indicadorIe: 'nao_contribuinte',
    endereco: { uf: 'MG', cidade: 'Varginha', logradouro: 'Rua A', numero: '10', complemento: 'Casa', bairro: 'Centro', cep: '37000-000' },
  },
  moto: { xProd: 'MOTO ELETRICA X 2000W', codigo: 'MOTO-X', ncm: '87116000', cest: '2600100', unidade: 'UN', origem: '1' },
  valor: 10000,
  pagamentos: [{ tipo: 'PagamentoInstantaneoPix', valor: 10000 }],
  informacoesAdicionais: 'Informacao de teste',
}

const REGRA_COMPLETA: RegraSaida = {
  naturezaOperacao: 'Venda de mercadoria',
  cfopInterno: '5102', cstIcmsInterno: '00',
  cfopInterestadual: '6102', cstIcmsInterestadual: '00', aliquotaIcmsInterestadual: '12.00',
  cstPis: '01', aliquotaPis: '0.6500', cstCofins: '01', aliquotaCofins: '3.0000',
  cstIpi: '99', cstIbsCbs: '000', classTribIbsCbs: '000001', crt: 3,
  origemFixa: null, ibptFederal: '13.45', ibptEstadual: '18.00',
}

test('retrato 1: venda interna, regra completa (IPI, IBPT, IBS/CBS); origem 1 sai 2; interna sem alíquota nem base', () => {
  assert.deepEqual(montarNotaComRegra(BASE, REGRA_COMPLETA), {
    id: 'mova-venda-retrato',
    ambienteEmissao: 'Homologacao',
    naturezaOperacao: 'Venda de mercadoria',
    tipoOperacao: 'Saida',
    finalidade: 'Normal',
    consumidorFinal: true,
    enviarPorEmail: false,
    pedido: {
      presencaConsumidor: 'OperacaoPresencial',
      pagamento: { formas: [{ tipo: 'PagamentoInstantaneoPix', valor: 10000 }] },
    },
    cliente: {
      tipoPessoa: 'F',
      indicadorContribuinteICMS: 'NaoContribuinte',
      nome: 'COMPRADOR SINTETICO',
      cpfCnpj: '11122233344',
      email: 'comprador@exemplo.com',
      telefone: '35999998888',
      endereco: { uf: 'MG', cidade: 'Varginha', logradouro: 'Rua A', numero: '10', complemento: 'Casa', bairro: 'Centro', cep: '37000000' },
    },
    itens: [{
      cfop: '5102',
      codigo: 'MOTO-X',
      descricao: 'MOTO ELETRICA X 2000W',
      ncm: '87116000',
      cest: '2600100',
      quantidade: 1,
      unidadeMedida: 'UN',
      valorUnitario: 10000,
      impostos: {
        icms: { situacaoTributaria: '00', origem: 2 },
        pis: { situacaoTributaria: '01', porAliquota: { aliquota: 0.65 } },
        cofins: { situacaoTributaria: '01', porAliquota: { aliquota: 3 } },
        ipi: { situacaoTributaria: '99', porAliquota: { aliquota: 0 } },
        percentualAproximadoTributos: {
          detalhado: {
            percentualFederal: 13.45, valorFederal: 1345,
            percentualEstadual: 18, valorEstadual: 1800,
            percentualMunicipal: 0, valorMunicipal: 0,
            valorTotal: 3145,
          },
          fonte: 'IBPT',
        },
        ibsCbs: { situacaoTributaria: '000', classificacaoTributaria: '000001' },
      },
    }],
    informacoesAdicionais: 'Informacao de teste',
  })
})

test('retrato 2: interestadual a contribuinte, origem fixa; alíquota e base no ICMS, sem DIFAL; sem IPI, só IBPT federal e IBS/CBS sem CST', () => {
  const venda: DadosVendaMoto = {
    ...BASE,
    cliente: {
      tipoPessoa: 'J',
      nome: 'EMPRESA SINTETICA LTDA',
      cpfCnpj: '11.222.333/0001-81',
      indicadorIe: 'contribuinte',
      inscricaoEstadual: '0623079040081',
      endereco: { uf: 'SP', cidade: 'Campinas', logradouro: 'Rua B', numero: '20', bairro: 'Centro', cep: '13000-000' },
    },
    moto: { ...BASE.moto, cest: '', origem: '4' },
  }
  const regra: RegraSaida = {
    ...REGRA_COMPLETA, cstIpi: null, cstIbsCbs: null, origemFixa: '0', ibptFederal: '13.45', ibptEstadual: null,
  }
  assert.deepEqual(montarNotaComRegra(venda, regra), {
    id: 'mova-venda-retrato',
    ambienteEmissao: 'Homologacao',
    naturezaOperacao: 'Venda de mercadoria',
    tipoOperacao: 'Saida',
    finalidade: 'Normal',
    consumidorFinal: true,
    enviarPorEmail: false,
    pedido: {
      presencaConsumidor: 'OperacaoPresencial',
      pagamento: { formas: [{ tipo: 'PagamentoInstantaneoPix', valor: 10000 }] },
    },
    cliente: {
      tipoPessoa: 'J',
      indicadorContribuinteICMS: 'Contribuinte',
      nome: 'EMPRESA SINTETICA LTDA',
      cpfCnpj: '11222333000181',
      inscricaoEstadual: '0623079040081',
      endereco: { uf: 'SP', cidade: 'Campinas', logradouro: 'Rua B', numero: '20', bairro: 'Centro', cep: '13000000' },
    },
    itens: [{
      cfop: '6102',
      codigo: 'MOTO-X',
      descricao: 'MOTO ELETRICA X 2000W',
      ncm: '87116000',
      quantidade: 1,
      unidadeMedida: 'UN',
      valorUnitario: 10000,
      impostos: {
        icms: { situacaoTributaria: '00', origem: 0, aliquota: 12, baseCalculo: 10000 },
        pis: { situacaoTributaria: '01', porAliquota: { aliquota: 0.65 } },
        cofins: { situacaoTributaria: '01', porAliquota: { aliquota: 3 } },
        percentualAproximadoTributos: {
          detalhado: {
            percentualFederal: 13.45, valorFederal: 1345,
            percentualEstadual: 0, valorEstadual: 0,
            percentualMunicipal: 0, valorMunicipal: 0,
            valorTotal: 1345,
          },
          fonte: 'IBPT',
        },
        ibsCbs: { classificacaoTributaria: '000001' },
      },
    }],
    informacoesAdicionais: 'Informacao de teste',
  })
})

test('retrato 3: interestadual a não contribuinte com DIFAL e FCP; interestadual 4%; produção manda e-mail ao cliente', () => {
  const venda: DadosVendaMoto = {
    ...BASE,
    ambiente: 'Producao',
    cliente: { ...BASE.cliente, endereco: { ...BASE.cliente.endereco, uf: 'SP', cidade: 'Campinas' } },
    difal: { aliquotaInterna: 18, percentualFcp: 2 },
  }
  const regra: RegraSaida = { ...REGRA_COMPLETA, aliquotaIcmsInterestadual: '4.00', ibptFederal: null, ibptEstadual: null }
  assert.deepEqual(montarNotaComRegra(venda, regra), {
    id: 'mova-venda-retrato',
    ambienteEmissao: 'Producao',
    naturezaOperacao: 'Venda de mercadoria',
    tipoOperacao: 'Saida',
    finalidade: 'Normal',
    consumidorFinal: true,
    enviarPorEmail: true,
    pedido: {
      presencaConsumidor: 'OperacaoPresencial',
      pagamento: { formas: [{ tipo: 'PagamentoInstantaneoPix', valor: 10000 }] },
    },
    cliente: {
      tipoPessoa: 'F',
      indicadorContribuinteICMS: 'NaoContribuinte',
      nome: 'COMPRADOR SINTETICO',
      cpfCnpj: '11122233344',
      email: 'comprador@exemplo.com',
      telefone: '35999998888',
      endereco: { uf: 'SP', cidade: 'Campinas', logradouro: 'Rua A', numero: '10', complemento: 'Casa', bairro: 'Centro', cep: '37000000' },
    },
    itens: [{
      cfop: '6102',
      codigo: 'MOTO-X',
      descricao: 'MOTO ELETRICA X 2000W',
      ncm: '87116000',
      cest: '2600100',
      quantidade: 1,
      unidadeMedida: 'UN',
      valorUnitario: 10000,
      impostos: {
        icms: {
          situacaoTributaria: '00', origem: 2, aliquota: 4, baseCalculo: 10000,
          baseCalculoUFDestinoDifal: 10000, aliquotaUFDestinoDifal: 18, valorUFDestinoDifal: 1400, valorUFOrigemDifal: 0,
          aliquotaInterestadualDifal: 4, percentualPartilhaInterestadualDifal: 100,
          baseCalculoFundoCombatePobrezaDifal: 10000, percentualFCPDifal: 2, valorFCPDifal: 200,
        },
        pis: { situacaoTributaria: '01', porAliquota: { aliquota: 0.65 } },
        cofins: { situacaoTributaria: '01', porAliquota: { aliquota: 3 } },
        ipi: { situacaoTributaria: '99', porAliquota: { aliquota: 0 } },
        ibsCbs: { situacaoTributaria: '000', classificacaoTributaria: '000001' },
      },
    }],
    informacoesAdicionais: 'Informacao de teste',
  })
})
