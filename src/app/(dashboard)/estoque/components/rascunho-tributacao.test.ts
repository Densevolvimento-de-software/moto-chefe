import { test } from 'node:test'
import assert from 'node:assert/strict'
import { conferirEdicaoDaNota, edicaoParaGuardar, lerEdicao } from '@/lib/notagateway/tributacao-editada'
import { lerRascunho, rascunhoDaEdicao } from './rascunho-tributacao'

// Dados fictícios.
const PADRAO = { naturezaOperacao: 'Venda de mercadoria', cfop: '5102', ncm: '87116000', cest: '', origem: '0', cstIcms: '00', aliquotaIcms: '12.00', cstPis: '', aliquotaPis: '', cstCofins: '', aliquotaCofins: '', cstIpi: '', aliquotaIpi: '', ibptFederal: '', ibptEstadual: '', cstIbsCbs: '', classTribIbsCbs: '' }

test('a alíquota que a conferência da tela aceita é a que o servidor aceita ao ler o pedido enviado', () => {
  for (const digitado of ['1,234', '12,345', '99,999', '12,5', '7']) {
    const tela = lerRascunho({ aliquotaIcms: digitado }, PADRAO, { exigeDifal: false })
    assert.deepEqual(tela.erros, {}, `a tela devia aceitar ${digitado}`)
    assert.ok(tela.edicao, `a tela devia enviar ${digitado}`)
    const servidor = lerEdicao(tela.edicao)
    assert.ok(servidor.ok, `o servidor recusou o que a tela aceitou (${digitado}): ${servidor.ok ? '' : servidor.erro}`)
    assert.deepEqual(servidor.edicao, tela.edicao, digitado)
  }
})

// Regra com CST 000 e classificação 000001, a da maioria dos grupos (#851).
const COM_REGRA = { ...PADRAO, cstIbsCbs: '000', classTribIbsCbs: '000001' }
const CTX = { exigeDifal: false }

test('classificação de volta ao padrão, e igual à regra nos dois campos, não leva nada (#851)', () => {
  assert.equal(lerRascunho({ classTribIbsCbs: '000001' }, COM_REGRA, CTX).edicao, undefined)
  assert.equal(lerRascunho({ cstIbsCbs: '000', classTribIbsCbs: '000001' }, COM_REGRA, CTX).edicao, undefined, 'igual ao padrão nos dois: o pedido é o de hoje')
})

// O CST vazio que a troca da classificação deriva não vai no pedido nem na coluna (`edicaoParaGuardar`): o servidor o põe de novo na releitura.
// O que se prova é que o servidor guarda o que a tela pediu e que reler a guardada chega à mesma edição conferida.
test('o pedido que a tela monta para o IBS/CBS passa pelo servidor sem mudar (mesma regra nos dois lados, #851)', () => {
  for (const rascunho of [{ classTribIbsCbs: '200001' }, { classTribIbsCbs: '200001', cstIbsCbs: '000' }, { classTribIbsCbs: '200001', cstIbsCbs: '' }, { cstIbsCbs: '200' }]) {
    const tela = lerRascunho(rascunho, COM_REGRA, CTX)
    assert.ok(tela.edicao, JSON.stringify(rascunho))
    const lida = lerEdicao(tela.edicao)
    assert.ok(lida.ok, JSON.stringify(rascunho))
    const conferida = conferirEdicaoDaNota(COM_REGRA, lida.edicao, CTX)
    assert.ok(conferida.ok, JSON.stringify(rascunho))
    const guardada = edicaoParaGuardar(COM_REGRA, conferida.edicao, CTX)
    assert.deepEqual(guardada, tela.edicao, `o servidor guarda o que a tela pediu: ${JSON.stringify(rascunho)}`)
    const relida = lerEdicao(guardada)
    assert.ok(relida.ok, JSON.stringify(rascunho))
    assert.deepEqual(conferirEdicaoDaNota(COM_REGRA, relida.edicao, CTX), conferida, `a releitura chega à mesma edição: ${JSON.stringify(rascunho)}`)
  }
})

test('só a classificação trocada: o pedido leva só ela, com a regra com CST ou sem (o CST vazio é derivado, #851)', () => {
  assert.deepEqual(lerRascunho({ classTribIbsCbs: '200001' }, COM_REGRA, CTX).edicao, { classTribIbsCbs: '200001' })
  assert.deepEqual(lerRascunho({ classTribIbsCbs: '200001' }, PADRAO, CTX).edicao, { classTribIbsCbs: '200001' }, 'regra sem CST')
  assert.deepEqual(lerRascunho({ classTribIbsCbs: '200001', cstIbsCbs: '000' }, PADRAO, CTX).edicao, { classTribIbsCbs: '200001', cstIbsCbs: '000' }, 'regra sem CST, CST digitado: vai')
})

// Uma regra só para a tela e a coluna (#846, `edicaoParaGuardar`): o código trocado de PIS, COFINS e IPI leva a alíquota no pedido,
// mesmo igual à do padrão, porque a do padrão era do código antigo e o servidor recusa o código que cobra sem ela.
const COM_TRIBUTOS = { ...PADRAO, cstIcms: '60', aliquotaIcms: '', cstPis: '01', aliquotaPis: '0.6500', cstCofins: '01', aliquotaCofins: '3.0000', cstIpi: '99', aliquotaIpi: '0' }
const SEM_DIFAL = { exigeDifal: false }

test('código trocado leva a alíquota que a tela mostra, igual ao padrão ou não, e o cartão só lista o que mudou', () => {
  const pis = lerRascunho({ cstPis: '02' }, COM_TRIBUTOS, SEM_DIFAL)
  assert.deepEqual(pis.edicao, { cstPis: '02', aliquotaPis: '0.6500' }, 'PIS 01 para 02 mantendo a alíquota da regra')
  assert.deepEqual(pis.mudados.map(m => m.campo), ['cstPis'])
  const ipi = lerRascunho({ cstIpi: '50', aliquotaIpi: '0' }, COM_TRIBUTOS, SEM_DIFAL)
  assert.deepEqual(ipi.edicao, { cstIpi: '50', aliquotaIpi: '0' }, 'IPI 99 com 0 para 50 digitando 0')
  assert.deepEqual(ipi.mudados.map(m => m.campo), ['cstIpi'])
  const cofins = lerRascunho({ cstCofins: '02', aliquotaCofins: '7,6' }, COM_TRIBUTOS, SEM_DIFAL)
  assert.deepEqual(cofins.edicao, { cstCofins: '02', aliquotaCofins: '7.6' })
})

test('código que não usa alíquota: a nota leva a alíquota vazia, o cartão mostra a que sai, a tela esconde o campo e o pedido leva só o código', () => {
  const tela = lerRascunho({ cstPis: '07', cstIpi: '53' }, COM_TRIBUTOS, SEM_DIFAL)
  assert.deepEqual(tela.edicao, { cstPis: '07', cstIpi: '53' }, 'a alíquota vazia é derivada: o servidor a põe de novo')
  assert.deepEqual(tela.conferida, { cstPis: '07', aliquotaPis: '', cstIpi: '53', aliquotaIpi: '' }, 'a nota a leva vazia')
  assert.deepEqual(tela.mudados.map(m => m.campo), ['cstPis', 'aliquotaPis', 'cstIpi', 'aliquotaIpi'])
  assert.deepEqual(tela.aliquotasEscondidas, ['aliquotaIcms', 'aliquotaPis', 'aliquotaIpi'], 'o ICMS 60 do padrão também não usa alíquota')
})

test('alíquota digitada num código que a nota deixa de usar não vale e não trava', () => {
  const tela = lerRascunho({ cstCofins: '09', aliquotaCofins: '1000' }, COM_TRIBUTOS, SEM_DIFAL)
  assert.deepEqual(tela.erros, {})
  assert.deepEqual(tela.edicao, { cstCofins: '09' })
  assert.deepEqual(tela.conferida, { cstCofins: '09', aliquotaCofins: '' })
})

test('código de PIS e classificação do IBS/CBS trocados juntos: a alíquota do padrão vai com o código, e o CST do IBS/CBS só vai se foi digitado', () => {
  const regra = { ...COM_TRIBUTOS, cstIbsCbs: '000', classTribIbsCbs: '000001' }
  const trocados = { cstPis: '02', classTribIbsCbs: '200001' }
  assert.deepEqual(lerRascunho(trocados, regra, SEM_DIFAL).edicao, { ...trocados, aliquotaPis: '0.6500' })
  assert.deepEqual(lerRascunho({ ...trocados, cstIbsCbs: '000' }, regra, SEM_DIFAL).edicao, { ...trocados, aliquotaPis: '0.6500', cstIbsCbs: '000' }, 'igual ao da regra, mas digitado: vai')
})

// #848: o CNPJ sem regra fiscal leva o padrão em branco nos 6 obrigatórios; a tela lê o que falta da mesma função do servidor.
const EM_BRANCO = { ...PADRAO, naturezaOperacao: '', cfop: '', cstIcms: '', aliquotaIcms: '' }
const SEM_REGRA = { exigeDifal: false, semRegra: true }
const OS_6 = { naturezaOperacao: 'Venda de mercadoria', cfop: '5102', cstIcms: '40', cstPis: '49', cstCofins: '49', classTribIbsCbs: '000001' }

test('nota sem regra: a tela lê o que falta dos seis obrigatórios, na ordem do servidor, e some quando todos estão preenchidos (#848)', () => {
  assert.deepEqual(lerRascunho({}, EM_BRANCO, SEM_REGRA).aPreencher, ['naturezaOperacao', 'cfop', 'cstIcms', 'cstPis', 'cstCofins', 'classTribIbsCbs'])
  assert.deepEqual(lerRascunho({ cfop: '5102', cstPis: '49' }, EM_BRANCO, SEM_REGRA).aPreencher, ['naturezaOperacao', 'cstIcms', 'cstCofins', 'classTribIbsCbs'])
  assert.deepEqual(lerRascunho(OS_6, EM_BRANCO, SEM_REGRA).aPreencher, [])
})

test('nota sem regra: o campo digitado com erro conta como erro, não como "a preencher" (#848)', () => {
  const tela = lerRascunho({ ...OS_6, cfop: 'abc' }, EM_BRANCO, SEM_REGRA)
  assert.deepEqual(Object.keys(tela.erros), ['cfop'])
  assert.deepEqual(tela.aPreencher, [])
})

test('com regra, ou sem a chave de nota em branco no contexto, nada fica "a preencher" (#848)', () => {
  assert.deepEqual(lerRascunho({}, EM_BRANCO, { exigeDifal: false }).aPreencher, [])
  assert.deepEqual(lerRascunho({}, COM_REGRA, { exigeDifal: false, semRegra: false }).aPreencher, [])
})

test('nota sem regra: o campo cujo padrão é vazio vem marcado como "preenchido nesta nota", e o da ficha mudado segue "de → para" (#848)', () => {
  const tela = lerRascunho({ ...OS_6, ncm: '87116010' }, EM_BRANCO, SEM_REGRA)
  assert.deepEqual(tela.mudados.filter(m => m.preenchido).map(m => m.campo), ['naturezaOperacao', 'cfop', 'cstIcms', 'cstPis', 'cstCofins', 'classTribIbsCbs'])
  assert.equal(tela.mudados.find(m => m.campo === 'ncm')?.preenchido, undefined)
  assert.equal(lerRascunho({ cfop: '5101' }, PADRAO, { exigeDifal: false }).mudados[0].preenchido, undefined, 'com regra o padrão não é vazio: o cartão é o de hoje')
})

test('nota sem regra: a edição que a tela monta guarda os seis e relida pelo servidor não deixa nada a preencher (#848)', () => {
  const tela = lerRascunho(OS_6, EM_BRANCO, SEM_REGRA)
  assert.ok(tela.edicao)
  const lida = lerEdicao(tela.edicao)
  assert.ok(lida.ok)
  assert.deepEqual(lerRascunho(lida.edicao, EM_BRANCO, SEM_REGRA).aPreencher, [])
})

test('a edição guardada vira rascunho com o percentual como se digita, e a releitura dá a mesma edição (D2 da Etapa 6)', () => {
  const guardada = { cfop: '5102', cstPis: '01', aliquotaPis: '1.65', aliquotaCofins: '', ibptFederal: '32.5', ibptEstadual: '11' }
  const rascunho = rascunhoDaEdicao(guardada)
  assert.deepEqual(rascunho, { cfop: '5102', cstPis: '01', aliquotaPis: '1,65', aliquotaCofins: '', ibptFederal: '32,5', ibptEstadual: '11' })
  const lida = lerEdicao(rascunho)
  assert.ok(lida.ok)
  assert.deepEqual(lida.edicao, guardada, 'o servidor lê o rascunho e devolve o que estava guardado')
  assert.deepEqual(rascunhoDaEdicao({}), {})
})
