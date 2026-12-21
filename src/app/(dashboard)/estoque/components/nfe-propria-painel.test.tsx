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
  certificadoBateria: true,
  resumo: {
    cliente: { nome: 'Comprador de teste', documento: '35281765043', endereco: 'Rua de teste, 10', email: null },
    produto: { descricao: 'Ciclomotor de teste', ncm: '87116000', cest: '', cfop: '5102', cst: '102', origemEntrada: '0', origemSaida: '0' },
    valor: 1000, pagamentos: [{ tipo: 'Dinheiro', valor: 1000 }],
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
  podeConfigurarFiscal: false, podeGravarNumeracao: false, avisoEmissor: null,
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

async function abrirPainel(podeAdministrar = true) {
  const { createRoot } = await import('react-dom/client')
  const { NfePropriaPainel } = await import('./nfe-propria-painel')
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => root!.render(createElement(NfePropriaPainel, { motoId: 'moto-teste', onVoltar: () => {}, podeAdministrar, papel: podeAdministrar ? 'aux_adm' : 'vendedor' })))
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
