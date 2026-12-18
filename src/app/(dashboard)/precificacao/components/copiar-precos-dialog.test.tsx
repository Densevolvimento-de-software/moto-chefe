// Diálogo "Copiar preços para outras lojas" (#932, protótipo aprovado): o que cada passo mostra, o que envia e a trava
// enquanto envia. As actions são a fronteira de fora; o resto roda de verdade.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import type { ResultadoAction } from '@/lib/resultado-action'
import type { PreviaDaCopia } from '@/lib/copiar-precos-loja'
import { montarDom } from '@/test/montar-dom'
import { apertarEscape, botao, caixa, clicar, DEPOIS_DA_ANIMACAO_MS, dialogoAberto, esperar, montarDialogo, textoDaTela } from '@/test/dialogo-em-tela'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const ORIGEM = { id: 'o', nome: 'Loja Centro' }
const DESTINOS = [{ id: 'l', nome: 'Loja Leste' }, { id: 'n', nome: 'Loja Norte' }, { id: 'oe', nome: 'Loja Oeste' }, { id: 's', nome: 'Loja Sul' }]
const PREVIA: PreviaDaCopia = {
  origem: 'Loja Centro',
  repetidosNaOrigem: [],
  lojas: [
    { lojaId: 'l', nome: 'Loja Leste', mudam: 9, iguais: 3, ficamInativos: 1, fora: ['MODELO D4'] },
    { lojaId: 'n', nome: 'Loja Norte', mudam: 12, iguais: 0, ficamInativos: 0, fora: [] },
  ],
}
const ok = (dados: PreviaDaCopia): ResultadoAction<PreviaDaCopia> => ({ ok: true, dados })

const api = {
  previa: mock.fn(async (_origem: string, _destinos: string[]): Promise<ResultadoAction<PreviaDaCopia>> => ok(PREVIA)),
  copiar: mock.fn(async (_origem: string, _destinos: string[]): Promise<ResultadoAction<PreviaDaCopia>> => ok(PREVIA)),
}
mock.module('../actions', { namedExports: {
  previaCopiaPrecosAction: (o: string, d: string[]) => api.previa(o, d),
  copiarPrecosAction: (o: string, d: string[]) => api.copiar(o, d),
} })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const m of Object.values(api)) { m.mock.resetCalls(); m.mock.mockImplementation(async () => ok(PREVIA)) }
  for (const desmontar of montados.splice(0)) await desmontar()
})

async function montar() {
  const { CopiarPrecosDialog } = await import('./copiar-precos-dialog')
  const onFechar = mock.fn()
  const t = await montarDialogo(CopiarPrecosDialog, { aberto: true, onFechar, origem: ORIGEM, destinos: DESTINOS })
  montados.push(t.desmontar)
  /** Passo 1 com Leste e Norte marcadas, até o passo 2. */
  const ateConferir = async () => { await t.marcar('Loja Leste'); await t.marcar('Loja Norte'); await t.clique('Conferir 2 lojas') }
  return { ...t, onFechar, ateConferir }
}
const cartaoDa = (loja: string) => [...document.querySelectorAll('li')].find(li => (li.textContent ?? '').startsWith(loja))?.textContent ?? ''

test('as lojas começam desmarcadas, a origem não está na lista e Conferir só vale com loja marcada', async () => {
  await montar()
  assert.deepEqual(DESTINOS.map(l => caixa(l.nome)!.checked), [false, false, false, false])
  assert.equal(caixa('Loja Centro'), null, 'a origem não é destino')
  assert.ok(botao('Conferir')!.disabled)
  assert.match(textoDaTela(), /Os preços de Loja Centro vão para as lojas que você marcar/)
})

test('"Marcar todas" marca e desmarca todas, e o botão conta as lojas marcadas', async () => {
  const t = await montar()
  await t.marcar('Marcar todas (4)')
  assert.deepEqual(DESTINOS.map(l => caixa(l.nome)!.checked), [true, true, true, true])
  assert.ok(botao('Conferir 4 lojas'))
  await t.marcar('Loja Sul')
  assert.equal(caixa('Marcar todas (4)')!.checked, false, 'uma desmarcada tira o "todas"')
  assert.ok(botao('Conferir 3 lojas'))
  await t.marcar('Marcar todas (4)'); await t.marcar('Marcar todas (4)')
  assert.deepEqual(DESTINOS.map(l => caixa(l.nome)!.checked), [false, false, false, false])
})

test('Conferir manda a origem e só as lojas marcadas, e o passo 2 mostra por loja o que muda, o que já está igual e o que fica de fora', async () => {
  const t = await montar()
  await t.ateConferir()
  assert.deepEqual(api.previa.mock.calls.map(c => c.arguments), [['o', ['l', 'n']]])
  assert.match(textoDaTela(), /21 preços mudam em 2 lojas/)
  const leste = cartaoDa('Loja Leste')
  for (const chip of ['9 mudam', '3 já iguais', '1 fica de fora', '1 fica inativo', 'Só Loja Centro tem: MODELO D4. Não é criado em Loja Leste.']) assert.ok(leste.includes(chip), chip)
  const norte = cartaoDa('Loja Norte')
  assert.ok(norte.includes('12 mudam'))
  assert.doesNotMatch(norte, /já igual|de fora|inativo/, 'chip sem número não aparece')
  assert.equal(api.copiar.mock.callCount(), 0, 'conferir não copia')
})

// Prévia lenta: quem marcasse outra loja nessa espera veria a conferência de uma escolha e copiaria outra.
const SO_LESTE: PreviaDaCopia = { ...PREVIA, lojas: [PREVIA.lojas[0]] }
async function conferirDevagar(t: Awaited<ReturnType<typeof montar>>) {
  let liberar: () => void = () => {}
  api.previa.mock.mockImplementation(() => new Promise(r => { liberar = () => r(ok(SO_LESTE)) }))
  await t.marcar('Loja Leste')
  await t.act(async () => { clicar(botao('Conferir 1 loja')); await esperar(20) })
  assert.ok(botao('Conferindo...')!.disabled)
  return () => t.act(async () => { liberar(); await esperar(20) })
}

test('enquanto confere, as caixas de escolha das lojas e a "Marcar todas" ficam travadas', async () => {
  const t = await montar()
  const terminar = await conferirDevagar(t)
  for (const rotulo of ['Marcar todas (4)', ...DESTINOS.map(l => l.nome)]) assert.ok(caixa(rotulo)!.disabled, `${rotulo} trava enquanto confere`)
  await terminar()
})

// O clique sintético do jsdom passa pela caixa travada; o navegador nem o entregaria. Aqui só prova que, se a marcação mudar na espera,
// a cópia ainda leva as lojas que a prévia mostrou.
test('a cópia leva as lojas que foram conferidas, não a marcação de depois', async () => {
  const t = await montar()
  const terminar = await conferirDevagar(t)
  await t.marcar('Loja Norte')
  await terminar()
  assert.match(textoDaTela(), /9 preços mudam em 1 loja/)
  await t.clique('Copiar para 1 loja')
  assert.deepEqual(api.copiar.mock.calls.map(c => c.arguments), [['o', ['l']]])
})

test('Copiar manda as mesmas lojas, termina em "N preços copiados" por loja e Fechar fecha', async () => {
  const t = await montar()
  await t.ateConferir()
  await t.clique('Copiar para 2 lojas')
  assert.deepEqual(api.copiar.mock.calls.map(c => c.arguments), [['o', ['l', 'n']]])
  assert.match(textoDaTela(), /21 preços copiados/)
  assert.match(textoDaTela(), /Loja Leste: 9 · Loja Norte: 12/)
  assert.match(textoDaTela(), /Ficou registrado no log/)
  await t.clique('Fechar')
  assert.equal(t.onFechar.mock.callCount(), 1)
})

test('"Voltar e mudar as lojas" volta ao passo 1 com as lojas marcadas, e conferir de novo manda a escolha nova', async () => {
  const t = await montar()
  await t.ateConferir()
  await t.clique('Voltar e mudar as lojas')
  assert.deepEqual(DESTINOS.map(l => caixa(l.nome)!.checked), [true, true, false, false])
  await t.marcar('Loja Sul')
  await t.clique('Conferir 3 lojas')
  assert.deepEqual(api.previa.mock.calls.map(c => c.arguments), [['o', ['l', 'n']], ['o', ['l', 'n', 's']]])
})

test('recusa da prévia aparece no passo 1, que continua aberto e deixa tentar de novo', async () => {
  api.previa.mock.mockImplementationOnce(async () => ({ ok: false, erro: 'Loja não encontrada' }))
  const t = await montar()
  await t.ateConferir()
  assert.match(textoDaTela(), /Loja não encontrada/)
  assert.ok(caixa('Loja Leste'), 'segue no passo de escolher')
  assert.ok(!botao('Conferir 2 lojas')!.disabled)
  await t.clique('Conferir 2 lojas')
  assert.match(textoDaTela(), /21 preços mudam/)
  assert.doesNotMatch(textoDaTela(), /Loja não encontrada/)
})

test('recusa da cópia aparece no passo 2, sem "pronto", e deixa tentar de novo', async () => {
  api.copiar.mock.mockImplementationOnce(async () => ({ ok: false, erro: 'Loja não encontrada' }))
  const t = await montar()
  await t.ateConferir()
  await t.clique('Copiar para 2 lojas')
  assert.match(textoDaTela(), /Loja não encontrada/)
  assert.doesNotMatch(textoDaTela(), /preços copiados/)
  assert.ok(!botao('Copiar para 2 lojas')!.disabled)
  assert.equal(t.onFechar.mock.callCount(), 0)
})

test('envio sem resposta avisa para conferir os preços antes de tentar de novo e destrava', async () => {
  api.copiar.mock.mockImplementationOnce(async () => { throw new Error('rede') })
  const t = await montar()
  await t.ateConferir()
  await t.clique('Copiar para 2 lojas')
  assert.match(textoDaTela(), /Sem resposta do servidor\. Confira os preços das lojas antes de tentar de novo\./)
  assert.ok(!botao('Copiar para 2 lojas')!.disabled)
})

test('trava enquanto envia: duplo clique copia uma vez, botões desabilitados e Escape não fecha', async () => {
  let liberar: () => void = () => {}
  api.copiar.mock.mockImplementation(() => new Promise(r => { liberar = () => r(ok(PREVIA)) }))
  const t = await montar()
  await t.ateConferir()
  await t.act(async () => { clicar(botao('Copiar para 2 lojas')); clicar(botao('Copiar para 2 lojas')); await esperar(20) })
  assert.equal(api.copiar.mock.callCount(), 1)
  assert.ok(botao('Copiando...')!.disabled)
  assert.ok(botao('Voltar e mudar as lojas')!.disabled && botao('Cancelar')!.disabled)
  await t.act(async () => { apertarEscape(); await esperar(DEPOIS_DA_ANIMACAO_MS) })
  assert.equal(t.onFechar.mock.callCount(), 0, 'Escape não fecha enquanto envia')
  assert.ok(dialogoAberto())
  await t.act(async () => { liberar(); await esperar(20) })
  assert.match(textoDaTela(), /21 preços copiados/)
})

test('quando nenhum preço muda, o passo 2 avisa e não deixa copiar', async () => {
  api.previa.mock.mockImplementation(async () => ok({ ...PREVIA, lojas: PREVIA.lojas.map(l => ({ ...l, mudam: 0, ficamInativos: 0 })) }))
  const t = await montar()
  await t.ateConferir()
  assert.match(textoDaTela(), /Nenhum preço muda nas lojas marcadas/)
  assert.ok(botao('Copiar para 2 lojas')!.disabled)
})

test('modelo com nome repetido na origem aparece no aviso do passo 2', async () => {
  api.previa.mock.mockImplementation(async () => ok({ ...PREVIA, repetidosNaOrigem: ['MODELO X1'] }))
  const t = await montar()
  await t.ateConferir()
  assert.match(textoDaTela(), /Com nome repetido em Loja Centro, não é copiado: MODELO X1/)
})
