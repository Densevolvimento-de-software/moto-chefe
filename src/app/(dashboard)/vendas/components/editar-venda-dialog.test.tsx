// Campo do número da NF no Editar venda (#746): travado enquanto a NF do MOVA viva existe, editável sem ela.
// A recusa do servidor tem teste de banco (cancelar-venda-devolucao.db.test.ts); aqui só o que a tela mostra.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { esperar, clicar, montarDialogo, textoDaTela } from '@/test/dialogo-em-tela'
import type { VendaComDetalhes } from '@/lib/queries/vendas'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const actionsMock = mock.module('../actions', { namedExports: { editarVendaAction: async () => ({ ok: true }) } })
const maquininhasMock = mock.module('@/components/use-maquininhas', { namedExports: { useMaquininhas: () => [] } })
const sonnerMock = mock.module('sonner', { namedExports: { toast: { error: () => {}, success: () => {} } } })
after(() => { actionsMock.restore(); maquininhasMock.restore(); sonnerMock.restore() })

const FRASE_TRAVADA = 'Esta NF foi emitida pelo MOVA: o número não muda aqui.'

const VENDA = {
  id: 'venda-1', numero: 31601, dataVenda: new Date('2026-08-13T15:00:00Z'), modelo: 'S3 Urban', marca: 'Sunra', chassi: '9C2KC2200NR001234',
  lojaId: 'loja-1', vendedorId: 'vendedor-1', vendedorNome: 'Carlos Lima', origemId: null, origemDetalhe: null,
  valor: '12990.00', formaPagamento: 'pix', pagamentos: [], notaFiscalSaida: '1234', nfVivaDeProducao: true,
  clienteNome: 'Mariana Alves', clienteCpf: '52998224725', clienteCelular: null, clienteEmail: null, clienteCep: null,
  clienteLogradouro: null, clienteNumero: null, clienteComplemento: null, clienteBairro: null, clienteCidade: null,
  clienteEstado: null, representanteNome: null, representanteCpf: null, clienteIndicadorIe: null, clienteInscricaoEstadual: null,
  cor: 'Cinza', modeloId: 'modelo-1', motoId: 'moto-1', blingNfeId: null, statusConciliacao: 'pendente', nfLiberadaEm: null,
  lojaNome: 'Loja Centro', conciliadoValor: 0, pixConciliadoValor: 0, contratoStatus: null, checklistStatus: null, origemNome: null,
  certificadoBateria: false, checklistSinal: null, checklistLiberada: false,
} satisfies VendaComDetalhes

const desmontagens: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const desmontar of desmontagens.splice(0)) await desmontar()
})

async function abrir(venda: VendaComDetalhes) {
  const { EditarVendaDialog } = await import('./editar-venda-dialog')
  const tela = await montarDialogo(EditarVendaDialog, { venda, papel: 'aux_adm', vendedores: [], origens: [] })
  desmontagens.push(tela.desmontar)
  await tela.act(async () => { clicar(document.querySelector('button[title="Editar venda"]')); await esperar(50) })
  const campo = document.querySelector<HTMLInputElement>('input[placeholder="Número da NF"]')
  assert.ok(campo, 'campo do número da NF')
  return { campo }
}

test('NF do MOVA viva: o campo do número da NF fica desabilitado, com a frase de que o número não muda aqui (#746)', async () => {
  const { campo } = await abrir(VENDA)

  assert.equal(campo.disabled, true)
  assert.ok(textoDaTela().includes(FRASE_TRAVADA))
})

test('sem NF do MOVA viva, o campo do número da NF segue editável e sem a frase (#746)', async () => {
  const { campo } = await abrir({ ...VENDA, nfVivaDeProducao: false })

  assert.equal(campo.disabled, false)
  assert.equal(textoDaTela().includes(FRASE_TRAVADA), false)
})
