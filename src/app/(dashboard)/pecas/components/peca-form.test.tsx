// NCM e CEST no Editar da peça (#992): a tela confere o formato antes de chamar o servidor, e só manda o que a
// pessoa mudou. Criar peça não mostra os campos. Fronteira mockada: as ações do servidor e o toast.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { botao, clicar, esperar, montarDialogo } from '@/test/dialogo-em-tela'

const { desmontar: desmontarDom } = montarDom()

const atualizar = mock.fn(async (_id: string, _entrada: unknown) => ({ ok: true as const, dados: undefined }))
const criar = mock.fn(async (_entrada: unknown) => ({ ok: true as const, dados: { id: 'n-1', nome: 'X', valor: '0.00', quantidadeEstoque: 0 } }))
const erro = mock.fn((_mensagem: string) => {})

const mocks = [
  mock.module('../actions', { namedExports: {
    criarPecaAction: (entrada: unknown) => criar(entrada),
    atualizarPecaAction: (id: string, entrada: unknown) => atualizar(id, entrada),
  } }),
  mock.module('sonner', { namedExports: { toast: { success: () => {}, error: (m: string) => erro(m) } } }),
]

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const m of [atualizar, criar, erro]) m.mock.resetCalls()
  for (const desmontar of montados.splice(0)) await desmontar()
})
after(() => { for (const m of mocks) m.restore(); desmontarDom() })

const PECA = { id: 'p-1', nome: 'Retrovisor', valor: '50.00', quantidadeEstoque: 5, ncm: '87141000', cest: '2800100' }

async function montar(props: Record<string, unknown>) {
  const { PecaForm } = await import('./peca-form')
  const t = await montarDialogo(PecaForm as never, { open: true, onOpenChange: () => {}, lojaEstoque: null, ...props } as never)
  montados.push(t.desmontar)
  return t
}
const valorDe = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value
const salvar = (t: Awaited<ReturnType<typeof montar>>) => t.act(async () => { clicar(botao('Salvar')); await esperar(50) })

test('editar mostra o NCM e o CEST da peça nos campos', async () => {
  await montar({ pecaInicial: PECA })
  assert.equal(valorDe('peca-ncm'), '87141000')
  assert.equal(valorDe('peca-cest'), '2800100')
})

test('peça antiga, sem NCM nem CEST, abre com os campos vazios', async () => {
  await montar({ pecaInicial: { ...PECA, ncm: null, cest: null } })
  assert.equal(valorDe('peca-ncm'), '')
  assert.equal(valorDe('peca-cest'), '')
})

test('NCM fora do formato: a tela recusa com a frase do servidor e não chama a ação', async () => {
  const t = await montar({ pecaInicial: PECA })
  await t.preencher('peca-ncm', '123')
  await salvar(t)
  assert.deepEqual(erro.mock.calls.map(c => c.arguments[0]), ['NCM precisa ter 8 dígitos'])
  assert.equal(atualizar.mock.calls.length, 0)
})

test('CEST fora do formato: a tela recusa e não chama a ação; vazio é aceito', async () => {
  const t = await montar({ pecaInicial: PECA })
  await t.preencher('peca-cest', '28001')
  await salvar(t)
  assert.deepEqual(erro.mock.calls.map(c => c.arguments[0]), ['CEST precisa ter 7 dígitos (ou ficar vazio)'])
  assert.equal(atualizar.mock.calls.length, 0)

  await t.preencher('peca-cest', '')
  await salvar(t)
  assert.equal(atualizar.mock.calls.length, 1)
  assert.deepEqual((atualizar.mock.calls[0].arguments[1] as { fiscal: unknown }).fiscal, { cest: '' }, 'só o campo mudado')
})

test('NCM e CEST mudados vão no pedido como digitados; sem mudança, o pedido não leva o fiscal', async () => {
  const t = await montar({ pecaInicial: PECA })
  await salvar(t)
  assert.equal('fiscal' in (atualizar.mock.calls[0].arguments[1] as object), false, 'não regrava o que a pessoa não mexeu')

  await t.preencher('peca-ncm', '8714.99.00')
  await t.preencher('peca-cest', '28.002.00')
  await salvar(t)
  assert.equal(atualizar.mock.calls[1].arguments[0], 'p-1')
  assert.deepEqual((atualizar.mock.calls[1].arguments[1] as { fiscal: unknown }).fiscal, { ncm: '8714.99.00', cest: '28.002.00' })
})

test('mudou só um dos dois: o pedido leva só esse campo, para não desfazer o outro que uma entrada gravou no meio', async () => {
  const t = await montar({ pecaInicial: PECA })
  await t.preencher('peca-ncm', '8714.99.00')
  await salvar(t)
  assert.deepEqual((atualizar.mock.calls[0].arguments[1] as { fiscal: unknown }).fiscal, { ncm: '8714.99.00' })

  await t.preencher('peca-ncm', '87141000')
  await t.preencher('peca-cest', '28.002.00')
  await salvar(t)
  assert.deepEqual((atualizar.mock.calls[1].arguments[1] as { fiscal: unknown }).fiscal, { cest: '28.002.00' })
})

test('CEST sem NCM: a tela recusa com a frase clara e não chama a ação (peça sem fiscal com só o CEST, ou NCM apagado com o CEST ainda lá)', async () => {
  const frase = 'CEST sem NCM: preencha o NCM ou deixe o CEST vazio'
  const semFiscal = await montar({ pecaInicial: { ...PECA, ncm: null, cest: null } })
  await semFiscal.preencher('peca-cest', '2800100')
  await salvar(semFiscal)
  assert.deepEqual(erro.mock.calls.map(c => c.arguments[0]), [frase])
  assert.equal(atualizar.mock.calls.length, 0)

  const comFiscal = await montar({ pecaInicial: PECA })
  await comFiscal.preencher('peca-ncm', '')
  await salvar(comFiscal)
  assert.deepEqual(erro.mock.calls.map(c => c.arguments[0]), [frase, frase])
  assert.equal(atualizar.mock.calls.length, 0)
})

test('cadastrar peça nova não mostra os campos e não manda o fiscal', async () => {
  const t = await montar({ nomeInicial: 'Capacete' })
  assert.equal(valorDe('peca-ncm'), undefined)
  assert.equal(valorDe('peca-cest'), undefined)
  await salvar(t)
  assert.equal(criar.mock.calls.length, 1)
  assert.equal('fiscal' in (criar.mock.calls[0].arguments[0] as object), false)
})
