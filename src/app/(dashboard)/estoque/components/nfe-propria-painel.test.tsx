import { test, before, after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { createElement, act } from 'react'
import type { Root } from 'react-dom/client'
import type { PreviaNfe } from '../../vendas/nfe-propria-actions'
import { RENAVE_COMPLETO_FATURAMENTO_DIRETO } from '@/test/renave-completo'
import type { DadosTransporte } from '@/lib/notagateway/transporte'
import type { NotaResumo } from '../../vendas/nfe-propria-actions'
import { montarDom } from '@/test/montar-dom'
import { clicar, digitar, digitarTexto, escolher } from '@/test/eventos-dom'
import type { CorrecaoNf } from '@/lib/notagateway/correcao'
import { lerRascunhoDosValores } from './rascunho-valores'
import { conferirEdicaoDaNota, edicaoParaGuardar, lerEdicao } from '@/lib/notagateway/tributacao-editada'
import { ehRecusada } from '@/lib/notagateway/status'

const { dom, desmontar } = montarDom()
after(desmontar)
let root: Root | undefined

afterEach(async () => {
  if (root) await act(async () => root!.unmount())
  root = undefined
  document.body.replaceChildren()
  acoes = acoesInesperadas()
})

const dadosDaObservacao = { marca: 'Teste', modeloNome: 'X12', chassi: 'HL5TCAH33S9W66988', motor: 'M123', tipoMotor: null, categoria: 'autopropelido', potencia: '1000W', cor: 'PRETA' }

const preview: Extract<PreviaNfe, { ok: true }> = {
  ok: true, vendaId: 'venda-teste', vendaNumero: 1, ambiente: 'Homologacao',
  jaFaturada: null, pendencias: [],
  ficha: { xProd: 'Ciclomotor de teste', ncm: '87116000', cest: '', unidade: 'UN', origem: '0' },
  sugestao: { xProd: 'Ciclomotor de teste', ncm: '87116000', cest: '', unidade: 'UN', origem: '0' },
  exigeRenave: true,
  exigeDifal: false,
  ufEmitente: 'MG',
  renave: {
    ...RENAVE_COMPLETO_FATURAMENTO_DIRETO,
  },
  renaveOrigem: {},
  transporteAnterior: null,
  observacaoAnterior: null,
  tributacaoAnterior: null,
  valoresAnteriores: null,
  certificadoBateria: true,
  resumo: {
    cliente: { nome: 'Comprador de teste', documento: '35281765043', endereco: 'Rua de teste, 10', email: null },
    produto: { descricao: 'Ciclomotor de teste', ncm: '87116000', cest: '', cfop: '5102', cst: '102', origemEntrada: '0', origemSaida: '0' },
    valor: 1000, pagamentos: [{ tipo: 'Dinheiro', valor: 1000 }], pagamentosDaVenda: [{ tipo: 'dinheiro', valor: 1000 }],
    tributos: { pis: '49', cofins: '49', aproximado: null }, observacao: '', interestadual: false,
  },
  notas: [],
  correcao: {
    comprador: {
      clienteNome: 'Comprador de teste', clienteCpf: '35281765043', clienteCep: '37000000',
      clienteLogradouro: 'Rua de teste', clienteNumero: '10', clienteComplemento: null,
      clienteBairro: 'Centro', clienteCidade: '3170701', clienteEstado: 'MG',
      clienteIndicadorIe: '9', clienteInscricaoEstadual: null,
    },
    moto: { ncm: '87116000', cest: '' },
  },
  podeConfigurarFiscal: false, podeGravarNumeracao: false, tributacao: null, avisoEmissor: null,
  nfAnoRevisao: false, observacaoDados: dadosDaObservacao, anosAnteriores: null,
}


const unexpectedAction = async () => { throw new Error('Este cenário não deve chamar uma action de gravação ou consulta fiscal.') }
const acoesInesperadas = () => ({
  previsualizarNfePropriaAction: async () => preview as PreviaNfe,
  transmitirNfePropriaAction: unexpectedAction as (...args: unknown[]) => Promise<unknown>,
  corrigirEReenviarNfAction: unexpectedAction as (...args: unknown[]) => Promise<unknown>,
  consultarNfePropriaAction: unexpectedAction as (...args: unknown[]) => Promise<unknown>,
})
let acoes = acoesInesperadas()
// Um só mock de módulo para o arquivo todo; cada teste troca só as ações que espera.
const modulos: { restore(): void }[] = []
before(() => {
  modulos.push(mock.module('../../vendas/nfe-propria-actions', { namedExports: {
    previsualizarNfePropriaAction: (...args: unknown[]) => (acoes.previsualizarNfePropriaAction as (...a: unknown[]) => Promise<PreviaNfe>)(...args),
    transmitirNfePropriaAction: (...args: unknown[]) => acoes.transmitirNfePropriaAction(...args),
    corrigirEReenviarNfAction: (...args: unknown[]) => acoes.corrigirEReenviarNfAction(...args),
    consultarNfePropriaAction: (...args: unknown[]) => acoes.consultarNfePropriaAction(...args),
    salvarFichaMotoAction: unexpectedAction,
    salvarCestMotoAction: unexpectedAction, cancelarNfePropriaAction: unexpectedAction,
    cancelarNfeExtemporaneaAction: unexpectedAction, descartarTentativaAction: unexpectedAction,
  } }))
  // O Link do Next lê `self` ao montar, que o JSDOM não tem: aqui ele só precisa ser um `<a>`.
  modulos.push(mock.module('next/link', { defaultExport: ({ href, className, children }: { href: string; className?: string; children: React.ReactNode }) => createElement('a', { href, className }, children) }))
  modulos.push(mock.module('../../vendas/cartas-correcao-actions', { namedExports: {
    cartasDaNotaAction: unexpectedAction, descartarCartaAction: unexpectedAction,
    emitirCartaCorrecaoAction: unexpectedAction, reconsultarCartasAction: unexpectedAction,
  } }))
})
after(() => modulos.forEach(m => m.restore()))

async function abrirPainel(podeAdministrar = true, outrasFormas?: React.ReactNode, onOcupado?: (ocupado: boolean) => void) {
  const { createRoot } = await import('react-dom/client')
  const { NfePropriaPainel } = await import('./nfe-propria-painel')
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => root!.render(createElement(NfePropriaPainel, { motoId: 'moto-teste', onVoltar: () => {}, podeAdministrar, papel: podeAdministrar ? 'aux_adm' : 'vendedor', outrasFormas, onOcupado })))
  const click = async (name: RegExp) => {
    const button = [...container.querySelectorAll('button')].find(element => name.test(element.textContent ?? ''))
    assert.ok(button, `Botão ${name} deve estar disponível`)
    await act(async () => button.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })))
  }
  const escolherFrete = async (valor: string) => {
    const select = container.querySelector<HTMLSelectElement>('select#modalidade-frete')
    assert.ok(select, 'A escolha de frete deve estar na tela')
    await act(async () => {
      select.value = valor
      select.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
    })
  }
  return { container, click, escolherFrete }
}

const modalidade4: DadosTransporte['modalidade'] = 'TransporteProprioPorContaDoDestinatario'
const entregaDoComprador = {
  tipoPessoaDestinatario: 'F', cpfCnpjDestinatario: '35281765043', logradouro: 'Rua de teste', numero: '10',
  bairro: 'Centro', cidade: '3170701', uf: 'MG',
} as const

const recusa478: NotaResumo = {
  id: 'nota-recusada', ambiente: 'Homologacao', status: 'Negada', motivoStatus: '478 - UF de entrega ausente',
  numero: '650', serie: '1', linkDanfe: null, linkXml: null, criadoEm: '2026-11-04T12:00:00.000Z',
  dataAutorizacao: null, cancelamento: null, chave: null, devolucaoViva: false, temDadosDaVenda: true,
}

test('Avançar abre a escolha do frete e exige seleção somente nessa etapa', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => preview }
  const { container, click, escolherFrete } = await abrirPainel()
  await click(/^Avançar/)
  await click(/^Avançar/)
  await click(/^Avançar/)

  const select = container.querySelector<HTMLSelectElement>('select#modalidade-frete')
  assert.ok(select, 'O operador deve chegar à escolha de frete sem precisar escolhê-lo antes')
  assert.equal(select.value, '')
  await click(/^Conferir nota$/)
  assert.match(container.textContent ?? '', /Selecione a modalidade do frete\./)
  assert.ok(container.querySelector('select#modalidade-frete'))

  await escolherFrete(modalidade4)
  await click(/^Conferir nota$/)
  assert.equal(container.querySelector('select#modalidade-frete'), null)
  assert.match(container.textContent ?? '', /Ambiente de teste \(homologação\)/)
})

test('o envio inicial leva a modalidade escolhida e a entrega que veio do comprador', async () => {
  const chamadas: unknown[][] = []
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => preview,
    transmitirNfePropriaAction: async (...args: unknown[]) => { chamadas.push(args); return { ok: true } } }
  const { container, click, escolherFrete } = await abrirPainel()
  await click(/^Avançar/); await click(/^Avançar/); await click(/^Avançar/)
  await escolherFrete(modalidade4)
  await click(/^Conferir nota$/)
  const conferi = container.querySelector<HTMLInputElement>('input[type=checkbox]')!
  await act(async () => conferi.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })))
  await click(/Transmitir teste/)

  // O ano vai sempre (vazio sem a opção do grupo); o servidor só o usa com ela ligada (#439).
  assert.deepEqual(chamadas, [['moto-teste', RENAVE_COMPLETO_FATURAMENTO_DIRETO, { modalidade: modalidade4, enderecoEntrega: entregaDoComprador }, null, null, { anoFabricacao: '', anoModelo: '' }]])
})

test('recusa aberta, vendedor: o formulário de transporte não aparece, porque o reenvio dele não manda transporte (#535)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => ({ ...preview, notas: [recusa478] }) }
  const { container } = await abrirPainel(false)
  assert.ok(!container.querySelector('select#modalidade-frete'), 'o formulário de transporte não devia estar na tela do vendedor')
})

test('reabrir a recusa mostra o transporte do envio anterior e o reenvio leva o que o operador deixar', async () => {
  const chamadas: unknown[][] = []
  const anterior: DadosTransporte = { modalidade: modalidade4, enderecoEntrega: { ...entregaDoComprador, logradouro: 'Rua da entrega', uf: 'PR', cidade: '4106902' } }
  acoes = { ...acoes,
    previsualizarNfePropriaAction: async () => ({ ...preview, notas: [recusa478], transporteAnterior: anterior }),
    corrigirEReenviarNfAction: async (...args: unknown[]) => { chamadas.push(args); return { ok: true } } }
  const { container, click, escolherFrete } = await abrirPainel()

  const select = container.querySelector<HTMLSelectElement>('select#modalidade-frete')
  assert.equal(select?.value, modalidade4)
  assert.equal(container.querySelector<HTMLInputElement>('#entrega-logradouro')?.value, 'Rua da entrega')
  await escolherFrete('SemTransporte')
  await click(/^Salvar e reenviar/)

  assert.equal(chamadas.length, 1)
  const [motoId, , renave, transporte] = chamadas[0]
  assert.equal(motoId, 'moto-teste')
  assert.deepEqual(renave, RENAVE_COMPLETO_FATURAMENTO_DIRETO)
  assert.deepEqual(transporte, { ...anterior, modalidade: 'SemTransporte' })
})

test('operação que não é faturamento direto vai da etapa da operação direto para a conferência, sem etapa de frete', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => ({ ...preview, renave: { ...RENAVE_COMPLETO_FATURAMENTO_DIRETO, tipoOperacao: 'VendaConcessionaria' } }) }
  const { container, click } = await abrirPainel()
  await click(/^Avançar/); await click(/^Avançar/); await click(/^Avançar/)
  assert.equal(container.querySelector('select#modalidade-frete'), null)
  assert.match(container.textContent ?? '', /Ambiente de teste \(homologação\)/)
  await act(async () => container.querySelector<HTMLInputElement>('input[type=checkbox]')!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })))
  const transmitir = [...container.querySelectorAll('button')].find(b => /Transmitir teste/.test(b.textContent ?? ''))
  assert.equal(transmitir?.disabled, false)
})

const recusa841: NotaResumo = {
  ...recusa478, id: 'nota-841', numero: '9',
  motivoStatus: 'Código: 841\r\nDescrição: Codigo do tipo de veiculo inexistente. [nItem:1]',
}
const trocar = async (el: HTMLSelectElement | HTMLInputElement, valor: string) => act(async () => {
  el.value = valor
  el.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
})
const botao = (container: Element, nome: RegExp) => [...container.querySelectorAll('button')].find(b => nome.test(b.textContent ?? ''))

test('recusa 841 abre o grupo Veículo e o reenvio leva o RENAVE corrigido (#673)', async () => {
  const chamadas: unknown[][] = []
  acoes = { ...acoes,
    previsualizarNfePropriaAction: async () => ({ ...preview, notas: [recusa841], transporteAnterior: { modalidade: modalidade4, enderecoEntrega: entregaDoComprador } }),
    corrigirEReenviarNfAction: async (...args: unknown[]) => { chamadas.push(args); return { ok: true } } }
  const { container, click } = await abrirPainel()

  assert.match(container.textContent ?? '', /Corrigir aqui/)
  const combustivel = container.querySelector<HTMLSelectElement>('select#renave-tipoCombustivel')
  assert.ok(combustivel, 'o campo do RENAVE deve estar na recusa do 841')
  await trocar(combustivel, '06')
  await click(/^Salvar e reenviar nº 9/)

  assert.equal(chamadas.length, 1)
  assert.deepEqual(chamadas[0][2], { ...RENAVE_COMPLETO_FATURAMENTO_DIRETO, tipoCombustivel: '06' })
})

test('recusa 841 com campo do RENAVE vazio não deixa reenviar (#673)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => ({ ...preview, notas: [recusa841], renave: { ...RENAVE_COMPLETO_FATURAMENTO_DIRETO, numeroMotor: '' } }) }
  const { container } = await abrirPainel()
  assert.equal(botao(container, /^Salvar e reenviar/)?.disabled, true)
})

test('recusa de cliente (237) deixa o Veículo fechado, só com resumo (#673)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => ({ ...preview, notas: [{ ...recusa478, motivoStatus: '237 - Rejeição: CPF do destinatário inválido' }] }) }
  const { container } = await abrirPainel()
  assert.ok(botao(container, /^Veículo/), 'o grupo Veículo existe, fechado')
  assert.equal(container.querySelector('select#renave-tipoCombustivel'), null)
  assert.ok(container.querySelector('#corr-doc'), 'o cliente continua aberto')
})

test('moto sem RENAVE recusada com 841 não ganha o grupo Veículo (#673)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => ({ ...preview, exigeRenave: false, renave: null, notas: [recusa841] }) }
  const { container } = await abrirPainel()
  assert.equal(botao(container, /^Veículo/), undefined)
  assert.ok(container.querySelector('#corr-doc'), 'cai nos grupos editáveis')
})

test('recusa de cliente com o RENAVE incompleto diz o que falta e onde abrir, não só apaga o botão (#673)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => ({ ...preview, renave: { ...RENAVE_COMPLETO_FATURAMENTO_DIRETO, numeroMotor: '' },
    notas: [{ ...recusa478, motivoStatus: '237 - Rejeição: CPF do destinatário inválido' }] }) }
  const { container } = await abrirPainel()
  assert.match(container.textContent ?? '', /Falta 1 campo nos dados do veículo\. Abra o grupo Veículo e preencha\./)
})

test('nova recusa depois do reenvio mantém o RENAVE que o operador digitou (#673)', async () => {
  const nova: NotaResumo = { ...recusa841, id: 'nota-841-b', motivoStatus: '842 - Rejeição: Código da espécie de Veículo inexistente' }
  acoes = { ...acoes,
    previsualizarNfePropriaAction: async () => ({ ...preview, notas: [recusa841], transporteAnterior: { modalidade: modalidade4, enderecoEntrega: entregaDoComprador } }),
    corrigirEReenviarNfAction: async () => ({ ok: false, error: 'recusada de novo', nota: nova }) }
  const { container, click } = await abrirPainel()
  await trocar(container.querySelector<HTMLSelectElement>('select#renave-tipoCombustivel')!, '06')
  await click(/^Salvar e reenviar nº 9/)
  assert.match(container.textContent ?? '', /espécie/)
  assert.equal(container.querySelector<HTMLSelectElement>('select#renave-tipoCombustivel')?.value, '06')
})

// #849: observação da nota editável na conferência. Autopropelido: abre direto na conferência.
const PADRAO_OBS = 'GARANTIA PADRAO\nChassi: ABC'
const previaSemRenave: Extract<PreviaNfe, { ok: true }> = {
  ...preview, exigeRenave: false, renave: null,
  resumo: { ...preview.resumo!, observacao: PADRAO_OBS },
}
const textoDaTela = (container: Element) => container.textContent ?? ''
const caixaObservacao = (container: Element) => container.querySelector<HTMLTextAreaElement>('textarea#observacao-edicao')
const lapis = (container: Element) => container.querySelector<HTMLButtonElement>('button[aria-label="Editar observação da nota"]')
async function marcarConferido(container: Element) {
  await act(async () => container.querySelector<HTMLInputElement>('input[type=checkbox]')!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })))
}

test('lápis abre a observação padrão para editar; Cancelar descarta e a nota segue com o padrão (#849)', async () => {
  const chamadas: unknown[][] = []
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => previaSemRenave,
    transmitirNfePropriaAction: async (...args: unknown[]) => { chamadas.push(args); return { ok: true } } }
  const { container, click } = await abrirPainel()
  assert.ok(lapis(container), 'o lápis deve estar no título do bloco Tributos')
  await clicar(lapis(container)!)
  assert.equal(caixaObservacao(container)?.value, PADRAO_OBS)
  await digitarTexto(caixaObservacao(container)!, 'TEXTO QUE NAO VAI')
  await click(/^Cancelar$/)
  assert.equal(caixaObservacao(container), null)
  assert.doesNotMatch(textoDaTela(container), /Texto editado para esta nota/)
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.equal(chamadas[0][3], null)
})

test('Salvar mostra o texto editado na prévia e a transmissão o envia (#849)', async () => {
  const chamadas: unknown[][] = []
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => previaSemRenave,
    transmitirNfePropriaAction: async (...args: unknown[]) => { chamadas.push(args); return { ok: true } } }
  const { container, click } = await abrirPainel()
  await clicar(lapis(container)!)
  await digitarTexto(caixaObservacao(container)!, '  GARANTIA DA LOJA  ')
  await click(/^Salvar$/)
  assert.equal(caixaObservacao(container), null)
  assert.match(textoDaTela(container), /Texto editado para esta nota/)
  assert.match(textoDaTela(container), /GARANTIA DA LOJA/)
  assert.doesNotMatch(textoDaTela(container), /GARANTIA PADRAO/)
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.equal(chamadas[0][3], 'GARANTIA DA LOJA')
})

test('Voltar ao texto padrão desfaz a edição e a nota sai com o padrão (#849)', async () => {
  const chamadas: unknown[][] = []
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => ({ ...previaSemRenave, observacaoAnterior: 'EDITADO ANTES' }),
    transmitirNfePropriaAction: async (...args: unknown[]) => { chamadas.push(args); return { ok: true } } }
  const { container, click } = await abrirPainel()
  assert.match(textoDaTela(container), /EDITADO ANTES/)
  await clicar(lapis(container)!)
  assert.equal(caixaObservacao(container)?.value, 'EDITADO ANTES')
  await click(/^Voltar ao texto padrão$/)
  assert.doesNotMatch(textoDaTela(container), /Texto editado para esta nota|EDITADO ANTES/)
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.equal(chamadas[0][3], null)
})

test('texto acima de 4.500 caracteres avisa e não deixa salvar (#849)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => previaSemRenave }
  const { container } = await abrirPainel()
  await clicar(lapis(container)!)
  await digitarTexto(caixaObservacao(container)!, 'x'.repeat(4501))
  assert.match(textoDaTela(container), /4\.501 de 4\.500 caracteres/)
  assert.equal(botao(container, /^Salvar$/)?.disabled, true)
})

test('reabrir a recusa traz a observação editada do envio anterior e o reenvio a leva (#849)', async () => {
  const chamadas: unknown[][] = []
  acoes = { ...acoes,
    previsualizarNfePropriaAction: async () => ({ ...previaSemRenave, notas: [recusa478], observacaoAnterior: 'EDITADO ANTES' }),
    corrigirEReenviarNfAction: async (...args: unknown[]) => { chamadas.push(args); return { ok: true } } }
  const { click } = await abrirPainel()
  await click(/^Salvar e reenviar/)
  assert.equal(chamadas.length, 1)
  assert.equal(chamadas[0][4], 'EDITADO ANTES')
})

// #247: venda para outro estado a não contribuinte pede a alíquota interna do destino e o FCP.
const compradorEm = (uf: string) => ({ ...previaSemRenave.correcao, comprador: { ...previaSemRenave.correcao.comprador, clienteEstado: uf } })
const recusa237: NotaResumo = { ...recusa478, motivoStatus: '237 - Rejeição: CPF do destinatário inválido' }
const campoDifal = (container: Element, id: 'aliquotaInterna' | 'fcp') => container.querySelector<HTMLInputElement>(`input#difal-${id}`)

test('venda que exige DIFAL: o botão de transmitir espera a alíquota interna e a action recebe o que foi digitado (#247)', async () => {
  const chamadas: unknown[][] = []
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => ({ ...previaSemRenave, exigeDifal: true }),
    transmitirNfePropriaAction: async (...args: unknown[]) => { chamadas.push(args); return { ok: true } } }
  const { container, click } = await abrirPainel()
  await marcarConferido(container)
  assert.equal(botao(container, /Transmitir teste/)?.disabled, true)
  assert.match(textoDaTela(container), /Informe a alíquota interna do estado do comprador antes de transmitir/)
  await digitar(campoDifal(container, 'aliquotaInterna')!, '12')
  await digitar(campoDifal(container, 'fcp')!, '2')
  assert.equal(botao(container, /Transmitir teste/)?.disabled, false)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0][4], { aliquotaInterna: '12', fcp: '2' })
})

test('venda que não exige DIFAL: nenhum campo na tela e a action não recebe DIFAL (#247)', async () => {
  const chamadas: unknown[][] = []
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => previaSemRenave,
    transmitirNfePropriaAction: async (...args: unknown[]) => { chamadas.push(args); return { ok: true } } }
  const { container, click } = await abrirPainel()
  assert.ok(!campoDifal(container, 'aliquotaInterna'), 'o campo aliquotaInterna do DIFAL não devia estar na tela')
  assert.ok(!campoDifal(container, 'fcp'), 'o campo fcp do DIFAL não devia estar na tela')
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.equal(chamadas[0][4], null)
})

test('recusa 697 de venda que exige DIFAL: os campos aparecem, o salvar e reenviar espera a alíquota e leva o digitado (#247)', async () => {
  const chamadas: unknown[][] = []
  const recusa697: NotaResumo = { ...recusa478, motivoStatus: '697 - Rejeição: alíquota interestadual inválida' }
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => ({ ...previaSemRenave, exigeDifal: true, notas: [recusa697], correcao: compradorEm('SP') }),
    corrigirEReenviarNfAction: async (...args: unknown[]) => { chamadas.push(args); return { ok: true } } }
  const { container, click } = await abrirPainel()
  assert.equal(botao(container, /^Salvar e reenviar/)?.disabled, true)
  await digitar(campoDifal(container, 'aliquotaInterna')!, '12,5')
  assert.equal(botao(container, /^Salvar e reenviar/)?.disabled, false)
  await click(/^Salvar e reenviar/)
  assert.equal(chamadas.length, 1)
  assert.deepEqual(chamadas[0][5], { aliquotaInterna: '12,5', fcp: '' })
})

test('ambiente de teste: quem opera a NF mas não configura (aux_adm) vê "peça à administração", sem o caminho da tela de Admin (#535)', async () => {
  const { container, click, escolherFrete } = await abrirPainel()
  await click(/^Avançar/)
  await click(/^Avançar/)
  await click(/^Avançar/)
  await escolherFrete(modalidade4)
  await click(/^Conferir nota$/)
  assert.match(container.textContent ?? '', /Ambiente de teste \(homologação\)/)
  assert.match(container.textContent ?? '', /peça à administração para trocar o ambiente/)
  assert.doesNotMatch(container.textContent ?? '', /Admin → Notas fiscais/)
})

test('recusa 697 de venda com ano da nota (nf_ano_revisao), vendedor: o reenvio fica desabilitado e a tela manda pedir à administração (#535)', async () => {
  const recusa697: NotaResumo = { ...recusa478, motivoStatus: '697 - Rejeição: alíquota interestadual inválida' }
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => ({ ...previaSemRenave, nfAnoRevisao: true, notas: [recusa697] }) }
  const { container } = await abrirPainel(false)
  assert.equal(botao(container, /^Salvar e reenviar/)?.disabled, true)
  assert.match(container.textContent ?? '', /peça à administração/)
})

// Reenvio pela tela da recusa: quem não administra não preenche RENAVE, ano nem DIFAL, então o botão espera a administração (#535).
for (const [quem, motivo] of [['empresa', '209 - Rejeição: dado da empresa'], ['duplicidade', '539 - Duplicidade de NF-e']] as const) {
  for (const [venda, extra] of [['exige DIFAL', { exigeDifal: true, correcao: compradorEm('SP') }], ['tem ano da nota', { nfAnoRevisao: true }]] as const) {
    test(`reenvio de ${quem}, vendedor, venda que ${venda}: o botão de reenviar fica desabilitado e a tela manda pedir à administração (#535)`, async () => {
      const nota: NotaResumo = { ...recusa478, motivoStatus: motivo }
      acoes = { ...acoes, previsualizarNfePropriaAction: async () => ({ ...previaSemRenave, ...extra, notas: [nota] }) }
      const { container } = await abrirPainel(false)
      assert.equal(botao(container, /^Reenviar/)?.disabled, true)
      assert.match(container.textContent ?? '', /Para o veículo, o ano da nota ou o DIFAL, peça à administração\./)
    })
  }
}

test('recusa 697 de venda que exige DIFAL, vendedor: o reenvio fica desabilitado e a tela manda pedir à administração (#247, #535)', async () => {
  const recusa697: NotaResumo = { ...recusa478, motivoStatus: '697 - Rejeição: alíquota interestadual inválida' }
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => ({ ...previaSemRenave, exigeDifal: true, notas: [recusa697], correcao: compradorEm('SP') }) }
  const { container } = await abrirPainel(false)
  assert.equal(botao(container, /^Salvar e reenviar/)?.disabled, true)
  assert.match(container.textContent ?? '', /peça à administração/)
})

test('reenvio de denegada do cliente, vendedor, venda que exige DIFAL: o rodapé mostra a frase para pedir à administração e o botão fica desabilitado (#535)', async () => {
  const denegada: NotaResumo = { ...recusa478, status: 'Denegada', motivoStatus: '302 - Uso denegado: IE do destinatário' }
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => ({ ...previaSemRenave, exigeDifal: true, correcao: compradorEm('SP'), notas: [denegada] }) }
  const { container } = await abrirPainel(false)
  assert.equal(botao(container, /Salvar e emitir a nova nota/)?.disabled, true)
  assert.match(container.textContent ?? '', /Para o veículo, o ano da nota ou o DIFAL, peça à administração\./)
})

test('correção que leva o comprador para outro estado: os campos do DIFAL aparecem antes do reenvio (#247)', async () => {
  const chamadas: unknown[][] = []
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => ({ ...previaSemRenave, exigeDifal: false, notas: [recusa237] }),
    corrigirEReenviarNfAction: async (...args: unknown[]) => { chamadas.push(args); return { ok: true } } }
  const { container, click } = await abrirPainel()
  assert.ok(!campoDifal(container, 'aliquotaInterna'), 'o campo aliquotaInterna do DIFAL não devia estar na tela')
  await digitar(container.querySelector<HTMLInputElement>('#corr-uf')!, 'SP')
  assert.ok(campoDifal(container, 'aliquotaInterna'), 'a UF corrigida tornou a venda interestadual')
  assert.equal(botao(container, /^Salvar e reenviar/)?.disabled, true)
  await digitar(campoDifal(container, 'aliquotaInterna')!, '12')
  await click(/^Salvar e reenviar/)
  assert.deepEqual(chamadas[0][5], { aliquotaInterna: '12', fcp: '' })
})

test('correção que traz o comprador para dentro do estado: o DIFAL some e o reenvio não o leva (#247)', async () => {
  const chamadas: unknown[][] = []
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => ({ ...previaSemRenave, exigeDifal: true, correcao: compradorEm('SP'), notas: [recusa237] }),
    corrigirEReenviarNfAction: async (...args: unknown[]) => { chamadas.push(args); return { ok: true } } }
  const { container, click } = await abrirPainel()
  assert.ok(campoDifal(container, 'aliquotaInterna'))
  assert.equal(botao(container, /^Salvar e reenviar/)?.disabled, true)
  await digitar(container.querySelector<HTMLInputElement>('#corr-uf')!, 'MG')
  assert.ok(!campoDifal(container, 'aliquotaInterna'), 'o campo aliquotaInterna do DIFAL não devia estar na tela')
  assert.equal(botao(container, /^Salvar e reenviar/)?.disabled, false)
  await click(/^Salvar e reenviar/)
  assert.equal(chamadas[0][5], null)
})

// ─── Certificado da bateria abre sozinho só quando a venda tem direito a ele (#235) ──────────────
const autorizadaEmProducao: NotaResumo = { ...recusa478, id: 'nota-autorizada', ambiente: 'Producao', status: 'Autorizada', motivoStatus: null, dataAutorizacao: '2026-11-24T12:00:00.000Z' }

async function transmitirEmProducao(certificadoBateria: boolean) {
  const abertas: string[] = []
  const abrir = dom.window.open
  dom.window.open = ((url?: string | URL) => { abertas.push(String(url)); return null }) as typeof dom.window.open
  try {
    acoes = { ...acoes, previsualizarNfePropriaAction: async () => ({ ...preview, certificadoBateria }),
      transmitirNfePropriaAction: async () => ({ ok: true, nota: autorizadaEmProducao }) }
    const { container, click, escolherFrete } = await abrirPainel()
    await click(/^Avançar/); await click(/^Avançar/); await click(/^Avançar/)
    await escolherFrete(modalidade4)
    await click(/^Conferir nota$/)
    const conferi = container.querySelector<HTMLInputElement>('input[type=checkbox]')!
    await act(async () => conferi.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })))
    await click(/Transmitir/)
  } finally {
    dom.window.open = abrir
  }
  return abertas
}

test('NF autorizada em produção de venda com certificado: abre o checklist e o certificado da bateria', async () => {
  assert.deepEqual(await transmitirEmProducao(true), ['/vendas/venda-teste/checklist-entrega', '/vendas/venda-teste/certificado-bateria'])
})

test('NF autorizada em produção de venda sem certificado: abre só o checklist', async () => {
  assert.deepEqual(await transmitirEmProducao(false), ['/vendas/venda-teste/checklist-entrega'])
})

// #439: moto que não é ciclomotor com a opção do grupo ligada: o ano é digitado no passo próprio.
const naoCiclomotor: Extract<PreviaNfe, { ok: true }> = { ...preview, exigeRenave: false, renave: null, nfAnoRevisao: true }
const campoAno = (container: Element, id: 'ano-fabricacao' | 'ano-modelo') => container.querySelector<HTMLInputElement>(`#${id}`)
const digitarAnos = async (container: Element, fabricacao: string, modelo: string) => {
  await digitar(campoAno(container, 'ano-fabricacao')!, fabricacao)
  await digitar(campoAno(container, 'ano-modelo')!, modelo)
}

test('moto que não é ciclomotor com a opção: o passo do ano vem antes da conferência e não avança sem ano', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => naoCiclomotor }
  const { container, click } = await abrirPainel()
  assert.ok(campoAno(container, 'ano-fabricacao'), 'o primeiro passo pede o ano')
  await click(/^Avançar/)
  assert.match(container.textContent ?? '', /Informe o ano de fabricação/)
  assert.ok(campoAno(container, 'ano-fabricacao'), 'sem ano válido, continua no passo do ano')
  await digitarAnos(container, '2026', '2027')
  await click(/^Avançar/)
  assert.equal(campoAno(container, 'ano-fabricacao'), null)
  await act(async () => container.querySelector<HTMLInputElement>('input[type=checkbox]')!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })))
  assert.equal(botao(container, /Transmitir teste/)?.disabled, false)
})

test('a prévia mostra a linha do ano com o que foi digitado', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => naoCiclomotor }
  const { container, click } = await abrirPainel()
  await digitarAnos(container, '2026', '2027')
  await click(/^Avançar/)
  await click(/Tributos/)
  assert.match(container.textContent ?? '', /Ano fabricação\/modelo: 2026\/2027/)
})

test('o envio leva o ano digitado, e não o texto pronto do navegador', async () => {
  const chamadas: unknown[][] = []
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => naoCiclomotor,
    transmitirNfePropriaAction: async (...args: unknown[]) => { chamadas.push(args); return { ok: true } } }
  const { container, click } = await abrirPainel()
  await digitarAnos(container, '2026', '2027')
  await click(/^Avançar/)
  await act(async () => container.querySelector<HTMLInputElement>('input[type=checkbox]')!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })))
  await click(/Transmitir teste/)
  // Argumentos da action: (motoId, renave, transporte, observacao, difal, anos).
  const [, , , observacao, , anos] = chamadas[0]
  assert.equal(observacao, null, 'sem texto editado, o servidor monta a observação com o ano digitado')
  assert.deepEqual(anos, { anoFabricacao: '2026', anoModelo: '2027' })
})

test('ano fora da faixa não avança e mostra o motivo', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => naoCiclomotor }
  const { container, click } = await abrirPainel()
  await digitarAnos(container, '1999', '1999')
  await click(/^Avançar/)
  assert.match(container.textContent ?? '', /Ano de fabricação: entre 2000 e/)
  assert.ok(campoAno(container, 'ano-fabricacao'))
})

test('ciclomotor com a opção segue com as etapas do RENAVE, sem passo de ano', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => ({ ...preview, nfAnoRevisao: true }) }
  const { container } = await abrirPainel()
  assert.equal(campoAno(container, 'ano-fabricacao'), null)
  assert.match(container.textContent ?? '', /Desta moto/)
})

test('recusa de moto que não é ciclomotor: o reenvio leva o ano digitado na própria tela', async () => {
  const chamadas: unknown[][] = []
  acoes = { ...acoes,
    previsualizarNfePropriaAction: async () => ({ ...naoCiclomotor, notas: [recusa478] }),
    corrigirEReenviarNfAction: async (...args: unknown[]) => { chamadas.push(args); return { ok: true } } }
  const { container, click } = await abrirPainel()
  await digitarAnos(container, '2026', '2027')
  await click(/^Salvar e reenviar/)
  // Argumentos do reenvio: (motoId, correcao, renave, transporte, observacao, difal, anos).
  const [, , , , observacao, , anos] = chamadas[0]
  assert.equal(observacao, null)
  assert.deepEqual(anos, { anoFabricacao: '2026', anoModelo: '2027' })
})

test('texto editado que não traz o ano digitado mostra aviso e não bloqueia o envio (#439)', async () => {
  const chamadas: unknown[][] = []
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => naoCiclomotor,
    transmitirNfePropriaAction: async (...args: unknown[]) => { chamadas.push(args); return { ok: true } } }
  const { container, click } = await abrirPainel()
  await digitarAnos(container, '2026', '2027')
  await click(/^Avançar/)
  await click(/Tributos/)
  await clicar(lapis(container)!)
  await digitarTexto(caixaObservacao(container)!, 'GARANTIA DA LOJA')
  await click(/^Salvar$/)
  assert.match(textoDaTela(container), /O texto foi editado e não traz o ano informado/)
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.equal(chamadas[0][3], 'GARANTIA DA LOJA')
})

// ─── #991: a nota recusada de novo parte do cadastro que o reenvio gravou ──────────────────────────────────────────────
type PreviaOk = Extract<PreviaNfe, { ok: true }>

// Simula o servidor: o reenvio grava a correção na venda antes de transmitir, e a prévia seguinte lê o que ficou gravado.
// `seguintes` são as notas que o 1º, o 2º... reenvio devolvem; `null` é o reenvio que grava a correção e volta só com o erro, sem nota.
// `ajusta` muda o que a prévia da n-ésima leitura traz além do cadastro.
function servidorQueGravaNoReenvio(base: PreviaOk, inicial: NotaResumo, seguintes: (NotaResumo | null)[], ajusta: (leitura: number) => Partial<PreviaOk> = () => ({})) {
  let cadastro = base.correcao
  let nota = inicial
  let leituras = 0
  const envios: unknown[][] = []
  acoes = { ...acoes,
    previsualizarNfePropriaAction: async () => ({ ...base, correcao: cadastro, notas: [nota], ...ajusta(++leituras) }),
    corrigirEReenviarNfAction: async (...args: unknown[]) => {
      envios.push(args)
      const c = args[1] as CorrecaoNf
      cadastro = { comprador: { ...cadastro.comprador, ...c.comprador, ...c.ieComprador }, moto: c.moto ?? cadastro.moto }
      const devolvida = seguintes[envios.length - 1]
      if (!devolvida) return { ok: false, error: 'não consegui transmitir agora' }
      nota = devolvida
      return { ok: !ehRecusada(nota.status), error: 'recusada de novo', nota }
    } }
  return { envios }
}
const campo = (container: Element, id: string) => container.querySelector<HTMLInputElement>(`#${id}`)
const correcaoDoEnvio = (envio: unknown[]) => envio[1] as CorrecaoNf
const recusa806: NotaResumo = { ...recusa478, motivoStatus: '806 - Rejeição: CEST ausente para NCM com ICMS-ST' }
const recusa999: NotaResumo = { ...recusa478, motivoStatus: '999 - Rejeição: outro motivo' }

test('CPF corrigido na 237 e a mesma nota volta com a 806: o formulário traz o CPF gravado e o próximo reenvio o leva (#991)', async () => {
  const { envios } = servidorQueGravaNoReenvio(previaSemRenave, recusa237, [recusa806])
  const { container, click } = await abrirPainel()
  await digitar(campo(container, 'corr-doc')!, '52998224725')
  await click(/^Salvar e reenviar/)
  assert.match(textoDaTela(container), /Falta o CEST da moto/)
  await click(/^Cliente/)
  assert.equal(campo(container, 'corr-doc')?.value, '52998224725')
  await click(/^Salvar e reenviar/)
  assert.equal(envios.length, 2)
  assert.equal(correcaoDoEnvio(envios[1]).comprador?.clienteCpf, '52998224725')
})

test('endereço e CEST corrigidos e a nota volta com outro código: os campos trazem o gravado e o próximo reenvio leva comprador e moto corrigidos (#991)', async () => {
  const { envios } = servidorQueGravaNoReenvio(previaSemRenave, recusa478, [recusa999])
  const { container, click } = await abrirPainel()
  await digitar(campo(container, 'corr-cep')!, '37500000')
  await digitar(campo(container, 'corr-rua')!, 'Rua da correção')
  await digitar(campo(container, 'corr-cest')!, '2100500')
  await click(/^Salvar e reenviar/)
  assert.match(textoDaTela(container), /999 - Rejeição: outro motivo/)
  assert.equal(campo(container, 'corr-cep')?.value, '37500000')
  assert.equal(campo(container, 'corr-rua')?.value, 'Rua da correção')
  assert.equal(campo(container, 'corr-cest')?.value, '2100500')
  await click(/^Salvar e reenviar/)
  const c = correcaoDoEnvio(envios[1])
  assert.equal(c.comprador?.clienteCep, '37500000')
  assert.equal(c.comprador?.clienteLogradouro, 'Rua da correção')
  assert.deepEqual(c.moto, { ncm: '87116000', cest: '2100500' })
})

test('vendedor corrige a IE e a nota volta com outro código: a IE gravada continua na tela e vai no próximo reenvio (#991)', async () => {
  const juridica: PreviaOk = { ...previaSemRenave, correcao: { ...previaSemRenave.correcao,
    comprador: { ...previaSemRenave.correcao.comprador, clienteNome: 'Empresa de teste', clienteCpf: '11222333000181', clienteIndicadorIe: 'nao_contribuinte' } } }
  const recusa210: NotaResumo = { ...recusa478, motivoStatus: '210 - Rejeição: IE do destinatário inválida' }
  const recusa728: NotaResumo = { ...recusa478, motivoStatus: '728 - Rejeição: falta a IE do destinatário' }
  const { envios } = servidorQueGravaNoReenvio(juridica, recusa210, [recusa728])
  const { container, click } = await abrirPainel(false)
  await escolher(container.querySelector<HTMLSelectElement>('#corr-ind-ie')!, 'contribuinte')
  await digitar(campo(container, 'corr-ie')!, '123456789')
  await click(/^Salvar e reenviar/)
  assert.match(textoDaTela(container), /Falta a Inscrição Estadual do cliente/)
  assert.equal(container.querySelector<HTMLSelectElement>('#corr-ind-ie')?.value, 'contribuinte')
  assert.equal(campo(container, 'corr-ie')?.value, '123456789')
  await click(/^Salvar e reenviar/)
  const c = correcaoDoEnvio(envios[1]).comprador
  assert.equal(c?.clienteIndicadorIe, 'contribuinte')
  assert.equal(c?.clienteInscricaoEstadual, '123456789')
})

for (const [quem, podeAdministrar] of [['admin', true], ['vendedor', false]] as const) {
  test(`denegada 302, ${quem}: depois da IE escolhida, a nova nota denegada mostra a IE gravada e o próximo envio a leva (#991)`, async () => {
    const comIe: PreviaOk = { ...previaSemRenave, correcao: { ...previaSemRenave.correcao,
      comprador: { ...previaSemRenave.correcao.comprador, clienteNome: 'Empresa de teste', clienteCpf: '11222333000181', clienteIndicadorIe: 'contribuinte', clienteInscricaoEstadual: '111222333' } } }
    const denegada: NotaResumo = { ...recusa478, id: 'nota-denegada', status: 'Denegada', motivoStatus: '302 - Uso Denegado: irregularidade fiscal do destinatário' }
    const outraDenegada: NotaResumo = { ...denegada, id: 'nota-denegada-2', numero: '651' }
    const { envios } = servidorQueGravaNoReenvio(comIe, denegada, [outraDenegada])
    const { container, click } = await abrirPainel(podeAdministrar)
    await digitar(campo(container, 'corr-ie-numero')!, '444555666')
    await click(/^Salvar e emitir a nova nota/)
    assert.match(textoDaTela(container), /Nota nº 651/)
    assert.equal(container.querySelector<HTMLInputElement>('input[type=radio][value=contribuinte]')?.checked, true)
    assert.equal(campo(container, 'corr-ie-numero')?.value, '444555666')
    await click(/^Salvar e emitir a nova nota/)
    assert.equal(envios.length, 2)
    assert.deepEqual(correcaoDoEnvio(envios[1]).ieComprador, { clienteIndicadorIe: 'contribuinte', clienteInscricaoEstadual: '444555666' })
  })
}

test('mesma nota, mesmo código e mesmo texto: o formulário segue com o que foi digitado e o 2º reenvio leva o mesmo (#991)', async () => {
  // O cadastro gravado é o que foi digitado: o formulário que volta depois do envio mostra o mesmo.
  const { envios } = servidorQueGravaNoReenvio(previaSemRenave, recusa237, [recusa237])
  const { container, click } = await abrirPainel()
  await digitar(campo(container, 'corr-doc')!, '52998224725')
  await click(/^Salvar e reenviar/)
  assert.equal(campo(container, 'corr-doc')?.value, '52998224725')
  await click(/^Salvar e reenviar/)
  assert.equal(envios.length, 2)
  assert.deepEqual(envios[1][1], envios[0][1])
})

test('o que o operador digitou fora do cadastro (RENAVE, frete, observação e DIFAL) sobrevive à nova leitura da prévia (#991)', async () => {
  const base: PreviaOk = { ...preview, exigeDifal: true, correcao: compradorEm('SP'), observacaoAnterior: 'EDITADO ANTES',
    transporteAnterior: { modalidade: modalidade4, enderecoEntrega: entregaDoComprador } }
  const recusa842: NotaResumo = { ...recusa478, motivoStatus: '842 - Rejeição: Código da espécie de Veículo inexistente' }
  // A leitura seguinte traz outro RENAVE, outro frete e outra observação: o reenvio leva o que foi digitado, não o que a leitura trouxe.
  const { envios } = servidorQueGravaNoReenvio(base, recusa237, [recusa842],
    n => (n === 1 ? {} : { renave: { ...RENAVE_COMPLETO_FATURAMENTO_DIRETO, tipoCombustivel: '01' }, transporteAnterior: null, observacaoAnterior: 'OUTRA' }))
  const { container, click, escolherFrete } = await abrirPainel()
  await escolherFrete('SemTransporte')
  await digitar(campoDifal(container, 'aliquotaInterna')!, '12')
  await click(/^Salvar e reenviar/)
  await trocar(container.querySelector<HTMLSelectElement>('select#renave-tipoCombustivel')!, '06')
  await click(/^Salvar e reenviar/)
  assert.equal(envios.length, 2)
  // Argumentos do reenvio: (motoId, correcao, renave, transporte, observacao, difal, anos).
  const [, , renave, transporte, observacao, difal] = envios[1]
  assert.equal((renave as { tipoCombustivel: string }).tipoCombustivel, '06')
  assert.equal((transporte as DadosTransporte).modalidade, 'SemTransporte')
  assert.equal(observacao, 'EDITADO ANTES')
  assert.deepEqual(difal, { aliquotaInterna: '12', fcp: '' })
})

test('o ano digitado sobrevive à nova leitura da prévia (#991)', async () => {
  const { envios } = servidorQueGravaNoReenvio({ ...naoCiclomotor }, recusa478, [recusa999],
    n => (n === 1 ? {} : { anosAnteriores: { anoFabricacao: '1999', anoModelo: '2000' } }))
  const { container, click } = await abrirPainel()
  await digitarAnos(container, '2026', '2027')
  await click(/^Salvar e reenviar/)
  assert.equal(campoAno(container, 'ano-fabricacao')?.value, '2026')
  await click(/^Salvar e reenviar/)
  assert.deepEqual(envios[1][6], { anoFabricacao: '2026', anoModelo: '2027' })
})

const FRASE_DA_RELEITURA = /A nota voltou recusada, mas a tela não conseguiu reler o cadastro corrigido\. Feche e abra a nota antes de corrigir de novo\./
for (const [falha, leitura] of [
  ['volta com erro', async () => ({ ok: false, error: 'sem resposta' }) as PreviaNfe],
  ['lança exceção', async (): Promise<PreviaNfe> => { throw new Error('sem rede') }],
] as const) {
  test(`a releitura da prévia ${falha} depois do reenvio recusado: mostra a recusa com o aviso e trava o reenvio até reabrir a nota (#991)`, async () => {
    const { envios } = servidorQueGravaNoReenvio(previaSemRenave, recusa237, [recusa806])
    const leituraNormal = acoes.previsualizarNfePropriaAction
    let leituras = 0
    acoes = { ...acoes, previsualizarNfePropriaAction: () => (++leituras === 2 ? leitura() : leituraNormal()) }
    const { container, click } = await abrirPainel()
    await digitar(campo(container, 'corr-doc')!, '52998224725')
    await click(/^Salvar e reenviar/)
    assert.match(textoDaTela(container), /Falta o CEST da moto/)
    assert.match(textoDaTela(container), FRASE_DA_RELEITURA)
    assert.equal(botao(container, /^Salvar e reenviar/)?.disabled, true)
    await click(/^Salvar e reenviar/)
    assert.equal(envios.length, 1, 'com o cadastro sem reler, o botão não reenvia o de antes')

    await act(async () => root!.unmount())
    root = undefined
    document.body.replaceChildren()
    const reaberto = await abrirPainel()
    assert.doesNotMatch(textoDaTela(reaberto.container), FRASE_DA_RELEITURA)
    assert.equal(botao(reaberto.container, /^Salvar e reenviar/)?.disabled, false)
    await reaberto.click(/^Cliente/)
    assert.equal(campo(reaberto.container, 'corr-doc')?.value, '52998224725')
    await reaberto.click(/^Salvar e reenviar/)
    assert.equal(correcaoDoEnvio(envios[1]).comprador?.clienteCpf, '52998224725')
  })
}

test('a releitura da prévia falha depois da denegada 302 reenviada: o "Salvar e emitir a nova nota" também trava (#991)', async () => {
  const denegada: NotaResumo = { ...recusa478, id: 'nota-denegada', status: 'Denegada', motivoStatus: '302 - Uso Denegado: irregularidade fiscal do destinatário' }
  const juridica: PreviaOk = { ...previaSemRenave, correcao: { ...previaSemRenave.correcao,
    comprador: { ...previaSemRenave.correcao.comprador, clienteNome: 'Empresa de teste', clienteCpf: '11222333000181', clienteIndicadorIe: 'contribuinte', clienteInscricaoEstadual: '111222333' } } }
  const { envios } = servidorQueGravaNoReenvio(juridica, denegada, [{ ...denegada, id: 'nota-denegada-2', numero: '651' }])
  const leituraNormal = acoes.previsualizarNfePropriaAction
  let leituras = 0
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => (++leituras === 2 ? ({ ok: false, error: 'sem resposta' }) as PreviaNfe : leituraNormal()) }
  const { container, click } = await abrirPainel()
  await digitar(campo(container, 'corr-ie-numero')!, '444555666')
  await click(/^Salvar e emitir a nova nota/)
  assert.match(textoDaTela(container), /Nota nº 651/)
  assert.match(textoDaTela(container), FRASE_DA_RELEITURA)
  assert.equal(botao(container, /^Salvar e emitir a nova nota/)?.disabled, true)
  await click(/^Salvar e emitir a nova nota/)
  assert.equal(envios.length, 1)
})

// O reenvio grava a correção e a transmissão falha: a action volta só com o erro, sem nota, e a recusa que fica na tela é a de antes.
test('o reenvio grava a correção e volta só com o erro, sem nota: a recusa que fica na tela mostra o corrigido e o 2º envio o leva (#991)', async () => {
  const { envios } = servidorQueGravaNoReenvio(previaSemRenave, recusa237, [null])
  const { container, click } = await abrirPainel()
  await digitar(campo(container, 'corr-doc')!, '52998224725')
  await click(/^Salvar e reenviar/)
  assert.match(textoDaTela(container), /não consegui transmitir agora/)
  assert.equal(campo(container, 'corr-doc')?.value, '52998224725')
  await click(/^Salvar e reenviar/)
  assert.equal(envios.length, 2)
  assert.equal(correcaoDoEnvio(envios[1]).comprador?.clienteCpf, '52998224725')
})

test('o reenvio volta só com o erro e a releitura da prévia falha: o erro da ação aparece, com o aviso, e o reenvio trava até reabrir a nota (#991)', async () => {
  const { envios } = servidorQueGravaNoReenvio(previaSemRenave, recusa237, [null])
  const leituraNormal = acoes.previsualizarNfePropriaAction
  let leituras = 0
  // A leitura 2 é a que vem logo depois do reenvio que voltou sem nota.
  acoes = { ...acoes, previsualizarNfePropriaAction: () => (++leituras === 2 ? Promise.resolve({ ok: false, error: 'sem resposta' } as PreviaNfe) : leituraNormal()) }
  const { container, click } = await abrirPainel()
  await digitar(campo(container, 'corr-doc')!, '52998224725')
  await click(/^Salvar e reenviar/)
  assert.match(textoDaTela(container), /não consegui transmitir agora/)
  assert.match(textoDaTela(container), FRASE_DA_RELEITURA)
  assert.equal(botao(container, /^Salvar e reenviar/)?.disabled, true)
  await click(/^Salvar e reenviar/)
  assert.equal(envios.length, 1, 'com o cadastro sem reler, o botão não reenvia o de antes')
})

// A recusa só chega depois do reenvio: o reenvio volta em andamento e o servidor já gravou a correção. Toda porta que mostra a recusa parte do cadastro gravado.
const processando: NotaResumo = { ...recusa478, status: 'Processando', motivoStatus: null }
const presaEmEnvio: NotaResumo = { ...recusa478, status: 'Enviando', motivoStatus: null }

test('reenvio volta Processando e "Consultar agora" traz a recusa: o formulário parte do cadastro gravado e o próximo reenvio o leva (#991)', async () => {
  const { envios } = servidorQueGravaNoReenvio(previaSemRenave, recusa237, [processando])
  acoes = { ...acoes, consultarNfePropriaAction: async () => ({ ok: true, nota: recusa806 }) }
  const { container, click } = await abrirPainel()
  await digitar(campo(container, 'corr-doc')!, '52998224725')
  await click(/^Salvar e reenviar/)
  await click(/Consultar agora/)
  assert.match(textoDaTela(container), /Falta o CEST da moto/)
  await click(/^Cliente/)
  assert.equal(campo(container, 'corr-doc')?.value, '52998224725')
  await click(/^Salvar e reenviar/)
  assert.equal(envios.length, 2)
  assert.equal(correcaoDoEnvio(envios[1]).comprador?.clienteCpf, '52998224725')
})

test('reenvio volta Enviando e o "Consultar" do card traz a recusa: o formulário parte do cadastro gravado e o próximo reenvio o leva (#991)', async () => {
  const { envios } = servidorQueGravaNoReenvio(previaSemRenave, recusa237, [presaEmEnvio])
  acoes = { ...acoes, consultarNfePropriaAction: async () => ({ ok: true, nota: recusa806 }) }
  const { container, click } = await abrirPainel()
  await digitar(campo(container, 'corr-doc')!, '52998224725')
  await click(/^Salvar e reenviar/)
  assert.match(textoDaTela(container), /Parada em "Enviando"/)
  await click(/^\s*Consultar$/)
  assert.match(textoDaTela(container), /Falta o CEST da moto/)
  await click(/^Cliente/)
  assert.equal(campo(container, 'corr-doc')?.value, '52998224725')
  await click(/^Salvar e reenviar/)
  assert.equal(envios.length, 2)
  assert.equal(correcaoDoEnvio(envios[1]).comprador?.clienteCpf, '52998224725')
})

test('"Consultar agora" traz a recusa e a releitura da prévia falha: mostra o aviso e trava o reenvio até reabrir a nota (#991)', async () => {
  const { envios } = servidorQueGravaNoReenvio(previaSemRenave, recusa237, [processando])
  acoes = { ...acoes, consultarNfePropriaAction: async () => ({ ok: true, nota: recusa806 }) }
  const leituraNormal = acoes.previsualizarNfePropriaAction
  let leituras = 0
  // A leitura 2 é a que vem logo depois de "Consultar agora": o reenvio que volta em andamento não relê.
  acoes = { ...acoes, previsualizarNfePropriaAction: () => (++leituras === 2 ? Promise.resolve({ ok: false, error: 'sem resposta' } as PreviaNfe) : leituraNormal()) }
  const { container, click } = await abrirPainel()
  await digitar(campo(container, 'corr-doc')!, '52998224725')
  await click(/^Salvar e reenviar/)
  await click(/Consultar agora/)
  assert.match(textoDaTela(container), /Falta o CEST da moto/)
  assert.match(textoDaTela(container), FRASE_DA_RELEITURA)
  assert.equal(botao(container, /^Salvar e reenviar/)?.disabled, true)
  await click(/^Salvar e reenviar/)
  assert.equal(envios.length, 1, 'com o cadastro sem reler, o botão não reenvia o de antes')
})

test('a primeira transmissão volta recusada: o formulário parte do cadastro gravado, não do que a abertura leu (#991)', async () => {
  let cadastro = previaSemRenave.correcao
  acoes = { ...acoes,
    previsualizarNfePropriaAction: async () => ({ ...previaSemRenave, correcao: cadastro }),
    // Enquanto o envio rodava, o cadastro mudou no servidor (outra tela, outra pessoa): a recusa mostra o que está gravado.
    transmitirNfePropriaAction: async () => {
      cadastro = { ...cadastro, comprador: { ...cadastro.comprador, clienteCpf: '52998224725' } }
      return { ok: false, error: 'recusada', nota: recusa237 }
    } }
  const { container, click } = await abrirPainel()
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.equal(campo(container, 'corr-doc')?.value, '52998224725')
})

test('o aviso da releitura que falhou some quando a trava desliga: "Reenviar" e a nova recusa voltam sem a frase (#991)', async () => {
  const recusa539: NotaResumo = { ...recusa478, motivoStatus: '539 - Rejeição: Duplicidade de NF-e' }
  servidorQueGravaNoReenvio(previaSemRenave, recusa237, [recusa539])
  const leituraNormal = acoes.previsualizarNfePropriaAction
  let leituras = 0
  // Só a leitura 2, a que vem logo depois do reenvio, falha; a 3 (o "Reenviar") e a 4 (a nova recusa) leem o cadastro.
  acoes = { ...acoes,
    previsualizarNfePropriaAction: () => (++leituras === 2 ? Promise.resolve({ ok: false, error: 'sem resposta' } as PreviaNfe) : leituraNormal()),
    transmitirNfePropriaAction: async () => ({ ok: false, error: 'recusada de novo', nota: recusa806 }) }
  const { container, click } = await abrirPainel()
  await click(/^Salvar e reenviar/)
  assert.match(textoDaTela(container), FRASE_DA_RELEITURA)
  await click(/^Reenviar nº 650/)
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.match(textoDaTela(container), /Falta o CEST da moto/)
  assert.doesNotMatch(textoDaTela(container), FRASE_DA_RELEITURA)
  assert.equal(botao(container, /^Salvar e reenviar/)?.disabled, false)
})

// ─── 539: o número já foi usado em outra nota (#628, PR12) ──────────────────────────────────────────────────────────────
// O texto muda por quem grava a numeração: o servidor manda `podeGravarNumeracao` na prévia e a tela só o lê.

const duplicidade = (o: Partial<NotaResumo> = {}): NotaResumo => ({ ...recusa478, motivoStatus: '539 - Rejeição: Duplicidade de NF-e', ...o })
async function telaDaDuplicidade(nota: NotaResumo, extra: Partial<Extract<PreviaNfe, { ok: true }>> = {}, podeAdministrar = true) {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => ({ ...previaSemRenave, notas: [nota], ...extra }) }
  return (await abrirPainel(podeAdministrar)).container
}
const passosDe = (container: Element) => [...container.querySelectorAll('ol > li')].map(li => li.textContent)
const SO_O_ADMIN = { podeConfigurarFiscal: true, podeGravarNumeracao: true }

test('539, Admin Geral: manda ao bloco Numeração da NF-e do ambiente da nota, com o link, e diz que gravar vale para as próximas e que a nota pode seguir com o mesmo número', async () => {
  for (const [ambiente, nome] of [['Producao', 'Produção'], ['Homologacao', 'Homologação']] as const) {
    const container = await telaDaDuplicidade(duplicidade({ ambiente }), { ...SO_O_ADMIN, ambiente })
    assert.match(container.textContent ?? '', /E o número 650\? Já é de outra nota\. Acertar a numeração vale para as próximas; no reenvio, esta pode continuar com o nº 650\./)
    assert.deepEqual(passosDe(container), [
      `Em Admin › Notas fiscais, abra o CNPJ que emite esta nota e vá até Numeração da NF-e, em ${nome}.`,
      'Grave o número seguinte ao da última nota emitida pela empresa nesta série, somando as do MOVA e as de outro sistema, como o Bling.',
      'Depois, volte aqui e reenvie.',
      'Se voltar a mesma recusa, peça à Nota Gateway para acertar o número desta nota.',
    ])
    const link = container.querySelector('ol a')
    assert.equal(link?.getAttribute('href'), '/admin/notas-fiscais')
    assert.equal(link?.textContent, 'Admin › Notas fiscais')
    await act(async () => root!.unmount())
    root = undefined
    document.body.replaceChildren()
  }
})

test('539, sócio, aux_adm e vendedor: pedem a um Admin Geral, sem link nem passo de numeração, mesmo o sócio que configura o fiscal', async () => {
  for (const [quem, extra, podeAdministrar] of [['sócio', { podeConfigurarFiscal: true, podeGravarNumeracao: false }, true], ['aux_adm', {}, true], ['vendedor', {}, false]] as const) {
    const container = await telaDaDuplicidade(duplicidade(), extra, podeAdministrar)
    assert.deepEqual(passosDe(container), [
      'Peça a um Admin Geral para acertar a numeração da NF-e em Admin › Notas fiscais.',
      'Depois, volte aqui e reenvie.',
      'Se voltar a mesma recusa, avise o Admin Geral: ele precisa pedir à Nota Gateway para acertar o número desta nota.',
    ], quem)
    assert.equal(container.querySelector('ol a'), null, `${quem} não é mandado ao bloco que não vê`)
    assert.match(container.textContent ?? '', /Já é de outra nota\. Acertar a numeração vale para as próximas/)
    await act(async () => root!.unmount())
    root = undefined
    document.body.replaceChildren()
  }
})

test('539: sem número na nota a pergunta "E o número" some e o "O que fazer" fica; quando a nota sai por outro CNPJ, a frase do emissor vem antes dos passos do Admin Geral; nenhum texto promete que gravar resolve a nota', async () => {
  const semNumero = await telaDaDuplicidade(duplicidade({ numero: null }), SO_O_ADMIN)
  assert.ok(!(semNumero.textContent ?? '').includes('E o número'))
  assert.equal(passosDe(semNumero).length, 4)
  await act(async () => root!.unmount())
  root = undefined
  document.body.replaceChildren()

  const comEmissor = await telaDaDuplicidade(duplicidade(), { ...SO_O_ADMIN, avisoEmissor: 'A NF desta moto sai pelo CNPJ 22.222.222/0001-22' })
  const texto = comEmissor.textContent ?? ''
  const frase = texto.indexOf('A NF desta moto sai pelo CNPJ 22.222.222/0001-22, que comprou a moto.')
  assert.ok(frase >= 0 && frase < texto.indexOf('Em Admin › Notas fiscais, abra o CNPJ'), 'a frase do emissor vem antes dos passos')
  assert.ok(!/resolv|sem gastar número|vai sair com o número novo/i.test(texto))
})

// ─── #842, PR3a: com a chave `nf_tributacao_editavel` no grupo que emite, a conferência vira abas ───────────────────────
// A tributação só se lê nesta etapa (a edição é do PR3b). Chave desligada: `tributacao: null`, a tela de hoje.
const PADRAO_DO_GRUPO = {
  naturezaOperacao: 'Venda de moto elétrica', cfop: '5102', ncm: '87116000', cest: '', origem: '0', cstIcms: '60', aliquotaIcms: '',
  cstPis: '01', aliquotaPis: '0.6500', cstCofins: '01', aliquotaCofins: '3.0000', cstIpi: '99', aliquotaIpi: '0', ibptFederal: '', ibptEstadual: '',
  cstIbsCbs: '000', classTribIbsCbs: '000001',
}
const tributacaoDoGrupo = (editavel = true) => ({
  padrao: PADRAO_DO_GRUPO, padraoPorDestino: { interno: PADRAO_DO_GRUPO, interestadual: { ...PADRAO_DO_GRUPO, cfop: '6102' } }, origemDaRegra: false, editavel, regime: null, semRegra: false,
})
const comAbas = (extra: Partial<Extract<PreviaNfe, { ok: true }>> = {}): Extract<PreviaNfe, { ok: true }> => ({ ...previaSemRenave, tributacao: tributacaoDoGrupo(), ...extra })
const nomesDasAbas = (container: Element) => [...container.querySelectorAll('[role=tab]')].map(t => t.textContent?.trim())
const abaDe = (container: Element, nome: string) => [...container.querySelectorAll<HTMLElement>('[role=tab]')].find(t => t.textContent?.trim() === nome)
const abaAberta = (container: Element) => container.querySelector('[role=tab][aria-selected=true]')?.textContent?.trim()
const painelDaAba = (container: Element) => container.querySelector('[role=tabpanel]:not([hidden])')
/** O valor da linha "rótulo e valor" de uma aba só leitura. */
const valorDa = (container: Element, rotulo: string) =>
  [...(painelDaAba(container)?.querySelectorAll('dt') ?? [])].find(dt => dt.textContent === rotulo)?.nextElementSibling?.textContent
const irPara = (container: Element, nome: string) => {
  const aba = abaDe(container, nome)
  assert.ok(aba, `a aba ${nome} deve existir`)
  return clicar(aba)
}
const pedidoDeTransmitir = () => {
  const chamadas: unknown[][] = []
  acoes = { ...acoes, transmitirNfePropriaAction: async (...args: unknown[]) => { chamadas.push(args); return { ok: true } } }
  return chamadas
}
const caixaDaObservacao = (container: Element) => container.querySelector<HTMLTextAreaElement>('textarea#observacao-nota')
const escreverObservacao = async (container: Element, texto: string) => {
  const caixa = caixaDaObservacao(container)
  assert.ok(caixa, 'a aba Observação deve ter a caixa de texto')
  await digitarTexto(caixa, texto)
}

test('chave desligada: nenhuma aba, os blocos de hoje e o "Editar CEST" (cenário 22, guarda)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => previaSemRenave }
  const { container, click } = await abrirPainel()
  assert.equal(container.querySelector('[role=tab]'), null)
  assert.ok(botao(container, /^Cliente/) && botao(container, /^Tributos/))
  await click(/^Moto/)
  assert.ok(botao(container, /^Editar CEST$/))
})

test('chave ligada: a conferência tem as abas Venda, Comprador, Moto e tributação, Entrega e Observação; os blocos e o "Editar CEST" somem (cenário 23)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container } = await abrirPainel()
  assert.deepEqual(nomesDasAbas(container), ['Venda', 'Comprador', 'Moto e tributação', 'Entrega', 'Observação'])
  assert.equal(abaAberta(container), 'Venda')
  assert.equal(botao(container, /^Editar CEST$/), undefined)
  assert.equal(botao(container, /^Cliente/), undefined)
  assert.equal(container.querySelector('button[aria-label="Editar observação da nota"]'), null)
  const venda = painelDaAba(container)?.textContent ?? ''
  assert.match(venda, /Venda nº 1/)
  assert.match(venda, /Presencial/)
  assert.match(venda, /R\$\s?1\.000,00/)
  assert.match(venda, /Dinheiro/)
})

test('chave ligada: cada aba mostra o que a prévia traz, e a tributação é só leitura para quem não a edita (cenário 23)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas({ tributacao: tributacaoDoGrupo(false) }) }
  const { container } = await abrirPainel()
  await irPara(container, 'Comprador')
  const comprador = painelDaAba(container)?.textContent ?? ''
  assert.match(comprador, /Comprador de teste/)
  assert.match(comprador, /35281765043/)
  assert.match(comprador, /Rua de teste, 10/)
  assert.match(comprador, /Para mudar o comprador, edite a venda\./)
  assert.doesNotMatch(comprador, /DANFE vai para/, 'em homologação o e-mail não recebe o DANFE')

  await irPara(container, 'Moto e tributação')
  const moto = painelDaAba(container)
  assert.ok(moto)
  assert.deepEqual(
    ['Produto', 'Chassi', 'Natureza da operação', 'CFOP', 'NCM', 'CEST', 'Origem fiscal'].map(r => valorDa(container, r)),
    ['Ciclomotor de teste', 'HL5TCAH33S9W66988', 'Venda de moto elétrica', '5102', '87116000', '—', '0 — Nacional'],
  )
  assert.equal(moto.querySelector('input, select, textarea'), null, 'sem a edição, nenhum campo da tributação é editável')
  assert.equal(botao(container, /Editar CEST/), undefined)
  await irPara(container, 'ICMS')
  assert.deepEqual(
    ['Código do ICMS', 'Alíquota do ICMS', 'Base do ICMS'].map(r => valorDa(container, r)),
    ['60 · ICMS cobrado anteriormente por substituição tributária', 'sem alíquota', undefined],
  )
  assert.equal(painelDaAba(container)?.querySelector('input, select, textarea'), null, 'o ICMS também é só leitura')

  await irPara(container, 'Entrega')
  assert.match(painelDaAba(container)?.textContent ?? '', /A nota sai sem frete/)
  await irPara(container, 'Observação')
  assert.equal(caixaDaObservacao(container)?.value, PADRAO_OBS)
})

test('chave ligada, em produção: o e-mail do comprador recebe o DANFE e a aba mostra isso (cenário 23)', async () => {
  const produzir = comAbas({ ambiente: 'Producao', resumo: { ...previaSemRenave.resumo!, cliente: { ...previaSemRenave.resumo!.cliente, email: 'comprador@exemplo.test' } } })
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => produzir }
  const { container } = await abrirPainel()
  await irPara(container, 'Comprador')
  assert.match(painelDaAba(container)?.textContent ?? '', /DANFE vai para comprador@exemplo\.test/)
})

test('venda que exige DIFAL: a aba DIFAL entra entre Entrega e Observação, o Emitir espera a alíquota e a action recebe o digitado (cenário 23b)', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas({ exigeDifal: true }) }
  const { container, click } = await abrirPainel()
  assert.deepEqual(nomesDasAbas(container), ['Venda', 'Comprador', 'Moto e tributação', 'Entrega', 'DIFAL', 'Observação'])
  await marcarConferido(container)
  assert.equal(botao(container, /Transmitir teste/)?.disabled, true)
  assert.match(container.textContent ?? '', /Informe a alíquota interna do estado do comprador antes de transmitir/)
  assert.ok(abaDe(container, 'DIFAL')?.querySelector('[aria-label="tem campo a corrigir"]'), 'a aba que falta preencher leva a marca')
  await irPara(container, 'DIFAL')
  await digitar(campoDifal(container, 'aliquotaInterna')!, '12')
  await digitar(campoDifal(container, 'fcp')!, '2')
  assert.equal(botao(container, /Transmitir teste/)?.disabled, false)
  assert.equal(abaDe(container, 'DIFAL')?.querySelector('[aria-label="tem campo a corrigir"]'), null)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0][4], { aliquotaInterna: '12', fcp: '2' })
})

test('trocar de aba e os botões ← e → guardam o que foi digitado e levam o foco à aba nova (cenário 23c)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container, click } = await abrirPainel()
  await irPara(container, 'Observação')
  await escreverObservacao(container, 'GARANTIA DA LOJA')
  await irPara(container, 'Venda')
  assert.equal(caixaDaObservacao(container), null, 'só a aba aberta fica na tela')
  await click(/^Comprador →$/)
  assert.equal(abaAberta(container), 'Comprador')
  assert.equal(document.activeElement, abaDe(container, 'Comprador'))
  await click(/^← Venda$/)
  assert.equal(abaAberta(container), 'Venda')
  await irPara(container, 'Observação')
  assert.equal(caixaDaObservacao(container)?.value, 'GARANTIA DA LOJA')
  await click(/^← Entrega$/)
  assert.equal(document.activeElement, abaDe(container, 'Entrega'))
  assert.equal(botao(container, /^Entrega →$/), undefined, 'a Entrega não tem seta para si mesma')
})

test('chave ligada, sem edição: o Emitir manda os mesmos 6 argumentos que a chave desligada e nenhum de tributação (cenário 23d)', async () => {
  const chamadas = pedidoDeTransmitir()
  const emitirCom = async (previa: Extract<PreviaNfe, { ok: true }>) => {
    acoes = { ...acoes, previsualizarNfePropriaAction: async () => previa }
    const { container, click } = await abrirPainel()
    await marcarConferido(container)
    await click(/Transmitir teste/)
    await act(async () => root!.unmount())
    root = undefined
    document.body.replaceChildren()
  }
  await emitirCom(previaSemRenave)
  await emitirCom(comAbas())
  assert.equal(chamadas.length, 2)
  assert.deepEqual(chamadas[1], chamadas[0])
  assert.deepEqual(chamadas[1], ['moto-teste', null, { modalidade: '', enderecoEntrega: entregaDoComprador }, null, null, { anoFabricacao: '', anoModelo: '' }])
})

test('chave ligada: o Conferi mantém o texto de hoje e o Emitir espera por ele (cenário 23d)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container } = await abrirPainel()
  assert.equal(botao(container, /Transmitir teste/)?.disabled, true)
  assert.match(container.textContent ?? '', /Marque o Conferi para emitir\./)
  assert.match(container.textContent ?? '', /Conferi cliente, moto, valor e pagamentos\./)
  await marcarConferido(container)
  assert.equal(botao(container, /Transmitir teste/)?.disabled, false)
})

test('observação editada na aba: o cartão "O que mudou" conta 1 campo, o Conferi desmarca e diz isso, desfazer volta ao padrão (cenário 23c)', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container, click } = await abrirPainel()
  assert.equal(container.querySelector('[aria-label="O que mudou nesta nota"]'), null, 'sem mudança não há cartão')
  await marcarConferido(container)
  await irPara(container, 'Observação')
  await escreverObservacao(container, 'GARANTIA DA LOJA')
  const cartao = () => container.querySelector('[aria-label="O que mudou nesta nota"]')
  assert.match(cartao()?.textContent ?? '', /1 campo/)
  assert.match(cartao()?.textContent ?? '', /Observação/)
  assert.ok(abaDe(container, 'Observação')?.querySelector('[aria-label="tem mudança"]'))
  assert.equal(container.querySelector<HTMLInputElement>('input[type=checkbox]')?.checked, false, 'mudar a nota desmarca o Conferi')
  assert.match(container.textContent ?? '', /Conferi cliente, moto, valor, pagamentos e o que mudou nesta nota \(1 campo\)\./)
  await click(/^Desfazer Observação$/)
  assert.equal(cartao(), null)
  assert.equal(caixaDaObservacao(container)?.value, PADRAO_OBS)
  await irPara(container, 'Observação')
  await escreverObservacao(container, 'GARANTIA DA LOJA')
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.equal(chamadas[0][3], 'GARANTIA DA LOJA')
})

test('observação acima de 4.500 caracteres: marca a aba, explica o motivo e não deixa emitir (cenário 23c)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container } = await abrirPainel()
  await marcarConferido(container)
  await irPara(container, 'Observação')
  await escreverObservacao(container, 'x'.repeat(4501))
  assert.match(painelDaAba(container)?.textContent ?? '', /4\.501 de 4\.500 caracteres/)
  assert.ok(abaDe(container, 'Observação')?.querySelector('[aria-label="tem campo a corrigir"]'))
  assert.match(container.textContent ?? '', /A observação da nota aceita no máximo 4\.500 caracteres/)
  assert.equal(botao(container, /Transmitir teste/)?.disabled, true)
})

test('o Emitir aponta para a linha do motivo, que diz o que falta (cenário 23d)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container } = await abrirPainel()
  const emitir = botao(container, /Transmitir teste/)
  const motivo = container.querySelector(`#${emitir?.getAttribute('aria-describedby')}`)
  assert.equal(motivo?.textContent, 'Marque o Conferi para emitir.')
  await marcarConferido(container)
  assert.equal(container.querySelector(`#${emitir?.getAttribute('aria-describedby')}`)?.textContent, '')
})

// jsdom não mede layout: o teste lê a estrutura que o CSS usa. Raiz `min-h-full flex-col` + rodapé `sticky bottom-0 mt-auto` = o rodapé vai ao fim
// da janela quando a aba é curta e fica preso nele quando a aba rola; a medida real se confere no navegador (Etapa 6).
const rodapeDe = (container: Element) => botao(container, /Transmitir teste|Emitir pelo MOVA|^Voltar$/)?.closest<HTMLElement>('.sticky')
const classesDe = (el: Element | null | undefined) => [...(el?.classList ?? [])]

test('chave ligada: "O que mudou", Conferi, motivo, "Emitir de outro jeito" e Emitir moram num rodapé só, que vai ao fim da janela em toda aba (Etapa 6, achado 1)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container } = await abrirPainel(true, createElement('button', { type: 'button' }, 'Emitir de outro jeito (Bling ou nota já emitida)'))
  await irPara(container, 'Observação')
  await escreverObservacao(container, 'GARANTIA DA LOJA')
  const rodape = rodapeDe(container)
  assert.ok(rodape, 'o Emitir fica num rodapé preso')
  assert.ok(classesDe(rodape).includes('bottom-0') && classesDe(rodape).includes('mt-auto'), 'preso embaixo e empurrado para o fim quando a aba é curta')
  assert.deepEqual(['min-h-full', 'flex', 'flex-col'].filter(c => !classesDe(rodape.parentElement).includes(c)), [], 'a raiz ocupa a altura toda da janela')
  assert.ok(rodape.querySelector('input[type=checkbox]'), 'o Conferi')
  assert.ok(rodape.querySelector('#motivo-emitir'), 'o motivo')
  assert.ok(rodape.querySelector('[aria-label="O que mudou nesta nota"]'), 'o cartão "O que mudou"')
  assert.ok([...rodape.querySelectorAll('button')].some(b => /^Emitir de outro jeito/.test(b.textContent ?? '')), '"Emitir de outro jeito"')
  assert.equal(rodape.querySelector('[role=tab], [role=tabpanel]'), null, 'as abas rolam por cima do rodapé, não moram nele')
  for (const aba of ['Venda', 'Comprador', 'Moto e tributação', 'Entrega', 'Observação']) {
    await irPara(container, aba)
    assert.equal(rodapeDe(container), rodape, `o mesmo rodapé na aba ${aba}`)
  }
})

test('chave ligada, venda já faturada: o Voltar também mora no rodapé preso, sem Conferi nem motivo', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas({ ambiente: 'Producao', jaFaturada: '123' }) }
  const { container } = await abrirPainel()
  const rodape = rodapeDe(container)
  assert.ok(rodape)
  assert.ok(classesDe(rodape).includes('bottom-0') && classesDe(rodape).includes('mt-auto'))
  assert.equal(rodape.querySelector('input[type=checkbox]'), null)
})

test('chave desligada: o rodapé e a raiz seguem como hoje, sem `mt-auto` nem raiz de altura toda (guarda)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => previaSemRenave }
  const { container } = await abrirPainel(true, createElement('button', { type: 'button' }, 'Emitir de outro jeito (Bling ou nota já emitida)'))
  const rodape = rodapeDe(container)
  assert.ok(rodape)
  assert.ok(classesDe(rodape).includes('bottom-0'))
  assert.ok(!classesDe(rodape).includes('mt-auto'))
  assert.ok(classesDe(rodape.parentElement).includes('space-y-4') && !classesDe(rodape.parentElement).includes('min-h-full'))
  assert.equal(rodape.querySelector('input[type=checkbox]'), null, 'o Conferi e o "Emitir de outro jeito" ficam acima do rodapé, como hoje')
})

test('o rodapé cobre o fim da área que rola: o scroll-padding dela acompanha a altura dele, para o campo focado não ficar atrás do rodapé', async () => {
  // jsdom não mede layout nem tem ResizeObserver: a altura do rodapé e o aviso de mudança de tamanho são simulados.
  let altura = 200
  const avisos: (() => void)[] = []
  const alturaOriginal = Object.getOwnPropertyDescriptor(window.HTMLElement.prototype, 'offsetHeight')
  Object.defineProperty(window.HTMLElement.prototype, 'offsetHeight', { configurable: true, get(this: HTMLElement) { return this.classList.contains('sticky') ? altura : 0 } })
  const observadorOriginal = (globalThis as { ResizeObserver?: unknown }).ResizeObserver
  ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = class { constructor(aviso: () => void) { avisos.push(aviso) } observe() {} disconnect() {} }
  document.body.style.overflowY = 'auto' // a área que rola da janela
  try {
    acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
    await abrirPainel()
    assert.equal(document.body.style.getPropertyValue('scroll-padding-bottom'), '200px')
    altura = 330 // o cartão "O que mudou" ou o erro aumentam o rodapé
    await act(async () => avisos.forEach(a => a()))
    assert.equal(document.body.style.getPropertyValue('scroll-padding-bottom'), '330px')
    await act(async () => root!.unmount())
    root = undefined
    assert.equal(document.body.style.getPropertyValue('scroll-padding-bottom'), '', 'sem a conferência em abas, a janela volta ao padrão dela')
  } finally {
    document.body.style.overflowY = ''
    if (alturaOriginal) Object.defineProperty(window.HTMLElement.prototype, 'offsetHeight', alturaOriginal)
    else delete (window.HTMLElement.prototype as { offsetHeight?: number }).offsetHeight
    ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = observadorOriginal
  }
})

const teclar = (el: Element | null | undefined, key: string) =>
  act(async () => { el?.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, bubbles: true })) })

test('as setas ← e → no gatilho trocam de aba e levam o foco; Home e End vão à primeira e à última (Etapa 6, achado 3)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container } = await abrirPainel()
  abaDe(container, 'Venda')!.focus()
  await teclar(document.activeElement, 'ArrowRight')
  assert.equal(abaAberta(container), 'Comprador')
  assert.equal(document.activeElement, abaDe(container, 'Comprador'))
  await teclar(document.activeElement, 'ArrowRight')
  assert.equal(abaAberta(container), 'Moto e tributação')
  await teclar(document.activeElement, 'ArrowLeft')
  assert.equal(abaAberta(container), 'Comprador')
  assert.equal(document.activeElement, abaDe(container, 'Comprador'))
  await teclar(document.activeElement, 'End')
  assert.equal(abaAberta(container), 'Observação')
  assert.equal(document.activeElement, abaDe(container, 'Observação'))
  await teclar(document.activeElement, 'Home')
  assert.equal(abaAberta(container), 'Venda')
  assert.equal(document.activeElement, abaDe(container, 'Venda'))
})

test('vendedor com a chave ligada: tributação e comprador só leitura com "peça à administração"; observação e DIFAL seguem editáveis fora da recusa (cenário 29)', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas({ tributacao: tributacaoDoGrupo(false), exigeDifal: true }) }
  const { container, click } = await abrirPainel(false)
  await irPara(container, 'Comprador')
  assert.match(painelDaAba(container)?.textContent ?? '', /Para mudar o comprador, peça à administração\./)
  await irPara(container, 'Moto e tributação')
  assert.match(painelDaAba(container)?.textContent ?? '', /Para mudar a tributação, peça à administração\./)
  assert.equal(painelDaAba(container)?.querySelector('input, select, textarea'), null)
  await irPara(container, 'Observação')
  assert.equal(caixaDaObservacao(container)?.disabled, false)
  assert.equal(caixaDaObservacao(container)?.readOnly, false)
  await irPara(container, 'DIFAL')
  await digitar(campoDifal(container, 'aliquotaInterna')!, '12')
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0][4], { aliquotaInterna: '12', fcp: '' })
})

test('quem administra não lê "peça à administração" na tributação nem no comprador (cenário 29)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container } = await abrirPainel()
  await irPara(container, 'Moto e tributação')
  assert.doesNotMatch(painelDaAba(container)?.textContent ?? '', /peça à administração/)
  await irPara(container, 'Comprador')
  assert.doesNotMatch(painelDaAba(container)?.textContent ?? '', /peça à administração/)
})

test('vendedor reabrindo uma recusa (Reenviar): a observação fica só leitura com "peça à administração" e o reenvio leva o texto que já ia (cenário 29)', async () => {
  const chamadas = pedidoDeTransmitir()
  const empresa: NotaResumo = { ...recusa478, motivoStatus: '209 - Rejeição: dado da empresa' }
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas({ tributacao: tributacaoDoGrupo(false), observacaoAnterior: 'EDITADO ANTES', notas: [empresa] }) }
  const { container, click } = await abrirPainel(false)
  await click(/^Reenviar/)
  await irPara(container, 'Observação')
  assert.equal(caixaDaObservacao(container), null)
  assert.match(painelDaAba(container)?.textContent ?? '', /EDITADO ANTES/)
  assert.match(painelDaAba(container)?.textContent ?? '', /Para mudar a observação, peça à administração\./)
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.equal(chamadas[0][3], 'EDITADO ANTES')
})

test('ciclomotor com a chave ligada: o marcador de passos fica acima das abas, o RENAVE vira lista na aba Moto e a Entrega usa o frete escolhido (cenário 23)', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => ({ ...preview, tributacao: tributacaoDoGrupo() }) }
  const { container, click, escolherFrete } = await abrirPainel()
  await click(/^Avançar/); await click(/^Avançar/); await click(/^Avançar/)
  await escolherFrete(modalidade4)
  await click(/^Conferir nota$/)
  assert.deepEqual(nomesDasAbas(container), ['Venda', 'Comprador', 'Moto e tributação', 'Entrega', 'Observação'])
  assert.ok(container.querySelector('ol'), 'o marcador de passos continua acima das abas')
  await irPara(container, 'Moto e tributação')
  assert.match(painelDaAba(container)?.textContent ?? '', /Dados do veículo \(RENAVE\)/)
  await irPara(container, 'Entrega')
  assert.equal(container.querySelector<HTMLSelectElement>('select#modalidade-frete')?.value, modalidade4)
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0].slice(0, 3), ['moto-teste', RENAVE_COMPLETO_FATURAMENTO_DIRETO, { modalidade: modalidade4, enderecoEntrega: entregaDoComprador }])
})

test('moto com a opção do ano: o ano digitado no passo aparece na aba Moto e tributação e o marcador de passos continua acima das abas (cenário 23)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas({ nfAnoRevisao: true }) }
  const { container, click } = await abrirPainel()
  await digitarAnos(container, '2026', '2027')
  await click(/^Avançar/)
  assert.deepEqual(nomesDasAbas(container), ['Venda', 'Comprador', 'Moto e tributação', 'Entrega', 'Observação'])
  assert.ok(container.querySelector('ol'))
  await irPara(container, 'Moto e tributação')
  assert.equal(valorDa(container, 'Ano fabricação/modelo'), '2026/2027')
})

test('venda já faturada na produção: as abas são só leitura e o Voltar ocupa o lugar do Emitir (cenário 23)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas({ ambiente: 'Producao', jaFaturada: '123' }) }
  const { container } = await abrirPainel()
  assert.equal(abaAberta(container), 'Venda')
  await irPara(container, 'Observação')
  assert.equal(caixaDaObservacao(container), null)
  assert.match(painelDaAba(container)?.textContent ?? '', /GARANTIA PADRAO/)
  assert.equal(container.querySelector('input[type=checkbox]'), null)
  assert.equal(botao(container, /Emitir pelo MOVA/), undefined)
  assert.ok(botao(container, /^Voltar$/))
})

// O que só a administração corrige (RENAVE, ano, DIFAL) leva a marca na aba onde mora, e não só o motivo do rodapé. A conferência é montada
// direto: pela tela de hoje o botão da recusa que leva a ela fica desligado nesse caso, então o painel inteiro não chega a este estado.
async function abasPedindoAdministracao(difal: boolean) {
  const { ConferenciaEmAbas } = await import('./conferencia-em-abas')
  const container = document.createElement('div')
  document.body.append(container)
  const { createRoot } = await import('react-dom/client')
  root = createRoot(container)
  const nada = () => {}
  await act(async () => root!.render(createElement(ConferenciaEmAbas, {
    resumo: previaSemRenave.resumo!, vendaNumero: 1, comprador: previaSemRenave.correcao.comprador, chassi: null,
    tributacao: tributacaoDoGrupo(false), edicao: { digitado: {}, leitura: { mudados: [], erros: {}, edicao: undefined, conferida: {}, aliquotasEscondidas: ['aliquotaIcms'], aPreencher: [] }, onMudar: nada, onVoltar: nada },
    teste: true, somenteLeitura: false, pedeAdministracao: true, podeAdministrar: false,
    ano: null, veiculo: null, exigeEntrega: false, transporte: { modalidade: '' }, onTransporte: nada,
    difal: difal ? { dados: { aliquotaInterna: '', fcp: '' }, onChange: nada } : null,
    observacao: { padrao: 'GARANTIA PADRAO', editada: null, aviso: null, onMudar: nada },
    conferiComo: null, conferido: false, onConferido: nada,
    valores: { leitura: lerRascunhoDosValores(null, { valor: 1000, pagamentos: UMA_FORMA }), onMudar: nada },
    faltas: { veiculo: 0, valores: null, tributacao: [], aPreencher: [], entrega: false, difal: false, ano: false, administracao: true, observacao: null },
    motivo: 'Peça à administração para o RENAVE, o ano ou o DIFAL desta nota.', acao: null,
  })))
  return container
}
const marcaDeErro = (container: Element, aba: string) => abaDe(container, aba)?.querySelector('[aria-label="tem campo a corrigir"]')

test('quem não administra e a nota espera RENAVE ou ano: a aba Moto e tributação leva a marca, não só o rodapé', async () => {
  const container = await abasPedindoAdministracao(false)
  assert.ok(marcaDeErro(container, 'Moto e tributação'))
  assert.equal(marcaDeErro(container, 'Venda'), null)
  assert.equal(marcaDeErro(container, 'Observação'), null)
})

test('quem não administra, com a aba DIFAL na nota: a marca vai para a aba DIFAL e não para a Moto e tributação', async () => {
  const container = await abasPedindoAdministracao(true)
  assert.ok(marcaDeErro(container, 'DIFAL'))
  assert.equal(marcaDeErro(container, 'Moto e tributação'), null)
})

// Achado do bot na #1036, o mesmo padrão do CST do IBS/CBS: a alíquota vazia que o código trocado deriva é derivada, e a edição guardada com ela
// reabre a recusa com a alíquota como "digitada", embora ninguém a tenha digitado vazia.
const REGRA_COM_ICMS_00 = { ...PADRAO_DO_GRUPO, cstIcms: '00', aliquotaIcms: '12.00' }
// A recusa lê o padrão de `padraoPorDestino`, não de `padrao`: a regra com alíquota vale nos dois destinos, e a venda é interestadual como `comIcms` pede.
const recusaComIcms00 = (tributacaoAnterior: ReturnType<typeof guardadaPeloServidor>) => recusaEmAbas(recusa478, {
  tributacao: { ...tributacaoDoGrupo(), padrao: REGRA_COM_ICMS_00, padraoPorDestino: { interno: REGRA_COM_ICMS_00, interestadual: REGRA_COM_ICMS_00 } },
  resumo: { ...previaSemRenave.resumo!, interestadual: true }, tributacaoAnterior,
})

test('recusa reaberta com o PIS trocado para um código sem alíquota: escolher outro código que a cobra leva a alíquota da regra, não uma vazia', async () => {
  const reenvios = registrarReenvios()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa478, { tributacaoAnterior: guardadaPeloServidor({ cstPis: '07' }) }) }
  const { container, click } = await abrirPainel()
  assert.match(textoDa(cartaoDaRecusa(container)), /Alíquota do PIS:\s*0,65%\s*→\s*mudou para\s*sem alíquota/, 'a nota sai sem a alíquota')
  await irParaSub(container, 'PIS/COFINS')
  assert.equal(codigoDe(container, 'cstPis')?.value, '07')
  await escolher(codigoDe(container, 'cstPis')!, '02')
  assert.equal(entradaDe(container, 'aliquotaPis')?.value, '0,65', 'a alíquota é a da regra: o vazio guardado era derivado, não digitado')
  await click(/^Salvar e reenviar/)
  assert.deepEqual(reenvios[0][7], { cstPis: '02', aliquotaPis: '0.6500' })
})

test('recusa reaberta com o PIS trocado para um código sem alíquota: o "Voltar" do código volta à regra com a alíquota dela, e o cartão sai', async () => {
  const reenvios = registrarReenvios()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa478, { tributacaoAnterior: guardadaPeloServidor({ cstPis: '07' }) }) }
  const { container, click } = await abrirPainel()
  await irParaSub(container, 'PIS/COFINS')
  await clicar(botao(container, /^Voltar CST do PIS$/))
  assert.equal(codigoDe(container, 'cstPis')?.value, '01')
  assert.equal(entradaDe(container, 'aliquotaPis')?.value, '0,65')
  assert.equal(cartaoDaRecusa(container), null, 'sem mudança nenhuma, o cartão da recusa sai')
  await click(/^Salvar e reenviar/)
  assert.equal(reenvios[0][7], undefined, 'o reenvio não leva tributação: a nota sai como a regra manda')
})

// #844, D2 da Etapa 6: o que o banco guarda tem ponto ("1.65", "32.5"); a tela reaberta mostra como se digita, igual à mesma sessão sem recarregar.
test('recusa reaberta do banco com PIS e IBPT editados: os percentuais aparecem com vírgula, como na sessão que os digitou, e o reenvio leva o que foi guardado', async () => {
  const reenvios = registrarReenvios()
  const guardada = guardadaPeloServidor({ aliquotaPis: '1,65', ibptFederal: '32,5' })
  assert.deepEqual(guardada, { aliquotaPis: '1.65', ibptFederal: '32.5' }, 'o servidor guarda com ponto')
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa478, { tributacaoAnterior: guardada }) }
  const { container, click } = await abrirPainel()
  await irParaSub(container, 'PIS/COFINS')
  assert.equal(entradaDe(container, 'aliquotaPis')?.value, '1,65')
  await irPara(container, 'Outros')
  assert.equal(entradaDe(container, 'ibptFederal')?.value, '32,5')
  await click(/^Salvar e reenviar/)
  assert.deepEqual(reenvios[0][7], guardada)
})

test('recusa reaberta com o ICMS trocado para um código sem alíquota: o "Voltar" do código volta ao da regra com a alíquota dela, sem erro', async () => {
  const reenvios = registrarReenvios()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaComIcms00(guardadaPeloServidor({ cstIcms: '40' }, REGRA_COM_ICMS_00)) }
  const { container, click } = await abrirPainel()
  assert.match(textoDa(cartaoDaRecusa(container)), /Alíquota do ICMS:\s*12%\s*→\s*mudou para\s*sem alíquota/, 'a nota sai sem a alíquota')
  await irParaIcms(container)
  assert.equal(codigoIcms(container)?.value, '40')
  assert.equal(entradaDe(container, 'aliquotaIcms'), null, 'o 40 não usa alíquota: o campo some')
  await click(/^Voltar Código do ICMS$/)
  assert.equal(codigoIcms(container)?.value, '00')
  assert.equal(entradaDe(container, 'aliquotaIcms')?.value, '12', 'a alíquota é a da regra, não uma vazia que ficou digitada')
  assert.ok(!entradaDe(container, 'aliquotaIcms')?.getAttribute('aria-invalid'))
  assert.doesNotMatch(textoDaTela(container), /Informe a alíquota do ICMS/)
  assert.equal(cartaoDaRecusa(container), null, 'sem mudança nenhuma, o cartão da recusa sai')
  await click(/^Salvar e reenviar/)
  assert.equal(reenvios[0][7], undefined, 'o reenvio não leva tributação: a nota sai como a regra manda')
})

test('recusa reaberta com a alíquota do par guardada: PIS 01 com 0,65 trocado para 02 segue com a alíquota da regra, e a do IPI 50 digitada vazia segue vazia', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa478, { tributacaoAnterior: guardadaPeloServidor({ cstPis: '02', aliquotaPis: '0,65', cstIpi: '50', aliquotaIpi: '' }) }) }
  const { container } = await abrirPainel()
  await irParaSub(container, 'PIS/COFINS')
  assert.equal(codigoDe(container, 'cstPis')?.value, '02')
  assert.equal(entradaDe(container, 'aliquotaPis')?.value, '0,65', 'a alíquota que o código trocado levou, como se digita')
  await irPara(container, 'Outros')
  assert.equal(codigoDe(container, 'cstIpi')?.value, '50')
  assert.equal(entradaDe(container, 'aliquotaIpi')?.value, '', 'o IPI 50 sem alíquota foi escolha: fica vazio e a tela avisa')
  assert.match(textoDa(painelDaAba(container)), ALIQUOTA_VAZIA_DO_IPI)
})

// ─── #842, PR3b: quem administra edita os 5 campos da tributação na aba Moto e tributação ───────────────────────────────
// O rascunho mora no painel: trocar de aba não o perde, e só o que difere do padrão entra no cartão e no envio.
const entradaDe = (container: Element, campo: string) => container.querySelector<HTMLInputElement>(`input#tributacao-${campo}`)
const codigoIcms = (container: Element) => container.querySelector<HTMLSelectElement>('select#tributacao-cstIcms')
const irParaIcms = async (container: Element) => { await irPara(container, 'Moto e tributação'); await irPara(container, 'ICMS') }
const editarTrib = async (container: Element, campo: 'naturezaOperacao' | 'cfop' | 'ncm' | 'cest', texto: string) => {
  await irPara(container, 'Moto e tributação')
  const entrada = entradaDe(container, campo)
  assert.ok(entrada, `o campo ${campo} deve ser editável na aba Moto e tributação`)
  await digitar(entrada, texto)
}
const cartaoDoQueMudou = (container: Element) => container.querySelector('[aria-label="O que mudou nesta nota"]')
const marcaDaAba = (container: Element, aba: string, marca: 'tem mudança' | 'tem campo a corrigir' | 'tem campo a preencher') => abaDe(container, aba)?.querySelector(`[aria-label="${marca}"]`)
const ENVIO_DE_HOJE = ['moto-teste', null, { modalidade: '', enderecoEntrega: entregaDoComprador }, null, null, { anoFabricacao: '', anoModelo: '' }]

test('edita CFOP e NCM: o cartão "O que mudou" lista de → para e conta 2 campos, o Conferi desmarca e diz isso, a aba leva a marca (cenário 24)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container } = await abrirPainel()
  await marcarConferido(container)
  await editarTrib(container, 'cfop', '5405')
  await editarTrib(container, 'ncm', '87116010')
  const cartao = cartaoDoQueMudou(container)
  assert.match(cartao?.textContent ?? '', /2 campos/)
  assert.match(cartao?.textContent ?? '', /CFOP:\s*5102\s*→\s*mudou para\s*5405/)
  assert.match(cartao?.textContent ?? '', /NCM:\s*87116000\s*→\s*mudou para\s*87116010/)
  assert.equal(container.querySelector<HTMLInputElement>('input[type=checkbox]')?.checked, false, 'mudar a tributação desmarca o Conferi')
  assert.match(container.textContent ?? '', /Conferi cliente, moto, valor, pagamentos e o que mudou nesta nota \(2 campos\)\./)
  assert.ok(marcaDaAba(container, 'Moto e tributação', 'tem mudança'))
  assert.match(painelDaAba(container)?.textContent ?? '', /Na regra: 5102/)
  assert.match(painelDaAba(container)?.textContent ?? '', /Na ficha da moto: 87116000/)
  assert.equal(botao(container, /Transmitir teste/)?.disabled, true, 'o Emitir espera o Conferi do que mudou')
})

test('quem administra vê os campos do Produto e do ICMS preenchidos com o padrão (cenário 23)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container } = await abrirPainel()
  await irPara(container, 'Moto e tributação')
  assert.deepEqual(
    ['naturezaOperacao', 'cfop', 'ncm', 'cest'].map(campo => entradaDe(container, campo)?.value),
    ['Venda de moto elétrica', '5102', '87116000', ''],
  )
  assert.equal(container.querySelector<HTMLSelectElement>('select#tributacao-origem')?.value, '0')
  assert.match(painelDaAba(container)?.textContent ?? '', /Vale só para esta nota\. A regra e a ficha da moto não mudam\./)
  assert.doesNotMatch(painelDaAba(container)?.textContent ?? '', /obrigatório para emitir/, 'a legenda do asterisco é só da nota sem regra')
  await irPara(container, 'ICMS')
  assert.equal(codigoIcms(container)?.value, '60')
  assert.equal(entradaDe(container, 'aliquotaIcms'), null, 'o CST 60 não leva alíquota: o campo não aparece')
  assert.equal(cartaoDoQueMudou(container), null, 'sem mudança não há cartão')
})

test('trocar de aba guarda o que foi digitado na tributação, e o cartão segue na tela (cenário 24)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container } = await abrirPainel()
  await editarTrib(container, 'cfop', '5405')
  await irPara(container, 'Observação')
  assert.match(cartaoDoQueMudou(container)?.textContent ?? '', /CFOP/)
  await irPara(container, 'Moto e tributação')
  assert.equal(entradaDe(container, 'cfop')?.value, '5405')
})

test('desfazer o CFOP no cartão: o cartão fica com 1 campo, o campo volta ao padrão e o envio leva só o NCM (cenário 25)', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container, click } = await abrirPainel()
  await editarTrib(container, 'cfop', '5405')
  await editarTrib(container, 'ncm', '87116010')
  await click(/^Desfazer CFOP$/)
  assert.match(cartaoDoQueMudou(container)?.textContent ?? '', /1 campo/)
  assert.doesNotMatch(cartaoDoQueMudou(container)?.textContent ?? '', /CFOP/)
  assert.equal(entradaDe(container, 'cfop')?.value, '5102')
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.equal(chamadas[0].length, 7)
  assert.deepEqual(chamadas[0].slice(0, 6), ENVIO_DE_HOJE)
  assert.deepEqual(chamadas[0][6], { ncm: '87116010' })
})

test('os 5 campos vão ao envio; o CEST apagado vai vazio, e a origem aparece com o nome no cartão (cenários 24 e 25)', async () => {
  const chamadas = pedidoDeTransmitir()
  const comCest = comAbas({ tributacao: { ...tributacaoDoGrupo(), padrao: { ...tributacaoDoGrupo().padrao, cest: '2600100' } } })
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comCest }
  const { container, click } = await abrirPainel()
  await editarTrib(container, 'naturezaOperacao', 'Venda de mercadoria')
  await editarTrib(container, 'cfop', '5405')
  await editarTrib(container, 'ncm', '87116010')
  await editarTrib(container, 'cest', '')
  const origem = container.querySelector<HTMLSelectElement>('select#tributacao-origem')
  assert.ok(origem, 'a origem fiscal é uma lista')
  await escolher(origem, '4')
  const cartao = cartaoDoQueMudou(container)?.textContent ?? ''
  assert.match(cartao, /5 campos/)
  assert.match(cartao, /CEST:\s*2600100\s*→\s*mudou para\s*vazio/)
  assert.match(cartao, /Origem fiscal:\s*0 — Nacional\s*→\s*mudou para\s*4 — Nacional, processo produtivo básico/)
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0][6], { naturezaOperacao: 'Venda de mercadoria', cfop: '5405', ncm: '87116010', cest: '', origem: '4' })
})

test('a dica da origem diz de onde vem o padrão: da regra ou da ficha da moto (cenário 24)', async () => {
  const daRegra = comAbas({ tributacao: { ...tributacaoDoGrupo(), origemDaRegra: true } })
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => daRegra }
  const { container } = await abrirPainel()
  await irPara(container, 'Moto e tributação')
  const origem = container.querySelector<HTMLSelectElement>('select#tributacao-origem')
  assert.ok(origem, 'a origem fiscal é uma lista')
  await escolher(origem, '4')
  assert.match(painelDaAba(container)?.textContent ?? '', /Na regra: 0 — Nacional/)
})

test('"voltar" no campo desfaz só aquele campo e o tira do cartão (cenário 26)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container, click } = await abrirPainel()
  await editarTrib(container, 'cfop', '5405')
  await editarTrib(container, 'ncm', '87116010')
  await click(/^Voltar CFOP$/)
  assert.equal(entradaDe(container, 'cfop')?.value, '5102')
  assert.ok(document.activeElement === entradaDe(container, 'cfop'), 'o botão some, então o foco vai para o campo')
  assert.equal(entradaDe(container, 'ncm')?.value, '87116010', 'o outro campo fica como estava')
  assert.match(cartaoDoQueMudou(container)?.textContent ?? '', /1 campo/)
  await click(/^Voltar NCM$/)
  assert.equal(cartaoDoQueMudou(container), null)
  assert.equal(marcaDaAba(container, 'Moto e tributação', 'tem mudança'), null)
})

test('campo redigitado igual ao padrão, mesmo escrito de outro jeito, não conta e não vai no envio (cenário 26)', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container, click } = await abrirPainel()
  await editarTrib(container, 'cfop', '5405')
  assert.ok(cartaoDoQueMudou(container))
  await editarTrib(container, 'cfop', '5102')
  assert.equal(cartaoDoQueMudou(container), null)
  await editarTrib(container, 'ncm', '8711.60.00')
  assert.equal(cartaoDoQueMudou(container), null, 'o mesmo NCM com pontos não é mudança')
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0], ENVIO_DE_HOJE, 'sem mudança o pedido é o de hoje: nenhum argumento de tributação')
})

test('NCM com 7 dígitos: a frase aparece no campo, a aba leva a marca e o Emitir espera a correção (cenário 27)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container } = await abrirPainel()
  await marcarConferido(container)
  await editarTrib(container, 'ncm', '8711600')
  assert.match(painelDaAba(container)?.textContent ?? '', /NCM precisa ter 8 dígitos/)
  assert.equal(entradaDe(container, 'ncm')?.getAttribute('aria-invalid'), 'true')
  assert.ok(marcaDaAba(container, 'Moto e tributação', 'tem campo a corrigir'))
  assert.equal(cartaoDoQueMudou(container), null, 'campo inválido não entra no cartão')
  assert.equal(botao(container, /Transmitir teste/)?.disabled, true)
  assert.equal(container.querySelector('#motivo-emitir')?.textContent, 'Corrija antes de emitir: NCM.')
  await editarTrib(container, 'ncm', '87116010')
  assert.equal(marcaDaAba(container, 'Moto e tributação', 'tem campo a corrigir'), null)
  await marcarConferido(container)
  assert.equal(botao(container, /Transmitir teste/)?.disabled, false)
})

test('dois campos com erro: o motivo do Emitir lista os dois (cenário 27)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container } = await abrirPainel()
  await editarTrib(container, 'cfop', '12')
  await editarTrib(container, 'naturezaOperacao', '')
  assert.equal(container.querySelector('#motivo-emitir')?.textContent, 'Corrija antes de emitir: Natureza da operação e CFOP.')
})

test('um campo com erro não esconde a mudança do outro: o cartão lista o CFOP e o motivo cobra só o NCM (cenário 27)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container } = await abrirPainel()
  await editarTrib(container, 'cfop', '5405')
  await editarTrib(container, 'ncm', '1')
  assert.match(cartaoDoQueMudou(container)?.textContent ?? '', /1 campo/)
  assert.match(cartaoDoQueMudou(container)?.textContent ?? '', /CFOP/)
  assert.ok(marcaDaAba(container, 'Moto e tributação', 'tem campo a corrigir'), 'o erro vale mais que a mudança na marca da aba')
  assert.equal(marcaDaAba(container, 'Moto e tributação', 'tem mudança'), null)
  assert.equal(container.querySelector('#motivo-emitir')?.textContent, 'Corrija antes de emitir: NCM.')
})

test('CFOP 5 numa venda para outro estado: avisa no campo e no cartão e deixa emitir depois do Conferi (cenário 28)', async () => {
  const chamadas = pedidoDeTransmitir()
  const interestadual = comAbas({
    resumo: { ...previaSemRenave.resumo!, interestadual: true },
    tributacao: { ...tributacaoDoGrupo(), padrao: { ...tributacaoDoGrupo().padrao, cfop: '6108' } },
  })
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => interestadual }
  const { container, click } = await abrirPainel()
  const aviso = /CFOP 5 é de operação dentro do estado, mas o comprador é de outro estado\. A nota sai como operação interna e o DIFAL não entra nela\. Confira com o contador\./
  await irPara(container, 'Moto e tributação')
  assert.doesNotMatch(painelDaAba(container)?.textContent ?? '', aviso, 'o padrão da regra combina com o destino')
  await editarTrib(container, 'cfop', '5102')
  assert.match(painelDaAba(container)?.textContent ?? '', aviso)
  assert.match(cartaoDoQueMudou(container)?.textContent ?? '', aviso)
  await marcarConferido(container)
  assert.equal(botao(container, /Transmitir teste/)?.disabled, false, 'o aviso não bloqueia')
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0][6], { cfop: '5102' })
})

test('venda já faturada, mesmo para quem administra: a tributação segue só leitura (cenário 23)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas({ ambiente: 'Producao', jaFaturada: '123' }) }
  const { container } = await abrirPainel()
  await irPara(container, 'Moto e tributação')
  assert.equal(painelDaAba(container)?.querySelector('input, select, textarea'), null)
})

// ─── #842, PR3b: a edição segue com a nota depois da recusa ─────────────────────────────────────────────────────────────
const recusaNova: NotaResumo = { ...recusa478, id: 'nota-nova' }

test('recusa depois de emitir com a tributação editada: o cartão só leitura mostra a edição e "Salvar e reenviar" a leva no 8º argumento (cenário 21t)', async () => {
  const reenvios: unknown[][] = []
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas(),
    transmitirNfePropriaAction: async () => ({ ok: false, error: 'A SEFAZ recusou a nota', nota: recusaNova }),
    corrigirEReenviarNfAction: async (...args: unknown[]) => { reenvios.push(args); return { ok: true } } }
  const { container, click } = await abrirPainel()
  await editarTrib(container, 'ncm', '87116010')
  await marcarConferido(container)
  await click(/Transmitir teste/)
  const cartao = container.querySelector('[aria-label="Tributação alterada nesta nota"]')
  assert.ok(cartao, 'a recusa mostra a tributação que vai junto')
  assert.match(cartao.textContent ?? '', /vai junto no reenvio/)
  assert.match(cartao.textContent ?? '', /NCM:\s*87116000\s*→\s*mudou para\s*87116010/)
  assert.equal(cartao.querySelector('button, input, select, textarea'), null, 'só leitura')
  await click(/^Salvar e reenviar/)
  assert.equal(reenvios.length, 1)
  assert.equal(reenvios[0].length, 8)
  assert.deepEqual(reenvios[0][7], { ncm: '87116010' })
})

test('recusa sem edição: nenhum cartão e "Salvar e reenviar" manda os 7 argumentos de hoje (cenário 21t)', async () => {
  const reenvios: unknown[][] = []
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas(),
    transmitirNfePropriaAction: async () => ({ ok: false, error: 'A SEFAZ recusou a nota', nota: recusaNova }),
    corrigirEReenviarNfAction: async (...args: unknown[]) => { reenvios.push(args); return { ok: true } } }
  const { container, click } = await abrirPainel()
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.equal(container.querySelector('[aria-label="Tributação alterada nesta nota"]'), null)
  await click(/^Salvar e reenviar/)
  assert.equal(reenvios[0].length, 7)
})

test('"Reenviar" depois da recusa volta à conferência com a edição intacta, e o novo envio a leva (cenário 21t)', async () => {
  const envios: unknown[][] = []
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas(),
    transmitirNfePropriaAction: async (...args: unknown[]) => {
      envios.push(args)
      return envios.length === 1 ? { ok: false, error: 'A SEFAZ recusou a nota', nota: duplicidade({ id: 'nota-nova' }) } : { ok: true }
    } }
  const { container, click } = await abrirPainel()
  await editarTrib(container, 'ncm', '87116010')
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.ok(container.querySelector('[aria-label="Tributação alterada nesta nota"]'))
  await click(/^Reenviar/)
  assert.match(cartaoDoQueMudou(container)?.textContent ?? '', /NCM:\s*87116000\s*→\s*mudou para\s*87116010/)
  await irPara(container, 'Moto e tributação')
  assert.equal(entradaDe(container, 'ncm')?.value, '87116010')
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.equal(envios.length, 2)
  assert.deepEqual(envios[1][6], { ncm: '87116010' })
})

test('vendedor reabrindo a recusa: nenhum cartão de tributação e o reenvio vai sem edição (cenário 21t)', async () => {
  const reenvios: unknown[][] = []
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas({ tributacao: tributacaoDoGrupo(false), notas: [recusa478] }),
    corrigirEReenviarNfAction: async (...args: unknown[]) => { reenvios.push(args); return { ok: true } } }
  const { container, click } = await abrirPainel(false)
  assert.equal(container.querySelector('[aria-label="Tributação alterada nesta nota"]'), null)
  await click(/^Salvar e reenviar/)
  assert.equal(reenvios[0].length, 2, 'só a correção da IE, como hoje')
})

// ─── #842, PR3b: o rodapé não passa de 60% da janela e o Emitir não sai da vista (revisor PR3a r3, risco) ──────────────
test('o rodapé tem altura máxima e só a parte de cima rola (cartão, erro, "Emitir de outro jeito"); o motivo, o Conferi e o Emitir não estão dentro do que rola', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas(),
    transmitirNfePropriaAction: async () => ({ ok: false, error: 'A NG demorou a responder, tente de novo.' }) }
  const { container, click } = await abrirPainel(true, createElement('button', { type: 'button' }, 'Emitir de outro jeito (Bling ou nota já emitida)'))
  await editarTrib(container, 'cfop', '5405')
  await marcarConferido(container)
  await click(/Transmitir teste/)
  const emitir = botao(container, /Transmitir teste/)
  const conferi = container.querySelector<HTMLInputElement>('input[type=checkbox]')
  const rodape = rodapeDe(container)
  assert.ok(rodape && emitir && conferi)
  assert.ok(classesDe(rodape).includes('max-h-[60dvh]'), 'o rodapé tem teto de altura')
  assert.ok(!classesDe(rodape).includes('overflow-y-auto'), 'o rodapé em si não rola, senão o Emitir rolaria junto')
  const cartao = cartaoDoQueMudou(container)
  const rolagem = cartao?.closest<HTMLElement>('.overflow-y-auto')
  assert.ok(rolagem && rodape.contains(rolagem) && rolagem !== rodape, 'a parte de cima do rodapé é a que rola')
  assert.ok(classesDe(rolagem).includes('min-h-0'), 'ela encolhe primeiro quando o rodapé bate no teto')
  const motivo = container.querySelector('#motivo-emitir')
  assert.ok(motivo && rodape.contains(motivo) && !rolagem.contains(motivo), 'o motivo fica no rodapé, fora da parte que rola, para estar à vista junto do Emitir')
  assert.ok(rolagem.contains(container.querySelector('p.text-destructive')), 'o erro da NG rola')
  assert.ok([...rolagem.querySelectorAll('button')].some(b => /^Emitir de outro jeito/.test(b.textContent ?? '')), '"Emitir de outro jeito" rola')
  assert.ok(!rolagem.contains(emitir), 'o Emitir não está dentro do elemento que rola')
  assert.ok(!rolagem.contains(conferi), 'o Conferi não está dentro do elemento que rola')
  assert.ok(rodape.contains(emitir) && rodape.contains(conferi), 'o Conferi e o Emitir moram no rodapé, fora da parte que rola')
})

// ─── #842, PR3b, corretor r1: foco depois de "Desfazer", aviso do CFOP no campo, marca da aba sem depender só da cor ──────
const desfazerDe = (container: Element, rotulo: string) => botao(container, new RegExp(`^Desfazer ${rotulo}$`))

test('"Desfazer" no cartão leva o foco ao próximo "Desfazer"; sem próximo, ao anterior; sem cartão, ao Conferi', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container, click } = await abrirPainel()
  await editarTrib(container, 'naturezaOperacao', 'Venda de mercadoria')
  await editarTrib(container, 'cfop', '5405')
  await editarTrib(container, 'ncm', '87116010')
  await click(/^Desfazer CFOP$/)
  assert.ok(document.activeElement === desfazerDe(container, 'NCM'), 'desfez o do meio: o foco vai ao "Desfazer" que ficou no lugar dele')
  await click(/^Desfazer NCM$/)
  assert.ok(document.activeElement === desfazerDe(container, 'Natureza da operação'), 'desfez o último: o foco volta ao anterior')
  await click(/^Desfazer Natureza da operação$/)
  assert.equal(cartaoDoQueMudou(container), null)
  assert.ok(document.activeElement === container.querySelector('input[type=checkbox]'), 'o cartão sumiu: o foco vai ao Conferi')
})

test('"Desfazer" a observação, que fica no fim do cartão, leva o foco ao "Desfazer" anterior', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container, click } = await abrirPainel()
  await editarTrib(container, 'cfop', '5405')
  await irPara(container, 'Observação')
  await escreverObservacao(container, 'GARANTIA DA LOJA')
  await click(/^Desfazer Observação$/)
  assert.ok(document.activeElement === desfazerDe(container, 'CFOP'), 'o foco vai ao "Desfazer CFOP", que ficou como último do cartão')
})

test('"Voltar" no campo segue levando o foco ao campo, não ao cartão (guarda do foco do "Desfazer")', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container, click } = await abrirPainel()
  await editarTrib(container, 'cfop', '5405')
  await editarTrib(container, 'ncm', '87116010')
  await click(/^Voltar CFOP$/)
  assert.ok(document.activeElement === entradaDe(container, 'cfop'), 'o foco fica no campo')
})

test('CFOP com aviso: o aviso entra no aria-describedby do campo, junto com a dica e o erro', async () => {
  const interestadual = comAbas({
    resumo: { ...previaSemRenave.resumo!, interestadual: true },
    tributacao: { ...tributacaoDoGrupo(), padrao: { ...tributacaoDoGrupo().padrao, cfop: '6108' } },
  })
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => interestadual }
  const { container } = await abrirPainel()
  // O texto que o leitor de tela lê ao focar o campo: o de cada elemento citado em `aria-describedby`.
  const descricaoDe = (campo: string) => (entradaDe(container, campo)?.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean)
    .map(id => container.querySelector(`[id="${id}"]`)?.textContent ?? '').join(' | ')
  await irPara(container, 'Moto e tributação')
  assert.doesNotMatch(descricaoDe('cfop'), /CFOP 5 é de operação/, 'o padrão da regra combina com o destino: nada a avisar')
  await editarTrib(container, 'cfop', '5102')
  assert.match(descricaoDe('cfop'), /CFOP 5 é de operação dentro do estado, mas o comprador é de outro estado\. A nota sai como operação interna e o DIFAL não entra nela\. Confira com o contador\./, 'quem edita o CFOP ouve o aviso no campo')
  assert.match(descricaoDe('cfop'), /Na regra: 6108/, 'a dica do padrão também descreve o campo')
  assert.doesNotMatch(descricaoDe('cfop'), /Voltar/, 'o texto do botão "Voltar", que mora ao lado da dica, não entra na descrição do campo')
  assert.doesNotMatch(descricaoDe('ncm'), /CFOP 5/, 'o aviso é só do campo CFOP')
  await editarTrib(container, 'cfop', '12')
  assert.match(descricaoDe('cfop'), /CFOP precisa ter 4 números/, 'o erro continua descrevendo o campo')
  assert.doesNotMatch(descricaoDe('cfop'), /Voltar/, 'nem quando o campo está com erro')
})

// O ponto da marca da aba só tinha a cor para separar "a corrigir" de "mudou" (WCAG 1.4.1): agora o desenho também difere.
test('a marca da aba separa erro de mudança pelo desenho, não só pela cor, e os dois rótulos para leitor de tela seguem', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container } = await abrirPainel()
  await editarTrib(container, 'ncm', '1')
  await irPara(container, 'Observação')
  await escreverObservacao(container, 'GARANTIA DA LOJA')
  const erro = marcaDaAba(container, 'Moto e tributação', 'tem campo a corrigir')
  const mudanca = marcaDaAba(container, 'Observação', 'tem mudança')
  assert.ok(erro && mudanca)
  assert.notEqual(erro.innerHTML, '', 'a marca de erro desenha uma forma')
  assert.notEqual(mudanca.innerHTML, '', 'a marca de mudança desenha uma forma')
  assert.notEqual(erro.innerHTML, mudanca.innerHTML, 'as duas formas são diferentes')
  assert.equal(erro.getAttribute('role'), 'img')
  assert.equal(mudanca.getAttribute('role'), 'img')
})

// ─── #842, PR3c: com a chave ligada, a recusa da nota também vira abas ───────────────────────────────────────────────
// Chave desligada (`tributacao: null`) segue a tela de hoje, coberta pelos testes de recusa acima. As recusas abaixo vêm numa prévia com a chave.
const recusa210: NotaResumo = { ...recusa478, id: 'nota-210', motivoStatus: '210 - Rejeição: IE do destinatário inválida' }
const recusa806Abas: NotaResumo = { ...recusa478, id: 'nota-806', motivoStatus: '806 - Rejeição: Operação com ICMS-ST sem informação do CEST' }
const recusa209: NotaResumo = { ...recusa478, id: 'nota-209', motivoStatus: '209 - Rejeição: IE do emitente inválida' }
const denegada301: NotaResumo = { ...recusa478, id: 'nota-301', status: 'Denegada', motivoStatus: '301 - Uso denegado: Irregularidade fiscal do emitente' }
const denegada302: NotaResumo = { ...recusa478, id: 'nota-302', status: 'Denegada', motivoStatus: '302 - Uso denegado: Irregularidade fiscal do destinatário' }
const recusaEmAbas = (nota: NotaResumo, extra: Partial<Extract<PreviaNfe, { ok: true }>> = {}) => comAbas({ notas: [nota], ...extra })
const ciclomotorEmAbas = (nota: NotaResumo, extra: Partial<Extract<PreviaNfe, { ok: true }>> = {}) => recusaEmAbas(nota, {
  exigeRenave: true, renave: RENAVE_COMPLETO_FATURAMENTO_DIRETO, transporteAnterior: { modalidade: modalidade4, enderecoEntrega: entregaDoComprador }, ...extra,
})
const compradorPj = (indicador: string | null, numero: string | null) => ({
  ...previaSemRenave.correcao,
  comprador: { ...previaSemRenave.correcao.comprador, clienteCpf: '11222333000181', clienteNome: 'Comprador PJ', clienteIndicadorIe: indicador, clienteInscricaoEstadual: numero },
})
const registrarReenvios = () => {
  const chamadas: unknown[][] = []
  acoes = { ...acoes, corrigirEReenviarNfAction: async (...args: unknown[]) => { chamadas.push(args); return { ok: true } } }
  return chamadas
}
const faixaDaRecusa = (container: Element) => container.querySelector<HTMLElement>('[aria-label="Recusa da nota"]')
const tituloDaFaixa = (container: Element) => [...(faixaDaRecusa(container)?.querySelectorAll('p') ?? [])].find(p => /^A SEFAZ (recusou|bloqueou) esta nota$/.test(p.textContent ?? ''))
const motivoDoBotao = (container: Element) => container.querySelector('#motivo-emitir')?.textContent ?? ''
const semConferi = (container: Element) => container.querySelector('input[type=checkbox]') === null
const DICA_DA_IE = 'A SEFAZ recusou esta IE. Confira com o cliente.'

test('chave desligada, toda recusa: nenhuma aba e a tela de hoje, para quem administra e para quem não (cenário 31, guarda)', async () => {
  for (const administra of [true, false]) {
    acoes = { ...acoes, previsualizarNfePropriaAction: async () => ({ ...previaSemRenave, notas: [recusa237] }) }
    const { container } = await abrirPainel(administra)
    assert.equal(container.querySelectorAll('[role=tab]').length, 0)
    assert.ok(container.querySelector('#corr-doc'), 'o grupo Cliente de hoje')
    assert.ok(botao(container, /^Fechar$/), 'o Fechar de hoje')
    assert.match(container.textContent ?? '', administra ? /Salvar corrige também a venda nº 1 e a ficha fiscal da moto\./ : /Salvar corrige também a venda nº 1\./, 'a frase da tela de hoje não muda')
    await act(async () => root!.unmount())
    root = undefined
    document.body.replaceChildren()
  }
})

test('recusa 237, aux_adm: abre na aba Comprador com a faixa, a marca e os campos; sem Conferi; reenvia o comprador corrigido (cenário 32)', async () => {
  const chamadas = registrarReenvios()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa237) }
  const { container, click } = await abrirPainel()

  assert.deepEqual(nomesDasAbas(container), ['Venda', 'Comprador', 'Moto e tributação', 'Entrega', 'Observação'])
  const faixa = faixaDaRecusa(container)
  assert.ok(faixa, 'a faixa da recusa está na tela')
  assert.match(faixa.textContent ?? '', /A SEFAZ recusou esta nota/)
  assert.match(faixa.textContent ?? '', /Nota nº 650 · venda nº 1/)
  assert.match(faixa.textContent ?? '', /Por quê\? O CPF do cliente está errado\./)
  assert.match(faixa.textContent ?? '', /E o número 650\?/)
  assert.equal(abaAberta(container), 'Comprador')
  assert.ok(marcaDaAba(container, 'Comprador', 'tem campo a corrigir'), 'a SEFAZ apontou o comprador')
  assert.equal(container.querySelector<HTMLInputElement>('#corr-doc')?.closest('fieldset')?.disabled, false)
  assert.ok(semConferi(container), 'na recusa não há Conferi')
  assert.equal(botao(container, /^Fechar$/), undefined, 'o Fechar de hoje sai: o X, o Voltar e o Escape da janela fecham')
  assert.match(container.textContent ?? '', /Salvar corrige também os dados do comprador na venda nº 1\./)
  assert.doesNotMatch(container.textContent ?? '', /ficha fiscal da moto/)

  await digitar(container.querySelector<HTMLInputElement>('#corr-doc')!, '52998224725')
  await click(/^Salvar e reenviar nº 650/)
  assert.equal(chamadas.length, 1)
  assert.equal((chamadas[0][1] as { comprador: { clienteCpf: string } }).comprador.clienteCpf, '52998224725')
  assert.equal((chamadas[0][1] as { moto?: unknown }).moto, undefined, 'com a chave a ficha da moto não vai na correção: NCM e CEST mudam só na nota')
})

test('recusa 210 de PJ, vendedor: na aba Comprador só a IE é editável, com a dica vermelha até ela mudar; o reenvio leva só a correção (cenário 33)', async () => {
  const chamadas = registrarReenvios()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa210, { tributacao: tributacaoDoGrupo(false), correcao: compradorPj('contribuinte', '123456') }) }
  const { container, click } = await abrirPainel(false)

  assert.equal(abaAberta(container), 'Comprador')
  assert.equal(container.querySelector<HTMLInputElement>('#corr-doc')?.closest('fieldset')?.disabled, true, 'o resto do cadastro é da administração')
  const ie = container.querySelector<HTMLInputElement>('#corr-ie')
  assert.ok(ie, 'o número da IE aparece')
  assert.equal(ie.closest('fieldset:disabled'), null, 'a IE é editável')
  const dica = [...container.querySelectorAll('p')].find(p => p.textContent === DICA_DA_IE)
  assert.ok(dica?.id, 'a dica da IE está na tela')
  assert.ok((ie.getAttribute('aria-describedby') ?? '').split(' ').includes(dica.id), 'a dica descreve o campo da IE')
  assert.match(container.textContent ?? '', /Salvar corrige também os dados do comprador na venda nº 1\./)
  assert.doesNotMatch(container.textContent ?? '', /ficha fiscal/)

  await digitar(ie, '999')
  assert.ok(![...container.querySelectorAll('p')].some(p => p.textContent === DICA_DA_IE), 'mudada a IE, a dica some')
  assert.equal(marcaDaAba(container, 'Comprador', 'tem campo a corrigir'), null, 'e a marca da aba também (P4)')
  await click(/^Salvar e reenviar nº 650/)
  assert.equal(chamadas[0].length, 2, 'o reenvio do vendedor leva só a correção')
  assert.equal((chamadas[0][1] as { comprador: { clienteInscricaoEstadual: string } }).comprador.clienteInscricaoEstadual, '999')
})

test('recusa 237 não leva a dica da IE: ela é só dos códigos que apontam a IE (210, 728 e 690) (cenário 33)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa237, { correcao: compradorPj('contribuinte', '123456') }) }
  const { container } = await abrirPainel()
  assert.equal(abaAberta(container), 'Comprador')
  assert.ok(container.querySelector('#corr-ie'), 'a IE está na aba')
  assert.ok(![...container.querySelectorAll('p')].some(p => p.textContent === DICA_DA_IE))
})

test('denegada 302, vendedor: a aba Comprador pergunta pela IE, o botão espera a resposta e o motivo diz o que falta; envia o indicador (cenário 34)', async () => {
  const chamadas = registrarReenvios()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(denegada302, { tributacao: tributacaoDoGrupo(false), correcao: compradorPj(null, null) }) }
  const { container, click } = await abrirPainel(false)

  assert.equal(abaAberta(container), 'Comprador')
  assert.match(container.textContent ?? '', /O cliente tem Inscrição Estadual\?/)
  assert.match(faixaDaRecusa(container)?.textContent ?? '', /A SEFAZ bloqueou esta nota/)
  assert.ok(marcaDaAba(container, 'Comprador', 'tem campo a corrigir'))
  assert.equal(botao(container, /^Salvar e emitir a nova nota/)?.disabled, true)
  assert.match(motivoDoBotao(container), /Diga se o cliente tem Inscrição Estadual\./)
  assert.equal(botao(container, /^Salvar e emitir a nova nota/)?.getAttribute('aria-describedby'), 'motivo-emitir')

  await clicar(container.querySelector('input[name=corr-ie-indicador][value=nao_contribuinte]'))
  assert.equal(botao(container, /^Salvar e emitir a nova nota/)?.disabled, false)
  assert.equal(motivoDoBotao(container), '')
  await click(/^Salvar e emitir a nova nota/)
  assert.equal(chamadas[0].length, 2)
  assert.deepEqual(chamadas[0][1], { ieComprador: { clienteIndicadorIe: 'nao_contribuinte', clienteInscricaoEstadual: null } })
})

test('recusa 806 (CEST), aux_adm: sem o grupo da ficha, o CEST se corrige na Tributação e o reenvio leva o CEST no 8º argumento, sem `moto` na correção (cenário 13)', async () => {
  const chamadas = registrarReenvios()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa806Abas) }
  const { container, click } = await abrirPainel()

  assert.equal(abaAberta(container), 'Moto e tributação')
  assert.ok(marcaDaAba(container, 'Moto e tributação', 'tem campo a corrigir'))
  assert.equal(marcaDaAba(container, 'Comprador', 'tem campo a corrigir'), null)
  assert.doesNotMatch(painelDaAba(container)?.textContent ?? '', /Ficha fiscal da moto/)
  assert.equal(container.querySelector('#corr-cest'), null, 'a ficha não se corrige pela recusa')
  assert.match(painelDaAba(container)?.textContent ?? '', /Corrigir aqui/)
  assert.match(container.textContent ?? '', /Salvar corrige também os dados do comprador na venda nº 1\./)
  assert.doesNotMatch(container.textContent ?? '', /ficha fiscal da moto/)
  await click(/^Corrigir em Moto e tributação/)
  assert.equal(document.activeElement?.id, 'tributacao-cest', 'o foco vai ao campo que a SEFAZ apontou')

  await digitar(entradaDe(container, 'cest')!, '2600100')
  await click(/^Salvar e reenviar nº 650/)
  assert.equal(chamadas[0].length, 8)
  assert.equal(correcaoDoEnvio(chamadas[0]).moto, undefined)
  assert.deepEqual(chamadas[0][7], { cest: '2600100' })
})

test('recusa 806 depois de editar o NCM na tributação: o campo traz o NCM editado, o cartão o lista e o reenvio o leva no 8º argumento (cenário 13b)', async () => {
  const chamadas: unknown[][] = []
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas(),
    transmitirNfePropriaAction: async () => ({ ok: false, error: 'A SEFAZ recusou a nota', nota: { ...recusa806Abas, id: 'nota-806-nova' } }),
    corrigirEReenviarNfAction: async (...args: unknown[]) => { chamadas.push(args); return { ok: true } } }
  const { container, click } = await abrirPainel()
  await editarTrib(container, 'ncm', '87116010')
  await marcarConferido(container)
  await click(/Transmitir teste/)

  assert.equal(abaAberta(container), 'Moto e tributação')
  assert.equal(entradaDe(container, 'ncm')?.value, '87116010', 'o campo mostra o valor que vai, não o padrão')
  assert.doesNotMatch(painelDaAba(container)?.textContent ?? '', /Ficha fiscal da moto|a ficha muda para as próximas/)
  assert.match(container.querySelector('[aria-label="Tributação alterada nesta nota"]')?.textContent ?? '', /NCM:\s*87116000\s*→\s*mudou para\s*87116010/)
  await click(/^Salvar e reenviar/)
  assert.equal(chamadas[0].length, 8)
  assert.equal(correcaoDoEnvio(chamadas[0]).moto, undefined)
  assert.deepEqual(chamadas[0][7], { ncm: '87116010' })
})

test('recusa 841 de ciclomotor, aux_adm: o RENAVE completo está na aba Moto e tributação, campo vazio liga o motivo e o reenvio leva o corrigido (cenário 36)', async () => {
  const chamadas = registrarReenvios()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => ciclomotorEmAbas(recusa841, { renave: { ...RENAVE_COMPLETO_FATURAMENTO_DIRETO, numeroMotor: '' } }) }
  const { container, click } = await abrirPainel()

  assert.equal(abaAberta(container), 'Moto e tributação')
  assert.ok(marcaDaAba(container, 'Moto e tributação', 'tem campo a corrigir'))
  assert.ok(container.querySelector('select#renave-tipoCombustivel'), 'o RENAVE inteiro está na aba')
  assert.equal(botao(container, /^Salvar e reenviar nº 9/)?.disabled, true)
  assert.match(motivoDoBotao(container), /Falta 1 campo nos dados do veículo: preencha na aba Moto e tributação\./)
  assert.doesNotMatch(motivoDoBotao(container), /etapa/)
  assert.equal(botao(container, /^Salvar e reenviar nº 9/)?.getAttribute('aria-describedby'), 'motivo-emitir')

  await digitar(container.querySelector<HTMLInputElement>('#renave-numeroMotor')!, 'M123')
  await trocar(container.querySelector<HTMLSelectElement>('select#renave-tipoCombustivel')!, '06')
  assert.equal(botao(container, /^Salvar e reenviar nº 9/)?.disabled, false)
  await click(/^Salvar e reenviar nº 9/)
  assert.deepEqual(chamadas[0][2], { ...RENAVE_COMPLETO_FATURAMENTO_DIRETO, numeroMotor: 'M123', tipoCombustivel: '06' })
})

test('recusa 842 depois do reenvio mantém o RENAVE digitado, e a aba Entrega leva o frete só para quem administra (cenário 36)', async () => {
  const nova: NotaResumo = { ...recusa841, id: 'nota-841-b', motivoStatus: '842 - Rejeição: Código da espécie de Veículo inexistente' }
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => ciclomotorEmAbas(recusa841),
    corrigirEReenviarNfAction: async () => ({ ok: false, error: 'recusada de novo', nota: nova }) }
  const { container, click } = await abrirPainel()
  await trocar(container.querySelector<HTMLSelectElement>('select#renave-tipoCombustivel')!, '06')
  await click(/^Salvar e reenviar nº 9/)
  assert.match(faixaDaRecusa(container)?.textContent ?? '', /espécie/)
  assert.equal(container.querySelector<HTMLSelectElement>('select#renave-tipoCombustivel')?.value, '06')

  await irPara(container, 'Entrega')
  assert.equal(container.querySelectorAll('select#modalidade-frete').length, 1, 'o frete está na aba, não acima dela')
  assert.equal(container.querySelector<HTMLSelectElement>('select#modalidade-frete')?.value, modalidade4)
})

test('recusa de ciclomotor, vendedor: a aba Entrega não traz o formulário do frete, porque o reenvio dele não manda transporte (cenário 36)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => ciclomotorEmAbas(recusa237, { tributacao: tributacaoDoGrupo(false) }) }
  const { container } = await abrirPainel(false)
  await irPara(container, 'Entrega')
  assert.equal(container.querySelector('select#modalidade-frete'), null)
  assert.match(painelDaAba(container)?.textContent ?? '', /peça à administração/)
})

test('recusa 237 com a UF trocada para SP: a aba DIFAL aparece, o botão espera a alíquota e o reenvio a leva no 6º argumento (cenário 37)', async () => {
  const chamadas = registrarReenvios()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa237) }
  const { container, click } = await abrirPainel()
  assert.ok(!nomesDasAbas(container).includes('DIFAL'))

  await digitar(container.querySelector<HTMLInputElement>('#corr-uf')!, 'SP')
  assert.ok(nomesDasAbas(container).includes('DIFAL'), 'a UF corrigida tornou a venda interestadual')
  assert.ok(marcaDaAba(container, 'DIFAL', 'tem campo a corrigir'))
  assert.equal(botao(container, /^Salvar e reenviar/)?.disabled, true)
  assert.match(motivoDoBotao(container), /alíquota interna/)
  await irPara(container, 'DIFAL')
  await digitar(campoDifal(container, 'aliquotaInterna')!, '12')
  assert.equal(botao(container, /^Salvar e reenviar/)?.disabled, false)
  await click(/^Salvar e reenviar/)
  assert.deepEqual(chamadas[0][5], { aliquotaInterna: '12', fcp: '' })
})

test('recusa 237 com a UF de SP trazida de volta para MG: a aba DIFAL some e o reenvio não leva DIFAL (cenário 37)', async () => {
  const chamadas = registrarReenvios()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa237, { exigeDifal: true, correcao: compradorEm('SP') }) }
  const { container, click } = await abrirPainel()
  assert.ok(nomesDasAbas(container).includes('DIFAL'))
  assert.equal(botao(container, /^Salvar e reenviar/)?.disabled, true)

  await digitar(container.querySelector<HTMLInputElement>('#corr-uf')!, 'MG')
  assert.ok(!nomesDasAbas(container).includes('DIFAL'))
  assert.equal(botao(container, /^Salvar e reenviar/)?.disabled, false)
  await click(/^Salvar e reenviar/)
  assert.equal(chamadas[0][5], null)
})

test('recusa de empresa (209) com DIFAL, aux_adm: a aba DIFAL e a Observação são só leitura, sem "peça à administração" (cenário 38, P5)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa209, { exigeDifal: true, correcao: compradorEm('SP') }) }
  const { container } = await abrirPainel()
  assert.equal(abaAberta(container), 'Venda')
  await irPara(container, 'DIFAL')
  assert.equal(campoDifal(container, 'aliquotaInterna'), null)
  assert.equal(valorDa(container, 'Alíquota interna'), '—')
  assert.doesNotMatch(painelDaAba(container)?.textContent ?? '', /peça à administração/)
  await irPara(container, 'Observação')
  assert.equal(caixaDaObservacao(container), null)
  assert.match(painelDaAba(container)?.textContent ?? '', /GARANTIA PADRAO/)
  assert.doesNotMatch(painelDaAba(container)?.textContent ?? '', /peça à administração/)
})

test('recusa 209 (empresa): a faixa traz os passos de hoje e "Reenviar nº 650" volta à conferência em abas, sem faixa e com a edição da tributação (cenário 38)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas({ podeConfigurarFiscal: true }),
    transmitirNfePropriaAction: async () => ({ ok: false, error: 'A SEFAZ recusou a nota', nota: { ...recusa209, id: 'nota-209-nova' } }) }
  const { container, click } = await abrirPainel()
  await editarTrib(container, 'ncm', '87116010')
  await marcarConferido(container)
  await click(/Transmitir teste/)

  assert.deepEqual(passosDe(container), ['Corrija em Admin › Notas fiscais (configuração fiscal do grupo).', 'Depois, volte aqui e reenvie.'])
  assert.ok(faixaDaRecusa(container)?.querySelector('a[href="/admin/notas-fiscais"]'), 'o link só vale para quem configura o fiscal')
  assert.equal(marcaDaAba(container, 'Comprador', 'tem campo a corrigir'), null, 'a recusa de empresa não aponta campo da venda')
  await click(/^Reenviar nº 650/)
  assert.equal(faixaDaRecusa(container), null)
  assert.match(cartaoDoQueMudou(container)?.textContent ?? '', /NCM:\s*87116000\s*→\s*mudou para\s*87116010/)
})

test('recusa 539 (duplicidade): os 4 passos de quem grava a numeração e o link vêm na faixa; quem não grava pede ao Admin Geral (cenário 38)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(duplicidade({ id: 'nota-539' }), SO_O_ADMIN) }
  const { container } = await abrirPainel()
  assert.equal(passosDe(container).length, 4)
  assert.ok(faixaDaRecusa(container)?.querySelector('a[href="/admin/notas-fiscais"]'))
  assert.match(faixaDaRecusa(container)?.textContent ?? '', /Já é de outra nota/)
  assert.equal(botao(container, /^Reenviar nº 650/)?.disabled, false)
  await act(async () => root!.unmount())
  root = undefined
  document.body.replaceChildren()

  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(duplicidade({ id: 'nota-539' }), { tributacao: tributacaoDoGrupo(false) }) }
  const vendedor = await abrirPainel(false)
  assert.equal(passosDe(vendedor.container).length, 3)
  assert.equal(faixaDaRecusa(vendedor.container)?.querySelector('a'), null)
})

for (const [quem, nota] of [['empresa', recusa209], ['duplicidade', duplicidade({ id: 'nota-539' })]] as const) {
  for (const [venda, extra] of [['exige DIFAL', { exigeDifal: true, correcao: compradorEm('SP') }], ['tem ano da nota', { nfAnoRevisao: true }]] as const) {
    test(`recusa de ${quem}, vendedor, venda que ${venda}: o Reenviar fica desligado e o motivo manda pedir à administração (cenário 38)`, async () => {
      acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(nota, { tributacao: tributacaoDoGrupo(false), ...extra }) }
      const { container } = await abrirPainel(false)
      assert.equal(botao(container, /^Reenviar/)?.disabled, true)
      assert.match(motivoDoBotao(container), /Peça à administração/)
      assert.ok(semConferi(container))
    })
  }
}

test('denegada 301 (empresa): a faixa diz que a SEFAZ bloqueou, que o número não volta, e "Emitir a nova nota" volta à conferência (cenário 39)', async () => {
  let cargas = 0
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => { cargas += 1; return cargas === 1 ? recusaEmAbas(denegada301) : comAbas() } }
  const { container, click } = await abrirPainel()
  assert.match(tituloDaFaixa(container)?.textContent ?? '', /A SEFAZ bloqueou esta nota/)
  assert.match(faixaDaRecusa(container)?.textContent ?? '', /Fica bloqueado e não volta/)
  assert.equal(abaAberta(container), 'Venda')
  await click(/^Emitir a nova nota/)
  assert.equal(faixaDaRecusa(container), null)
  assert.equal(cargas, 2)
  assert.ok(botao(container, /Transmitir teste/))
})

test('foco: ao abrir com a recusa e ao voltar recusada do Emitir, o foco vai ao título da faixa (cenário 40)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa237) }
  const aberta = await abrirPainel()
  const titulo = tituloDaFaixa(aberta.container)
  assert.ok(titulo, 'a faixa tem título')
  assert.equal(titulo.getAttribute('tabindex'), '-1')
  assert.equal(document.activeElement, titulo)
  await act(async () => root!.unmount())
  root = undefined
  document.body.replaceChildren()

  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas(),
    transmitirNfePropriaAction: async () => ({ ok: false, error: 'A SEFAZ recusou a nota', nota: recusaNova }) }
  const { container, click } = await abrirPainel()
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.ok(tituloDaFaixa(container))
  assert.equal(document.activeElement, tituloDaFaixa(container))
})

test('"Corrigir em ..." na faixa abre a aba apontada e põe o foco no primeiro campo dela (cenário 40)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa478) }
  const { container, click } = await abrirPainel()
  assert.equal(abaAberta(container), 'Comprador')
  assert.ok(marcaDaAba(container, 'Comprador', 'tem campo a corrigir'))
  assert.ok(marcaDaAba(container, 'Moto e tributação', 'tem campo a corrigir'))
  await click(/^Corrigir em Moto e tributação/)
  assert.equal(abaAberta(container), 'Moto e tributação')
  assert.equal(document.activeElement?.id, 'tributacao-naturezaOperacao', 'sem campo apontado (código desconhecido), o foco vai ao primeiro da Tributação')
  await click(/^Corrigir em Comprador/)
  assert.equal(abaAberta(container), 'Comprador')
  assert.equal(document.activeElement?.id, 'corr-doc')
})

test('a marca da aba some quando a pessoa muda um campo do grupo apontado; a do RENAVE incompleto fica até resolver (cenário 41)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => ciclomotorEmAbas(recusa237, { renave: { ...RENAVE_COMPLETO_FATURAMENTO_DIRETO, numeroMotor: '' } }) }
  const { container } = await abrirPainel()
  assert.ok(marcaDaAba(container, 'Comprador', 'tem campo a corrigir'))
  assert.ok(marcaDaAba(container, 'Moto e tributação', 'tem campo a corrigir'), 'o RENAVE incompleto trava o botão')
  await digitar(container.querySelector<HTMLInputElement>('#corr-doc')!, '52998224725')
  assert.equal(marcaDaAba(container, 'Comprador', 'tem campo a corrigir'), null)
  assert.ok(marcaDaAba(container, 'Moto e tributação', 'tem campo a corrigir'))
  await digitar(container.querySelector<HTMLInputElement>('#corr-doc')!, '35281765043')
  assert.ok(marcaDaAba(container, 'Comprador', 'tem campo a corrigir'), 'voltando ao valor de antes, a SEFAZ ainda aponta o campo')
})

const botoesCorrigirEm = (container: Element) => [...(faixaDaRecusa(container)?.querySelectorAll('button') ?? [])].filter(b => /^Corrigir em /.test(b.textContent ?? ''))
const PEDE_A_ADMINISTRACAO = 'Para corrigir, peça à administração.'

test('vendedor sem campo para o grupo apontado (806 da moto, 841 do veículo, 237 de PF): a faixa pede à administração em vez de oferecer "Corrigir em ..." (cenário 40)', async () => {
  const semTributacaoEditavel = { tributacao: tributacaoDoGrupo(false) }
  const casos: [string, Extract<PreviaNfe, { ok: true }>][] = [
    ['806', recusaEmAbas(recusa806Abas, semTributacaoEditavel)],
    ['841', ciclomotorEmAbas(recusa841, semTributacaoEditavel)],
    ['237 de PF', recusaEmAbas(recusa237, semTributacaoEditavel)],
  ]
  for (const [codigo, previa] of casos) {
    acoes = { ...acoes, previsualizarNfePropriaAction: async () => previa }
    const { container } = await abrirPainel(false)
    assert.equal(botoesCorrigirEm(container).length, 0, `${codigo}: sem botão que leva a um campo que o vendedor não tem`)
    assert.ok(faixaDaRecusa(container)?.textContent?.includes(PEDE_A_ADMINISTRACAO), `${codigo}: a faixa pede à administração`)
    await act(async () => root!.unmount())
    root = undefined
    document.body.replaceChildren()
  }
})

test('quem tem campo para o grupo apontado segue com "Corrigir em ...", sem pedir à administração: admin em 806 e vendedor em 210 de PJ (cenário 40)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa806Abas) }
  const admin = await abrirPainel()
  assert.deepEqual(botoesCorrigirEm(admin.container).map(b => b.textContent), ['Corrigir em Moto e tributação'])
  assert.ok(!faixaDaRecusa(admin.container)?.textContent?.includes(PEDE_A_ADMINISTRACAO))
  await act(async () => root!.unmount())
  root = undefined
  document.body.replaceChildren()

  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa210, { tributacao: tributacaoDoGrupo(false), correcao: compradorPj('contribuinte', '123456') }) }
  const vendedor = await abrirPainel(false)
  assert.deepEqual(botoesCorrigirEm(vendedor.container).map(b => b.textContent), ['Corrigir em Comprador'])
  assert.ok(!faixaDaRecusa(vendedor.container)?.textContent?.includes(PEDE_A_ADMINISTRACAO))
  await vendedor.click(/^Corrigir em Comprador/)
  assert.equal(document.activeElement?.id, 'corr-ind-ie', 'o foco vai ao primeiro campo que o vendedor edita: a IE')
})

test('2ª recusa de RENAVE com o RENAVE já mexido na 1ª: a aba Moto leva a marca e o "Corrigir em ..." da recusa atual, e a marca some ao mexer de novo (cenário 41)', async () => {
  const nova: NotaResumo = { ...recusa841, id: 'nota-841-b', motivoStatus: '842 - Rejeição: Código da espécie de Veículo inexistente' }
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => ciclomotorEmAbas(recusa841),
    corrigirEReenviarNfAction: async () => ({ ok: false, error: 'recusada de novo', nota: nova }) }
  const { container, click } = await abrirPainel()
  assert.ok(marcaDaAba(container, 'Moto e tributação', 'tem campo a corrigir'), 'na 1ª recusa a marca está lá')
  await trocar(container.querySelector<HTMLSelectElement>('select#renave-tipoCombustivel')!, '06')
  assert.equal(marcaDaAba(container, 'Moto e tributação', 'tem campo a corrigir'), null, 'mexido o RENAVE, a marca da 1ª recusa some')
  await click(/^Salvar e reenviar nº 9/)

  assert.match(faixaDaRecusa(container)?.textContent ?? '', /espécie/)
  assert.equal(container.querySelector<HTMLSelectElement>('select#renave-tipoCombustivel')?.value, '06', 'o RENAVE digitado ficou')
  assert.ok(marcaDaAba(container, 'Moto e tributação', 'tem campo a corrigir'), 'a SEFAZ apontou o veículo de novo: a marca volta')
  assert.deepEqual(botoesCorrigirEm(container).map(b => b.textContent), ['Corrigir em Moto e tributação'])
  await trocar(container.querySelector<HTMLSelectElement>('select#renave-tipoCombustivel')!, '07')
  assert.equal(marcaDaAba(container, 'Moto e tributação', 'tem campo a corrigir'), null, 'mexido de novo, a marca da 2ª recusa some')
  assert.equal(botoesCorrigirEm(container).length, 0)
})

test('erro da correção sem nota: a frase aparece no rodapé com role=alert e o botão volta a ligar (cenário 42)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa237),
    corrigirEReenviarNfAction: async () => ({ ok: false, error: 'A venda mudou: recarregue a tela.' }) }
  const { container, click } = await abrirPainel()
  await click(/^Salvar e reenviar nº 650/)
  const alerta = [...container.querySelectorAll('[role=alert]')].find(a => a.textContent === 'A venda mudou: recarregue a tela.')
  assert.ok(alerta, 'a frase do erro está num role=alert')
  assert.equal(alerta.closest('[aria-label="Recusa da nota"]'), null, 'fora da faixa')
  assert.ok(abaDe(container, 'Comprador'), 'a recusa segue em abas')
  assert.ok(alerta.closest('.sticky'), 'o erro mora no rodapé preso')
  assert.equal(botao(container, /^Salvar e reenviar nº 650/)?.disabled, false)
})

// ─── #991 nas abas: a recusa em abas parte do cadastro que o reenvio gravou e trava quando a releitura da prévia falha ────────────────
test('chave ligada, CPF corrigido na 237 e a mesma nota volta com a 806: a aba Comprador traz o CPF gravado e o próximo reenvio o leva (#991)', async () => {
  const { envios } = servidorQueGravaNoReenvio(comAbas(), recusa237, [recusa806Abas])
  const { container, click } = await abrirPainel()
  await irPara(container, 'Comprador')
  await digitar(campo(container, 'corr-doc')!, '52998224725')
  await click(/^Salvar e reenviar/)
  assert.match(faixaDaRecusa(container)?.textContent ?? '', /CEST/)
  await irPara(container, 'Comprador')
  assert.equal(campo(container, 'corr-doc')?.value, '52998224725')
  await click(/^Salvar e reenviar/)
  assert.equal(envios.length, 2)
  assert.equal(correcaoDoEnvio(envios[1]).comprador?.clienteCpf, '52998224725')
})

test('chave ligada, reenvio com a tributação editada e a nota volta recusada: a prévia é relida e o reenvio seguinte ainda leva a edição (#991, #842)', async () => {
  let leituras = 0
  const reenvios: unknown[][] = []
  acoes = { ...acoes,
    previsualizarNfePropriaAction: async () => { leituras++; return comAbas() },
    transmitirNfePropriaAction: async () => ({ ok: false, error: 'A SEFAZ recusou a nota', nota: recusa806Abas }),
    corrigirEReenviarNfAction: async (...args: unknown[]) => { reenvios.push(args); return { ok: false, error: 'recusada de novo', nota: { ...recusa806Abas, id: 'nota-806-nova' } } } }
  const { container, click } = await abrirPainel()
  await editarTrib(container, 'ncm', '87116010')
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.equal(leituras, 2, 'a recusa do envio relê a prévia')
  await click(/^Salvar e reenviar/)
  assert.equal(leituras, 3, 'a recusa do reenvio com edição relê a prévia')
  assert.deepEqual(reenvios[0][7], { ncm: '87116010' })
  await click(/^Salvar e reenviar/)
  assert.deepEqual(reenvios[1][7], { ncm: '87116010' }, 'a edição da tributação sobrevive à releitura')
})

// ─── #846: a nota recusada reabre com a tributação que foi editada ─────────────────────────────────────────────────────
// O servidor devolve `tributacaoAnterior` (a edição guardada na recusa em aberto); a abertura a põe no rascunho, uma vez.
const EDITADA_ANTES = { cfop: '6102' }
const cartaoDaRecusa = (container: Element) => container.querySelector('[aria-label="Tributação alterada nesta nota"]')

test('reabrir a recusa editada, quem administra: a aba Moto mostra o valor editado, o cartão diz "vai junto no reenvio" e "Salvar e reenviar" o leva (cenário 13)', async () => {
  const reenvios = registrarReenvios()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa478, { tributacaoAnterior: EDITADA_ANTES }) }
  const { container, click } = await abrirPainel()
  assert.match(cartaoDaRecusa(container)?.textContent ?? '', /vai junto no reenvio/)
  assert.match(cartaoDaRecusa(container)?.textContent ?? '', /CFOP:\s*5102\s*→\s*mudou para\s*6102/)
  await irPara(container, 'Moto e tributação')
  assert.equal(entradaDe(container, 'cfop')?.value, '6102', 'o campo do CFOP, que quem administra edita na recusa (#847), vem com o editado')
  await click(/^Salvar e reenviar/)
  assert.equal(reenvios[0].length, 8)
  assert.deepEqual(reenvios[0][7], EDITADA_ANTES)
})

test('reabrir a recusa editada, ir à conferência e desfazer: o cartão some e o envio sai sem o argumento da tributação (cenário 14)', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(duplicidade(), { tributacaoAnterior: EDITADA_ANTES }) }
  const { container, click } = await abrirPainel()
  await click(/^Reenviar/)
  assert.match(cartaoDoQueMudou(container)?.textContent ?? '', /CFOP:\s*5102\s*→\s*mudou para\s*6102/)
  await click(/^Desfazer CFOP$/)
  assert.equal(cartaoDoQueMudou(container), null)
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0], ENVIO_DE_HOJE)
})

test('a edição guardada com um campo que já é o padrão de hoje: o cartão e o reenvio levam só o que ainda difere (cenário 15)', async () => {
  const reenvios = registrarReenvios()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa478, { tributacaoAnterior: { cfop: '5102', ncm: '87116010' } }) }
  const { container, click } = await abrirPainel()
  assert.match(cartaoDaRecusa(container)?.textContent ?? '', /NCM:\s*87116000\s*→\s*mudou para\s*87116010/)
  assert.doesNotMatch(cartaoDaRecusa(container)?.textContent ?? '', /CFOP/)
  await click(/^Salvar e reenviar/)
  assert.deepEqual(reenvios[0][7], { ncm: '87116010' })
})

test('reabrir a recusa 678 com o CFOP editado, quem administra: a marca da aba e o selo seguem até a pessoa mudar o CFOP que foi recusado (#846, #847)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa678, { ...SO_O_ADMIN, tributacaoAnterior: EDITADA_ANTES }) }
  const { container } = await abrirPainel()
  assert.equal(abaAberta(container), 'Moto e tributação')
  assert.equal(entradaDe(container, 'cfop')?.value, '6102', 'a recusa reabre com o CFOP que foi enviado')
  assert.ok(marcaDaAba(container, 'Moto e tributação', 'tem campo a corrigir'), 'o CFOP enviado e recusado ainda é o da nota')
  assert.match(textoDa(painelDaAba(container)), /Tributação\s*Corrigir aqui/)

  await digitar(entradaDe(container, 'cfop')!, '5405')
  assert.equal(marcaDaAba(container, 'Moto e tributação', 'tem campo a corrigir') ?? null, null, 'mudou o CFOP recusado: a marca sai')
  assert.doesNotMatch(textoDa(painelDaAba(container)), /Corrigir aqui/)
})

test('vendedor reabre a recusa editada: a aba Moto mostra o valor editado, sem cartão, e o reenvio vai só com a correção (cenário 16)', async () => {
  const reenvios = registrarReenvios()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa478, { tributacao: tributacaoDoGrupo(false), tributacaoAnterior: { ncm: '87116010' } }) }
  const { container, click } = await abrirPainel(false)
  assert.equal(cartaoDaRecusa(container), null)
  await irPara(container, 'Moto e tributação')
  assert.equal(valorDa(container, 'NCM'), '87116010')
  await click(/^Salvar e reenviar/)
  assert.equal(reenvios[0].length, 2, 'só a correção da IE: o servidor reaplica a edição')
})

test('vendedor volta à conferência com a recusa ainda aberta: a aba Moto mostra o valor que o servidor vai reaplicar, e o envio sai sem tributação (cenário 16)', async () => {
  const chamadas = pedidoDeTransmitir()
  const empresa: NotaResumo = { ...recusa478, motivoStatus: '209 - Rejeição: dado da empresa' }
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(empresa, { tributacao: tributacaoDoGrupo(false), tributacaoAnterior: { ncm: '87116010' } }) }
  const { container, click } = await abrirPainel(false)
  await click(/^Reenviar/)
  await irPara(container, 'Moto e tributação')
  assert.equal(valorDa(container, 'NCM'), '87116010')
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0], ENVIO_DE_HOJE)
})

test('o reenvio volta recusado e a prévia relida traz outra edição: o que foi digitado não é sobrescrito (cenário 17, guarda)', async () => {
  let leituras = 0
  const reenvios: unknown[][] = []
  acoes = { ...acoes,
    previsualizarNfePropriaAction: async () => { leituras++; return leituras === 1 ? comAbas() : comAbas({ tributacaoAnterior: EDITADA_ANTES }) },
    transmitirNfePropriaAction: async () => ({ ok: false, error: 'A SEFAZ recusou a nota', nota: recusa806Abas }),
    corrigirEReenviarNfAction: async (...args: unknown[]) => { reenvios.push(args); return { ok: true } } }
  const { container, click } = await abrirPainel()
  await editarTrib(container, 'ncm', '87116010')
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.equal(leituras, 2, 'a recusa do envio relê a prévia')
  await click(/^Salvar e reenviar/)
  assert.deepEqual(reenvios[0][7], { ncm: '87116010' })
})

// Achado do bot no PR da #846: quem não edita lê a tributação da prévia, não de um rascunho que só foi semeado na abertura. O servidor reaplica a
// edição guardada da recusa em aberto, e a prévia relida (recusa nova, "Reenviar") traz a que ele vai reaplicar.
test('vendedor reenvia, a nota volta recusada e a prévia relida traz outra edição: a aba Moto mostra a nova (achado do bot)', async () => {
  const base = comAbas({ tributacao: tributacaoDoGrupo(false), tributacaoAnterior: { ncm: '87116010' } })
  servidorQueGravaNoReenvio(base, recusa478, [recusa806Abas], leitura => (leitura >= 2 ? { tributacaoAnterior: { ncm: '87119000' } } : {}))
  const { container, click } = await abrirPainel(false)
  await irPara(container, 'Moto e tributação')
  assert.equal(valorDa(container, 'NCM'), '87116010', 'a abertura mostra a edição guardada')
  await click(/^Salvar e reenviar/)
  await irPara(container, 'Moto e tributação')
  assert.equal(valorDa(container, 'NCM'), '87119000', 'a recusa nova mostra o que o servidor vai reaplicar')
})

test('vendedor reenvia, a nota volta recusada e a prévia relida vem sem edição: a aba Moto volta ao padrão (achado do bot)', async () => {
  const base = comAbas({ tributacao: tributacaoDoGrupo(false), tributacaoAnterior: { ncm: '87116010' } })
  servidorQueGravaNoReenvio(base, recusa478, [recusa806Abas], leitura => (leitura >= 2 ? { tributacaoAnterior: null } : {}))
  const { container, click } = await abrirPainel(false)
  await click(/^Salvar e reenviar/)
  await irPara(container, 'Moto e tributação')
  assert.equal(valorDa(container, 'NCM'), '87116000')
})

test('vendedor volta à conferência com "Reenviar" e a prévia lida de novo traz outra edição: a aba Moto mostra a nova (achado do bot)', async () => {
  const empresa: NotaResumo = { ...recusa478, motivoStatus: '209 - Rejeição: dado da empresa' }
  let leituras = 0
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas({
    tributacao: tributacaoDoGrupo(false), notas: [empresa], tributacaoAnterior: ++leituras === 1 ? { ncm: '87116010' } : { ncm: '87119000' },
  }) }
  const { container, click } = await abrirPainel(false)
  await click(/^Reenviar/)
  await irPara(container, 'Moto e tributação')
  assert.equal(valorDa(container, 'NCM'), '87119000')
})

test('chave desligada, recusa reaberta: nenhum cartão e "Salvar e reenviar" manda os 7 argumentos de hoje (cenário 18, guarda)', async () => {
  const reenvios = registrarReenvios()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => ({ ...previaSemRenave, notas: [recusa478] }) }
  const { container, click } = await abrirPainel()
  assert.equal(cartaoDaRecusa(container), null)
  await click(/^Salvar e reenviar/)
  assert.equal(reenvios[0].length, 7)
})

for (const [falha, leitura] of [
  ['volta com erro', async () => ({ ok: false, error: 'sem resposta' }) as PreviaNfe],
  ['lança exceção', async (): Promise<PreviaNfe> => { throw new Error('sem rede') }],
] as const) {
  test(`chave ligada, a releitura da prévia ${falha} depois do reenvio recusado: a recusa fica com o aviso e o "Salvar e reenviar" trava até reabrir a nota (#991)`, async () => {
    const { envios } = servidorQueGravaNoReenvio(comAbas(), recusa237, [recusa806Abas])
    const leituraNormal = acoes.previsualizarNfePropriaAction
    let leituras = 0
    // A leitura 2 é a que vem logo depois do reenvio recusado.
    acoes = { ...acoes, previsualizarNfePropriaAction: () => (++leituras === 2 ? leitura() : leituraNormal()) }
    const { container, click } = await abrirPainel()
    await irPara(container, 'Comprador')
    await digitar(campo(container, 'corr-doc')!, '52998224725')
    await click(/^Salvar e reenviar/)
    assert.match(faixaDaRecusa(container)?.textContent ?? '', /CEST/)
    assert.match(textoDaTela(container), FRASE_DA_RELEITURA)
    assert.equal(botao(container, /^Salvar e reenviar/)?.disabled, true)
    await click(/^Salvar e reenviar/)
    assert.equal(envios.length, 1, 'com o cadastro sem reler, o botão não reenvia o de antes')

    await act(async () => root!.unmount())
    root = undefined
    document.body.replaceChildren()
    const reaberto = await abrirPainel()
    assert.doesNotMatch(textoDaTela(reaberto.container), FRASE_DA_RELEITURA)
    assert.equal(botao(reaberto.container, /^Salvar e reenviar/)?.disabled, false)
    await irPara(reaberto.container, 'Comprador')
    assert.equal(campo(reaberto.container, 'corr-doc')?.value, '52998224725')
  })
}

test('chave ligada, a releitura da prévia falha depois da denegada 302 reenviada: o "Salvar e emitir a nova nota" também trava (#991)', async () => {
  const denegada: NotaResumo = { ...recusa478, id: 'nota-denegada', status: 'Denegada', motivoStatus: '302 - Uso Denegado: irregularidade fiscal do destinatário' }
  const juridica = comAbas({ correcao: { ...previaSemRenave.correcao,
    comprador: { ...previaSemRenave.correcao.comprador, clienteNome: 'Empresa de teste', clienteCpf: '11222333000181', clienteIndicadorIe: 'contribuinte', clienteInscricaoEstadual: '111222333' } } })
  const { envios } = servidorQueGravaNoReenvio(juridica, denegada, [{ ...denegada, id: 'nota-denegada-2', numero: '651' }])
  const leituraNormal = acoes.previsualizarNfePropriaAction
  let leituras = 0
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => (++leituras === 2 ? ({ ok: false, error: 'sem resposta' }) as PreviaNfe : leituraNormal()) }
  const { container, click } = await abrirPainel()
  await digitar(campo(container, 'corr-ie-numero')!, '444555666')
  await click(/^Salvar e emitir a nova nota/)
  assert.match(textoDaTela(container), /Nota nº 651/)
  assert.match(textoDaTela(container), FRASE_DA_RELEITURA)
  assert.equal(botao(container, /^Salvar e emitir a nova nota/)?.disabled, true)
  await click(/^Salvar e emitir a nova nota/)
  assert.equal(envios.length, 1)
})

test('chave ligada, a releitura da prévia falha e a nova recusa é de duplicidade: o aviso aparece e o "Reenviar", que relê ao voltar à conferência, não trava (#991)', async () => {
  const recusa539: NotaResumo = { ...recusa478, motivoStatus: '539 - Rejeição: Duplicidade de NF-e' }
  servidorQueGravaNoReenvio(comAbas(), recusa237, [recusa539])
  const leituraNormal = acoes.previsualizarNfePropriaAction
  let leituras = 0
  acoes = { ...acoes, previsualizarNfePropriaAction: () => (++leituras === 2 ? Promise.resolve({ ok: false, error: 'sem resposta' } as PreviaNfe) : leituraNormal()) }
  const { container, click } = await abrirPainel()
  await click(/^Salvar e reenviar/)
  assert.match(textoDaTela(container), FRASE_DA_RELEITURA)
  assert.equal(botao(container, /^Reenviar nº 650/)?.disabled, false)
  await click(/^Reenviar nº 650/)
  assert.doesNotMatch(textoDaTela(container), FRASE_DA_RELEITURA)
  assert.ok(abaDe(container, 'Venda'), 'voltou à conferência em abas')
})

test('com a chave ligada, o que não é recusa segue como hoje: "ainda não respondeu" e a nota descartada com "Tentar de novo" (cenário 45, guarda)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas(),
    transmitirNfePropriaAction: async () => ({ ok: false, error: 'Sem resposta', nota: { ...recusa478, id: 'nota-processando', status: 'Processando', motivoStatus: null } }) }
  const { container, click } = await abrirPainel()
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.match(container.textContent ?? '', /A SEFAZ ainda não respondeu/)
  assert.equal(container.querySelectorAll('[role=tab]').length, 0)
  assert.equal(faixaDaRecusa(container), null)
  await act(async () => root!.unmount())
  root = undefined
  document.body.replaceChildren()

  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas(),
    transmitirNfePropriaAction: async () => ({ ok: false, error: 'Descartada', nota: { ...recusa478, id: 'nota-descartada', status: 'Descartada', motivoStatus: null } }) }
  const descartada = await abrirPainel()
  await marcarConferido(descartada.container)
  await descartada.click(/Transmitir teste/)
  assert.ok(botao(descartada.container, /^Tentar de novo$/))
  assert.equal(descartada.container.querySelectorAll('[role=tab]').length, 0)
})

test('recusa 523 (comprador e Tributação): abre em Comprador, as duas abas levam a marca, a faixa não traz os passos da configuração e o reenvio leva a correção (cenário 38)', async () => {
  const recusa523: NotaResumo = { ...recusa478, id: 'nota-523', motivoStatus: '523 - Rejeição: Inscrição Estadual do destinatário inválida' }
  const chamadas = registrarReenvios()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa523, SO_O_ADMIN) }
  const { container, click } = await abrirPainel()

  assert.equal(abaAberta(container), 'Comprador')
  assert.equal(faixaDaRecusa(container)?.querySelectorAll('ol > li').length, 0, 'não é mais da configuração fiscal do grupo')
  assert.ok(marcaDaAba(container, 'Comprador', 'tem campo a corrigir'))
  assert.ok(marcaDaAba(container, 'Moto e tributação', 'tem campo a corrigir'))
  assert.deepEqual(botoesCorrigirEm(container).map(b => b.textContent), ['Corrigir em Comprador', 'Corrigir em Moto e tributação'])
  await click(/^Corrigir em Moto e tributação/)
  assert.equal(document.activeElement?.id, 'tributacao-cfop', 'o CFOP é o campo que o 523 aponta')
  await irPara(container, 'Comprador')
  await digitar(container.querySelector<HTMLInputElement>('#corr-doc')!, '52998224725')
  await click(/^Salvar e reenviar nº 650/)
  assert.equal(chamadas.length, 1)
  assert.equal((chamadas[0][1] as { comprador: { clienteCpf: string } }).comprador.clienteCpf, '52998224725', 'o reenvio leva o CPF corrigido na aba Comprador')
})

// ─── #847, PR B: a recusa de CFOP, imposto, NCM e CEST se corrige na Tributação da nota, na própria recusa ───────────────────
const recusa678: NotaResumo = { ...recusa478, id: 'nota-678', motivoStatus: '678 - Rejeição: CFOP não combina com a tributação' }
const recusa481: NotaResumo = { ...recusa478, id: 'nota-481', motivoStatus: '481 - Rejeição: Código Regime Tributário do emitente diverge do cadastro na SEFAZ' }
const recusaGw3331: NotaResumo = { ...recusa478, id: 'nota-gw3331', motivoStatus: 'Código: GW3331\r\nDescrição: A tributação de ICMS não é aceita.' }
const textoDa = (el: Element | null | undefined) => el?.textContent ?? ''

test('recusa 678, aux_adm: abre em Moto e tributação com a marca e o selo "Corrigir aqui", sem "O que fazer" da configuração; o CFOP se edita e o reenvio o leva no 8º argumento (cenário 12)', async () => {
  const chamadas = registrarReenvios()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa678, SO_O_ADMIN) }
  const { container, click } = await abrirPainel()

  assert.equal(abaAberta(container), 'Moto e tributação')
  assert.ok(marcaDaAba(container, 'Moto e tributação', 'tem campo a corrigir'))
  assert.equal(marcaDaAba(container, 'Comprador', 'tem campo a corrigir'), null)
  assert.match(textoDa(painelDaAba(container)), /Tributação\s*Corrigir aqui/)
  assert.equal(entradaDe(container, 'cfop')?.disabled, false, 'o CFOP é editável na recusa')
  assert.match(textoDa(faixaDaRecusa(container)), /Por quê\? O CFOP não combina com a tributação da nota\./)
  assert.doesNotMatch(textoDa(faixaDaRecusa(container)), /O que fazer|configura/)
  assert.equal(faixaDaRecusa(container)?.querySelectorAll('a[href="/admin/notas-fiscais"]').length, 0)
  assert.deepEqual(botoesCorrigirEm(container).map(b => b.textContent), ['Corrigir em Moto e tributação'])
  await click(/^Corrigir em Moto e tributação/)
  assert.equal(document.activeElement?.id, 'tributacao-cfop', 'o foco vai ao campo que a SEFAZ apontou')

  await digitar(entradaDe(container, 'cfop')!, '5405')
  await click(/^Salvar e reenviar nº 650/)
  assert.equal(chamadas[0].length, 8)
  assert.deepEqual(chamadas[0][7], { cfop: '5405' })
  assert.equal(correcaoDoEnvio(chamadas[0]).moto, undefined, 'a ficha da moto não vai na correção')
})

test('recusa de código de imposto (GW3331): abre a Tributação e o foco vai ao código do ICMS; o "Por quê?" fala da nota (cenário 12)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusaGw3331) }
  const { container, click } = await abrirPainel()
  assert.equal(abaAberta(container), 'Moto e tributação')
  assert.match(textoDa(faixaDaRecusa(container)), /Por quê\? O código do ICMS da nota não é aceito\./)
  assert.doesNotMatch(textoDa(faixaDaRecusa(container)), /O que fazer|configura/)
  await click(/^Corrigir em Moto e tributação/)
  assert.equal(document.activeElement?.id, 'tributacao-cstIcms')
})

const interestadualDoGrupo = { ...PADRAO_DO_GRUPO, cfop: '6102', cstIcms: '00', aliquotaIcms: '12' }
const tributacaoDeDoisDestinos = () => ({ ...tributacaoDoGrupo(), padraoPorDestino: { interno: PADRAO_DO_GRUPO, interestadual: interestadualDoGrupo } })
const AVISO_CFOP_5_FORA_DO_ESTADO = /CFOP 5 é de operação dentro do estado, mas o comprador é de outro estado\. A nota sai como operação interna e o DIFAL não entra nela\. Confira com o contador\./

test('recusa 237 com a UF trocada: o CFOP, o CST e o aviso seguem o destino do comprador em correção, e o reenvio leva a edição contra esse padrão (cenário 14)', async () => {
  const chamadas = registrarReenvios()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa237, { tributacao: tributacaoDeDoisDestinos() }) }
  const { container, click } = await abrirPainel()
  await irPara(container, 'Moto e tributação')
  assert.equal(entradaDe(container, 'cfop')?.value, '5102')
  await irPara(container, 'ICMS')
  assert.equal(codigoIcms(container)?.value, '60', 'sem trocar a UF, o código do ICMS é o do padrão interno')

  await irPara(container, 'Comprador')
  await digitar(campo(container, 'corr-uf')!, 'SP')
  await irPara(container, 'Moto e tributação')
  await irPara(container, 'Produto')
  assert.equal(entradaDe(container, 'cfop')?.value, '6102', 'a UF corrigida é de outro estado: o padrão é o interestadual')
  await irPara(container, 'ICMS')
  assert.equal(codigoIcms(container)?.value, '00')
  await irPara(container, 'Produto')
  assert.doesNotMatch(textoDa(painelDaAba(container)), AVISO_CFOP_5_FORA_DO_ESTADO)
  assert.equal(container.querySelector('[aria-label="Tributação alterada nesta nota"]'), null)

  await digitar(entradaDe(container, 'cfop')!, '5102')
  assert.match(textoDa(painelDaAba(container)), AVISO_CFOP_5_FORA_DO_ESTADO)
  assert.match(textoDa(container.querySelector('[aria-label="Tributação alterada nesta nota"]')), /CFOP:\s*6102\s*→\s*mudou para\s*5102/)
  await irPara(container, 'DIFAL')
  await digitar(campoDifal(container, 'aliquotaInterna')!, '12')
  await click(/^Salvar e reenviar nº 650/)
  assert.deepEqual(chamadas[0][7], { cfop: '5102' })
  assert.deepEqual(chamadas[0][5], { aliquotaInterna: '12', fcp: '' })

  await irPara(container, 'Comprador')
  await digitar(campo(container, 'corr-uf')!, 'MG')
  await irPara(container, 'Moto e tributação')
  assert.doesNotMatch(textoDa(painelDaAba(container)), AVISO_CFOP_5_FORA_DO_ESTADO, 'de volta a MG, o 5102 digitado é o padrão')
  assert.equal(container.querySelector('[aria-label="Tributação alterada nesta nota"]'), null)
  await irPara(container, 'ICMS')
  assert.equal(codigoIcms(container)?.value, '60', 'de volta a MG, o código do ICMS volta ao padrão interno')
})

test('editar o CFOP tira a marca de erro da aba (fica a de mudança) e voltar ao valor recusado a traz de volta; o RENAVE incompleto mantém a dele (cenário 15)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa678) }
  const { container } = await abrirPainel()
  assert.ok(marcaDaAba(container, 'Moto e tributação', 'tem campo a corrigir'))
  await digitar(entradaDe(container, 'cfop')!, '5405')
  assert.equal(marcaDaAba(container, 'Moto e tributação', 'tem campo a corrigir'), null)
  assert.ok(marcaDaAba(container, 'Moto e tributação', 'tem mudança'))
  await digitar(entradaDe(container, 'cfop')!, '5102')
  assert.ok(marcaDaAba(container, 'Moto e tributação', 'tem campo a corrigir'), 'o CFOP voltou ao que a SEFAZ recusou')
  assert.equal(marcaDaAba(container, 'Moto e tributação', 'tem mudança'), null)
  await act(async () => root!.unmount())
  root = undefined
  document.body.replaceChildren()

  acoes = { ...acoes, previsualizarNfePropriaAction: async () => ciclomotorEmAbas(recusa678, { renave: { ...RENAVE_COMPLETO_FATURAMENTO_DIRETO, numeroMotor: '' } }) }
  const ciclomotor = await abrirPainel()
  await digitar(entradaDe(ciclomotor.container, 'cfop')!, '5405')
  assert.ok(marcaDaAba(ciclomotor.container, 'Moto e tributação', 'tem campo a corrigir'), 'falta o RENAVE: a marca fica até resolver')
})

test('recusa 678 com CFOP inválido: o erro aparece no campo, o botão desliga e o motivo diz o campo (cenário 16)', async () => {
  const chamadas = registrarReenvios()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa678) }
  const { container, click } = await abrirPainel()
  assert.ok(entradaDe(container, 'cfop'), 'o CFOP é editável na recusa')
  await digitar(entradaDe(container, 'cfop')!, '51')
  assert.equal(entradaDe(container, 'cfop')?.getAttribute('aria-invalid'), 'true')
  assert.match(textoDa(container.querySelector('#tributacao-cfop-dica')), /CFOP precisa ter 4 números/)
  assert.equal(botao(container, /^Salvar e reenviar nº 650/)?.disabled, true)
  assert.equal(motivoDoBotao(container), 'Corrija antes de emitir: CFOP.')
  assert.ok(marcaDaAba(container, 'Moto e tributação', 'tem campo a corrigir'))

  await digitar(entradaDe(container, 'cfop')!, '5405')
  assert.equal(botao(container, /^Salvar e reenviar nº 650/)?.disabled, false)
  await click(/^Salvar e reenviar nº 650/)
  assert.deepEqual(chamadas[0][7], { cfop: '5405' })
})

test('recusa 678 e 806, vendedor: sem campo editável nem selo, a faixa e a aba pedem à administração e o reenvio leva só a correção (cenário 17)', async () => {
  for (const nota of [recusa678, recusa806Abas]) {
    const chamadas = registrarReenvios()
    acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(nota, { tributacao: tributacaoDoGrupo(false) }) }
    const { container, click } = await abrirPainel(false)
    const codigo = nota.motivoStatus?.slice(0, 3)
    assert.equal(abaAberta(container), 'Moto e tributação', codigo)
    assert.equal(botoesCorrigirEm(container).length, 0, codigo)
    assert.ok(textoDa(faixaDaRecusa(container)).includes(PEDE_A_ADMINISTRACAO), codigo)
    assert.equal(painelDaAba(container)?.querySelector('input, select, textarea'), null, `${codigo}: nenhum campo editável`)
    assert.match(textoDa(painelDaAba(container)), /Para mudar a tributação, peça à administração\./, codigo)
    assert.doesNotMatch(textoDa(painelDaAba(container)), /Corrigir aqui/, codigo)
    await irPara(container, 'ICMS')
    assert.equal(painelDaAba(container)?.querySelector('input, select, textarea'), null, `${codigo}: nenhum campo editável no ICMS`)
    await click(/^Salvar e reenviar nº 650/)
    assert.equal(chamadas[0].length, 2, `${codigo}: o reenvio do vendedor só leva a correção`)
    await act(async () => root!.unmount())
    root = undefined
    document.body.replaceChildren()
  }
})

test('recusa 209 e 481 (empresa), aux_adm: a faixa traz os passos da configuração como hoje e a tributação é editável na aba, sem selo; a edição segue para a conferência (cenário 18)', async () => {
  for (const nota of [recusa209, recusa481]) {
    acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(nota, SO_O_ADMIN) }
    const { container, click } = await abrirPainel()
    const codigo = nota.motivoStatus?.slice(0, 3)
    assert.deepEqual([...(faixaDaRecusa(container)?.querySelectorAll('ol > li') ?? [])].map(li => li.textContent),
      ['Corrija em Admin › Notas fiscais (configuração fiscal do grupo).', 'Depois, volte aqui e reenvie.'], codigo)
    assert.equal(abaAberta(container), 'Venda', codigo)
    assert.equal(marcaDaAba(container, 'Moto e tributação', 'tem campo a corrigir'), null, codigo)
    await irPara(container, 'Moto e tributação')
    assert.equal(entradaDe(container, 'cfop')?.disabled, false, `${codigo}: o CFOP é editável`)
    assert.doesNotMatch(textoDa(painelDaAba(container)), /Corrigir aqui/, codigo)
    await digitar(entradaDe(container, 'cfop')!, '5405')
    await click(/^Reenviar nº 650/)
    assert.equal(faixaDaRecusa(container), null, `${codigo}: voltou à conferência`)
    assert.match(textoDa(cartaoDoQueMudou(container)), /CFOP:\s*5102\s*→\s*mudou para\s*5405/, codigo)
    await act(async () => root!.unmount())
    root = undefined
    document.body.replaceChildren()
  }
})

test('chave desligada, recusa 678 e 237: a tela de hoje, 678 com a configuração fiscal e o reenvio de 237 com a ficha da moto (cenário 19, guarda)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => ({ ...previaSemRenave, notas: [recusa678] }) }
  const configuracao = await abrirPainel()
  assert.equal(configuracao.container.querySelectorAll('[role=tab]').length, 0)
  assert.match(textoDa(configuracao.container), /O CFOP não combina com a tributação configurada\./)
  assert.match(textoDa(configuracao.container), /Isso se corrige na configuração fiscal da empresa/)
  await act(async () => root!.unmount())
  root = undefined
  document.body.replaceChildren()

  const chamadas = registrarReenvios()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => ({ ...previaSemRenave, notas: [recusa237] }) }
  const { click } = await abrirPainel()
  await click(/^Salvar e reenviar nº 650/)
  assert.equal(chamadas[0].length, 7)
  assert.deepEqual(correcaoDoEnvio(chamadas[0]).moto, { ncm: '87116000', cest: '' }, 'sem a chave, a correção leva a ficha da moto como hoje')
})

// ─── #843, PR3: o ICMS na sub-aba, ao lado do Produto, dentro da aba Moto e tributação ───────────────────────────────
// Fixture: a regra interna do CNPJ (CST 60, sem alíquota). `comIcms` troca o que o teste precisa na regra, no regime e na prévia.
// O servidor só devolve alíquota do ICMS na venda interestadual (`tributacaoDaNota`): com alíquota no padrão a prévia já nasce interestadual,
// e a alíquota com `resumo.interestadual: false` é um estado que a tela nunca recebe, então o helper o recusa.
const comIcms = (
  padrao: Partial<ReturnType<typeof tributacaoDoGrupo>['padrao']> = {}, tributacao: { regime?: 'simples' | 'normal' | null; editavel?: boolean } = {},
  previa: Partial<Extract<PreviaNfe, { ok: true }>> = {},
) => {
  const pronta = comAbas({
    tributacao: { ...tributacaoDoGrupo(tributacao.editavel ?? true), regime: tributacao.regime ?? null, padrao: { ...tributacaoDoGrupo().padrao, ...padrao } },
    resumo: { ...previaSemRenave.resumo!, interestadual: (padrao.aliquotaIcms ?? '') !== '' },
    ...previa,
  })
  assert.ok(pronta.tributacao?.padrao.aliquotaIcms === '' || pronta.resumo?.interestadual, 'alíquota do ICMS no padrão só existe em venda interestadual')
  return pronta
}
const subAbasDaTributacao = (container: Element) =>
  [...(container.querySelector('[aria-label="Partes da tributação"]')?.querySelectorAll('[role=tab]') ?? [])].map(t => t.textContent?.trim())
const opcoesDoCodigo = (container: Element) => [...(codigoIcms(container)?.options ?? [])].map(o => o.value)
const textoDaOpcao = (container: Element, codigo: string) => [...(codigoIcms(container)?.options ?? [])].find(o => o.value === codigo)?.textContent
/** O texto que o leitor de tela lê ao focar o campo: o de cada elemento citado em `aria-describedby`. */
const descricaoDoCampo = (container: Element, campo: Element | null) =>
  (campo?.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean).map(id => container.querySelector(`[id="${id}"]`)?.textContent ?? '').join(' | ')

test('a Tributação tem as sub-abas Produto, ICMS, PIS/COFINS, Outros e IBS/CBS, e o que se digita em uma segue lá depois de trocar (cenário 24)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container } = await abrirPainel()
  await irPara(container, 'Moto e tributação')
  assert.deepEqual(subAbasDaTributacao(container), ['Produto', 'ICMS', 'PIS/COFINS', 'Outros', 'IBS/CBS'])
  assert.ok(entradaDe(container, 'cfop'), 'abre na sub-aba Produto')
  assert.equal(codigoIcms(container), null, 'o ICMS mora na outra sub-aba')
  await digitar(entradaDe(container, 'cfop')!, '5405')
  await irPara(container, 'ICMS')
  assert.equal(entradaDe(container, 'cfop'), null, 'o Produto saiu da tela')
  await escolher(codigoIcms(container)!, '00')
  await digitar(entradaDe(container, 'aliquotaIcms')!, '18')
  await irPara(container, 'Produto')
  assert.equal(entradaDe(container, 'cfop')?.value, '5405')
  await irPara(container, 'ICMS')
  assert.equal(codigoIcms(container)?.value, '00')
  assert.equal(entradaDe(container, 'aliquotaIcms')?.value, '18')
  assert.match(cartaoDoQueMudou(container)?.textContent ?? '', /3 campos/, 'o cartão segue na tela em qualquer sub-aba')
})

test('as setas ← e → na barra do Produto e do ICMS trocam a sub-aba e levam o foco, sem sair da aba Moto e tributação (cenário 24)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container } = await abrirPainel()
  await irPara(container, 'Moto e tributação')
  abaDe(container, 'Produto')!.focus()
  await teclar(document.activeElement, 'ArrowRight')
  assert.equal(abaDe(container, 'ICMS')?.getAttribute('aria-selected'), 'true')
  assert.equal(document.activeElement, abaDe(container, 'ICMS'))
  assert.ok(codigoIcms(container), 'a sub-aba ICMS abriu')
  assert.equal(abaAberta(container), 'Moto e tributação', 'a aba de fora segue a mesma')
  await teclar(document.activeElement, 'ArrowLeft')
  assert.equal(abaDe(container, 'Produto')?.getAttribute('aria-selected'), 'true')
  assert.ok(entradaDe(container, 'cfop'))
})

const CST = ['00', '40', '41', '60']
const CSOSN = ['102', '103', '300', '400', '500']
for (const [regime, esperado] of [['simples', [...CSOSN, ...CST]], ['normal', [...CST, ...CSOSN]], [null, [...CST, ...CSOSN]]] as const) {
  test(`a lista do código do ICMS com regime ${regime ?? 'desconhecido'}: ${regime ? `os do ${regime === 'simples' ? 'Simples (CSOSN)' : 'regime normal (CST)'} primeiro` : 'a ordem da lista, sem aviso'} (cenário 25)`, async () => {
    acoes = { ...acoes, previsualizarNfePropriaAction: async () => comIcms({}, { regime }) }
    const { container } = await abrirPainel()
    await irParaIcms(container)
    assert.deepEqual(opcoesDoCodigo(container), esperado)
    assert.equal(textoDaOpcao(container, '00'), '00 · Tributada integralmente')
    assert.equal(textoDaOpcao(container, '102'), '102 · Tributada pelo Simples Nacional sem permissão de crédito')
  })
}

test('o código da regra que não está na lista aparece primeiro, com "(da regra)", e escolher outro e voltar a ele desfaz a mudança (cenário 25)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comIcms({ cstIcms: '20' }) }
  const { container } = await abrirPainel()
  await irParaIcms(container)
  assert.equal(opcoesDoCodigo(container)[0], '20')
  assert.equal(textoDaOpcao(container, '20'), '20 (da regra)')
  assert.equal(codigoIcms(container)?.value, '20', 'a nota leva o código da regra')
  await escolher(codigoIcms(container)!, '00')
  assert.ok(cartaoDoQueMudou(container))
  await escolher(codigoIcms(container)!, '20')
  assert.equal(cartaoDoQueMudou(container), null, 'o código da regra não vai ao servidor: voltar a ele é desfazer')
  assert.equal(container.querySelector('#motivo-emitir')?.textContent, 'Marque o Conferi para emitir.')
})

test('código que não pede alíquota esconde o campo; o 00 o mostra vazio, com a frase no campo e o Emitir travado (cenário 26)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container } = await abrirPainel()
  await marcarConferido(container)
  await irParaIcms(container)
  assert.equal(entradaDe(container, 'aliquotaIcms'), null, 'o CST 60 não leva alíquota')
  assert.match(painelDaAba(container)?.textContent ?? '', /Com este código a nota sai sem alíquota e sem base do ICMS\./)
  assert.equal(valorDa(container, 'Base do ICMS'), undefined)
  assert.equal(valorDa(container, 'Alíquota do ICMS'), 'sem alíquota', 'sem o campo, a sub-aba diz o que a nota leva')

  await escolher(codigoIcms(container)!, '00')
  const aliquota = entradaDe(container, 'aliquotaIcms')
  assert.ok(aliquota, 'o 00 pede alíquota')
  assert.equal(aliquota.value, '')
  assert.match(painelDaAba(container)?.textContent ?? '', /Informe a alíquota do ICMS: o CST 00 pede\./)
  assert.equal(aliquota.getAttribute('aria-invalid'), 'true')
  assert.ok(marcaDaAba(container, 'ICMS', 'tem campo a corrigir'))
  assert.equal(marcaDaAba(container, 'Produto', 'tem campo a corrigir'), null)
  assert.ok(marcaDaAba(container, 'Moto e tributação', 'tem campo a corrigir'))
  assert.equal(container.querySelector<HTMLInputElement>('input[type=checkbox]')?.checked, false, 'mudar a tributação desmarca o Conferi')
  await marcarConferido(container)
  assert.equal(botao(container, /Transmitir teste/)?.disabled, true)
  assert.equal(container.querySelector('#motivo-emitir')?.textContent, 'Corrija antes de emitir: Alíquota do ICMS.')

  await digitar(aliquota, '18')
  assert.equal(marcaDaAba(container, 'ICMS', 'tem campo a corrigir'), null)
  assert.match(valorDa(container, 'Base do ICMS') ?? '', /R\$\s1\.000,00/, 'com alíquota a nota leva a base: o valor da venda')
  await escolher(codigoIcms(container)!, '40')
  assert.equal(entradaDe(container, 'aliquotaIcms'), null, 'o 40 esconde o campo')
  assert.match(cartaoDoQueMudou(container)?.textContent ?? '', /1 campo/, 'a alíquota digitada e escondida não vale: a regra já não tinha alíquota')
})

test('venda com DIFAL: a alíquota aparece em qualquer código, e apagá-la trava o Emitir com a frase do DIFAL (cenário 26)', async () => {
  const comDifal = comIcms({ cstIcms: '60', aliquotaIcms: '4.00' }, {}, { exigeDifal: true })
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comDifal }
  const { container } = await abrirPainel()
  await irParaIcms(container)
  assert.equal(entradaDe(container, 'aliquotaIcms')?.value, '4', 'o CST 60 leva a alíquota da regra quando a venda tem DIFAL')
  await escolher(codigoIcms(container)!, '40')
  assert.ok(entradaDe(container, 'aliquotaIcms'), 'com DIFAL o campo segue na tela')
  await digitar(entradaDe(container, 'aliquotaIcms')!, '')
  assert.match(painelDaAba(container)?.textContent ?? '', /Informe a alíquota do ICMS: a venda leva DIFAL\./)
  assert.equal(container.querySelector('#motivo-emitir')?.textContent, 'Corrija antes de emitir: Alíquota do ICMS.')
})

test('interestadual sem DIFAL e sem edição: o CST 60 segue levando a alíquota da regra, sem campo para ela, e a sub-aba mostra a alíquota e a base (cenário 26)', async () => {
  const interestadual = comIcms({ cstIcms: '60', aliquotaIcms: '4.00' })
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => interestadual }
  const { container } = await abrirPainel()
  await irParaIcms(container)
  assert.equal(entradaDe(container, 'aliquotaIcms'), null, 'o 60 não pede alíquota e a venda não leva DIFAL')
  assert.equal(valorDa(container, 'Alíquota do ICMS'), '4%', 'a nota sai como hoje, com a alíquota da regra')
  assert.match(valorDa(container, 'Base do ICMS') ?? '', /R\$\s1\.000,00/)
  assert.doesNotMatch(painelDaAba(container)?.textContent ?? '', /sem alíquota e sem base/)
})

test('muda o código e a alíquota e emite: o cartão mostra os dois "de → para" com o significado e o %, e a action recebe os dois (cenário 27)', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container, click } = await abrirPainel()
  await irParaIcms(container)
  await escolher(codigoIcms(container)!, '00')
  await digitar(entradaDe(container, 'aliquotaIcms')!, '12,5')
  const cartao = cartaoDoQueMudou(container)?.textContent ?? ''
  assert.match(cartao, /2 campos/)
  assert.match(cartao, /Código do ICMS:\s*60 · ICMS cobrado anteriormente por substituição tributária\s*→\s*mudou para\s*00 · Tributada integralmente/)
  assert.match(cartao, /Alíquota do ICMS:\s*sem alíquota\s*→\s*mudou para\s*12,5%/)
  assert.ok(marcaDaAba(container, 'ICMS', 'tem mudança'))
  assert.equal(marcaDaAba(container, 'Produto', 'tem mudança'), null, 'só a sub-aba que mudou leva a marca')
  assert.ok(marcaDaAba(container, 'Moto e tributação', 'tem mudança'))
  assert.match(painelDaAba(container)?.textContent ?? '', /Na regra: sem alíquota/)
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0].slice(0, 6), ENVIO_DE_HOJE)
  assert.deepEqual(chamadas[0][6], { cstIcms: '00', aliquotaIcms: '12.5' })
})

// A alíquota do padrão era do código antigo: quando o código muda, o pedido a leva junto, mesmo igual ao padrão (o servidor da #844 a exige
// para o código que pede alíquota). O cartão "de → para" segue só com o que mudou.
test('trocar o código e manter a alíquota da regra: o pedido leva a alíquota junto, e o cartão só o código (cenário 27)', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comIcms({ cstIcms: '60', aliquotaIcms: '4.00' }) }
  const { container, click } = await abrirPainel()
  await irParaIcms(container)
  await escolher(codigoIcms(container)!, '00')
  assert.equal(entradaDe(container, 'aliquotaIcms')?.value, '4', 'o CST 00 mostra a alíquota da regra, sem pedir nada')
  const cartao = cartaoDoQueMudou(container)?.textContent ?? ''
  assert.match(cartao, /1 campo/)
  assert.doesNotMatch(cartao, /Alíquota do ICMS/, 'a alíquota é igual à da regra: não mudou')
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0][6], { cstIcms: '00', aliquotaIcms: '4.00' })
})

test('venda com DIFAL: trocar o código mantendo a alíquota da regra também manda a alíquota (cenário 27)', async () => {
  const chamadas = pedidoDeTransmitir()
  const comDifal = comIcms({ cstIcms: '60', aliquotaIcms: '4.00' }, {}, { exigeDifal: true })
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comDifal }
  const { container, click } = await abrirPainel()
  await irParaIcms(container)
  await escolher(codigoIcms(container)!, '40')
  await irPara(container, 'DIFAL')
  await digitar(campoDifal(container, 'aliquotaInterna')!, '12')
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0][6], { cstIcms: '40', aliquotaIcms: '4.00' })
})

test('a regra sem alíquota e o código trocado para um que não a leva: o pedido leva só o código, o servidor deriva a alíquota vazia (cenário 27)', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comIcms({ cstIcms: '60', aliquotaIcms: '' }) }
  const { container, click } = await abrirPainel()
  await irParaIcms(container)
  await escolher(codigoIcms(container)!, '40')
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0][6], { cstIcms: '40' })
})

test('trocar para um código que não leva alíquota mostra a alíquota que sai e manda só o código, que o servidor deriva sem ela (cenário 27)', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comIcms({ cstIcms: '00', aliquotaIcms: '18' }) }
  const { container, click } = await abrirPainel()
  await irParaIcms(container)
  assert.match(valorDa(container, 'Base do ICMS') ?? '', /R\$\s1\.000,00/, 'a regra leva alíquota: a nota leva a base')
  await escolher(codigoIcms(container)!, '40')
  const cartao = cartaoDoQueMudou(container)?.textContent ?? ''
  assert.match(cartao, /2 campos/)
  assert.match(cartao, /Código do ICMS:\s*00 · Tributada integralmente\s*→\s*mudou para\s*40 · Isenta/)
  assert.match(cartao, /Alíquota do ICMS:\s*18%\s*→\s*mudou para\s*sem alíquota/)
  assert.equal(valorDa(container, 'Base do ICMS'), undefined, 'sem alíquota, sem base')
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0][6], { cstIcms: '40' })
})

// A alíquota que a troca do código tira não foi digitada: o cartão a mostra, mas o "Desfazer" é um só, o do código, e leva as duas linhas.
test('trocar o código para um que tira a alíquota: a linha da alíquota não tem "Desfazer" e o do código volta as duas, com o foco no cartão (cenário 27)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comIcms({ cstIcms: '00', aliquotaIcms: '18' }) }
  const { container, click } = await abrirPainel()
  await editarTrib(container, 'cfop', '5405')
  await irParaIcms(container)
  await escolher(codigoIcms(container)!, '40')
  assert.match(cartaoDoQueMudou(container)?.textContent ?? '', /3 campos/)
  assert.match(cartaoDoQueMudou(container)?.textContent ?? '', /Alíquota do ICMS:\s*18%\s*→\s*mudou para\s*sem alíquota/, 'a linha derivada segue no cartão')
  assert.ok(!desfazerDe(container, 'Alíquota do ICMS'), 'a alíquota não foi digitada: sem "Desfazer" próprio')
  assert.ok(desfazerDe(container, 'Código do ICMS'))
  await click(/^Desfazer Código do ICMS$/)
  const cartao = cartaoDoQueMudou(container)?.textContent ?? ''
  assert.match(cartao, /1 campo/)
  assert.doesNotMatch(cartao, /ICMS/, 'o "Desfazer" do código tirou o código e a alíquota')
  assert.equal(codigoIcms(container)?.value, '00')
  assert.equal(entradaDe(container, 'aliquotaIcms')?.value, '18')
  assert.ok(document.activeElement === desfazerDe(container, 'CFOP'), 'o foco fica no cartão, no "Desfazer" que sobrou')
})

test('trocar o código para um que tira a alíquota, sem outra mudança: o "Desfazer" do código esvazia o cartão e o foco vai ao Conferi (cenário 27)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comIcms({ cstIcms: '00', aliquotaIcms: '18' }) }
  const { container, click } = await abrirPainel()
  await irParaIcms(container)
  await escolher(codigoIcms(container)!, '40')
  assert.match(cartaoDoQueMudou(container)?.textContent ?? '', /2 campos/)
  await click(/^Desfazer Código do ICMS$/)
  assert.equal(cartaoDoQueMudou(container), null, 'as duas linhas saíram')
  assert.ok(document.activeElement === container.querySelector('input[type=checkbox]'), 'o cartão sumiu: o foco vai ao Conferi')
})

test('alíquota 120: a frase fica no campo, a sub-aba e a aba levam a marca e o Emitir espera a correção (cenário 28)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comIcms({ cstIcms: '00', aliquotaIcms: '18' }) }
  const { container, click } = await abrirPainel()
  await irParaIcms(container)
  await digitar(entradaDe(container, 'aliquotaIcms')!, '120')
  assert.match(painelDaAba(container)?.textContent ?? '', /Alíquota do ICMS precisa ser um número de 0 a 100/)
  assert.equal(entradaDe(container, 'aliquotaIcms')?.getAttribute('aria-invalid'), 'true')
  assert.ok(marcaDaAba(container, 'ICMS', 'tem campo a corrigir'))
  assert.ok(marcaDaAba(container, 'Moto e tributação', 'tem campo a corrigir'))
  assert.equal(cartaoDoQueMudou(container), null, 'campo inválido não entra no cartão')
  await marcarConferido(container)
  assert.equal(botao(container, /Transmitir teste/)?.disabled, true)
  assert.equal(container.querySelector('#motivo-emitir')?.textContent, 'Corrija antes de emitir: Alíquota do ICMS.')
  await click(/^Voltar Alíquota do ICMS$/)
  assert.equal(entradaDe(container, 'aliquotaIcms')?.value, '18')
  assert.equal(marcaDaAba(container, 'ICMS', 'tem campo a corrigir'), null)
})

test('código de outro regime e alíquota acima de 4% em venda interestadual de origem 2: avisam na sub-aba e no cartão, e o Emitir liga depois do Conferi (cenário 29)', async () => {
  const chamadas = pedidoDeTransmitir()
  const interestadual = comIcms({ cstIcms: '102', aliquotaIcms: '', origem: '2' }, { regime: 'simples' }, { resumo: { ...previaSemRenave.resumo!, interestadual: true } })
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => interestadual }
  const { container, click } = await abrirPainel()
  await irParaIcms(container)
  const avisoDoRegime = /Simples Nacional, mas o código do ICMS desta nota é CST/
  const avisoDe4 = /ICMS acima de 4% em venda para outro estado/
  assert.doesNotMatch(painelDaAba(container)?.textContent ?? '', avisoDoRegime, 'o CSOSN da regra combina com o Simples')
  await escolher(codigoIcms(container)!, '00')
  await digitar(entradaDe(container, 'aliquotaIcms')!, '12')
  const aba = painelDaAba(container)?.textContent ?? ''
  assert.match(aba, avisoDoRegime)
  assert.match(aba, avisoDe4)
  assert.match(descricaoDoCampo(container, codigoIcms(container)), avisoDoRegime, 'o aviso do regime descreve o código')
  assert.match(descricaoDoCampo(container, entradaDe(container, 'aliquotaIcms')), avisoDe4, 'o aviso dos 4% descreve a alíquota')
  assert.doesNotMatch(descricaoDoCampo(container, entradaDe(container, 'aliquotaIcms')), avisoDoRegime)
  const cartao = cartaoDoQueMudou(container)?.textContent ?? ''
  assert.match(cartao, avisoDoRegime)
  assert.match(cartao, avisoDe4)
  await marcarConferido(container)
  assert.equal(botao(container, /Transmitir teste/)?.disabled, false, 'os avisos não bloqueiam')
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0][6], { cstIcms: '00', aliquotaIcms: '12' })
})

test('sem regime na resposta da NG nenhum aviso de regime aparece, mesmo com o código trocado (cenário 29)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comIcms({ cstIcms: '102' }, { regime: null }) }
  const { container } = await abrirPainel()
  await irParaIcms(container)
  await escolher(codigoIcms(container)!, '00')
  await digitar(entradaDe(container, 'aliquotaIcms')!, '18')
  assert.doesNotMatch(painelDaAba(container)?.textContent ?? '', /A Nota Gateway diz que/)
})

test('CST 00 da regra, sem alíquota e sem edição: avisa que sai sem ICMS destacado e deixa emitir como hoje (cenários 15 e 29)', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comIcms({ cstIcms: '00', aliquotaIcms: '' }) }
  const { container, click } = await abrirPainel()
  await irParaIcms(container)
  assert.match(painelDaAba(container)?.textContent ?? '', /A regra usa CST 00 sem alíquota: a nota sai sem ICMS destacado, como hoje\./)
  assert.equal(cartaoDoQueMudou(container), null)
  await marcarConferido(container)
  assert.equal(botao(container, /Transmitir teste/)?.disabled, false)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0], ENVIO_DE_HOJE, 'sem edição o pedido é o de hoje')
})

test('vendedor com a chave ligada: a sub-aba ICMS é só leitura e pede à administração (cenário 30)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comIcms({ cstIcms: '00', aliquotaIcms: '18' }, { editavel: false }) }
  const { container } = await abrirPainel(false)
  await irParaIcms(container)
  assert.deepEqual(subAbasDaTributacao(container), ['Produto', 'ICMS', 'PIS/COFINS', 'Outros', 'IBS/CBS'], 'as cinco sub-abas aparecem')
  assert.equal(valorDa(container, 'Código do ICMS'), '00 · Tributada integralmente')
  assert.equal(valorDa(container, 'Alíquota do ICMS'), '18%')
  assert.match(valorDa(container, 'Base do ICMS') ?? '', /R\$\s1\.000,00/)
  assert.equal(painelDaAba(container)?.querySelector('input, select, textarea'), null)
  assert.match(painelDaAba(container)?.textContent ?? '', /Para mudar a tributação, peça à administração\./)
})

test('a aba DIFAL diz que a alíquota interestadual é a do ICMS desta nota, e não que vem da regra (cenário 31)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas({ exigeDifal: true }) }
  const { container } = await abrirPainel()
  await irPara(container, 'DIFAL')
  const texto = painelDaAba(container)?.textContent ?? ''
  assert.match(texto, /A alíquota interestadual é a do ICMS desta nota\./)
  assert.doesNotMatch(texto, /regra/i)
})

test('recusa depois de emitir com o ICMS editado: quem administra segue editando as duas sub-abas, com o que vai no reenvio (cenário 27)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas(),
    transmitirNfePropriaAction: async () => ({ ok: false, error: 'A SEFAZ recusou a nota', nota: { ...recusa806Abas, id: 'nota-806-icms' } }) }
  const { container, click } = await abrirPainel()
  await irParaIcms(container)
  await escolher(codigoIcms(container)!, '00')
  await digitar(entradaDe(container, 'aliquotaIcms')!, '18')
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.equal(abaAberta(container), 'Moto e tributação')
  assert.deepEqual(subAbasDaTributacao(container), ['Produto', 'ICMS', 'PIS/COFINS', 'Outros', 'IBS/CBS'])
  await irPara(container, 'ICMS')
  assert.equal(codigoIcms(container)?.value, '00', 'a aba mostra o código que vai, não o da regra')
  assert.equal(codigoIcms(container)?.disabled, false, 'na recusa quem administra edita o ICMS (#847)')
  assert.equal(entradaDe(container, 'aliquotaIcms')?.value, '18')
})

// ─── #851, PR2: o CST e a classificação do IBS/CBS na sub-aba IBS/CBS ───────────────────────────────────────────────────
// Fixture: regra com CST 000 e classificação 000001, a da maioria dos grupos. Trocar só a classificação leva o CST vazio, e a Nota Gateway o
// preenche pela classificação nova (decisão do Luis, 22/12): a tela mostra o campo vazio e a nota sai sem CST. O pedido leva só a classificação:
// o CST vazio é derivado, o servidor o põe de novo (`conferirIbsCbs`) e a coluna da NF não o guarda (`edicaoParaGuardar`).
const irParaIbsCbs = async (container: Element) => { await irPara(container, 'Moto e tributação'); await irPara(container, 'IBS/CBS') }
const DICA_DO_CST_VAZIO = 'Em branco, a Nota Gateway preenche pela classificação.'
const dicaDe = (container: Element, campo: string) => container.querySelector(`[id="tributacao-${campo}-dica"]`)?.textContent ?? ''
const ROTULO_CLASSIFICACAO = 'Classificação tributária do IBS/CBS'

test('a sub-aba IBS/CBS traz o CST e a classificação da regra em dois campos, sem alíquota (cenário 15)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container } = await abrirPainel()
  await irParaIbsCbs(container)
  assert.equal(entradaDe(container, 'cstIbsCbs')?.value, '000')
  assert.equal(entradaDe(container, 'classTribIbsCbs')?.value, '000001')
  assert.equal(painelDaAba(container)?.querySelectorAll('input, select, textarea').length, 2, 'só o CST e a classificação: a Nota Gateway calcula a alíquota')
  assert.equal(dicaDe(container, 'cstIbsCbs'), '', 'com CST na regra a dica do CST vazio não aparece')
  assert.equal(cartaoDoQueMudou(container), null)
})

test('trocar a classificação esvazia o CST na tela com a dica, e o cartão e o pedido levam os dois (cenário 15)', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container, click } = await abrirPainel()
  await irParaIbsCbs(container)
  await digitar(entradaDe(container, 'classTribIbsCbs')!, '200001')
  assert.equal(entradaDe(container, 'cstIbsCbs')?.value, '', 'o CST da regra era da classificação antiga: a tela o esvazia')
  assert.equal(dicaDe(container, 'cstIbsCbs'), DICA_DO_CST_VAZIO)
  assert.match(descricaoDoCampo(container, entradaDe(container, 'cstIbsCbs')), new RegExp(DICA_DO_CST_VAZIO), 'o leitor de tela lê a dica ao focar o campo')
  const cartao = cartaoDoQueMudou(container)?.textContent ?? ''
  assert.match(cartao, /2 campos/)
  assert.match(cartao, /CST do IBS\/CBS:\s*000\s*→\s*mudou para\s*vazio/)
  assert.match(cartao, new RegExp(`${ROTULO_CLASSIFICACAO}:\\s*000001\\s*→\\s*mudou para\\s*200001`))
  assert.ok(marcaDaAba(container, 'IBS/CBS', 'tem mudança'))
  assert.equal(marcaDaAba(container, 'Produto', 'tem mudança'), null, 'só a sub-aba que mudou leva a marca')
  assert.ok(marcaDaAba(container, 'Moto e tributação', 'tem mudança'))
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0].slice(0, 6), ENVIO_DE_HOJE)
  assert.deepEqual(chamadas[0][6], { classTribIbsCbs: '200001' })
})

test('digitar o CST depois de trocar a classificação: o pedido leva o CST como foi digitado, também quando igual ao da regra (cenário 15)', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container, click } = await abrirPainel()
  await irParaIbsCbs(container)
  await digitar(entradaDe(container, 'classTribIbsCbs')!, '200001')
  await digitar(entradaDe(container, 'cstIbsCbs')!, '000')
  assert.equal(entradaDe(container, 'cstIbsCbs')?.value, '000')
  assert.equal(dicaDe(container, 'cstIbsCbs'), '', 'com CST digitado a dica do CST vazio sai')
  const cartao = cartaoDoQueMudou(container)?.textContent ?? ''
  assert.match(cartao, /1 campo/)
  assert.doesNotMatch(cartao, /CST do IBS\/CBS/, 'o CST digitado é o da regra: não mudou')
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0][6], { classTribIbsCbs: '200001', cstIbsCbs: '000' })
})

test('digitar outro CST depois de trocar a classificação: o cartão lista o CST com o "de → para" e o pedido leva os dois (cenário 15)', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container, click } = await abrirPainel()
  await irParaIbsCbs(container)
  await digitar(entradaDe(container, 'classTribIbsCbs')!, '200001')
  await digitar(entradaDe(container, 'cstIbsCbs')!, '200')
  assert.match(cartaoDoQueMudou(container)?.textContent ?? '', /CST do IBS\/CBS:\s*000\s*→\s*mudou para\s*200/)
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0][6], { classTribIbsCbs: '200001', cstIbsCbs: '200' })
})

test('só o CST trocado: a classificação da regra fica e o pedido leva só o CST (cenário 15)', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container, click } = await abrirPainel()
  await irParaIbsCbs(container)
  await digitar(entradaDe(container, 'cstIbsCbs')!, '200')
  assert.equal(entradaDe(container, 'classTribIbsCbs')?.value, '000001')
  assert.match(cartaoDoQueMudou(container)?.textContent ?? '', /1 campo/)
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0][6], { cstIbsCbs: '200' })
})

test('"Desfazer" a classificação tira também a linha do CST que ela esvaziou, e o CST volta ao da regra (cenário 15)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container, click } = await abrirPainel()
  await irParaIbsCbs(container)
  await digitar(entradaDe(container, 'classTribIbsCbs')!, '200001')
  assert.ok(!desfazerDe(container, 'CST do IBS/CBS'), 'o CST não foi digitado: sem "Desfazer" próprio')
  assert.ok(desfazerDe(container, ROTULO_CLASSIFICACAO))
  await click(new RegExp(`^Desfazer ${ROTULO_CLASSIFICACAO}$`))
  assert.equal(cartaoDoQueMudou(container), null, 'as duas linhas saíram')
  assert.equal(entradaDe(container, 'classTribIbsCbs')?.value, '000001')
  assert.equal(entradaDe(container, 'cstIbsCbs')?.value, '000')
  assert.ok(document.activeElement === container.querySelector('input[type=checkbox]'), 'o cartão sumiu: o foco vai ao Conferi')
})

test('classificação fora de 6 números ou vazia e CST fora de 3 números: a frase do servidor no campo, a marca de erro e o Emitir espera (cenário 15)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container } = await abrirPainel()
  await irParaIbsCbs(container)
  await digitar(entradaDe(container, 'classTribIbsCbs')!, '12345')
  assert.equal(dicaDe(container, 'classTribIbsCbs'), `${ROTULO_CLASSIFICACAO}: use 6 números`)
  assert.equal(entradaDe(container, 'classTribIbsCbs')?.getAttribute('aria-invalid'), 'true')
  assert.ok(marcaDaAba(container, 'IBS/CBS', 'tem campo a corrigir'))
  assert.ok(marcaDaAba(container, 'Moto e tributação', 'tem campo a corrigir'))
  assert.equal(cartaoDoQueMudou(container), null, 'campo inválido não entra no cartão')
  await marcarConferido(container)
  assert.equal(botao(container, /Transmitir teste/)?.disabled, true)
  assert.equal(container.querySelector('#motivo-emitir')?.textContent, `Corrija antes de emitir: ${ROTULO_CLASSIFICACAO}.`)
  await digitar(entradaDe(container, 'classTribIbsCbs')!, '')
  assert.equal(dicaDe(container, 'classTribIbsCbs'), 'Informe a classificação tributária do IBS/CBS')
  await digitar(entradaDe(container, 'classTribIbsCbs')!, '000001')
  await digitar(entradaDe(container, 'cstIbsCbs')!, '12')
  assert.equal(dicaDe(container, 'cstIbsCbs'), 'CST do IBS/CBS: use 3 números ou deixe em branco')
  assert.equal(entradaDe(container, 'cstIbsCbs')?.getAttribute('aria-invalid'), 'true')
  assert.equal(container.querySelector('#motivo-emitir')?.textContent, 'Corrija antes de emitir: CST do IBS/CBS.')
})

test('regra sem CST: o campo nasce vazio com a dica e a nota sai como a regra manda (cenário 15)', async () => {
  const chamadas = pedidoDeTransmitir()
  const semCst = { ...tributacaoDoGrupo(), padrao: { ...PADRAO_DO_GRUPO, cstIbsCbs: '' } }
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas({ tributacao: semCst }) }
  const { container, click } = await abrirPainel()
  await irParaIbsCbs(container)
  assert.equal(entradaDe(container, 'cstIbsCbs')?.value, '')
  assert.equal(dicaDe(container, 'cstIbsCbs'), DICA_DO_CST_VAZIO)
  await digitar(entradaDe(container, 'classTribIbsCbs')!, '200001')
  assert.match(cartaoDoQueMudou(container)?.textContent ?? '', /1 campo/, 'o CST segue vazio: só a classificação mudou')
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0][6], { classTribIbsCbs: '200001' })
})

test('vendedor: a sub-aba IBS/CBS é só leitura, com o CST vazio como "—" e a classificação da regra (cenário 16)', async () => {
  const semCst = { ...tributacaoDoGrupo(false), padrao: { ...PADRAO_DO_GRUPO, cstIbsCbs: '' } }
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas({ tributacao: semCst }) }
  const { container } = await abrirPainel(false)
  await irParaIbsCbs(container)
  assert.equal(valorDa(container, 'CST do IBS/CBS'), '—')
  assert.equal(valorDa(container, ROTULO_CLASSIFICACAO), '000001')
  assert.equal(painelDaAba(container)?.querySelector('input, select, textarea'), null)
  assert.match(painelDaAba(container)?.textContent ?? '', /Para mudar a tributação, peça à administração\./)
})

test('vendedor reabre a recusa com a classificação trocada: a sub-aba mostra o CST vazio e a classificação que o servidor vai reaplicar (cenário 16)', async () => {
  const reenvios = registrarReenvios()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa478, { tributacao: tributacaoDoGrupo(false), tributacaoAnterior: { classTribIbsCbs: '200001' } }) }
  const { container, click } = await abrirPainel(false)
  await irParaIbsCbs(container)
  assert.equal(valorDa(container, 'CST do IBS/CBS'), '—')
  assert.equal(valorDa(container, ROTULO_CLASSIFICACAO), '200001')
  assert.equal(painelDaAba(container)?.querySelector('input, select, textarea'), null)
  await click(/^Salvar e reenviar/)
  assert.equal(reenvios[0].length, 2, 'o servidor reaplica a edição: o vendedor não manda tributação')
})

test('recusa reaberta com a classificação trocada, quem administra: o campo do CST vem vazio, o cartão traz as duas linhas e o reenvio leva as duas (cenário 16)', async () => {
  const reenvios = registrarReenvios()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa478, { tributacaoAnterior: { classTribIbsCbs: '200001' } }) }
  const { container, click } = await abrirPainel()
  const cartao = textoDa(cartaoDaRecusa(container))
  assert.match(cartao, /CST do IBS\/CBS:\s*000\s*→\s*mudou para\s*vazio/)
  assert.match(cartao, new RegExp(`${ROTULO_CLASSIFICACAO}:\\s*000001\\s*→\\s*mudou para\\s*200001`))
  await irParaIbsCbs(container)
  assert.equal(entradaDe(container, 'classTribIbsCbs')?.value, '200001')
  assert.equal(entradaDe(container, 'cstIbsCbs')?.value, '')
  await click(/^Salvar e reenviar/)
  assert.deepEqual(reenvios[0][7], { classTribIbsCbs: '200001' })
})

// Achado do bot na #1036: a recusa reabre com o que a NF guardou, e toda chave guardada vira "digitada" na tela. O CST que a troca da
// classificação esvazia é derivado (`conferirIbsCbs`): guardado, ganharia um "Voltar" que só some e não muda campo, cartão nem reenvio.
// A edição guardada sai das funções do servidor (envio conferido e `edicaoParaGuardar`), não de um literal à mão.
const guardadaPeloServidor = (pedido: Record<string, string>, padrao: typeof PADRAO_DO_GRUPO = PADRAO_DO_GRUPO) => {
  const lida = lerEdicao(pedido)
  if (!lida.ok) assert.fail(lida.erro)
  const conferida = conferirEdicaoDaNota(padrao, lida.edicao, { exigeDifal: false })
  if (!conferida.ok) assert.fail(conferida.erro)
  return edicaoParaGuardar(padrao, conferida.edicao, { exigeDifal: false })
}

test('recusa reaberta com a classificação trocada guardada pelo servidor: o CST que ela esvazia não ganha um "Voltar" que não desfaz nada', async () => {
  const reenvios = registrarReenvios()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa478, { tributacaoAnterior: guardadaPeloServidor({ classTribIbsCbs: '200001' }) }) }
  const { container, click } = await abrirPainel()
  const cartao = textoDa(cartaoDaRecusa(container))
  assert.match(cartao, /CST do IBS\/CBS:\s*000\s*→\s*mudou para\s*vazio/)
  assert.match(cartao, new RegExp(`${ROTULO_CLASSIFICACAO}:\\s*000001\\s*→\\s*mudou para\\s*200001`))
  await irParaIbsCbs(container)
  assert.equal(entradaDe(container, 'cstIbsCbs')?.value, '')
  assert.ok(botao(container, /^Voltar Classificação tributária do IBS\/CBS$/), 'a classificação foi escolhida: o "Voltar" dela a desfaz')
  assert.ok(!botao(container, /^Voltar CST do IBS\/CBS$/), 'o CST é derivado da classificação: um "Voltar" nele não mudaria nada')
  await click(/^Salvar e reenviar/)
  assert.deepEqual(reenvios[0][7], { classTribIbsCbs: '200001' })
})

test('recusa reaberta com o CST esvaziado e a classificação da regra: o "Voltar" do CST fica, porque desfaz de fato', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa478, { tributacaoAnterior: guardadaPeloServidor({ cstIbsCbs: '' }) }) }
  const { container, click } = await abrirPainel()
  await irParaIbsCbs(container)
  assert.equal(entradaDe(container, 'cstIbsCbs')?.value, '')
  assert.ok(botao(container, /^Voltar CST do IBS\/CBS$/), 'a classificação é a da regra: o CST vazio foi escolha, e voltar o leva ao da regra')
  await click(/^Voltar CST do IBS\/CBS$/)
  assert.equal(entradaDe(container, 'cstIbsCbs')?.value, '000')
})

// ─── #844, PR2: PIS, COFINS, IPI e IBPT nas sub-abas PIS/COFINS e Outros ────────────────────────────────────────────
// Fixture: a regra do grupo (PIS 01 com 0,65%, COFINS 01 com 3%, IPI 99 com 0, sem IBPT) e a venda de R$ 1.000,00.
const codigoDe = (container: Element, campo: string) => container.querySelector<HTMLSelectElement>(`select#tributacao-${campo}`)
const valoresDe = (select: HTMLSelectElement | null) => [...(select?.options ?? [])].map(o => o.value)
const irParaSub = async (container: Element, sub: string) => { await irPara(container, 'Moto e tributação'); await irPara(container, sub) }
const subAbaAberta = (container: Element) => container.querySelector('[aria-label="Partes da tributação"] [role=tab][aria-selected=true]')?.textContent?.trim()
// Elemento do DOM que falha dentro do `assert.equal` trava o Node (o diff é o elemento inteiro): aqui compara-se um booleano.
const existe = (el: Element | null | undefined) => el != null
const ALIQUOTA_VAZIA_DO_IPI = /A nota sai sem a alíquota do IPI\./
const CODIGOS_DE_PIS = ['01', '02', '04', '05', '06', '07', '08', '09', '49', '99']

test('as sub-abas PIS/COFINS e Outros entram depois do ICMS; o que se digita numa segue lá depois de trocar', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container } = await abrirPainel()
  await irPara(container, 'Moto e tributação')
  assert.deepEqual(subAbasDaTributacao(container), ['Produto', 'ICMS', 'PIS/COFINS', 'Outros', 'IBS/CBS'])
  await irPara(container, 'PIS/COFINS')
  await escolher(codigoDe(container, 'cstPis')!, '02')
  await irPara(container, 'Outros')
  assert.equal(existe(codigoDe(container, 'cstPis')), false, 'o PIS saiu da tela')
  await irPara(container, 'PIS/COFINS')
  assert.equal(codigoDe(container, 'cstPis')?.value, '02')
  assert.ok(marcaDaAba(container, 'PIS/COFINS', 'tem mudança'))
  assert.equal(existe(marcaDaAba(container, 'Outros', 'tem mudança')), false, 'só a sub-aba que mudou leva a marca')
})

test('PIS/COFINS: os 10 códigos da lista, o da regra que está fora dela primeiro, a alíquota some no 07 e volta no 01 (P11)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comIcms({ cstPis: '03' }) }
  const { container } = await abrirPainel()
  await irParaSub(container, 'PIS/COFINS')
  assert.deepEqual(valoresDe(codigoDe(container, 'cstPis')), ['03', ...CODIGOS_DE_PIS])
  assert.deepEqual(valoresDe(codigoDe(container, 'cstCofins')), CODIGOS_DE_PIS)
  assert.equal([...codigoDe(container, 'cstPis')!.options][0].textContent, '03 (da regra)')
  assert.equal([...codigoDe(container, 'cstCofins')!.options][5].textContent, '07 · Operação isenta da contribuição')
  await escolher(codigoDe(container, 'cstPis')!, '07')
  assert.equal(existe(entradaDe(container, 'aliquotaPis')), false, 'o 07 não usa alíquota')
  assert.ok(entradaDe(container, 'aliquotaCofins'), 'a COFINS segue com a dela')
  await escolher(codigoDe(container, 'cstPis')!, '01')
  assert.equal(entradaDe(container, 'aliquotaPis')?.value, '0,65', 'o 01 mostra a alíquota da regra')
})

test('PIS 01 sem alíquota na regra: o campo diz que a nota sai sem a alíquota, e o Emitir liga depois do Conferi (P11)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comIcms({ aliquotaPis: '' }) }
  const { container } = await abrirPainel()
  await irParaSub(container, 'PIS/COFINS')
  assert.match(textoDa(painelDaAba(container)), /A nota sai sem a alíquota do PIS\./)
  assert.equal(entradaDe(container, 'aliquotaPis')?.getAttribute('aria-describedby')?.includes('tributacao-aliquotaPis-aviso-0'), true)
  await marcarConferido(container)
  assert.equal(botao(container, /Transmitir teste/)?.disabled, false, 'o aviso não trava')
})

test('PIS 07 sobre a regra 01 com 0,65: o pedido leva só o código, e o cartão mostra as duas linhas, a alíquota que sai também (P12)', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container, click } = await abrirPainel()
  await irParaSub(container, 'PIS/COFINS')
  await escolher(codigoDe(container, 'cstPis')!, '07')
  const cartao = textoDa(cartaoDoQueMudou(container))
  assert.match(cartao, /2 campos/)
  assert.match(cartao, /CST do PIS:\s*01 · Operação tributável com alíquota básica\s*→\s*mudou para\s*07 · Operação isenta da contribuição/)
  assert.match(cartao, /Alíquota do PIS:\s*0,65%\s*→\s*mudou para\s*sem alíquota/)
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0][6], { cstPis: '07' })
})

test('PIS 01 com 0,65 para 02 mantendo a alíquota, e IPI 99 com 0 para 50 digitando 0: o pedido leva a alíquota igual à do padrão, e o cartão só o código', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container, click } = await abrirPainel()
  await irParaSub(container, 'PIS/COFINS')
  await escolher(codigoDe(container, 'cstPis')!, '02')
  assert.equal(entradaDe(container, 'aliquotaPis')?.value, '0,65', 'a alíquota que a regra dava segue na tela')
  await irPara(container, 'Outros')
  await escolher(codigoDe(container, 'cstIpi')!, '50')
  await digitar(entradaDe(container, 'aliquotaIpi')!, '0')
  const cartao = textoDa(cartaoDoQueMudou(container))
  assert.match(cartao, /2 campos/)
  assert.doesNotMatch(cartao, /Alíquota/, 'as duas alíquotas são iguais às da regra: não mudaram')
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0][6], { cstPis: '02', aliquotaPis: '0.6500', cstIpi: '50', aliquotaIpi: '0' })
})

test('IPI 50 sobre a regra com 0 fixo: a tela tira o 0 herdado, avisa que a nota sai sem alíquota e o pedido leva a alíquota vazia', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container, click } = await abrirPainel()
  await irParaSub(container, 'Outros')
  assert.equal(entradaDe(container, 'aliquotaIpi')?.value, '0', 'o 99 da regra leva 0')
  assert.doesNotMatch(textoDa(painelDaAba(container)), ALIQUOTA_VAZIA_DO_IPI)
  await escolher(codigoDe(container, 'cstIpi')!, '50')
  assert.equal(entradaDe(container, 'aliquotaIpi')?.value, '')
  assert.match(textoDa(painelDaAba(container)), ALIQUOTA_VAZIA_DO_IPI)
  assert.match(textoDa(cartaoDoQueMudou(container)), ALIQUOTA_VAZIA_DO_IPI, 'o aviso também vai no cartão')
  await marcarConferido(container)
  assert.equal(botao(container, /Transmitir teste/)?.disabled, false, 'só avisa, não trava')
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0][6], { cstIpi: '50', aliquotaIpi: '' })
})

test('IPI: Sem IPI, 50, 51, 53 e 99, com o código da regra fora da lista primeiro; a alíquota aparece no 99, some no 53 e no Sem IPI (cenário 19)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comIcms({ cstIpi: '52' }) }
  const { container } = await abrirPainel()
  await irParaSub(container, 'Outros')
  const select = codigoDe(container, 'cstIpi')!
  assert.deepEqual(valoresDe(select), ['52', '', '50', '51', '53', '99'])
  assert.equal([...select.options][0].textContent, '52 (da regra)')
  assert.equal([...select.options][1].textContent, 'Sem IPI')
  assert.ok(entradaDe(container, 'aliquotaIpi'), 'o código da regra fora da lista deixa a alíquota livre')
  await escolher(select, '53')
  assert.equal(existe(entradaDe(container, 'aliquotaIpi')), false)
  await escolher(select, '')
  assert.equal(existe(entradaDe(container, 'aliquotaIpi')), false)
  assert.match(textoDa(cartaoDoQueMudou(container)), /CST do IPI:\s*52\s*→\s*mudou para\s*Sem IPI/)
  await escolher(select, '99')
  assert.equal(entradaDe(container, 'aliquotaIpi')?.value, '0', 'o 99 começa em 0')
  await escolher(select, '52')
  assert.equal(existe(cartaoDoQueMudou(container)), false, 'voltar ao código da regra desfaz a mudança')
})

test('IBPT 20 e 10 numa venda de R$ 1.000,00: o total aproximado muda na hora, o cartão lista os dois e o Conferi desmarca (cenário 20)', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container, click } = await abrirPainel()
  await irParaSub(container, 'Outros')
  assert.match(textoDa(painelDaAba(container)), /Em branco, a nota sai sem o valor aproximado dos tributos\./)
  assert.equal(valorDa(container, 'Tributos aproximados (IBPT)'), undefined, 'sem os dois percentuais não há total')
  await marcarConferido(container)
  await digitar(entradaDe(container, 'ibptFederal')!, '20')
  assert.match(valorDa(container, 'Tributos aproximados (IBPT)') ?? '', /R\$\s200,00/)
  assert.doesNotMatch(textoDa(painelDaAba(container)), /Em branco, a nota sai sem o valor/)
  await digitar(entradaDe(container, 'ibptEstadual')!, '10')
  assert.match(valorDa(container, 'Tributos aproximados (IBPT)') ?? '', /R\$\s300,00/)
  assert.match(textoDa(cartaoDoQueMudou(container)), /IBPT federal:\s*sem percentual\s*→\s*mudou para\s*20%/)
  assert.equal(container.querySelector<HTMLInputElement>('input[type=checkbox]')?.checked, false)
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0][6], { ibptFederal: '20', ibptEstadual: '10' })
})

test('alíquota do IPI 101: a frase fica no campo, a sub-aba e a aba levam a marca e o Emitir diz o campo (cenário 21)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container } = await abrirPainel()
  await irParaSub(container, 'Outros')
  await digitar(entradaDe(container, 'aliquotaIpi')!, '101')
  assert.match(textoDa(painelDaAba(container)), /Alíquota do IPI precisa ser um número de 0 a 100/)
  assert.ok(marcaDaAba(container, 'Outros', 'tem campo a corrigir'))
  assert.ok(marcaDaAba(container, 'Moto e tributação', 'tem campo a corrigir'))
  assert.equal(motivoDoBotao(container), 'Corrija antes de emitir: Alíquota do IPI.')
})

test('IPI 50 com 5: o pedido leva só o código e a alíquota (cenário 22)', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container, click } = await abrirPainel()
  await irParaSub(container, 'Outros')
  await escolher(codigoDe(container, 'cstIpi')!, '50')
  await digitar(entradaDe(container, 'aliquotaIpi')!, '5')
  assert.doesNotMatch(textoDa(painelDaAba(container)), ALIQUOTA_VAZIA_DO_IPI)
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0].slice(0, 6), ENVIO_DE_HOJE)
  assert.deepEqual(chamadas[0][6], { cstIpi: '50', aliquotaIpi: '5' })
})

test('regra sem CST de PIS (nota em branco): o select mostra "Escolha o código" desabilitado, e escolher um código o troca (P14)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comIcms({ cstPis: '', aliquotaPis: '' }) }
  const { container } = await abrirPainel()
  await irParaSub(container, 'PIS/COFINS')
  const select = codigoDe(container, 'cstPis')!
  assert.deepEqual(valoresDe(select), ['', ...CODIGOS_DE_PIS])
  assert.equal(select.value, '')
  assert.equal([...select.options][0].textContent, 'Escolha o código')
  assert.equal([...select.options][0].disabled, true)
  await escolher(select, '01')
  assert.equal(select.value, '01')
  assert.ok(entradaDe(container, 'aliquotaPis'))
})

test('vendedor: PIS, COFINS, IPI e IBPT em linhas só leitura, com o nome do código e o total aproximado que vai (cenário 23)', async () => {
  const doVendedor = comIcms({ cstIpi: '50', aliquotaIpi: '5', ibptFederal: '20.00', ibptEstadual: '10.00' }, { editavel: false })
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => doVendedor }
  const { container } = await abrirPainel(false)
  await irParaSub(container, 'PIS/COFINS')
  assert.deepEqual(['CST do PIS', 'Alíquota do PIS', 'CST da COFINS', 'Alíquota da COFINS'].map(r => valorDa(container, r)),
    ['01 · Operação tributável com alíquota básica', '0,65%', '01 · Operação tributável com alíquota básica', '3%'])
  assert.equal(existe(painelDaAba(container)?.querySelector('input, select, textarea')), false)
  await irPara(container, 'Outros')
  assert.deepEqual(['CST do IPI', 'Alíquota do IPI', 'IBPT federal', 'IBPT estadual'].map(r => valorDa(container, r)), ['50 · Saída tributada', '5%', '20%', '10%'])
  assert.match(valorDa(container, 'Tributos aproximados (IBPT)') ?? '', /R\$\s300,00/)
  assert.equal(existe(painelDaAba(container)?.querySelector('input, select, textarea')), false)
})

test('recusa reaberta com IPI editado, quem administra: o cartão lista o IPI e o reenvio o leva; código trocado com alíquota igual à do padrão não a perde', async () => {
  const reenvios = registrarReenvios()
  const editadaAntes = { cstIpi: '50', aliquotaIpi: '0', cstPis: '02', aliquotaPis: '0.65', ibptFederal: '12' }
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa478, { tributacaoAnterior: editadaAntes }) }
  const { container, click } = await abrirPainel()
  const cartao = textoDa(cartaoDaRecusa(container))
  assert.match(cartao, /CST do IPI:\s*99 · Outras saídas\s*→\s*mudou para\s*50 · Saída tributada/)
  assert.match(cartao, /IBPT federal:\s*sem percentual\s*→\s*mudou para\s*12%/)
  assert.doesNotMatch(cartao, /Alíquota do IPI|Alíquota do PIS/, 'as duas alíquotas são iguais às da regra')
  await click(/^Salvar e reenviar/)
  assert.deepEqual(reenvios[0][7], editadaAntes)
})

// A recusa que a SEFAZ aponta num código: o "Corrigir em ..." abre a sub-aba do campo antes de pôr o foco nele.
const recusaGw3332: NotaResumo = { ...recusa478, id: 'nota-gw3332', motivoStatus: 'Código: GW3332\r\nDescrição: A tributação de PIS não é aceita.' }
const recusaGw3333: NotaResumo = { ...recusa478, id: 'nota-gw3333', motivoStatus: 'Código: GW3333\r\nDescrição: A tributação de COFINS não é aceita.' }

for (const [nota, campoApontado, sub] of [[recusaGw3331, 'cstIcms', 'ICMS'], [recusaGw3332, 'cstPis', 'PIS/COFINS'], [recusaGw3333, 'cstCofins', 'PIS/COFINS'], [recusa678, 'cfop', 'Produto']] as const) {
  test(`recusa ${nota.motivoStatus?.match(/GW\d+|^\d+/)?.[0]}, quem administra: "Corrigir em Moto e tributação" abre a sub-aba ${sub} e põe o foco em ${campoApontado}`, async () => {
    acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(nota, SO_O_ADMIN) }
    const { container, click } = await abrirPainel()
    // Estando noutra sub-aba: o foco não pode cair no primeiro campo dela.
    await irPara(container, sub === 'Produto' ? 'ICMS' : 'Produto')
    await click(/^Corrigir em Moto e tributação/)
    assert.equal(subAbaAberta(container), sub)
    assert.equal(document.activeElement?.id, `tributacao-${campoApontado}`)
  })
}

// A recusa que já abre em Moto e tributação (o vendedor ou a administração chegam nela sem clicar): a sub-aba aberta é a do campo apontado.
for (const [nota, sub] of [[recusaGw3331, 'ICMS'], [recusaGw3332, 'PIS/COFINS'], [recusaGw3333, 'PIS/COFINS'], [recusa678, 'Produto']] as const) {
  test(`recusa ${nota.motivoStatus?.match(/GW\d+|^\d+/)?.[0]} que já abre em Moto e tributação: começa na sub-aba ${sub}, sem clicar`, async () => {
    acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(nota, SO_O_ADMIN) }
    const { container } = await abrirPainel()
    assert.equal(abaAberta(container), 'Moto e tributação')
    assert.equal(subAbaAberta(container), sub)
  })
}

test('"Desfazer" o código do IPI no cartão leva a alíquota que a troca pôs junto, e o foco vai ao Conferi (cartão vazio)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container } = await abrirPainel()
  await irParaSub(container, 'Outros')
  await escolher(codigoDe(container, 'cstIpi')!, '50')
  assert.match(textoDa(cartaoDoQueMudou(container)), /2 campos/)
  await clicar(desfazerDe(container, 'CST do IPI'))
  assert.equal(existe(cartaoDoQueMudou(container)), false, 'a alíquota que a troca tirou volta com o código')
  assert.equal(codigoDe(container, 'cstIpi')?.value, '99')
  assert.equal(entradaDe(container, 'aliquotaIpi')?.value, '0')
  assert.equal(document.activeElement === container.querySelector('input[type=checkbox]'), true, 'o foco vai ao Conferi')
})

test('"Voltar" no código do PIS e escolher o código da regra desfazem as duas mudanças: a alíquota digitada para o outro código não fica', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container } = await abrirPainel()
  await irParaSub(container, 'PIS/COFINS')
  await escolher(codigoDe(container, 'cstPis')!, '02')
  await digitar(entradaDe(container, 'aliquotaPis')!, '1,65')
  await clicar(botao(container, /^Voltar CST do PIS$/))
  assert.equal(existe(cartaoDoQueMudou(container)), false)
  assert.equal(codigoDe(container, 'cstPis')?.value, '01')
  assert.equal(entradaDe(container, 'aliquotaPis')?.value, '0,65')
  await escolher(codigoDe(container, 'cstPis')!, '02')
  await digitar(entradaDe(container, 'aliquotaPis')!, '1,65')
  await escolher(codigoDe(container, 'cstPis')!, '01')
  assert.equal(existe(cartaoDoQueMudou(container)), false)
  assert.equal(entradaDe(container, 'aliquotaPis')?.value, '0,65')
})

// ─── #848, PR2: a nota em branco do CNPJ sem regra fiscal (variante 1 do protótipo: obrigatórios nas sub-abas de sempre) ───────────
// O servidor devolve o padrão com os seis obrigatórios vazios (`REGRA_EM_BRANCO`); NCM e origem vêm da ficha da moto.
const PADRAO_EM_BRANCO = {
  ...PADRAO_DO_GRUPO, naturezaOperacao: '', cfop: '', cstIcms: '', cstPis: '', aliquotaPis: '', cstCofins: '', aliquotaCofins: '', cstIpi: '', aliquotaIpi: '0',
  cstIbsCbs: '', classTribIbsCbs: '',
}
const semRegra = (extra: Partial<Extract<PreviaNfe, { ok: true }>> = {}) => comAbas({
  tributacao: { ...tributacaoDoGrupo(), padrao: PADRAO_EM_BRANCO, padraoPorDestino: { interno: PADRAO_EM_BRANCO, interestadual: PADRAO_EM_BRANCO }, semRegra: true }, ...extra,
})
// A sub-aba com a contagem tem o número no texto ("Produto2"): a de hoje, achada pelo nome exato, não a vê.
const irSub = async (container: Element, sub: string) => {
  await irPara(container, 'Moto e tributação')
  await clicar([...container.querySelectorAll('[aria-label="Partes da tributação"] [role=tab]')].find(t => t.textContent?.startsWith(sub)))
}
const FAIXA_SEM_REGRA = 'Este CNPJ não tem regra fiscal'
const faixaSemRegra = (container: Element) => container.querySelector(`[aria-label="${FAIXA_SEM_REGRA}"]`)
const contaDaSubAba = (container: Element, sub: string) =>
  [...container.querySelectorAll('[aria-label="Partes da tributação"] [role=tab]')].find(t => t.textContent?.startsWith(sub))?.querySelector('[aria-label$="a preencher"]')?.textContent ?? null
const obrigatorio = (container: Element, campo: string) => (entradaDe(container, campo) ?? codigoDe(container, campo))?.getAttribute('aria-required') === 'true'
const OS_SEIS = { naturezaOperacao: 'Venda de moto elétrica', cfop: '5102', cstIcms: '40', cstPis: '49', cstCofins: '49', classTribIbsCbs: '000001' }
const preencherOsSeis = async (container: Element) => {
  await irSub(container, 'Produto')
  await digitar(entradaDe(container, 'naturezaOperacao')!, OS_SEIS.naturezaOperacao)
  await digitar(entradaDe(container, 'cfop')!, OS_SEIS.cfop)
  await irSub(container, 'ICMS')
  await escolher(codigoDe(container, 'cstIcms')!, OS_SEIS.cstIcms)
  await irSub(container, 'PIS/COFINS')
  await escolher(codigoDe(container, 'cstPis')!, OS_SEIS.cstPis)
  await escolher(codigoDe(container, 'cstCofins')!, OS_SEIS.cstCofins)
  await irSub(container, 'IBS/CBS')
  await digitar(entradaDe(container, 'classTribIbsCbs')!, OS_SEIS.classTribIbsCbs)
}
const MOTIVO_DOS_SEIS = 'Preencha a tributação para emitir: Natureza da operação, CFOP, Código do ICMS, CST do PIS, CST da COFINS e Classificação tributária do IBS/CBS.'

test('nota em branco: a faixa aparece em toda aba com o número de campos, a aba Moto leva a marca e o atalho abre o primeiro campo (cenário 19)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => semRegra() }
  const { container, click } = await abrirPainel()
  const faixa = textoDa(faixaSemRegra(container))
  assert.match(faixa, /Este CNPJ não tem regra fiscal/)
  assert.match(faixa, /vale só para ela\. Nenhuma regra é criada\./)
  assert.match(faixa, /Faltam 6 campos\./)
  assert.ok(marcaDaAba(container, 'Moto e tributação', 'tem campo a preencher'))
  assert.equal(marcaDaAba(container, 'Venda', 'tem campo a preencher'), null)
  await irPara(container, 'Observação')
  assert.match(textoDa(faixaSemRegra(container)), /Faltam 6 campos\./, 'a faixa fica em todas as abas')
  await irPara(container, 'Moto e tributação')
  assert.equal(botao(faixaSemRegra(container) as Element, /^Preencher a tributação$/), undefined, 'na aba da tributação o atalho não faz falta')
  await irPara(container, 'Entrega')
  await click(/^Preencher a tributação$/)
  assert.equal(abaAberta(container), 'Moto e tributação')
  assert.match(subAbaAberta(container) ?? '', /^Produto/)
  assert.equal(document.activeElement?.id, 'tributacao-naturezaOperacao')
})

test('nota em branco: os seis obrigatórios levam asterisco, "A preencher" e a contagem da sub-aba; NCM e origem da ficha não (cenário 19)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => semRegra() }
  const { container } = await abrirPainel()
  await irSub(container, 'Produto')
  assert.deepEqual(['naturezaOperacao', 'cfop', 'ncm', 'cest'].map(c => obrigatorio(container, c)), [true, true, false, false])
  assert.equal(dicaDe(container, 'cfop'), 'A preencher')
  assert.equal(dicaDe(container, 'ncm'), '')
  assert.match(textoDa(container.querySelector('label[for="tributacao-cfop"]')), /\*/)
  assert.deepEqual(['Produto', 'ICMS', 'PIS/COFINS', 'Outros', 'IBS/CBS'].map(s => contaDaSubAba(container, s)), ['2', '1', '2', null, '1'])
  await irSub(container, 'ICMS')
  assert.equal(obrigatorio(container, 'cstIcms'), true)
  await irSub(container, 'PIS/COFINS')
  assert.deepEqual(['cstPis', 'cstCofins'].map(c => obrigatorio(container, c)), [true, true])
})

test('nota em branco: as listas pedem "Escolha o código" e nenhuma opção diz "(da regra)" (cenário 19)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => semRegra() }
  const { container } = await abrirPainel()
  await irSub(container, 'ICMS')
  for (const campo of ['cstIcms']) {
    const opcoes = [...codigoDe(container, campo)!.options]
    assert.equal(opcoes[0].textContent, 'Escolha o código')
    assert.equal(opcoes[0].disabled, true)
    assert.equal(opcoes.some(o => /da regra/.test(o.textContent ?? '')), false)
  }
  await irSub(container, 'PIS/COFINS')
  assert.deepEqual(['cstPis', 'cstCofins'].map(c => [...codigoDe(container, c)!.options][0].textContent), ['Escolha o código', 'Escolha o código'])
})

test('nota em branco: o Emitir fica desligado com o motivo, mesmo com o Conferi marcado; cada campo preenchido sai do motivo (cenário 19)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => semRegra() }
  const { container } = await abrirPainel()
  assert.equal(botao(container, /Transmitir teste/)?.disabled, true)
  assert.equal(motivoDoBotao(container), MOTIVO_DOS_SEIS)
  await marcarConferido(container)
  assert.equal(botao(container, /Transmitir teste/)?.disabled, true)
  await irSub(container, 'Produto')
  await digitar(entradaDe(container, 'naturezaOperacao')!, 'Venda de moto elétrica')
  assert.equal(motivoDoBotao(container), MOTIVO_DOS_SEIS.replace('Natureza da operação, ', ''))
  assert.equal(contaDaSubAba(container, 'Produto'), '1')
  assert.match(textoDa(faixaSemRegra(container)), /Faltam 5 campos\./)
})

test('nota em branco: o campo digitado com erro é para corrigir, não para preencher, e a faixa não o conta nem diz "Tudo preenchido" (cenário 19)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => semRegra() }
  const { container } = await abrirPainel()
  await preencherOsSeis(container)
  await irSub(container, 'Produto')
  await digitar(entradaDe(container, 'cfop')!, 'abc')
  assert.equal(motivoDoBotao(container), 'Corrija antes de emitir: CFOP.')
  assert.match(textoDa(faixaSemRegra(container)), /Corrija o campo marcado\./)
  assert.doesNotMatch(textoDa(faixaSemRegra(container)), /Tudo preenchido|Falt/)
  assert.equal(contaDaSubAba(container, 'Produto'), null)
  await digitar(entradaDe(container, 'cfop')!, '5102')
  assert.match(textoDa(faixaSemRegra(container)), /Tudo preenchido\./, 'corrigido o campo, a faixa volta a dizer que está tudo preenchido')
})

test('nota em branco: a alíquota que o CST 00 pede e falta é para corrigir, e a faixa não diz "Tudo preenchido" (cenário 19)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => semRegra() }
  const { container } = await abrirPainel()
  await preencherOsSeis(container)
  await irSub(container, 'ICMS')
  await escolher(codigoDe(container, 'cstIcms')!, '00')
  assert.equal(motivoDoBotao(container), 'Corrija antes de emitir: Alíquota do ICMS.')
  assert.match(textoDa(faixaSemRegra(container)), /Corrija o campo marcado\./)
  assert.doesNotMatch(textoDa(faixaSemRegra(container)), /Tudo preenchido/)
})

test('nota em branco: com campo faltando e outro com erro, a faixa diz as duas coisas (cenário 19)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => semRegra() }
  const { container } = await abrirPainel()
  await irSub(container, 'Produto')
  await digitar(entradaDe(container, 'cfop')!, 'abc')
  assert.match(textoDa(faixaSemRegra(container)), /Faltam 5 campos\. Corrija o campo marcado\./)
})

test('nota em branco: a nota da tributação diz que o CNPJ segue sem regra e traz a legenda do asterisco (cenário 19)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => semRegra() }
  const { container } = await abrirPainel()
  await irSub(container, 'Produto')
  const painel = textoDa(painelDaAba(container))
  assert.match(painel, /Vale só para esta nota\. A ficha da moto não muda, e o CNPJ continua sem regra fiscal\./)
  assert.doesNotMatch(painel, /A regra e a ficha da moto não mudam/)
  assert.match(painel, /\* obrigatório para emitir/)
})

test('nota em branco, os seis preenchidos: o cartão separa "Preenchido nesta nota" (sem "de") de "Da ficha da moto" (de → para), e o Emitir liga com o Conferi (cenário 20)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => semRegra() }
  const { container } = await abrirPainel()
  await preencherOsSeis(container)
  await irSub(container, 'Produto')
  await digitar(entradaDe(container, 'ncm')!, '87116010')
  assert.match(textoDa(faixaSemRegra(container)), /Tudo preenchido\./)
  assert.equal(marcaDaAba(container, 'Moto e tributação', 'tem campo a preencher'), null)
  assert.equal(contaDaSubAba(container, 'Produto'), null)
  const cartao = textoDa(cartaoDoQueMudou(container))
  assert.match(cartao, /7 campos/)
  const [preenchido, daFicha] = cartao.split('Da ficha da moto')
  assert.match(preenchido, /Preenchido nesta nota/)
  assert.match(preenchido, /Natureza da operação:\s*Venda de moto elétrica/)
  assert.match(preenchido, /CFOP:\s*5102/)
  assert.match(preenchido, /Código do ICMS:\s*40 · Isenta/)
  assert.doesNotMatch(preenchido, /→|mudou para|vazio/, 'o que a regra não tem não mostra "de"')
  assert.match(daFicha, /NCM:\s*87116000\s*→\s*mudou para\s*87116010/)
  assert.equal(motivoDoBotao(container), 'Marque o Conferi para emitir.')
  assert.match(textoDa(container), /Conferi cliente, moto, valor, pagamentos e a tributação preenchida nesta nota \(7 campos\)\./)
  await marcarConferido(container)
  assert.equal(botao(container, /Transmitir teste/)?.disabled, false)
})

test('nota em branco: o Emitir manda a edição com os seis obrigatórios, e só o que a pessoa mudou além deles (cenário 20)', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => semRegra() }
  const { container, click } = await abrirPainel()
  await preencherOsSeis(container)
  await marcarConferido(container)
  await click(/Transmitir teste/)
  const edicao = chamadas[0][6] as Record<string, string>
  assert.deepEqual(Object.fromEntries(Object.keys(OS_SEIS).map(c => [c, edicao[c]])), OS_SEIS)
  assert.equal('ncm' in edicao, false, 'o NCM da ficha não vai: não foi mudado')
})

test('nota em branco: "Desfazer" no cartão esvazia o campo de volta, e ele volta a ser "a preencher" (cenário 20)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => semRegra() }
  const { container } = await abrirPainel()
  await preencherOsSeis(container)
  await clicar(desfazerDe(container, 'CFOP'))
  assert.match(textoDa(faixaSemRegra(container)), /Falta 1 campo\./)
  assert.equal(motivoDoBotao(container), 'Preencha a tributação para emitir: CFOP.')
  await irSub(container, 'Produto')
  assert.equal(entradaDe(container, 'cfop')?.value, '')
})

// A nota sem regra tem duas seções no cartão, e o NCM (da ficha) vem antes dos códigos na ordem dos campos, mas depois deles no cartão.
// O foco do "Desfazer" tem de seguir a ordem em que os botões aparecem, não a dos campos.
const botoesDoCartao = (container: Element) => [...cartaoDoQueMudou(container)!.querySelectorAll('button')].map(b => b.textContent)

test('nota em branco: "Desfazer" uma linha leva o foco ao "Desfazer" que ocupou o lugar dela no cartão, com as duas seções (cenário 20)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => semRegra() }
  const { container, click } = await abrirPainel()
  await preencherOsSeis(container)
  await irSub(container, 'Produto')
  await digitar(entradaDe(container, 'ncm')!, '87116010')
  assert.deepEqual(botoesDoCartao(container).slice(-2), ['Desfazer Classificação tributária do IBS/CBS', 'Desfazer NCM'], 'a ficha vem depois do que foi preenchido')
  await click(/^Desfazer Código do ICMS$/)
  assert.ok(document.activeElement === desfazerDe(container, 'CST do PIS'), 'o "Desfazer" do CST do PIS ocupou o lugar do ICMS, logo abaixo dele no cartão')
})

test('nota em branco: "Desfazer" a última linha do cartão, da seção da ficha, leva o foco ao "Desfazer" de cima dela (cenário 20)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => semRegra() }
  const { container, click } = await abrirPainel()
  await preencherOsSeis(container)
  await irSub(container, 'Produto')
  await digitar(entradaDe(container, 'ncm')!, '87116010')
  await click(/^Desfazer NCM$/)
  assert.ok(document.activeElement === desfazerDe(container, 'Classificação tributária do IBS/CBS'), 'era a última do cartão: o foco volta à de cima')
})

test('nota em branco: "Desfazer" uma linha da seção da ficha, com outra depois dela, leva o foco ao "Desfazer" que ocupou o lugar (cenário 20)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => semRegra() }
  const { container, click } = await abrirPainel()
  await preencherOsSeis(container)
  await irSub(container, 'Produto')
  await digitar(entradaDe(container, 'ncm')!, '87116010')
  await escolher(container.querySelector<HTMLSelectElement>('select#tributacao-origem')!, '4')
  assert.deepEqual(botoesDoCartao(container).slice(-2), ['Desfazer NCM', 'Desfazer Origem fiscal'])
  await click(/^Desfazer NCM$/)
  assert.ok(document.activeElement === desfazerDe(container, 'Origem fiscal'), 'a origem ocupou o lugar do NCM na seção da ficha')
})

test('nota em branco: a sub-aba IBS/CBS pede a classificação (obrigatória) e deixa o CST em branco com a dica da Nota Gateway (cenário 21)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => semRegra() }
  const { container } = await abrirPainel()
  await irSub(container, 'IBS/CBS')
  assert.deepEqual(['classTribIbsCbs', 'cstIbsCbs'].map(c => obrigatorio(container, c)), [true, false])
  assert.equal(dicaDe(container, 'classTribIbsCbs'), 'A preencher')
  assert.equal(dicaDe(container, 'cstIbsCbs'), 'Em branco, a Nota Gateway preenche pela classificação.')
  await digitar(entradaDe(container, 'classTribIbsCbs')!, '000001')
  assert.equal(contaDaSubAba(container, 'IBS/CBS'), null)
  assert.equal(dicaDe(container, 'cstIbsCbs'), 'Em branco, a Nota Gateway preenche pela classificação.', 'preencher a classificação não obriga o CST')
})

test('com regra, a tela é a de hoje: sem faixa, sem asterisco, sem "A preencher" e sem contagem nas sub-abas (cenário 22, guarda)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas() }
  const { container } = await abrirPainel()
  assert.equal(faixaSemRegra(container), null)
  await irSub(container, 'Produto')
  assert.deepEqual(['naturezaOperacao', 'cfop'].map(c => obrigatorio(container, c)), [false, false])
  assert.equal(container.querySelector('label[for="tributacao-cfop"]')?.textContent, 'CFOP')
  assert.deepEqual(['Produto', 'ICMS', 'PIS/COFINS', 'Outros', 'IBS/CBS'].map(s => contaDaSubAba(container, s)), [null, null, null, null, null])
  await irSub(container, 'IBS/CBS')
  assert.equal(obrigatorio(container, 'classTribIbsCbs'), false)
  assert.equal(marcaDaAba(container, 'Moto e tributação', 'tem campo a preencher'), null)
})

test('recusa reaberta numa nota em branco, quem administra: tudo preenchido, sem faixa de "a preencher", o cartão sem "de" e o reenvio leva a edição (cenário 13, tela)', async () => {
  const reenvios = registrarReenvios()
  const guardada = guardadaPeloServidor(OS_SEIS, PADRAO_EM_BRANCO)
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => semRegra({ notas: [recusa478], tributacaoAnterior: guardada }) }
  const { container, click } = await abrirPainel()
  assert.equal(faixaSemRegra(container), null, 'na recusa a faixa é a da SEFAZ')
  const cartao = textoDa(cartaoDaRecusa(container))
  assert.match(cartao, /CFOP:\s*5102/)
  assert.doesNotMatch(cartao, /→|mudou para/)
  assert.equal(botao(container, /^Salvar e reenviar/)?.disabled, false)
  await click(/^Salvar e reenviar/)
  assert.deepEqual(reenvios[0][7], { ...guardada, aliquotaPis: '', aliquotaCofins: '' }, 'o código escolhido leva a alíquota do padrão, vazia')
})

// ─── #1037, PR2: o valor do item e os pagamentos da nota se editam na aba Venda ──────────────────────────────
const DUAS_FORMAS = [{ tipo: 'pix', valor: 600 }, { tipo: 'dinheiro', valor: 400 }]
const UMA_FORMA = [{ tipo: 'dinheiro', valor: 1000 }]
const comVenda = (pagamentosDaVenda: { tipo: string; valor: number }[], extra: Partial<Extract<PreviaNfe, { ok: true }>> = {}) =>
  comAbas({ resumo: { ...previaSemRenave.resumo!, pagamentosDaVenda }, ...extra })
const campoValor = (container: Element) => container.querySelector<HTMLInputElement>('#nota-valor')
const campoPagamento = (container: Element, i: number) => container.querySelector<HTMLInputElement>(`#nota-pagamento-${i}`)
const formaDe = (container: Element, i: number) => container.querySelector<HTMLSelectElement>(`#nota-forma-${i}`)
const conferiDe = (container: Element) => container.querySelector<HTMLInputElement>('input[type=checkbox]')
const motivoDe = (container: Element) => textoDa(container.querySelector('#motivo-emitir')).replace(/\s/g, ' ')
const emitirDe = (container: Element) => botao(container, /Transmitir teste|Emitir pelo MOVA/)
// O `toLocaleString` usa espaço não separável depois do R$.
const limpo = (el: Element | null | undefined) => textoDa(el).replace(/\s/g, ' ')
/** Digita no `CurrencyInput`: só os algarismos contam, os dois últimos são os centavos. */
const digitarDinheiro = async (input: HTMLInputElement | null, centavos: string) => {
  assert.ok(input, 'o campo de valor deve estar na tela')
  await digitar(input, centavos)
}

test('quem edita muda o valor: a venda segue à vista, com aviso, cartão, marca, Conferi desmarcado e o botão com o valor da nota (#1037, cenário 29)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comVenda(UMA_FORMA) }
  const { container } = await abrirPainel()
  assert.ok(campoValor(container), 'o valor da nota tem campo')
  assert.equal(cartaoDoQueMudou(container), null)
  assert.match(limpo(emitirDe(container)), /Transmitir teste · R\$ 1\.000,00/)
  await marcarConferido(container)
  await digitarDinheiro(campoValor(container), '80000')

  const venda = limpo(painelDaAba(container))
  assert.match(venda, /Valor da venda\s*R\$ 1\.000,00/)
  assert.match(venda, /A nota sai com R\$ 200,00 a menos que a venda\./)
  assert.match(venda, /Só a nota muda\. A venda e o caixa ficam iguais\. A mudança fica registrada com o nome de quem emitiu\./)
  const cartao = limpo(cartaoDoQueMudou(container))
  assert.match(cartao, /2 campos/)
  assert.match(cartao, /Valor da nota:\s*R\$ 1\.000,00 → mudou para\s*R\$ 800,00/)
  assert.match(cartao, /Pagamentos:\s*Dinheiro R\$ 1\.000,00 → mudou para\s*Dinheiro R\$ 800,00/)
  assert.ok(marcaDaAba(container, 'Venda', 'tem mudança'))
  assert.equal(conferiDe(container)?.checked, false, 'mudar o valor desmarca o Conferi')
  assert.match(textoDa(container), /Conferi cliente, moto, valor, pagamentos e o que mudou nesta nota \(2 campos\)\./)
  assert.match(limpo(emitirDe(container)), /Transmitir teste · R\$ 800,00/)
})

test('com uma forma só o pagamento acompanha o valor, e é o que vai no pedido (#1037, cenário 30)', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comVenda(UMA_FORMA) }
  const { container, click } = await abrirPainel()
  await digitarDinheiro(campoValor(container), '80000')
  assert.equal(campoPagamento(container, 0), null, 'o valor do pagamento único não se digita')
  assert.match(limpo(painelDaAba(container)), /R\$ 800,00\s*Com uma forma só, o valor acompanha o da nota\./)
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0][6], { valores: { valor: 800, pagamentos: [{ tipo: 'dinheiro', valor: 800 }] } })
})

test('soma que não fecha: Emitir desligado com o motivo e a action não é chamada; acertando o pagamento, vai o par (#1037, cenário 31)', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comVenda(DUAS_FORMAS) }
  const { container, click } = await abrirPainel()
  await digitarDinheiro(campoValor(container), '80000')
  await marcarConferido(container)
  assert.equal(emitirDe(container)?.disabled, true)
  assert.equal(motivoDe(container), 'Acerte os pagamentos na aba Venda: sobram R$ 200,00.')
  assert.ok(marcaDaAba(container, 'Venda', 'tem campo a corrigir'))
  assert.match(limpo(painelDaAba(container)), /Soma dos pagamentos\s*R\$ 1\.000,00\s*Sobram R\$ 200,00 para fechar com a nota de R\$ 800,00\. Diminua ou tire um pagamento\./)
  await click(/Transmitir teste/)
  assert.equal(chamadas.length, 0)

  await digitarDinheiro(campoPagamento(container, 1), '20000')
  assert.match(limpo(painelDaAba(container)), /Fecha com o valor da nota\./)
  assert.equal(conferiDe(container)?.checked, false, 'mudar o pagamento desmarca o Conferi')
  await marcarConferido(container)
  assert.equal(emitirDe(container)?.disabled, false)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0][6], { valores: { valor: 800, pagamentos: [{ tipo: 'pix', valor: 600 }, { tipo: 'dinheiro', valor: 200 }] } })
})

test('incluir, trocar a forma e tirar um pagamento; de volta ao que a venda tem, o pedido é o de hoje (#1037)', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comVenda(UMA_FORMA) }
  const { container, click } = await abrirPainel()
  await click(/Incluir pagamento/)
  assert.equal(document.activeElement, formaDe(container, 1), 'o foco vai à forma da linha nova')
  assert.equal(formaDe(container, 1)?.value, 'pix', 'a primeira forma ainda sem linha')
  assert.deepEqual([...formaDe(container, 1)!.options].map(o => o.textContent), ['PIX', 'Dinheiro', 'Cartão de Crédito', 'Cartão de Débito', 'Financiamento', 'Link de Pagamento', 'Transferência'])
  assert.equal(motivoDe(container), 'Informe o valor de cada pagamento na aba Venda.')
  await escolher(formaDe(container, 1)!, 'cartao_debito')
  await digitarDinheiro(campoPagamento(container, 0), '70000')
  await digitarDinheiro(campoPagamento(container, 1), '30000')
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0][6], { valores: { valor: 1000, pagamentos: [{ tipo: 'dinheiro', valor: 700 }, { tipo: 'cartao_debito', valor: 300 }] } })

  await clicar(container.querySelector('button[aria-label^="Tirar o pagamento 2"]'))
  assert.equal(formaDe(container, 1), null)
  assert.equal(document.activeElement, botao(container, /Incluir pagamento/), 'sem outra lixeira, o foco vai ao Incluir')
  assert.equal(cartaoDoQueMudou(container), null, 'sobrou o pagamento da venda, que acompanha o valor')
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[1], ENVIO_DE_HOJE)
})

test('um Desfazer só volta valor e pagamentos juntos, leva o foco ao Conferi e o pedido é o de hoje (#1037)', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comVenda(DUAS_FORMAS) }
  const { container, click } = await abrirPainel()
  await digitarDinheiro(campoValor(container), '80000')
  await digitarDinheiro(campoPagamento(container, 0), '40000')
  assert.match(limpo(cartaoDoQueMudou(container)), /Desfazer os dois valor e pagamentos/)
  await click(/^Desfazer os dois/)
  assert.equal(campoValor(container)?.value, '1.000,00')
  assert.equal(campoPagamento(container, 0)?.value, '600,00')
  assert.equal(cartaoDoQueMudou(container), null)
  assert.equal(document.activeElement, conferiDe(container))
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0], ENVIO_DE_HOJE)
})

test('valor e tributação mudados juntos: cada um tem o seu Desfazer, e o dos valores não leva o da tributação (#1037)', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comVenda(UMA_FORMA) }
  const { container, click } = await abrirPainel()
  await digitarDinheiro(campoValor(container), '80000')
  await editarTrib(container, 'cfop', '5405')
  assert.match(limpo(cartaoDoQueMudou(container)), /3 campos/)
  await click(/^Desfazer os dois/)
  assert.match(limpo(cartaoDoQueMudou(container)), /1 campo.*CFOP/)
  assert.doesNotMatch(limpo(cartaoDoQueMudou(container)), /Valor da nota|Pagamentos:/)
  await irPara(container, 'Venda')
  await digitarDinheiro(campoValor(container), '90000')
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0][6], { cfop: '5405', valores: { valor: 900, pagamentos: [{ tipo: 'dinheiro', valor: 900 }] } })
})

test('o IBPT e a base do ICMS mostram o valor da nota, não o da venda (#1037)', async () => {
  const PADRAO = { ...PADRAO_DO_GRUPO, cstIcms: '00', aliquotaIcms: '12.00', ibptFederal: '13.45', ibptEstadual: '18.00' }
  const tributacao = { ...tributacaoDoGrupo(), padrao: PADRAO, padraoPorDestino: { interno: PADRAO, interestadual: PADRAO } }
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comVenda(UMA_FORMA, { tributacao }) }
  const { container } = await abrirPainel()
  await digitarDinheiro(campoValor(container), '80000')
  await irPara(container, 'Moto e tributação')
  await irPara(container, 'ICMS')
  assert.equal(valorDa(container, 'Base do ICMS')?.replace(/\s/g, ' '), 'R$ 800,00')
  await irPara(container, 'Outros')
  assert.equal(valorDa(container, 'Tributos aproximados (IBPT)')?.replace(/\s/g, ' '), 'R$ 251,60')
})

test('forma da venda que a nota não aceita: sem edição emite como hoje; com edição pede para trocar, no lugar, antes do envio (#1037)', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comVenda([{ tipo: 'nao_informado', valor: 1000 }]) }
  const { container, click } = await abrirPainel()
  await marcarConferido(container)
  assert.equal(emitirDe(container)?.disabled, false)
  assert.doesNotMatch(textoDa(container), /A nota não aceita esta forma/)
  await digitarDinheiro(campoValor(container), '80000')
  await marcarConferido(container)
  assert.equal(emitirDe(container)?.disabled, true)
  assert.match(textoDa(painelDaAba(container)), /A nota não aceita esta forma\. Escolha outra\./)
  assert.equal(motivoDe(container), 'Troque a forma de pagamento na aba Venda: a nota não aceita uma das formas.')
  assert.equal(formaDe(container, 0)?.value, 'nao_informado', 'a forma da venda aparece escolhida, para se ver qual é')
  await escolher(formaDe(container, 0)!, 'pix')
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0][6], { valores: { valor: 800, pagamentos: [{ tipo: 'pix', valor: 800 }] } })
})

test('a tentativa descartada e o "Tentar de novo" mantêm o valor digitado, que vai de novo no pedido (#1037, cenário 34)', async () => {
  const chamadas: unknown[][] = []
  const descartada: NotaResumo = { ...recusa478, status: 'Descartada', motivoStatus: null }
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comVenda(UMA_FORMA),
    transmitirNfePropriaAction: async (...args: unknown[]) => { chamadas.push(args); return { ok: true, nota: descartada } } }
  const { container, click } = await abrirPainel()
  await digitarDinheiro(campoValor(container), '80000')
  await marcarConferido(container)
  await click(/Transmitir teste/)
  await click(/^Tentar de novo$/)
  assert.equal(campoValor(container)?.value, '800,00')
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas.map(c => c[6]), [1, 2].map(() => ({ valores: { valor: 800, pagamentos: [{ tipo: 'dinheiro', valor: 800 }] } })))
})

test('a nota que já existia volta com ok: a tela não diz que ela saiu com o valor digitado (#1037, guarda)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comVenda(UMA_FORMA, { ambiente: 'Producao' }),
    transmitirNfePropriaAction: async () => ({ ok: true, nota: autorizadaEmProducao }) }
  const { container, click } = await abrirPainel()
  const abrirOriginal = window.open
  window.open = (() => null) as typeof window.open
  try {
    await digitarDinheiro(campoValor(container), '80000')
    await marcarConferido(container)
    await click(/Emitir pelo MOVA/)
    assert.match(textoDa(container), /autorizada/)
    assert.doesNotMatch(limpo(container), /800,00/)
  } finally {
    window.open = abrirOriginal
  }
})

test('enviando: os campos e o Emitir saem da tela e o diálogo é avisado de que há envio (#1037, cenário 32, guarda)', async () => {
  // O envio fica pendurado até o fim do teste: solto, porque o React segura as transições seguintes atrás de uma action assíncrona em curso.
  let soltar = () => {}
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comVenda(DUAS_FORMAS),
    transmitirNfePropriaAction: () => new Promise(resolve => { soltar = () => resolve({ ok: false, error: 'Envio interrompido pelo teste' }) }) }
  const avisos: boolean[] = []
  const { container, click } = await abrirPainel(true, undefined, ocupado => { avisos.push(ocupado) })
  await marcarConferido(container)
  assert.equal(avisos.at(-1), false, 'antes do envio o diálogo pode fechar')
  await click(/Transmitir teste/)
  try {
    assert.equal(avisos.at(-1), true, 'durante o envio o diálogo sabe que há envio')
    assert.match(textoDa(container), /Enviando à SEFAZ/)
    assert.equal(container.querySelector('input, select, button'), null)
  } finally {
    // Mesmo se falhar: o envio pendurado derrubaria os testes seguintes junto.
    await act(async () => soltar())
  }
  assert.equal(avisos.at(-1), false, 'terminado o envio, o diálogo volta a fechar')
})

test('vendedor na conferência: valor e pagamentos sem campo, e o pedido é o de hoje (#1037, cenário 33)', async () => {
  const chamadas = pedidoDeTransmitir()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comVenda(DUAS_FORMAS, { tributacao: tributacaoDoGrupo(false) }) }
  const { container, click } = await abrirPainel(false)
  assert.equal(painelDaAba(container)?.querySelector('input, select, button'), null)
  assert.match(textoDa(painelDaAba(container)), /O valor e os pagamentos vêm da venda\. Para mudar só na nota, peça à administração\./)
  await marcarConferido(container)
  await click(/Transmitir teste/)
  assert.deepEqual(chamadas[0], ENVIO_DE_HOJE)
})

test('o cartão recolhe numa linha no celular: abre com um toque e recolhe quando um campo entra em edição (#1037)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comVenda(UMA_FORMA) }
  const { container } = await abrirPainel()
  await digitarDinheiro(campoValor(container), '80000')
  const alca = cartaoDoQueMudou(container)?.querySelector<HTMLButtonElement>('button[aria-expanded]')
  assert.ok(alca, 'o cartão tem a linha que abre e fecha')
  const corpo = container.querySelector(`[id="${alca.getAttribute('aria-controls')}"]`)
  const recolhido = () => classesDe(corpo).includes('max-sm:hidden')
  assert.deepEqual([alca.getAttribute('aria-expanded'), recolhido()], ['false', true])
  await clicar(alca)
  assert.deepEqual([alca.getAttribute('aria-expanded'), recolhido()], ['true', false])
  await act(async () => campoValor(container)!.focus())
  assert.deepEqual([alca.getAttribute('aria-expanded'), recolhido()], ['false', true])
})

test('o aviso empurra o campo em edição: a cada mudança o campo com foco volta para a área livre (#1037)', async () => {
  const vistos: string[] = []
  const prototipo = dom.window.HTMLElement.prototype as unknown as { scrollIntoView?: () => void }
  const antes = prototipo.scrollIntoView
  prototipo.scrollIntoView = function (this: HTMLElement) { vistos.push(this.id) }
  try {
    acoes = { ...acoes, previsualizarNfePropriaAction: async () => comVenda(DUAS_FORMAS) }
    const { container } = await abrirPainel()
    assert.ok(campoPagamento(container, 1), 'o pagamento tem campo')
    await act(async () => campoPagamento(container, 1)!.focus())
    await digitarDinheiro(campoPagamento(container, 1), '10000')
    await act(async () => { await new Promise(resolve => window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve(null)))) })
    assert.equal(vistos.at(-1), 'nota-pagamento-1')
  } finally {
    prototipo.scrollIntoView = antes
  }
})

// ─── #1037, PR2: a nota recusada reabre com o valor e os pagamentos que foram, e o reenvio os leva ──────────────────
const GUARDADOS = { valor: 800, pagamentos: [{ tipo: 'pix', valor: 500 }, { tipo: 'dinheiro', valor: 300 }] }
const recusaComValores = (nota: NotaResumo, extra: Partial<Extract<PreviaNfe, { ok: true }>> = {}, venda = 1000) =>
  recusaEmAbas(nota, {
    resumo: { ...previaSemRenave.resumo!, valor: venda, pagamentos: [{ tipo: 'Dinheiro', valor: venda }], pagamentosDaVenda: [{ tipo: 'dinheiro', valor: venda }] },
    valoresAnteriores: GUARDADOS, ...extra,
  })
const botaoDoReenvio = (container: Element) => botao(container, /^(Salvar e reenviar|Salvar e emitir|Reenviar|Emitir a nova)/)

test('recusada reabre com o valor e os pagamentos guardados, e "Salvar e reenviar" mostra o valor e os manda (#1037, cenários 16 e 34)', async () => {
  const chamadas = registrarReenvios()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaComValores(recusa237) }
  const { container, click } = await abrirPainel()
  await irPara(container, 'Venda')
  assert.deepEqual([campoValor(container)?.value, campoPagamento(container, 0)?.value, campoPagamento(container, 1)?.value], ['800,00', '500,00', '300,00'])
  assert.deepEqual([formaDe(container, 0)?.value, formaDe(container, 1)?.value], ['pix', 'dinheiro'])
  assert.match(limpo(painelDaAba(container)), /A nota sai com R\$ 200,00 a menos que a venda\./)
  assert.ok(marcaDaAba(container, 'Venda', 'tem mudança'))
  const cartao = cartaoDoQueMudou(container)
  assert.match(limpo(cartao), /2 campos.*Valor da nota:\s*R\$ 1\.000,00 → mudou para\s*R\$ 800,00/)
  assert.equal(botao(cartao!, /Desfazer/), undefined, 'na recusa o cartão só mostra: a volta é pelo aviso')
  assert.match(limpo(botaoDoReenvio(container)), /^Salvar e reenviar nº 650 · R\$ 800,00$/)
  await click(/^Salvar e reenviar/)
  assert.deepEqual(chamadas[0][7], { valores: GUARDADOS })
})

test('venda corrigida para 900 entre a recusa e o reenvio: a nota segue 800, a tela mostra a venda e o aviso (#1037, cenário 19)', async () => {
  const chamadas = registrarReenvios()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaComValores(recusa237, {}, 900) }
  const { container, click } = await abrirPainel()
  await irPara(container, 'Venda')
  assert.equal(campoValor(container)?.value, '800,00')
  assert.match(limpo(painelDaAba(container)), /Valor da venda\s*R\$ 900,00/)
  assert.match(limpo(painelDaAba(container)), /A nota sai com R\$ 100,00 a menos que a venda\./)
  await click(/^Salvar e reenviar/)
  assert.deepEqual(chamadas[0][7], { valores: GUARDADOS })
})

test('na recusa o valor se muda: soma que não fecha trava o reenvio com o motivo, e o reenvio leva o novo par junto da tributação (#1037)', async () => {
  const chamadas = registrarReenvios()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaComValores(recusa237) }
  const { container, click } = await abrirPainel()
  await irPara(container, 'Venda')
  await digitarDinheiro(campoValor(container), '70000')
  assert.equal(botaoDoReenvio(container)?.disabled, true)
  assert.equal(motivoDe(container), 'Acerte os pagamentos na aba Venda: sobram R$ 100,00.')
  assert.ok(marcaDaAba(container, 'Venda', 'tem campo a corrigir'))
  await click(/^Salvar e reenviar/)
  assert.equal(chamadas.length, 0)
  await digitarDinheiro(campoPagamento(container, 1), '20000')
  await editarTrib(container, 'cfop', '5405')
  assert.match(limpo(cartaoDoQueMudou(container)), /3 campos.*Valor da nota.*Pagamentos.*CFOP/)
  assert.equal(botao(cartaoDoQueMudou(container)!, /Desfazer/), undefined)
  await click(/^Salvar e reenviar/)
  assert.deepEqual(chamadas[0][7], { cfop: '5405', valores: { valor: 700, pagamentos: [{ tipo: 'pix', valor: 500 }, { tipo: 'dinheiro', valor: 200 }] } })
})

test('"Voltar ao que está na venda" devolve os campos à venda, leva o foco ao valor e o reenvio não manda valores (#1037, cenário 34)', async () => {
  const chamadas = registrarReenvios()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaComValores(recusa237) }
  const { container, click } = await abrirPainel()
  await irPara(container, 'Venda')
  await click(/^Voltar ao que está na venda$/)
  assert.equal(campoValor(container)?.value, '1.000,00')
  assert.equal(formaDe(container, 1), null)
  assert.equal(document.activeElement, campoValor(container))
  assert.equal(cartaoDoQueMudou(container), null)
  assert.match(limpo(botaoDoReenvio(container)), /· R\$ 1\.000,00$/)
  await click(/^Salvar e reenviar/)
  assert.equal(chamadas[0].length, 7, 'sem edição o pedido é o de hoje')
})

for (const [nome, nota, rotulo] of [['"Reenviar" da recusa de empresa', recusa209, 'Reenviar nº 650'], ['"Emitir a nova nota" da denegada 301', denegada301, 'Emitir a nova nota']] as const) {
  test(`${nome} volta à conferência com o guardado, que vai no pedido (#1037, cenário 34)`, async () => {
    const chamadas = pedidoDeTransmitir()
    acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaComValores(nota) }
    const { container, click } = await abrirPainel()
    assert.equal(limpo(botaoDoReenvio(container)), rotulo, 'volta à conferência: o valor se vê lá')
    await click(new RegExp(`^${rotulo}`))
    assert.equal(campoValor(container)?.value, '800,00')
    assert.doesNotMatch(textoDa(container), /Voltar ao que está na venda/, 'na conferência a volta é o "Desfazer" do cartão')
    await marcarConferido(container)
    assert.match(limpo(emitirDe(container)), /Transmitir teste · R\$ 800,00/)
    await click(/Transmitir teste/)
    assert.deepEqual(chamadas[0][6], { valores: GUARDADOS })
  })
}

test('"Salvar e emitir a nova nota" da denegada 302 mostra o valor guardado e o manda junto da IE (#1037, cenário 34)', async () => {
  const chamadas = registrarReenvios()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaComValores(denegada302, { correcao: compradorPj('contribuinte', '123456') }) }
  const { container, click } = await abrirPainel()
  assert.equal(limpo(botaoDoReenvio(container)), 'Salvar e emitir a nova nota · R$ 800,00')
  await click(/^Salvar e emitir a nova nota/)
  assert.deepEqual(chamadas[0][1], { ieComprador: { clienteIndicadorIe: 'contribuinte', clienteInscricaoEstadual: '123456' } })
  assert.deepEqual(chamadas[0][7], { valores: GUARDADOS })
})

test('recusa que chega depois da abertura, sem nada digitado: a tela mostra o que a nota levou e o reenvio o leva (#1037)', async () => {
  const chamadas = registrarReenvios()
  let leituras = 0
  acoes = { ...acoes,
    previsualizarNfePropriaAction: async () => (leituras++ === 0 ? recusaComValores(recusa237, { notas: [], valoresAnteriores: null }) : recusaComValores(recusa237)),
    transmitirNfePropriaAction: async () => ({ ok: true, nota: recusa237 }) }
  const { container, click } = await abrirPainel()
  await marcarConferido(container)
  await click(/Transmitir teste/)
  await irPara(container, 'Venda')
  assert.equal(campoValor(container)?.value, '800,00')
  await click(/^Salvar e reenviar/)
  assert.deepEqual(chamadas[0][7], { valores: GUARDADOS })
})

test('vendedor numa recusa com valor mudado pela administração: vê o que vai ser reenviado, sem campo, e não manda valores (#1037, cenário 33)', async () => {
  const chamadas = registrarReenvios()
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaComValores(recusa210, { tributacao: tributacaoDoGrupo(false), correcao: compradorPj('contribuinte', '123456') }) }
  const { container, click } = await abrirPainel(false)
  await irPara(container, 'Venda')
  const venda = limpo(painelDaAba(container))
  assert.match(venda, /Valor da venda\s*R\$ 1\.000,00\s*Valor da nota\s*R\$ 800,00\s*Pagamentos\s*PIX\s*R\$ 500,00\s*Dinheiro\s*R\$ 300,00/)
  assert.match(venda, /A administração mudou o valor só nesta nota\. A venda e o caixa ficam iguais\./)
  assert.match(venda, /Para mudar o valor, peça à administração\./)
  assert.equal(painelDaAba(container)?.querySelector('input, select'), null)
  assert.equal(botao(painelDaAba(container)!, /Voltar ao que está na venda/), undefined)
  assert.equal(cartaoDoQueMudou(container), null)
  assert.match(limpo(botaoDoReenvio(container)), /· R\$ 800,00$/)
  await irPara(container, 'Comprador')
  await digitar(container.querySelector<HTMLInputElement>('#corr-ie')!, '999')
  await click(/^Salvar e reenviar/)
  assert.equal(chamadas[0].length, 2, 'o vendedor manda só a moto e a correção')
})

test('na recusa o IBPT e a base do ICMS também são do valor da nota (#1037)', async () => {
  const PADRAO = { ...PADRAO_DO_GRUPO, cstIcms: '00', aliquotaIcms: '12.00' }
  const tributacao = { ...tributacaoDoGrupo(), padrao: PADRAO, padraoPorDestino: { interno: PADRAO, interestadual: PADRAO } }
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaComValores(recusa237, { tributacao }) }
  const { container } = await abrirPainel()
  await irPara(container, 'Moto e tributação')
  await irPara(container, 'ICMS')
  assert.equal(valorDa(container, 'Base do ICMS')?.replace(/\s/g, ' '), 'R$ 800,00')
})

// ─── #1037, PR2: a tela de hoje (pendência tira o resumo) não emite com o valor da venda quando a nota tem outro ──────
const FRASE_DO_VALOR_DIFERENTE = /Esta nota tem valor ou pagamentos diferentes dos da venda, e daqui sairia com os da venda\. Não mude o valor da venda\./
/** Chave ligada e venda editada depois da recusa: com a pendência a prévia vem sem resumo nem tributação, e a recusa abre na tela de hoje. */
const comPendenciaDaIe = (nota: NotaResumo, extra: Partial<Extract<PreviaNfe, { ok: true }>> = {}): Extract<PreviaNfe, { ok: true }> => ({
  ...previaSemRenave, resumo: null, tributacao: null, pendencias: ['Inscrição estadual do comprador (contribuinte de ICMS) — edite a venda'],
  notas: [nota], correcao: compradorPj('contribuinte', null), valoresAnteriores: GUARDADOS, ...extra,
})
const RECUSAS_QUE_EMITEM = [
  ['denegada 302', denegada302, /^Salvar e emitir a nova nota$/],
  ['recusada 237', recusa237, /^Salvar e reenviar nº 650$/],
] as const
/** A tela de hoje pede a IE pelo rádio da denegada ou pelo campo do comprador. */
const informarAIe = async (container: Element) => digitar(container.querySelector<HTMLInputElement>('#corr-ie-numero, #corr-ie')!, '123456789')

for (const [quem, nota, nome] of RECUSAS_QUE_EMITEM) {
  test(`${quem} com valor guardado e pendência, quem edita: a tela de hoje não emite e diz o que falta na venda (#1037)`, async () => {
    const chamadas = registrarReenvios()
    acoes = { ...acoes, previsualizarNfePropriaAction: async () => comPendenciaDaIe(nota) }
    const { container, click } = await abrirPainel()
    assert.equal(container.querySelectorAll('[role=tab]').length, 0, 'é a tela de hoje')
    await informarAIe(container)
    assert.equal(botao(container, nome)?.disabled, true)
    assert.match(textoDa(container), FRASE_DO_VALOR_DIFERENTE)
    // Sem a pendência à vista, igualar o valor da venda ao da nota pareceria a saída.
    const trava = container.querySelector(`#${botao(container, nome)?.getAttribute('aria-describedby')}`)
    assert.deepEqual([...trava!.querySelectorAll('li')].map(li => li.textContent), ['Inscrição estadual do comprador (contribuinte de ICMS) — edite a venda'])
    await click(nome)
    assert.equal(chamadas.length, 0)
  })

  test(`${quem} sem valor guardado e com pendência, quem edita: a tela de hoje emite como antes (#1037, guarda)`, async () => {
    const chamadas = registrarReenvios()
    acoes = { ...acoes, previsualizarNfePropriaAction: async () => comPendenciaDaIe(nota, { valoresAnteriores: null }) }
    const { container, click } = await abrirPainel()
    await informarAIe(container)
    assert.equal(botao(container, nome)?.disabled, false)
    assert.doesNotMatch(textoDa(container), FRASE_DO_VALOR_DIFERENTE)
    await click(nome)
    assert.equal(chamadas[0].length, 7, 'o pedido é o de hoje, sem valores')
  })

  test(`${quem} com valor guardado e pendência, vendedor: segue como hoje, o servidor reaplica o guardado (#1037, guarda)`, async () => {
    const chamadas = registrarReenvios()
    acoes = { ...acoes, previsualizarNfePropriaAction: async () => comPendenciaDaIe(nota) }
    const { container, click } = await abrirPainel(false)
    await informarAIe(container)
    assert.equal(botao(container, nome)?.disabled, false)
    assert.doesNotMatch(textoDa(container), FRASE_DO_VALOR_DIFERENTE)
    // Essa tela não mostra valor nenhum a quem não edita.
    assert.doesNotMatch(limpo(container), /R\$/)
    await click(nome)
    assert.equal(chamadas[0].length, 2, 'o vendedor manda só a moto e a correção')
  })
}

for (const [digitado, centavos, bloqueia] of [['800,00', '80000', true], ['o mesmo da venda', '100000', false]] as const) {
  test(`valor digitado na sessão (${digitado}) e a venda ganha pendência antes do reenvio: ${bloqueia ? 'a tela de hoje não emite' : 'não é edição e a tela emite'} (#1037)`, async () => {
    const envios: unknown[][] = []
    let leituras = 0
    acoes = { ...acoes,
      previsualizarNfePropriaAction: async () => (leituras++ === 0
        ? recusaComValores(denegada302, { valoresAnteriores: null, correcao: compradorPj('contribuinte', '123456') })
        : comPendenciaDaIe(denegada302, { valoresAnteriores: null, correcao: compradorPj('contribuinte', '123456') })),
      corrigirEReenviarNfAction: async (...args: unknown[]) => { envios.push(args); return { ok: false, error: 'Inscrição estadual do comprador (contribuinte de ICMS) — edite a venda' } } }
    const { container, click } = await abrirPainel()
    await irPara(container, 'Venda')
    await digitarDinheiro(campoValor(container), '80000')
    if (!bloqueia) await digitarDinheiro(campoValor(container), centavos)
    await click(/^Salvar e emitir a nova nota/)
    assert.equal(container.querySelectorAll('[role=tab]').length, 0, 'sem resumo, é a tela de hoje')
    assert.equal(botao(container, /^Salvar e emitir a nova nota$/)?.disabled, bloqueia)
    assert.equal(FRASE_DO_VALOR_DIFERENTE.test(textoDa(container)), bloqueia)
    await click(/^Salvar e emitir a nova nota$/)
    assert.equal(envios.length, bloqueia ? 1 : 2)
  })
}

// Ao lado do cartão do valor, "corrige a venda" pareceria levar o valor para a venda: só os dados do comprador são gravados.
for (const [caso, extra, frase] of [
  ['só o comprador', {}, /Salvar corrige também os dados do comprador na venda nº 1\./],
  ['ano da nota', { nfAnoRevisao: true }, /Salvar corrige também os dados do comprador na venda nº 1 e o ano do veículo\./],
  ['ciclomotor', { exigeRenave: true, renave: RENAVE_COMPLETO_FATURAMENTO_DIRETO }, /Salvar corrige também os dados do comprador na venda nº 1 e os dados do veículo\./],
] as const) {
  test(`recusada em abas, ${caso}: a frase diz o que "Salvar" grava (#1037)`, async () => {
    acoes = { ...acoes, previsualizarNfePropriaAction: async () => recusaEmAbas(recusa237, extra) }
    const { container } = await abrirPainel()
    assert.match(container.textContent ?? '', frase)
  })
}

test('pagamento zerado que veio da venda: sem edição não há erro na tela; com edição, a linha pede o valor (#1037)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comVenda([{ tipo: 'pix', valor: 1000 }, { tipo: 'dinheiro', valor: 0 }]) }
  const { container } = await abrirPainel()
  const ERRO = /Informe o valor ou tire este pagamento\./
  assert.doesNotMatch(textoDa(painelDaAba(container)), ERRO)
  assert.equal(campoPagamento(container, 1)?.getAttribute('aria-invalid'), null)
  await marcarConferido(container)
  assert.equal(emitirDe(container)?.disabled, false)
  await digitarDinheiro(campoValor(container), '80000')
  assert.match(textoDa(painelDaAba(container)), ERRO)
  assert.equal(campoPagamento(container, 1)?.getAttribute('aria-invalid'), 'true')
})

// A nota pode ter saído com outro valor, e esta tela não sabe qual foi.
for (const [quem, administra] of [['quem edita', true], ['o vendedor', false]] as const) {
  test(`venda já faturada, ${quem}: a aba Venda não diz que o valor vem da venda (#1037)`, async () => {
    acoes = { ...acoes, previsualizarNfePropriaAction: async () => comAbas({ ambiente: 'Producao', jaFaturada: '123', tributacao: tributacaoDoGrupo(administra) }) }
    const { container } = await abrirPainel(administra)
    await irPara(container, 'Venda')
    assert.match(textoDa(painelDaAba(container)), /Venda nº 1/)
    assert.equal(painelDaAba(container)?.querySelector('input, select'), null)
    assert.doesNotMatch(textoDa(painelDaAba(container)), /vêm da venda|peça à administração/)
  })
}

test('forma antiga sem nome conhecido aparece como "Não informado" na lista, em "Na venda" e no cartão, nunca o código gravado (#1037)', async () => {
  acoes = { ...acoes, previsualizarNfePropriaAction: async () => comVenda([{ tipo: 'nao_informado', valor: 1000 }]) }
  const { container, click } = await abrirPainel()
  assert.equal(formaDe(container, 0)?.selectedOptions[0]?.textContent, 'Não informado')
  await digitarDinheiro(campoValor(container), '80000')
  assert.match(limpo(painelDaAba(container)), /Na venda: Não informado R\$ 1\.000,00/)
  assert.match(limpo(cartaoDoQueMudou(container)), /Pagamentos:\s*Não informado R\$ 1\.000,00 → mudou para\s*Não informado R\$ 800,00/)
  await click(/Incluir pagamento/)
  assert.ok(container.querySelector('button[aria-label="Tirar o pagamento 1, Não informado"]'))
  assert.doesNotMatch(textoDa(container), /nao_informado/)
})

// O jsdom não calcula layout: o que se vê aqui é o pedido de rolagem no foco e a margem que guarda o lugar do rótulo.
test('ao focar o valor da nota, o campo pede rolagem com margem para o rótulo ficar à vista (#1037)', async () => {
  const vistos: string[] = []
  const prototipo = dom.window.HTMLElement.prototype as unknown as { scrollIntoView?: () => void }
  const antes = prototipo.scrollIntoView
  prototipo.scrollIntoView = function (this: HTMLElement) { vistos.push(this.id) }
  try {
    acoes = { ...acoes, previsualizarNfePropriaAction: async () => comVenda(UMA_FORMA) }
    const { container } = await abrirPainel()
    assert.deepEqual(vistos, [])
    await act(async () => campoValor(container)!.focus())
    assert.deepEqual(vistos, ['nota-valor'])
    assert.ok(classesDe(campoValor(container)).includes('[@media(min-height:30rem)]:scroll-mt-8'))
  } finally {
    prototipo.scrollIntoView = antes
  }
})
