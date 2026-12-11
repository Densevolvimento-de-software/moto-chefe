import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { seloDoStatus, STATUS_MORTOS, ehDevolucaoViva, mostraFraseDaDevolucao, temDevolucaoViva, cancelamentoConcluido, codigoRecusa, ehDenegada, numeroLivre, recusaParaAbrir, ehDuplicidade, reenviaMesmoNumero, deveDesfazerFaturamento, efeitoNaVenda, ehFinal, ehRecusada, limiteCancelamento, motivoDoStatus, podeDescartarTentativa, podeCancelarExtemporaneo, normalizarContador, situacaoCancelamento, travaDoCancelamentoDaVenda, devolucaoLiberadora, nfDaVendaEhDevolvida, nfDaVendaEhDoBling, numeroDaNfTravadoNaEdicao, MENSAGEM_NUMERO_DA_NF_TRAVADO, MARCA_DO_CANCELAMENTO, motivoQueImpedeMarcar, emCancelamento, statusQueFica } from './status'

// Os status não finais da doc "Status da nota fiscal" da Nota Gateway.
const INTERMEDIARIOS = [
  'AguardandoAutorizacao', 'SolicitandoAutorizacao', 'AutorizacaoSolicitada',
  'EmProcessoDeAutorizacao', 'AutorizadaAguardandoGeracaoPDF',
  'SolicitandoCancelamento', 'CancelamentoSolicitado', 'EmProcessoDeCancelamento',
  'CanceladaAguardandoAtualizacaoPDF',
]

test('nenhum status intermediário da API está na lista que libera nova emissão', () => {
  for (const status of INTERMEDIARIOS) assert.equal(STATUS_MORTOS.includes(status), false, status)
})

test('Autorizada, CancelamentoNegado e os nossos status de envio não estão na lista que libera nova emissão', () => {
  for (const status of ['Autorizada', 'CancelamentoNegado', 'Enviando', 'Processando']) {
    assert.equal(STATUS_MORTOS.includes(status), false, status)
  }
})

test('Negada, Denegada, Cancelada e Descartada estão na lista que libera nova emissão', () => {
  for (const status of ['Negada', 'Denegada', 'Cancelada', 'Descartada']) assert.equal(STATUS_MORTOS.includes(status), true, status)
})

test('Autorizada, Negada, Denegada, Cancelada, Descartada e CancelamentoNegado são finais', () => {
  for (const status of ['Autorizada', 'Negada', 'Denegada', 'Cancelada', 'Descartada', 'CancelamentoNegado']) {
    assert.equal(ehFinal(status), true, status)
  }
})

test('status intermediários, os nossos status de envio e um status novo da API não são finais', () => {
  for (const status of [...INTERMEDIARIOS, 'Enviando', 'Processando', 'StatusNovoDaApi']) {
    assert.equal(ehFinal(status), false, status)
  }
})

test('só Negada e Denegada contam como recusa da SEFAZ', () => {
  for (const status of ['Negada', 'Denegada']) assert.equal(ehRecusada(status), true, status)
  for (const status of ['Autorizada', 'Cancelada', 'CancelamentoNegado', 'EmProcessoDeAutorizacao', 'Enviando']) {
    assert.equal(ehRecusada(status), false, status)
  }
})

test('o índice da trava, na migração mais recente que o cria, libera os mesmos status que o código', () => {
  const pasta = resolve(process.cwd(), 'src/lib/db/migrations')
  const ultima = readdirSync(pasta)
    .filter(nome => nome.endsWith('.sql'))
    .sort()
    .map(nome => readFileSync(resolve(pasta, nome), 'utf8'))
    .filter(sql => /CREATE UNIQUE INDEX (IF NOT EXISTS )?notas_fiscais_saida_uma_viva_idx/.test(sql))
    .at(-1)
  const lista = ultima?.match(/status NOT IN \(([^)]*)\)/)?.[1]
  assert.ok(lista, 'a migração mais recente do índice precisa ter o "status NOT IN (...)" da trava')
  const doBanco = [...lista.matchAll(/'([^']+)'/g)].map(m => m[1]).sort()
  assert.deepEqual(doBanco, [...STATUS_MORTOS].sort())
})

const AUTORIZADA_EM = '2026-10-08T15:40:00.000Z'

test('nota autorizada há menos de 24h pode ser cancelada', () => {
  const nota = { status: 'Autorizada', dataAutorizacao: AUTORIZADA_EM }
  assert.equal(situacaoCancelamento(nota, new Date('2026-10-08T15:41:00.000Z')), 'disponivel')
  assert.equal(situacaoCancelamento(nota, new Date('2026-10-09T15:39:59.000Z')), 'disponivel')
})

test('com 24h ou mais desde a autorização, passou do prazo de cancelar', () => {
  const nota = { status: 'Autorizada', dataAutorizacao: AUTORIZADA_EM }
  assert.equal(situacaoCancelamento(nota, new Date('2026-10-09T15:40:00.000Z')), 'fora_do_prazo')
  assert.equal(situacaoCancelamento(nota, new Date('2026-10-10T09:00:00.000Z')), 'fora_do_prazo')
})

test('depois de cancelamento negado, dá para pedir de novo dentro do prazo', () => {
  const nota = { status: 'CancelamentoNegado', dataAutorizacao: AUTORIZADA_EM }
  assert.equal(situacaoCancelamento(nota, new Date('2026-10-09T10:00:00.000Z')), 'disponivel')
  assert.equal(situacaoCancelamento(nota, new Date('2026-10-09T16:00:00.000Z')), 'fora_do_prazo')
})

test('nota com cancelamento já pedido fica em andamento até a SEFAZ responder', () => {
  const agora = new Date('2026-10-08T16:00:00.000Z')
  for (const status of ['SolicitandoCancelamento', 'CancelamentoSolicitado', 'EmProcessoDeCancelamento', 'CanceladaAguardandoAtualizacaoPDF']) {
    assert.equal(situacaoCancelamento({ status, dataAutorizacao: AUTORIZADA_EM }, agora), 'em_andamento', status)
  }
})

test('nota negada, já cancelada ou ainda em emissão não tem cancelamento', () => {
  const agora = new Date('2026-10-08T16:00:00.000Z')
  for (const status of ['Negada', 'Denegada', 'Cancelada', 'EmProcessoDeAutorizacao', 'Enviando']) {
    assert.equal(situacaoCancelamento({ status, dataAutorizacao: null }, agora), 'indisponivel', status)
  }
})

test('nota autorizada sem a data de autorização gravada não tem prazo calculável', () => {
  assert.equal(situacaoCancelamento({ status: 'Autorizada', dataAutorizacao: null }, new Date()), 'sem_data')
})

const PEDIDO_EM = new Date('2026-10-09T15:00:00Z')

test('pedido sobre nota autorizada: Cancelada e CancelamentoNegado encerram a espera; Autorizada e status intermediários, não', () => {
  const pedido = { statusAntes: 'Autorizada', em: PEDIDO_EM }
  for (const status of ['Cancelada', 'CancelamentoNegado']) {
    assert.equal(cancelamentoConcluido({ status, dataUltimaAlteracao: null }, pedido), true, status)
  }
  for (const status of ['Autorizada', 'SolicitandoCancelamento', 'EmProcessoDeCancelamento', 'CanceladaAguardandoAtualizacaoPDF']) {
    assert.equal(cancelamentoConcluido({ status, dataUltimaAlteracao: null }, pedido), false, status)
  }
})

test('pedido de novo sobre CancelamentoNegado: a recusa só encerra a espera se a última alteração for depois do pedido', () => {
  const pedido = { statusAntes: 'CancelamentoNegado', em: PEDIDO_EM }
  assert.equal(cancelamentoConcluido({ status: 'CancelamentoNegado', dataUltimaAlteracao: '2026-10-09T15:00:03Z' }, pedido), true)
  assert.equal(cancelamentoConcluido({ status: 'CancelamentoNegado', dataUltimaAlteracao: '2026-10-09T14:58:00Z' }, pedido), false)
  assert.equal(cancelamentoConcluido({ status: 'CancelamentoNegado', dataUltimaAlteracao: null }, pedido), false)
  assert.equal(cancelamentoConcluido({ status: 'Cancelada', dataUltimaAlteracao: null }, pedido), true)
})

test('nota de produção cancelada com data de autorização é caso de desfazer o faturamento', () => {
  assert.equal(deveDesfazerFaturamento({ status: 'Cancelada', ambiente: 'Producao', dataAutorizacao: AUTORIZADA_EM }), true)
})

test('cancelamento lógico de nota negada, nota de homologação e cancelamento não concluído não são caso de desfazer o faturamento', () => {
  assert.equal(deveDesfazerFaturamento({ status: 'Cancelada', ambiente: 'Producao', dataAutorizacao: null }), false)
  assert.equal(deveDesfazerFaturamento({ status: 'Cancelada', ambiente: 'Homologacao', dataAutorizacao: AUTORIZADA_EM }), false)
  for (const status of ['CancelamentoNegado', 'EmProcessoDeCancelamento', 'Autorizada']) {
    assert.equal(deveDesfazerFaturamento({ status, ambiente: 'Producao', dataAutorizacao: AUTORIZADA_EM }), false, status)
  }
})

test('o limite para cancelar é 24h depois da autorização', () => {
  assert.equal(limiteCancelamento(AUTORIZADA_EM).toISOString(), '2026-10-09T15:40:00.000Z')
})

test('na nota cancelada ou com cancelamento negado, o statusSefaz "100 - Autorizado o uso da NF-e" não vira motivo', () => {
  for (const status of ['Cancelada', 'CancelamentoNegado']) {
    assert.equal(motivoDoStatus({ status, motivoStatus: null, statusSefaz: '100 - Autorizado o uso da NF-e' }), null, status)
  }
})

test('na nota recusada sem motivoStatus, o motivo é o statusSefaz', () => {
  assert.equal(motivoDoStatus({ status: 'Negada', motivoStatus: null, statusSefaz: '778 - Rejeição: NCM inexistente' }), '778 - Rejeição: NCM inexistente')
})

test('o motivoStatus da API vence o statusSefaz', () => {
  assert.equal(motivoDoStatus({ status: 'Negada', motivoStatus: '778 - Rejeição: NCM inexistente', statusSefaz: '225 - Rejeição: Falha no Schema XML' }), '778 - Rejeição: NCM inexistente')
})

test('nota de produção que acaba de ser autorizada fatura a venda; a que acaba de ser cancelada desfaz', () => {
  assert.equal(efeitoNaVenda('Processando', { status: 'Autorizada', ambiente: 'Producao', dataAutorizacao: AUTORIZADA_EM }), 'faturar')
  assert.equal(efeitoNaVenda('EmProcessoDeCancelamento', { status: 'Cancelada', ambiente: 'Producao', dataAutorizacao: AUTORIZADA_EM }), 'desfazer')
})

test('nota que já estava autorizada ou cancelada não mexe de novo na venda', () => {
  assert.equal(efeitoNaVenda('Autorizada', { status: 'Autorizada', ambiente: 'Producao', dataAutorizacao: AUTORIZADA_EM }), null)
  assert.equal(efeitoNaVenda('Cancelada', { status: 'Cancelada', ambiente: 'Producao', dataAutorizacao: AUTORIZADA_EM }), null)
})

test('nota de homologação e cancelamento lógico de nota negada não mexem na venda', () => {
  assert.equal(efeitoNaVenda('Processando', { status: 'Autorizada', ambiente: 'Homologacao', dataAutorizacao: AUTORIZADA_EM }), null)
  assert.equal(efeitoNaVenda('Negada', { status: 'Cancelada', ambiente: 'Producao', dataAutorizacao: null }), null)
})

const DENTRO_DO_PRAZO = new Date('2026-10-08T16:00:00.000Z')
const FORA_DO_PRAZO = new Date('2026-10-09T16:00:00.000Z')
const notaDaVenda = (status: string, extra: { ambiente?: string; dataAutorizacao?: string | null; numero?: string } = {}) =>
  ({ id: 'nota-viva', ambiente: 'Producao', status, dataAutorizacao: AUTORIZADA_EM, numero: '4512', ...extra })
const devolucaoDa = (status: string, extra: { notaOriginalId?: string; numero?: string | null; ambiente?: string } = {}) =>
  ({ notaOriginalId: 'nota-viva', status, numero: '1250', ambiente: 'Producao', ...extra })

test('venda sem nota de produção viva do MOVA pode ser cancelada', () => {
  assert.equal(travaDoCancelamentoDaVenda([], DENTRO_DO_PRAZO), null)
  assert.equal(travaDoCancelamentoDaVenda([notaDaVenda('Negada'), notaDaVenda('Cancelada')], DENTRO_DO_PRAZO), null)
})

test('nota de homologação não trava o cancelamento da venda', () => {
  assert.equal(travaDoCancelamentoDaVenda([notaDaVenda('Autorizada', { ambiente: 'Homologacao' })], DENTRO_DO_PRAZO), null)
})

test('nota de produção em emissão, ou num status novo da API, trava como emissão em andamento', () => {
  for (const status of ['Enviando', 'Processando', 'EmProcessoDeAutorizacao', 'AutorizadaAguardandoGeracaoPDF', 'StatusQueAApiAindaNaoTem']) {
    assert.equal(travaDoCancelamentoDaVenda([notaDaVenda(status, { dataAutorizacao: null })], DENTRO_DO_PRAZO)?.trava, 'emissao_em_andamento', status)
  }
})

test('nota autorizada no prazo trava como cancelar a NF, e a trava aponta a nota viva', () => {
  const r = travaDoCancelamentoDaVenda([notaDaVenda('Cancelada', { numero: '4511' }), notaDaVenda('Autorizada')], DENTRO_DO_PRAZO)
  assert.equal(r?.trava, 'cancelar_nf')
  assert.equal(r?.nota.numero, '4512')
})

test('cancelamento em andamento trava como cancelamento em andamento', () => {
  assert.equal(travaDoCancelamentoDaVenda([notaDaVenda('EmProcessoDeCancelamento')], DENTRO_DO_PRAZO)?.trava, 'cancelamento_em_andamento')
})

test('cancelamento recusado no prazo trava como tentar de novo', () => {
  assert.equal(travaDoCancelamentoDaVenda([notaDaVenda('CancelamentoNegado')], DENTRO_DO_PRAZO)?.trava, 'tentar_de_novo')
})

test('fora do prazo, nota autorizada ou com cancelamento recusado trava como fora do prazo', () => {
  for (const status of ['Autorizada', 'CancelamentoNegado']) {
    assert.equal(travaDoCancelamentoDaVenda([notaDaVenda(status)], FORA_DO_PRAZO)?.trava, 'fora_do_prazo', status)
  }
})

test('nota autorizada sem data de autorização trava como sem data', () => {
  assert.equal(travaDoCancelamentoDaVenda([notaDaVenda('Autorizada', { dataAutorizacao: null })], DENTRO_DO_PRAZO)?.trava, 'sem_data')
})

test('devolução Autorizada da NF viva libera o cancelamento da venda, dentro ou fora do prazo (#713)', () => {
  for (const agora of [DENTRO_DO_PRAZO, FORA_DO_PRAZO]) {
    for (const status of ['Autorizada', 'CancelamentoNegado']) {
      assert.equal(travaDoCancelamentoDaVenda([notaDaVenda(status)], agora, [devolucaoDa('Autorizada')]), null, `${status} ${agora.toISOString()}`)
    }
  }
})

test('devolução viva que não é Autorizada (Enviando, Processando, status novo) trava como devolução em andamento (#713)', () => {
  for (const status of ['Enviando', 'Processando', 'CancelamentoNegado', 'StatusQueAApiAindaNaoTem']) {
    const r = travaDoCancelamentoDaVenda([notaDaVenda('Autorizada')], DENTRO_DO_PRAZO, [devolucaoDa(status)])
    assert.equal(r?.trava, 'devolucao_em_andamento', status)
    assert.equal(r?.nota.numero, '4512', status)
  }
})

test('devolução morta não muda a trava da NF: cancelar a NF, como antes (ADR-0014)', () => {
  for (const status of ['Negada', 'Denegada', 'Cancelada', 'Descartada']) {
    assert.equal(travaDoCancelamentoDaVenda([notaDaVenda('Autorizada')], DENTRO_DO_PRAZO, [devolucaoDa(status)])?.trava, 'cancelar_nf', status)
  }
})

test('devolução de outra NF não libera a NF viva da venda', () => {
  assert.equal(travaDoCancelamentoDaVenda([notaDaVenda('Autorizada')], DENTRO_DO_PRAZO, [devolucaoDa('Autorizada', { notaOriginalId: 'outra-nota' })])?.trava, 'cancelar_nf')
})

test('NF em emissão com devolução Autorizada segue travada como emissão em andamento', () => {
  assert.equal(travaDoCancelamentoDaVenda([notaDaVenda('Processando', { dataAutorizacao: null })], DENTRO_DO_PRAZO, [devolucaoDa('Autorizada')])?.trava, 'emissao_em_andamento')
})

const AGORA = new Date('2026-10-09T18:00:00.000Z')
const criadaHa = (minutos: number) => new Date(AGORA.getTime() - minutos * 60 * 1000).toISOString()

test('tentativa parada em Enviando há 15 minutos ou mais pode ser descartada', () => {
  assert.equal(podeDescartarTentativa({ status: 'Enviando', criadoEm: criadaHa(15) }, AGORA), true)
  assert.equal(podeDescartarTentativa({ status: 'Enviando', criadoEm: criadaHa(90) }, AGORA), true)
})

test('tentativa em Enviando há menos de 15 minutos ainda não pode ser descartada', () => {
  assert.equal(podeDescartarTentativa({ status: 'Enviando', criadoEm: criadaHa(14) }, AGORA), false)
})

test('Processando, EmProcessoDeAutorizacao, Autorizada, Negada e Descartada não podem ser descartadas', () => {
  for (const status of ['Processando', 'EmProcessoDeAutorizacao', 'Autorizada', 'Negada', 'Descartada']) {
    assert.equal(podeDescartarTentativa({ status, criadoEm: criadaHa(90) }, AGORA), false, status)
  }
})

const VENCIDO = new Date('2026-10-09T15:40:00.000Z')

test('nota de produção autorizada ou com cancelamento negado, depois das 24h, aceita cancelamento extemporâneo', () => {
  for (const status of ['Autorizada', 'CancelamentoNegado']) {
    assert.equal(podeCancelarExtemporaneo({ status, ambiente: 'Producao', dataAutorizacao: AUTORIZADA_EM }, VENCIDO), true, status)
  }
})

test('nota no prazo, de homologação, sem data, já cancelada ou com cancelamento em andamento não aceita cancelamento extemporâneo', () => {
  const casos = [
    { status: 'Autorizada', ambiente: 'Producao', dataAutorizacao: AUTORIZADA_EM, agora: new Date('2026-10-09T15:39:59.000Z') },
    { status: 'Autorizada', ambiente: 'Homologacao', dataAutorizacao: AUTORIZADA_EM, agora: VENCIDO },
    { status: 'Autorizada', ambiente: 'Producao', dataAutorizacao: null, agora: VENCIDO },
    { status: 'Cancelada', ambiente: 'Producao', dataAutorizacao: AUTORIZADA_EM, agora: VENCIDO },
    { status: 'EmProcessoDeCancelamento', ambiente: 'Producao', dataAutorizacao: AUTORIZADA_EM, agora: VENCIDO },
  ]
  for (const { agora, ...nota } of casos) {
    assert.equal(podeCancelarExtemporaneo(nota, agora), false, JSON.stringify(nota))
  }
})

test('o contador é guardado como foi digitado, sem os espaços das pontas', () => {
  assert.deepEqual(normalizarContador('  Pablo / Contábil X '), { ok: true, contador: 'Pablo / Contábil X' })
})

test('contador vazio é recusado', () => {
  for (const bruto of ['', '   ']) {
    assert.equal(normalizarContador(bruto).ok, false, JSON.stringify(bruto))
  }
})

test('codigoRecusa lê o número do início do motivo, com qualquer separador (#347)', () => {
  assert.equal(codigoRecusa('301 - Uso Denegado: Irregularidade fiscal do emitente'), 301)
  assert.equal(codigoRecusa('539: Duplicidade de NF-e'), 539)
  assert.equal(codigoRecusa('  225 Falha no Schema'), 225)
  assert.equal(codigoRecusa('Nota Gateway recusou a nota: GEN002'), null)
  assert.equal(codigoRecusa(null), null)
})

test('denegada é a Negada com motivo 301, 302 ou 303; a API não devolve "Denegada" (#347)', () => {
  for (const motivo of ['301 - Uso Denegado: Irregularidade fiscal do emitente', '302 - Uso Denegado', '303-Uso Denegado']) {
    assert.equal(ehDenegada({ status: 'Negada', motivoStatus: motivo }), true, motivo)
  }
  assert.equal(ehDenegada({ status: 'Denegada', motivoStatus: null }), true, 'status literal, se a API passar a devolvê-lo')
  assert.equal(reenviaMesmoNumero({ status: 'Denegada', motivoStatus: 'sem código' }), false)
  assert.equal(ehDenegada({ status: 'Negada', motivoStatus: '539 - Duplicidade de NF-e' }), false)
  assert.equal(ehDenegada({ status: 'Negada', motivoStatus: '3010 - outro' }), false)
  assert.equal(ehDenegada({ status: 'Autorizada', motivoStatus: '301 - Uso Denegado' }), false)
})

test('539 é a duplicidade de número (#347)', () => {
  assert.equal(ehDuplicidade({ status: 'Negada', motivoStatus: '539 - Rejeição: Duplicidade de NF-e' }), true)
  assert.equal(ehDuplicidade({ status: 'Negada', motivoStatus: '225 - Falha no Schema' }), false)
})

test('reenvia com o mesmo número a recusa comum, a 539 e o erro da Nota Gateway; a denegada não (#347)', () => {
  assert.equal(reenviaMesmoNumero({ status: 'Negada', motivoStatus: '225 - Rejeição: Falha no Schema XML' }), true)
  assert.equal(reenviaMesmoNumero({ status: 'Negada', motivoStatus: '539 - Duplicidade de NF-e' }), true)
  assert.equal(reenviaMesmoNumero({ status: 'Negada', motivoStatus: 'Nota Gateway recusou a nota: GEN002' }), true)
  assert.equal(reenviaMesmoNumero({ status: 'Negada', motivoStatus: null }), true)
  assert.equal(reenviaMesmoNumero({ status: 'Negada', motivoStatus: '301 - Uso Denegado' }), false)
  for (const status of ['Autorizada', 'Cancelada', 'Descartada', 'Enviando']) {
    assert.equal(reenviaMesmoNumero({ status, motivoStatus: null }), false, status)
  }
})

test('o painel abre na recusa só se a última tentativa do ambiente foi recusada (#347)', () => {
  const nota = (id: string, ambiente: string, status: string) => ({ id, ambiente, status, motivoStatus: null })
  // Mais recente primeiro, como a lista do painel.
  assert.equal(recusaParaAbrir([nota('2', 'Producao', 'Negada'), nota('1', 'Producao', 'Cancelada')], 'Producao')?.id, '2')
  assert.equal(recusaParaAbrir([nota('3', 'Homologacao', 'Autorizada'), nota('2', 'Producao', 'Negada')], 'Producao')?.id, '2')
  assert.equal(recusaParaAbrir([nota('2', 'Producao', 'Descartada'), nota('1', 'Producao', 'Negada')], 'Producao'), null)
  assert.equal(recusaParaAbrir([nota('1', 'Producao', 'Negada')], 'Homologacao'), null)
  assert.equal(recusaParaAbrir([], 'Producao'), null)
})

test('erro de validação da própria Nota Gateway (código com letras) é recusa comum (#347)', () => {
  const motivo = 'Código: GW7324\r\nDescrição: O CFOP do produto deve conter apenas números.'
  const nota = { status: 'Negada', motivoStatus: motivo }
  assert.equal(codigoRecusa(motivo), null)
  assert.equal(ehDenegada(nota), false)
  assert.equal(ehDuplicidade(nota), false)
  assert.equal(reenviaMesmoNumero(nota), true)
})

test('número livre: só a recusada não denegada e a descartada deixam o número sem dono na SEFAZ (#597)', () => {
  assert.equal(numeroLivre({ status: 'Negada', motivoStatus: '225 - Falha no schema' }), true)
  assert.equal(numeroLivre({ status: 'Descartada', motivoStatus: null }), true)
  // A 539 diz que OUTRA nota usou o número: esta não o ocupa.
  assert.equal(numeroLivre({ status: 'Negada', motivoStatus: '539 - Duplicidade de NF-e' }), true)
  for (const status of ['Autorizada', 'CancelamentoNegado', 'Cancelada', 'Enviando', 'Processando', 'Denegada', ...INTERMEDIARIOS, 'StatusNovoDaApi']) {
    assert.equal(numeroLivre({ status, motivoStatus: null }), false, status)
  }
  for (const codigo of [301, 302, 303]) {
    assert.equal(numeroLivre({ status: 'Negada', motivoStatus: `${codigo} - Uso Denegado` }), false, String(codigo))
  }
})

test('devolução viva é a que não está na lista de mortas (#706)', () => {
  for (const status of ['Enviando', 'Processando', 'Autorizada', 'CancelamentoNegado']) assert.equal(ehDevolucaoViva(status), true, status)
  for (const status of ['Negada', 'Denegada', 'Cancelada', 'Descartada']) assert.equal(ehDevolucaoViva(status), false, status)
  assert.equal(temDevolucaoViva([{ status: 'Negada' }, { status: 'Autorizada' }]), true)
  assert.equal(temDevolucaoViva([{ status: 'Negada' }, { status: 'Cancelada' }, { status: 'Descartada' }]), false)
  assert.equal(temDevolucaoViva([]), false)
})

test('o cartão mostra a frase da devolução viva só na NF autorizada ou com cancelamento negado (#706)', () => {
  assert.equal(mostraFraseDaDevolucao({ status: 'Autorizada', devolucaoViva: true }), true)
  assert.equal(mostraFraseDaDevolucao({ status: 'CancelamentoNegado', devolucaoViva: true }), true)
  for (const status of ['Enviando', 'Processando', 'Cancelada', 'Negada', 'Descartada']) {
    assert.equal(mostraFraseDaDevolucao({ status, devolucaoViva: true }), false, status)
  }
  assert.equal(mostraFraseDaDevolucao({ status: 'Autorizada', devolucaoViva: false }), false)
})

test('devolucaoLiberadora: a NF viva que vale com devolução Autorizada; em andamento ou fora dela, nada (#713)', () => {
  const r = devolucaoLiberadora([notaDaVenda('Autorizada')], [devolucaoDa('Autorizada')])
  assert.equal(r?.nota.numero, '4512')
  assert.equal(r?.devolucao.numero, '1250')
  assert.equal(devolucaoLiberadora([notaDaVenda('CancelamentoNegado')], [devolucaoDa('Autorizada')])?.nota.id, 'nota-viva')
  assert.equal(devolucaoLiberadora([notaDaVenda('Autorizada')], [devolucaoDa('Enviando')]), null)
  assert.equal(devolucaoLiberadora([notaDaVenda('Processando', { dataAutorizacao: null })], [devolucaoDa('Autorizada')]), null)
  assert.equal(devolucaoLiberadora([notaDaVenda('Autorizada', { ambiente: 'Homologacao' })], [devolucaoDa('Autorizada')]), null)
})

test('devolucaoLiberadora: devolução de outro ambiente que a da NF viva não libera (#713)', () => {
  assert.equal(devolucaoLiberadora([notaDaVenda('Autorizada')], [devolucaoDa('Autorizada', { ambiente: 'Homologacao' })]), null)
})

test('nfDaVendaEhDevolvida: só a NF de produção devolvida (o número exato) conta', () => {
  assert.equal(nfDaVendaEhDevolvida('1234', '1234', null), true)
  assert.equal(nfDaVendaEhDevolvida('9999', '1234', null), false)
  assert.equal(nfDaVendaEhDevolvida(null, '1234', null), false)
  assert.equal(nfDaVendaEhDevolvida('1234', null, null), false)
})

test('nfDaVendaEhDevolvida: com rascunho do Bling na venda não libera, mesmo com o número da NF devolvida (#746)', () => {
  assert.equal(nfDaVendaEhDevolvida('1234', '1234', 'rascunho-do-bling'), false)
})

test('numeroDaNfTravadoNaEdicao: com NF do MOVA viva de produção e número na venda, o Editar não troca o número (#746)', () => {
  assert.equal(numeroDaNfTravadoNaEdicao(true, '1234'), true)
  assert.equal(numeroDaNfTravadoNaEdicao(false, '1234'), false)
  assert.equal(numeroDaNfTravadoNaEdicao(true, null), false)
  assert.equal(MENSAGEM_NUMERO_DA_NF_TRAVADO, 'Esta NF foi emitida pelo MOVA: o número não muda aqui.')
})

test('nfDaVendaEhDoBling: a NF da venda não é a do MOVA (Bling ou digitada), com rascunho do Bling mesmo com número igual (#746)', () => {
  const viva = [{ numero: '1234', ambiente: 'Producao', status: 'Autorizada' }]
  assert.equal(nfDaVendaEhDoBling('9999', null, viva), true)
  assert.equal(nfDaVendaEhDoBling('01234', null, viva), true)
  assert.equal(nfDaVendaEhDoBling('1234', null, viva), false)
  assert.equal(nfDaVendaEhDoBling('1234', 'rascunho-do-bling', viva), true)
  assert.equal(nfDaVendaEhDoBling('9999', 'rascunho-do-bling', []), true)
  assert.equal(nfDaVendaEhDoBling(null, 'rascunho-do-bling', viva), false)
})

test('nfDaVendaEhDoBling: número igual ao de NF do MOVA morta ou de homologação não é a NF do MOVA (#746)', () => {
  assert.equal(nfDaVendaEhDoBling('1234', null, [{ numero: '1234', ambiente: 'Producao', status: 'Cancelada' }]), true)
  assert.equal(nfDaVendaEhDoBling('1234', null, [{ numero: '1234', ambiente: 'Producao', status: 'Negada' }]), true)
  assert.equal(nfDaVendaEhDoBling('1234', null, [{ numero: '1234', ambiente: 'Homologacao', status: 'Autorizada' }]), true)
  assert.equal(nfDaVendaEhDoBling('1234', null, [{ numero: '1234', ambiente: 'Producao', status: 'Cancelada' }, { numero: '1234', ambiente: 'Producao', status: 'Autorizada' }]), false)
})

test('a marca do pedido é cancelamento em andamento: não é final, não libera o número e não libera a devolução (#720)', () => {
  assert.equal(emCancelamento(MARCA_DO_CANCELAMENTO), true)
  assert.equal(STATUS_MORTOS.includes(MARCA_DO_CANCELAMENTO), false)
  assert.equal(ehFinal(MARCA_DO_CANCELAMENTO), false)
  assert.equal(numeroLivre({ status: MARCA_DO_CANCELAMENTO, motivoStatus: null }), false)
  assert.equal(devolucaoLiberadora([notaDaVenda(MARCA_DO_CANCELAMENTO)], [devolucaoDa('Autorizada')]), null)
})

test('pedido de cancelamento: a devolução viva recusa antes da situação; sem devolução viva, a NF no prazo pode marcar (#720)', () => {
  assert.equal(motivoQueImpedeMarcar(notaDaVenda('Autorizada'), [devolucaoDa('Enviando')], false, DENTRO_DO_PRAZO), 'devolucao_viva')
  assert.equal(motivoQueImpedeMarcar(notaDaVenda('Autorizada'), [devolucaoDa('Autorizada')], false, FORA_DO_PRAZO), 'devolucao_viva')
  assert.equal(motivoQueImpedeMarcar(notaDaVenda('Autorizada'), [devolucaoDa('Negada')], false, DENTRO_DO_PRAZO), null)
  assert.equal(motivoQueImpedeMarcar(notaDaVenda('Autorizada'), [], false, DENTRO_DO_PRAZO), null)
  assert.equal(motivoQueImpedeMarcar(notaDaVenda('CancelamentoNegado'), [], false, DENTRO_DO_PRAZO), null)
})

test('pedido de cancelamento: fora do prazo, em andamento, sem data ou indisponível recusam com a situação da NF (#720)', () => {
  assert.equal(motivoQueImpedeMarcar(notaDaVenda('Autorizada'), [], false, FORA_DO_PRAZO), 'fora_do_prazo')
  assert.equal(motivoQueImpedeMarcar(notaDaVenda(MARCA_DO_CANCELAMENTO), [], false, DENTRO_DO_PRAZO), 'em_andamento')
  assert.equal(motivoQueImpedeMarcar(notaDaVenda('Autorizada', { dataAutorizacao: null }), [], false, DENTRO_DO_PRAZO), 'sem_data')
  assert.equal(motivoQueImpedeMarcar(notaDaVenda('Negada'), [], false, DENTRO_DO_PRAZO), 'indisponivel')
})

test('pedido extemporâneo: só nota de produção fora do prazo marca; no prazo, de homologação ou com devolução viva, recusa (#720)', () => {
  assert.equal(motivoQueImpedeMarcar(notaDaVenda('Autorizada'), [], true, FORA_DO_PRAZO), null)
  assert.equal(motivoQueImpedeMarcar(notaDaVenda('Autorizada'), [], true, DENTRO_DO_PRAZO), 'extemporaneo')
  assert.equal(motivoQueImpedeMarcar(notaDaVenda('Autorizada', { ambiente: 'Homologacao' }), [], true, FORA_DO_PRAZO), 'extemporaneo')
  assert.equal(motivoQueImpedeMarcar(notaDaVenda('Autorizada'), [devolucaoDa('Enviando')], true, FORA_DO_PRAZO), 'devolucao_viva')
})

test('NF já em cancelamento: um segundo pedido extemporâneo recusa como em andamento, não como extemporâneo (#720 B)', () => {
  assert.equal(motivoQueImpedeMarcar(notaDaVenda(MARCA_DO_CANCELAMENTO), [], true, FORA_DO_PRAZO), 'em_andamento')
  assert.equal(motivoQueImpedeMarcar(notaDaVenda('CancelamentoSolicitado'), [], true, FORA_DO_PRAZO), 'em_andamento')
})

test('a marca não refatura a venda quando a Nota Gateway volta Autorizada, e desfaz quando volta Cancelada (#720)', () => {
  assert.equal(efeitoNaVenda(MARCA_DO_CANCELAMENTO, { status: 'Autorizada', ambiente: 'Producao', dataAutorizacao: AUTORIZADA_EM }), null)
  assert.equal(efeitoNaVenda(MARCA_DO_CANCELAMENTO, { status: 'CancelamentoNegado', ambiente: 'Producao', dataAutorizacao: AUTORIZADA_EM }), null)
  assert.equal(efeitoNaVenda(MARCA_DO_CANCELAMENTO, { status: 'Cancelada', ambiente: 'Producao', dataAutorizacao: AUTORIZADA_EM }), 'desfazer')
})

test('marca posta sobre CancelamentoNegado: a NG que ainda diz CancelamentoNegado não mexe na venda (#720)', () => {
  assert.equal(efeitoNaVenda(MARCA_DO_CANCELAMENTO, { status: 'CancelamentoNegado', ambiente: 'Producao', dataAutorizacao: AUTORIZADA_EM }), null)
})

const MARCADA_EM = new Date('2026-12-11T12:00:00.000Z')
const depois = (minutos: number) => new Date(MARCADA_EM.getTime() + minutos * 60 * 1000)

test('marca recente: a Nota Gateway ainda dizendo Autorizada não apaga a marca (#720 B1, B2)', () => {
  assert.equal(statusQueFica({ status: 'Autorizada', dataUltimaAlteracao: null }, MARCADA_EM, depois(1)), MARCA_DO_CANCELAMENTO)
})

test('marca de 14 minutos ainda segura a NF; com 15, a consulta que diz Autorizada devolve a NF (#720)', () => {
  assert.equal(statusQueFica({ status: 'Autorizada', dataUltimaAlteracao: null }, MARCADA_EM, depois(14)), MARCA_DO_CANCELAMENTO)
  assert.equal(statusQueFica({ status: 'Autorizada', dataUltimaAlteracao: null }, MARCADA_EM, depois(15)), 'Autorizada')
})

test('a Nota Gateway mostrando o cancelamento solta a marca na hora (#720)', () => {
  for (const status of ['Cancelada', 'CancelamentoSolicitado']) {
    assert.equal(statusQueFica({ status, dataUltimaAlteracao: null }, MARCADA_EM, depois(1)), status)
  }
})

test('CancelamentoNegado sem data ou com data de antes do pedido segura a marca; depois do pedido, solta (#720)', () => {
  assert.equal(statusQueFica({ status: 'CancelamentoNegado', dataUltimaAlteracao: depois(-5).toISOString() }, MARCADA_EM, depois(1)), MARCA_DO_CANCELAMENTO)
  assert.equal(statusQueFica({ status: 'CancelamentoNegado', dataUltimaAlteracao: depois(1).toISOString() }, MARCADA_EM, depois(1)), 'CancelamentoNegado')
  assert.equal(statusQueFica({ status: 'CancelamentoNegado', dataUltimaAlteracao: null }, MARCADA_EM, depois(1)), MARCA_DO_CANCELAMENTO)
})

test('com o status de antes do pedido, CancelamentoNegado sem data é o resultado do pedido e sai da marca; sem ele, segura (#720 C)', () => {
  const pedido = { statusAntes: 'Autorizada', em: MARCADA_EM }
  const negadoSemData = { status: 'CancelamentoNegado', dataUltimaAlteracao: null }
  assert.equal(statusQueFica(negadoSemData, MARCADA_EM, depois(1), pedido), 'CancelamentoNegado')
  assert.equal(statusQueFica(negadoSemData, MARCADA_EM, depois(1)), MARCA_DO_CANCELAMENTO)
  assert.equal(statusQueFica(negadoSemData, MARCADA_EM, depois(1), { statusAntes: 'CancelamentoNegado', em: MARCADA_EM }), MARCA_DO_CANCELAMENTO)
  assert.equal(statusQueFica({ status: 'Autorizada', dataUltimaAlteracao: null }, MARCADA_EM, depois(1), pedido), MARCA_DO_CANCELAMENTO)
})

test('marca sem data de gravação: a consulta decide, a NF não fica presa (#720)', () => {
  assert.equal(statusQueFica({ status: 'Autorizada', dataUltimaAlteracao: null }, null, depois(1)), 'Autorizada')
})

test('selo da NF: Autorizada; Negada e Denegada viram Não autorizada; Descartada; Enviando e Processando viram Em processamento', () => {
  assert.deepEqual(seloDoStatus('Autorizada'), { rotulo: 'Autorizada', classes: 'border-success/30 bg-success/10 text-success' })
  for (const status of ['Negada', 'Denegada']) {
    assert.deepEqual(seloDoStatus(status), { rotulo: 'Não autorizada', classes: 'border-destructive/30 bg-destructive/10 text-destructive' }, status)
  }
  assert.deepEqual(seloDoStatus('Descartada'), { rotulo: 'Descartada', classes: 'border-input bg-muted text-muted-foreground' })
  for (const status of ['Enviando', 'Processando']) {
    assert.deepEqual(seloDoStatus(status), { rotulo: 'Em processamento', classes: 'border-border bg-muted text-foreground' }, status)
  }
})

test('status que a lista não conhece (um novo da API) vira Em processamento e nunca Autorizada', () => {
  assert.deepEqual(seloDoStatus('StatusNovoDaApi'), { rotulo: 'Em processamento', classes: 'border-border bg-muted text-foreground' })
})
