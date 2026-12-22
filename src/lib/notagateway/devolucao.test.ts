import { test } from 'node:test'
import assert from 'node:assert/strict'
import { montarNfeVendaMoto, type DadosVendaMoto, type RegraSaida } from './payload'
import { tributacaoDaNota } from './tributacao'
import { aplicarEdicao } from './tributacao-editada'
import { montarNotaComRegra } from '@/test/montar-nota-com-regra'
import { observacoesVendaMoto } from '../nfe-observacoes'
import {
  camposIniciais, idExternoDevolucao, montarNfeDevolucao, payloadDaVenda, podeDevolver, validarCampos, validarMotivo,
  type CamposFiscaisTela, type NotaOriginal,
} from './devolucao'

// Dados fictícios.
const REGRA: RegraSaida = {
  naturezaOperacao: 'Venda de mercadoria',
  cfopInterno: '5102', cstIcmsInterno: '00',
  cfopInterestadual: '6102', cstIcmsInterestadual: '00', aliquotaIcmsInterestadual: '12.00',
  cstPis: '01', aliquotaPis: '0.6500', cstCofins: '01', aliquotaCofins: '3.0000',
  cstIpi: '99', cstIbsCbs: '000', classTribIbsCbs: '000001', crt: 3, origemFixa: '0',
}

function venda(extra: Partial<DadosVendaMoto> = {}, obs?: string): DadosVendaMoto {
  return {
    idExterno: 'mova-venda-1',
    ambiente: 'Homologacao',
    ufEmitente: 'MG',
    cliente: {
      tipoPessoa: 'F', nome: 'FULANO DE TESTE', cpfCnpj: '11122233344', email: 'fulano@exemplo.com',
      endereco: { uf: 'MG', cidade: 'Cidade', logradouro: 'Rua A', numero: '10', bairro: 'Centro', cep: '37000000' },
    },
    moto: { xProd: 'MOTO TESTE', codigo: 'MT1', ncm: '87116000', cest: '2600100', unidade: 'UN', origem: '0' },
    valor: 12390,
    pagamentos: [{ tipo: 'PagamentoInstantaneoPix', valor: 12390 }],
    informacoesAdicionais: obs ?? observacoesVendaMoto({
      marca: 'MARCA X', modeloNome: 'MODELO Y', chassi: 'CHASSI123', motor: 'M1', tipoMotor: null, categoria: 'CAT', potencia: '1000W', cor: 'AZUL',
    }),
    ...extra,
  }
}

function notaOriginal(extra: Partial<DadosVendaMoto> = {}, obs?: string): NotaOriginal {
  return {
    numero: '1234', chave: '3'.repeat(44), dataAutorizacao: '2026-07-20T15:00:00.000Z',
    payload: montarNotaComRegra(venda(extra, obs), REGRA),
  }
}

const original = notaOriginal()
const comCfop = (c: Partial<CamposFiscaisTela> = {}): CamposFiscaisTela => ({ ...camposIniciais(original.payload), cfop: '1411', ...c })
const devolucao = (campos: CamposFiscaisTela, o: NotaOriginal = original) =>
  montarNfeDevolucao({ idExterno: 'mova-dev-10-1', ambiente: 'Homologacao', original: o, campos, motivo: 'Troca' }) as any

test('payload da devolução', () => {
  const p = montarNfeDevolucao({ idExterno: 'mova-dev-10-1', ambiente: 'Homologacao', original, campos: { ...camposIniciais(original.payload), cfop: '1411' }, motivo: 'Troca' }) as any
  assert.equal(p.id, 'mova-dev-10-1')
  assert.equal(p.tipoOperacao, 'Entrada')
  assert.equal(p.finalidade, 'DevolucaoMercadoria')
  assert.equal(p.naturezaOperacao, 'Devolução de venda')
  assert.deepEqual(p.nfeReferenciada, [{ chaveAcesso: original.chave }])
  assert.equal(p.itens[0].cfop, '1411')
  assert.equal(p.itens[0].valorUnitario, 12390)
  assert.deepEqual(p.cliente, original.payload.cliente)
  assert.equal('transporte' in p, false)
  assert.equal('veiculoNovo' in p.itens[0], false)
  assert.equal(p.ambienteEmissao, 'Homologacao')
  assert.deepEqual(p.pedido.pagamento.formas, [{ tipo: 'SemPagamento', valor: 0 }])
  assert.match(p.informacoesAdicionais, /^DEVOLUÇÃO REFERENTE À NOTA FISCAL 1234 DATADA DE 20\/07\/2026\nMotivo: Troca/)
  assert.match(p.informacoesAdicionais, /Chassi: /)
  assert.doesNotMatch(p.informacoesAdicionais, /GARANTIA/)
})

test('devolução de venda com NCM, CEST e origem editados na nota leva os mesmos três; natureza e CFOP são da devolução (#842)', () => {
  const v = venda()
  const editada = aplicarEdicao(tributacaoDaNota(v, REGRA), { naturezaOperacao: 'Venda editada', cfop: '5101', ncm: '87116010', cest: '2100100', origem: '3' })
  const o: NotaOriginal = { ...original, payload: montarNfeVendaMoto(v, editada) }
  const p = devolucao({ ...camposIniciais(o.payload), cfop: '1411' }, o)
  assert.deepEqual([p.itens[0].ncm, p.itens[0].cest, p.itens[0].impostos.icms.origem], ['87116010', '2100100', 3])
  assert.deepEqual([p.naturezaOperacao, p.itens[0].cfop], ['Devolução de venda', '1411'])
})

// Cenário 18 e P10: a devolução parte do payload gravado da venda, então herda o que a nota levou; o IBPT não vai na devolução.
test('devolução de venda com PIS, COFINS e IPI editados leva os códigos e as alíquotas da nota editada', () => {
  const v = venda()
  const editada = aplicarEdicao(tributacaoDaNota(v, REGRA), {
    cstPis: '07', aliquotaPis: '', cstCofins: '02', aliquotaCofins: '7.6', cstIpi: '50', aliquotaIpi: '5', ibptFederal: '20', ibptEstadual: '10',
  })
  const o: NotaOriginal = { ...original, payload: montarNfeVendaMoto(v, editada) }
  const c = camposIniciais(o.payload)
  assert.deepEqual(
    [c.cstPis, c.aliquotaPis, c.cstCofins, c.aliquotaCofins, c.cstIpi, c.aliquotaIpi],
    ['07', '', '02', '7,6', '50', '5'],
  )
  // A tela traz as alíquotas com vírgula; `validarCampos` as devolve com ponto para a nota.
  const lidos = validarCampos({ ...c, cfop: '1411' })
  assert.ok(lidos.ok)
  const impostos = devolucao(lidos.campos, o).itens[0].impostos
  assert.deepEqual([impostos.pis, impostos.cofins, impostos.ipi], [
    { situacaoTributaria: '07' },
    { situacaoTributaria: '02', porAliquota: { aliquota: 7.6 } },
    { situacaoTributaria: '50', porAliquota: { aliquota: 5 } },
  ])
  assert.equal('percentualAproximadoTributos' in impostos, false)
})

// D1 da Etapa 6 (#844): a venda com IPI 53 sai com porAliquota 0, e a devolução, que parte do payload gravado, leva o grupo do IPI do mesmo jeito.
test('devolução de venda com IPI editado para 53 traz a alíquota 0 da nota e leva o IPI com porAliquota 0', () => {
  const v = venda()
  const o: NotaOriginal = { ...original, payload: montarNfeVendaMoto(v, aplicarEdicao(tributacaoDaNota(v, REGRA), { cstIpi: '53', aliquotaIpi: '' })) }
  const c = camposIniciais(o.payload)
  assert.deepEqual([c.cstIpi, c.aliquotaIpi], ['53', '0'])
  const lidos = validarCampos({ ...c, cfop: '1411' })
  assert.ok(lidos.ok)
  assert.deepEqual(devolucao(lidos.campos, o).itens[0].impostos.ipi, { situacaoTributaria: '53', porAliquota: { aliquota: 0 } })
})

test('devolução de venda editada para "Sem IPI" sai sem o bloco do IPI', () => {
  const v = venda()
  const o: NotaOriginal = { ...original, payload: montarNfeVendaMoto(v, aplicarEdicao(tributacaoDaNota(v, REGRA), { cstIpi: '', aliquotaIpi: '' })) }
  assert.equal('ipi' in devolucao({ ...camposIniciais(o.payload), cfop: '1411' }, o).itens[0].impostos, false)
})

test('camposIniciais: CFOP vazio e os CST da venda', () => {
  const c = camposIniciais(original.payload)
  assert.equal(c.cfop, '')
  assert.equal(c.natureza, 'Devolução de venda')
  assert.equal(c.cstIcms, '00')
  assert.equal(c.cstPis, '01')
  assert.equal(c.aliquotaPis, '0,65')
  assert.equal(c.cstCofins, '01')
  assert.equal(c.cstIpi, '99')
  assert.equal(c.cstIbsCbs, '000')
  assert.equal(c.classTribIbsCbs, '000001')
  assert.equal(c.levarVeiculo, false)
  assert.deepEqual(c.difal, {})
})

test('montarNfeDevolucao não altera o original', () => {
  const o = notaOriginal()
  const antes = JSON.stringify(o)
  devolucao(comCfop({ cstIcms: '40' }), o)
  assert.equal(JSON.stringify(o), antes)
})

test('o JSON da devolução não tem undefined nem texto vazio', () => {
  const p = devolucao(comCfop({ cstIpi: '', aliquotaIpi: '', cstIbsCbs: '', classTribIbsCbs: '' }))
  const sujo: string[] = []
  const varre = (v: unknown, caminho: string) => {
    if (v === undefined || v === '') sujo.push(caminho)
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) varre(x, `${caminho}.${k}`)
  }
  varre(p, 'p')
  assert.deepEqual(sujo, [])
  assert.equal('ipi' in p.itens[0].impostos, false)
  assert.equal('ibsCbs' in p.itens[0].impostos, false)
})

test('campo vazio some do JSON', () => {
  const p = devolucao(comCfop({ cstPis: '', aliquotaPis: '', aliquotaIcms: '', baseIcms: '' }))
  assert.equal('pis' in p.itens[0].impostos, false)
  assert.equal('aliquota' in p.itens[0].impostos.icms, false)
  assert.equal('baseCalculo' in p.itens[0].impostos.icms, false)
})

test('alíquota digitada vai como número', () => {
  const p = devolucao(comCfop({ aliquotaIcms: '12.5', baseIcms: '12390', aliquotaPis: '0.65' }))
  assert.equal(p.itens[0].impostos.icms.aliquota, 12.5)
  assert.equal(p.itens[0].impostos.icms.baseCalculo, 12390)
  assert.deepEqual(p.itens[0].impostos.pis, { situacaoTributaria: '01', porAliquota: { aliquota: 0.65 } })
})

test('levarVeiculo leva veiculoNovo só se o original tinha', () => {
  const comVeiculo = notaOriginal({ moto: { ...venda().moto, veiculo: { chassi: 'X' } as any } })
  assert.deepEqual(devolucao(comCfop({ levarVeiculo: true }), comVeiculo).itens[0].veiculoNovo, { chassi: 'X' })
  assert.equal('veiculoNovo' in devolucao(comCfop({ levarVeiculo: false }), comVeiculo).itens[0], false)
  assert.equal('veiculoNovo' in devolucao(comCfop({ levarVeiculo: true })).itens[0], false)
})

test('campos do DIFAL só entram com valor', () => {
  const p = devolucao(comCfop({ difal: { valorUFDestinoDifal: '10.5', valorFCPDifal: '' } }))
  assert.equal(p.itens[0].impostos.icms.valorUFDestinoDifal, 10.5)
  assert.equal('valorFCPDifal' in p.itens[0].impostos.icms, false)
  assert.equal('baseCalculoUFDestinoDifal' in p.itens[0].impostos.icms, false)
})

test('sem a linha Marca: na observação original, a ficha da moto não vai', () => {
  const p = devolucao(comCfop(), notaOriginal({}, 'Texto livre sem ficha'))
  assert.doesNotMatch(p.informacoesAdicionais, /Chassi: /)
  assert.match(p.informacoesAdicionais, /^DEVOLUÇÃO REFERENTE À NOTA FISCAL 1234/)
})

test('validarCampos: CFOP', () => {
  const ok = validarCampos({ ...comCfop(), cfop: '1.411' })
  assert.ok(ok.ok && ok.campos.cfop === '1411')
  assert.deepEqual(validarCampos({ ...comCfop(), cfop: '' }), { ok: false, erro: 'Informe o CFOP da devolução, com 4 números', campo: 'cfop' })
  for (const c of ['5202', '6202', '7202']) {
    assert.deepEqual(validarCampos({ ...comCfop(), cfop: c }), { ok: false, erro: 'O CFOP da devolução é de entrada: começa com 1, 2 ou 3', campo: 'cfop' })
  }
  assert.equal(validarCampos({ ...comCfop(), cfop: '14' }).ok, false)
})

test('validarCampos: números', () => {
  const ok = validarCampos({ ...comCfop(), aliquotaIcms: '12,5' })
  assert.ok(ok.ok && ok.campos.aliquotaIcms === '12.5')
  const ruim = validarCampos({ ...comCfop(), aliquotaPis: 'abc' })
  assert.ok(!ruim.ok && /Alíquota do PIS/.test(ruim.erro))
  const difal = validarCampos({ ...comCfop(), difal: { valorFCPDifal: 'x' } })
  assert.ok(!difal.ok && /FCP/.test(difal.erro))
})

test('validarCampos: entrada que não é objeto', () => {
  for (const e of [null, [], 'texto', 5, undefined]) {
    assert.deepEqual(validarCampos(e), { ok: false, erro: 'Dados fiscais inválidos' })
  }
})

test('validarCampos: a classificação do IBS/CBS é obrigatória, com 6 números', () => {
  const SEM_CLASSIFICACAO = 'A NF de venda saiu sem a classificação tributária do IBS/CBS: a devolução pelo MOVA não sai. Fale com o suporte.'
  const { classTribIbsCbs: _fora, ...semOCampo } = comCfop()
  for (const campos of [{ ...comCfop(), classTribIbsCbs: '' }, { ...comCfop(), classTribIbsCbs: '   ' }, semOCampo]) {
    assert.deepEqual(validarCampos(campos), { ok: false, erro: SEM_CLASSIFICACAO })
  }
  assert.deepEqual(validarCampos({ ...comCfop(), classTribIbsCbs: '00001' }), { ok: false, erro: 'Classificação tributária do IBS/CBS: use 6 números' })
  const ok = validarCampos({ ...comCfop(), classTribIbsCbs: ' 000001 ' })
  assert.equal(ok.ok && ok.campos.classTribIbsCbs, '000001')
})

test('validarCampos: tipos errados e chave desconhecida', () => {
  const naoTexto = validarCampos({ ...comCfop(), cstPis: 1 })
  assert.ok(!naoTexto.ok && /CST do PIS/.test(naoTexto.erro))
  assert.equal(validarCampos({ ...comCfop(), difal: 'x' }).ok, false)
  assert.equal(validarCampos({ ...comCfop(), difal: [] }).ok, false)
  assert.equal(validarCampos({ ...comCfop(), difal: { valorFCPDifal: { a: 1 } } }).ok, false)
  assert.equal(validarCampos({ ...comCfop(), levarVeiculo: 'true' }).ok, false)
  const r = validarCampos({ ...comCfop(), grupoId: 'outro', difal: { x: '1' } })
  assert.ok(r.ok)
  assert.equal('grupoId' in r.campos, false)
  assert.deepEqual(r.campos.difal, {})
})

test('validarMotivo', () => {
  assert.deepEqual(validarMotivo('  Troca  '), { ok: true, motivo: 'Troca' })
  assert.deepEqual(validarMotivo('   '), { ok: false, erro: 'Informe o motivo da devolução', campo: 'motivo' })
  assert.deepEqual(validarMotivo(undefined), { ok: false, erro: 'Informe o motivo da devolução', campo: 'motivo' })
  assert.deepEqual(validarMotivo(7), { ok: false, erro: 'Informe o motivo da devolução', campo: 'motivo' })
  assert.equal(validarMotivo('a'.repeat(500)).ok, true)
  assert.equal(validarMotivo('a'.repeat(501)).ok, false)
})

test('podeDevolver', () => {
  const agora = new Date('2026-07-21T20:00:00.000Z')
  const base = { status: 'Autorizada', ambiente: 'Producao', dataAutorizacao: '2026-07-20T19:00:00.000Z', chave: 'c', numero: '1', temDadosDaVenda: true }
  assert.deepEqual(podeDevolver(base, agora), { ok: true })
  assert.deepEqual(podeDevolver({ ...base, status: 'CancelamentoNegado' }, agora), { ok: true })
  const recente = { ...base, dataAutorizacao: '2026-07-21T18:00:00.000Z' }
  assert.deepEqual(podeDevolver(recente, agora), { ok: false, erro: 'Dentro das 24h, cancele a NF em vez de devolver' })
  assert.deepEqual(podeDevolver({ ...recente, ambiente: 'Homologacao' }, agora), { ok: true })
  assert.equal(podeDevolver({ ...base, status: 'Cancelada' }, agora).ok, false)
  assert.equal(podeDevolver({ ...base, chave: null }, agora).ok, false)
  assert.equal(podeDevolver({ ...base, numero: null }, agora).ok, false)
  assert.equal(podeDevolver({ ...base, dataAutorizacao: null }, agora).ok, false)
  assert.equal(podeDevolver({ ...base, dataAutorizacao: 'lixo' }, agora).ok, false)
  assert.deepEqual(podeDevolver({ ...base, temDadosDaVenda: false }, agora), { ok: false, erro: 'Esta NF não tem os dados da venda guardados (nota antiga ou importada): não dá para montar a devolução' })
  assert.deepEqual(podeDevolver({ ...recente, temDadosDaVenda: false }, agora), { ok: false, erro: 'Dentro das 24h, cancele a NF em vez de devolver' })
})

test('idExternoDevolucao', () => {
  assert.equal(idExternoDevolucao(10, 2, 'Producao'), 'mova-dev-10-2')
  assert.equal(idExternoDevolucao(10, 2, 'Homologacao'), 'mova-homolog-dev-10-2')
})

test('ida e volta: o que a tela traz preenchido volta igual (3 casas, DIFAL, interestadual)', () => {
  const o = notaOriginal({
    cliente: { ...venda().cliente, endereco: { ...venda().cliente.endereco, uf: 'SP' } },
    difal: { aliquotaInterna: 18, percentualFcp: 2 } as any,
  })
  const regra3 = { ...REGRA, aliquotaIcmsInterestadual: '12.345', aliquotaPis: '1.65' }
  const payload = montarNotaComRegra({ ...venda({ cliente: { ...venda().cliente, endereco: { ...venda().cliente.endereco, uf: 'SP' } }, difal: { aliquotaInterna: 18, percentualFcp: 2 } as any }) }, regra3)
  const nota = { ...o, payload }
  const inicial = camposIniciais(payload)
  assert.equal(inicial.aliquotaIcms, '12,345')
  assert.equal(inicial.aliquotaPis, '1,65')
  assert.ok(Object.keys(inicial.difal).length > 0)
  const v = validarCampos({ ...inicial, cfop: '1411' })
  assert.ok(v.ok)
  const p = devolucao(v.campos, nota)
  const i = payload.itens[0].impostos
  assert.equal(p.itens[0].impostos.icms.aliquota, i.icms.aliquota)
  assert.equal(p.itens[0].impostos.icms.baseCalculo, i.icms.baseCalculo)
  assert.equal(p.itens[0].impostos.pis.porAliquota.aliquota, i.pis.porAliquota!.aliquota)
  for (const k of Object.keys(inicial.difal)) assert.equal(p.itens[0].impostos.icms[k], (i.icms as any)[k], k)
})

test('devolução de venda com código e alíquota do ICMS editados, com DIFAL, leva o mesmo código, alíquota, base e DIFAL (#843)', () => {
  const v = venda({
    cliente: { ...venda().cliente, endereco: { ...venda().cliente.endereco, uf: 'SP' } },
    difal: { aliquotaInterna: 18, percentualFcp: 2 } as any,
  })
  const editada = aplicarEdicao(tributacaoDaNota(v, REGRA), { cstIcms: '00', aliquotaIcms: '7' })
  const o: NotaOriginal = { ...original, payload: montarNfeVendaMoto(v, editada) }
  const lida = validarCampos({ ...camposIniciais(o.payload), cfop: '2411' })
  assert.ok(lida.ok)
  const venda1 = o.payload.itens[0].impostos.icms as Record<string, unknown>
  const devolvida = devolucao(lida.campos, o).itens[0].impostos.icms
  assert.deepEqual([venda1.situacaoTributaria, venda1.aliquota, venda1.aliquotaInterestadualDifal], ['00', 7, 7])
  for (const k of ['situacaoTributaria', 'aliquota', 'baseCalculo', 'aliquotaUFDestinoDifal', 'aliquotaInterestadualDifal', 'valorUFDestinoDifal', 'valorFCPDifal']) {
    assert.equal(devolvida[k], venda1[k], k)
  }
})

test('devolução de venda com CST e classificação do IBS/CBS editados lê os dois do payload da venda e leva os mesmos na nota de entrada (#851)', () => {
  const editada = aplicarEdicao(tributacaoDaNota(venda(), REGRA), { cstIbsCbs: '011', classTribIbsCbs: '011003' })
  const o: NotaOriginal = { ...original, payload: montarNfeVendaMoto(venda(), editada) }
  const inicial = camposIniciais(o.payload)
  assert.deepEqual([inicial.cstIbsCbs, inicial.classTribIbsCbs], ['011', '011003'])
  const lida = validarCampos({ ...inicial, cfop: '1411' })
  assert.ok(lida.ok)
  assert.deepEqual(devolucao(lida.campos, o).itens[0].impostos.ibsCbs, { situacaoTributaria: '011', classificacaoTributaria: '011003' })
})

test('devolução de venda com a classificação trocada e o CST vazio leva só a classificação (#851)', () => {
  const editada = aplicarEdicao(tributacaoDaNota(venda(), REGRA), { classTribIbsCbs: '200001', cstIbsCbs: '' })
  const o: NotaOriginal = { ...original, payload: montarNfeVendaMoto(venda(), editada) }
  const inicial = camposIniciais(o.payload)
  assert.deepEqual([inicial.cstIbsCbs, inicial.classTribIbsCbs], ['', '200001'])
  const lida = validarCampos({ ...inicial, cfop: '1411' })
  assert.ok(lida.ok)
  assert.deepEqual(devolucao(lida.campos, o).itens[0].impostos.ibsCbs, { classificacaoTributaria: '200001' })
})

test('CST do ICMS esvaziado some do JSON e a origem do original fica', () => {
  const p = devolucao(comCfop({ cstIcms: '' }))
  assert.equal('situacaoTributaria' in p.itens[0].impostos.icms, false)
  assert.equal(p.itens[0].impostos.icms.origem, original.payload.itens[0].impostos.icms.origem)
})

test('validarCampos: milhar e decimal no padrão brasileiro, sem negativo', () => {
  const ok = validarCampos({ ...comCfop(), baseIcms: '1.234,56', aliquotaIcms: '1.234' })
  assert.ok(ok.ok && ok.campos.baseIcms === '1234.56' && ok.campos.aliquotaIcms === '1234')
  const neg = validarCampos({ ...comCfop(), aliquotaIcms: '-5' })
  assert.ok(!neg.ok && /Alíquota do ICMS/.test(neg.erro))
})

test('payloadDaVenda: o payload da venda passa; nota antiga ou importada vira null, sem lançar', () => {
  assert.ok(payloadDaVenda(original.payload))
  // Mesmo o que sobrou depois de uma ida e volta pelo jsonb.
  assert.ok(payloadDaVenda(JSON.parse(JSON.stringify(original.payload))))
  assert.ok(payloadDaVenda({ ...original.payload, informacoesAdicionais: undefined }), 'sem observação passa')
  for (const ruim of [null, undefined, 'texto', 7, [], {}, { itens: [] }, { itens: [null] }, { itens: [{}] },
    { ...original.payload, itens: [{ ...original.payload.itens[0], impostos: {} }] },
    { ...original.payload, itens: [{ ...original.payload.itens[0], valorUnitario: '12390' }] },
    { ...original.payload, cliente: undefined }, { ...original.payload, pedido: null },
    // A ficha da moto sai da observação com split: observação que não é texto quebraria a montagem.
    { ...original.payload, informacoesAdicionais: { texto: 'x' } }, { ...original.payload, informacoesAdicionais: 7 },
  ]) {
    assert.equal(payloadDaVenda(ruim), null, JSON.stringify(ruim)?.slice(0, 60))
  }
})

test('DIFAL na devolução leva a partilha de 100% para o destino, como a venda; sem DIFAL, o campo não vai (#706 C7)', () => {
  assert.equal(devolucao(comCfop({ difal: { aliquotaUFDestinoDifal: '12', valorUFDestinoDifal: '10.5' } })).itens[0].impostos.icms.percentualPartilhaInterestadualDifal, 100)
  assert.equal('percentualPartilhaInterestadualDifal' in devolucao(comCfop()).itens[0].impostos.icms, false)
})

test('pedido forjado com partilha 50 no DIFAL: a nota sai com partilha 100 (#706 C7, #891)', () => {
  const r = validarCampos({ ...camposIniciais(original.payload), cfop: '1411', difal: { valorUFDestinoDifal: '10,5', percentualPartilhaInterestadualDifal: '50' } })
  assert.equal(r.ok, true)
  assert.equal(devolucao(r.ok ? r.campos : comCfop()).itens[0].impostos.icms.percentualPartilhaInterestadualDifal, 100)
})

const devolucaoEm = (ambiente: 'Homologacao' | 'Producao', o: NotaOriginal) =>
  montarNfeDevolucao({ idExterno: 'mova-dev-10-1', ambiente, original: o, campos: comCfop(), motivo: 'Troca' }) as any

test('e-mail da devolução segue a NF de venda: produção com e-mail do cliente envia; sem e-mail, ou em homologação, não (#706 C8)', () => {
  const producao = notaOriginal({ ambiente: 'Producao' })
  const semEmail = structuredClone(producao)
  delete semEmail.payload.cliente.email
  assert.equal(devolucaoEm('Producao', producao).enviarPorEmail, true)
  assert.equal(devolucaoEm('Producao', semEmail).enviarPorEmail, false)
  assert.equal(devolucaoEm('Homologacao', producao).enviarPorEmail, false)
})

