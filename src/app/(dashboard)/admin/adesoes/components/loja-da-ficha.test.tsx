// "Loja cobrada por esta ficha" na aba "Grupo e loja" de Admin > Adesões (#704, PR4): os 5 estados do protótipo (sem grupo, sem loja,
// escolhendo, ligada, grupo de 1 loja), só as lojas que o servidor manda (que pagam e ainda sem ficha), nada de trocar a loja de
// ficha ligada, a pergunta antes de ligar, os controles travados enquanto envia, o erro do servidor no toast e a confirmação dada uma
// vez quando a ficha volta recarregada com a loja ligada. A ficha recusada e o grupo sem loja não têm campo, e a frase da ficha ligada só
// promete o que o servidor cobra (grupo isento, sem valor mensal, contrato assinado, taxa do contrato antigo). Só a Server Action e o
// toast são a fronteira de fora.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { escolher } from '@/test/eventos-dom'
import { botao, clicar, esperar, montarDialogo, textoDaTela as textoBruto } from '@/test/dialogo-em-tela'
import type { AdesaoLinha, GrupoOpcao } from '../actions'

const { dom, desmontar: desmontarDom } = montarDom()
after(desmontarDom)
// O JSDOM não implementa `window.confirm`: o teste guarda o texto perguntado e responde o que o caso pede.
const perguntou: string[] = []
let resposta = true
;(dom.window as unknown as { confirm: (t: string) => boolean }).confirm = texto => { perguntou.push(texto); return resposta }
// O app escreve o valor com `moeda()`: o espaço depois do "R$" é o não separável. Os testes leem com espaço comum, menos um que o confere.
const textoDaTela = () => textoBruto().replace(/\u00a0/g, ' ')

const ligar = mock.fn(async (_adesaoId: string, _lojaId: string): Promise<{ ok: true } | { ok: false; erro: string }> => ({ ok: true }))
const toast = { success: mock.fn(), error: mock.fn() }
const mocks = [
  mock.module('../actions', { namedExports: { ligarFichaALojaAction: (a: string, l: string) => ligar(a, l) } }),
  mock.module('sonner', { namedExports: { toast } }),
]
after(() => { for (const m of mocks) m.restore() })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const m of [ligar, ...Object.values(toast)]) m.mock.resetCalls()
  ligar.mock.mockImplementation(async () => ({ ok: true }))
  perguntou.length = 0
  resposta = true
  for (const d of montados.splice(0)) await d()
})

type LojaDoGrupo = AdesaoLinha['lojas'][number]
const loja = (nome: string, o: Partial<LojaDoGrupo> = {}): LojaDoGrupo => ({ id: `id-${nome}`, nome, paga: true, adesaoId: null, ...o })
const GRUPO_NORTE: GrupoOpcao = { id: 'g-norte', nome: 'Grupo Norte', cnpjs: ['11222333000181'], ativo: true }
const GRUPO_SUL: GrupoOpcao = { id: 'g-sul', nome: 'Grupo Sul', cnpjs: ['11222333000262'], ativo: true }
const NORTE = [loja('CD Norte', { paga: false }), loja('Loja Bairro'), loja('Loja Centro', { adesaoId: 'outra-ficha' }), loja('Loja Fechada', { paga: false })]

const ficha = (o: Partial<AdesaoLinha> = {}): AdesaoLinha => ({
  id: 'ficha-1', loja: 'Loja Bairro', responsavel: 'Sócio Exemplo', celular: '(00) 90000-0000', usuarios: [], status: 'dados_completos',
  criadoEm: new Date('2026-12-10T12:00:00Z'), razaoSocial: null, cnpj: null, enderecoSede: null,
  sede: { cep: null, logradouro: null, numero: null, complemento: null, bairro: null, cidade: null, uf: null },
  email: null, responsavelCpf: null, valorMensal: '499.00', taxaImplantacao: '399.00', franqueadoMotochefe: false, motivoRecusa: null, recusadaEm: null, avisoRecusa: null,
  grupoId: GRUPO_NORTE.id, lojaId: null, lojaLigadaEm: null, isento: false, lojas: NORTE,
  contrato: { id: 'c-1', adesaoId: 'ficha-1', status: 'assinado', expiraEm: new Date('2026-12-20T12:00:00Z'), criadoEm: new Date('2026-12-10T12:00:00Z'), assinadoEm: new Date('2026-12-11T12:00:00Z'), versaoCobranca: 2, ultimoEnvio: 'enviado' },
  ...o,
})

async function montar(a: AdesaoLinha) {
  const { LojaDaFicha } = await import('./loja-da-ficha')
  const t = await montarDialogo(LojaDaFicha, { adesao: a, grupos: [GRUPO_NORTE, GRUPO_SUL] })
  montados.push(t.desmontar)
  return t
}
const seletor = () => document.querySelector('select') as HTMLSelectElement | null
const opcoes = () => [...(seletor()?.options ?? [])].map(o => o.textContent)
const LISTA_NORTE = 'Lojas do grupo: CD Norte (não paga), Loja Bairro (sem ficha), Loja Centro (ficha própria), Loja Fechada (não paga).'

test('ficha sem grupo: a loja só se liga depois que o grupo for ligado', async () => {
  await montar(ficha({ grupoId: null, lojas: [] }))
  assert.match(textoDaTela(), /Loja cobrada por esta ficha/)
  assert.match(textoDaTela(), /A loja se liga depois que o grupo for ligado\./)
  assert.ok(!seletor())
  assert.ok(!botao('Ligar à loja'))
  assert.ok(!textoDaTela().includes('Lojas do grupo'))
})

test('ficha recusada, ainda sem loja: não oferece o campo nem o botão e diz a regra do vínculo, a mesma frase do servidor', async () => {
  await montar(ficha({ status: 'recusada' }))
  assert.match(textoDaTela(), /Loja cobrada por esta ficha/)
  assert.ok(textoDaTela().includes('Adesão recusada não define a mensalidade de um grupo'))
  assert.ok(!seletor())
  assert.ok(!botao('Ligar à loja'))
})

test('grupo ainda sem loja: diz que o grupo não tem loja, sem campo, sem botão e sem a lista vazia de lojas', async () => {
  await montar(ficha({ lojas: [] }))
  assert.ok(textoDaTela().includes('O grupo ainda não tem loja: crie a loja primeiro.'))
  assert.ok(!seletor())
  assert.ok(!botao('Ligar à loja'))
  assert.ok(!textoDaTela().includes('Lojas do grupo'))
})

test('grupo ligado e loja não: o campo oferece só as lojas que pagam e ainda não têm ficha, o botão espera a escolha e as dicas dizem o resto', async () => {
  await montar(ficha())
  assert.deepEqual(opcoes(), ['Escolha a loja', 'Loja Bairro'])
  assert.equal((botao('Ligar à loja') as HTMLButtonElement).disabled, true)
  const tela = textoDaTela()
  assert.ok(tela.includes('Só aparecem as lojas do grupo que pagam e ainda não têm ficha. O CD não paga.'))
  assert.ok(tela.includes('Se o grupo já usa o MOVA e a ficha tem adesão a cobrar, a loja e o sócio ficam bloqueados assim que ela for ligada, até o pagamento. Nesse caso, o link vai por e-mail na próxima rodada da cobrança, às 8h, ou sai na hora quando o sócio clicar em "Pagar".'))
  assert.ok(tela.includes(LISTA_NORTE))
})

test('antes de ligar, pergunta com o nome da loja, avisa que ela não se troca depois e, com adesão a cobrar, que a loja e o sócio ficam bloqueados até o pagamento; cancelar não chama a action', async () => {
  const t = await montar(ficha())
  await escolher(seletor()!, 'id-Loja Bairro')
  resposta = false
  await t.clique('Ligar à loja')
  assert.equal(ligar.mock.callCount(), 0, 'cancelar não liga')
  assert.equal(toast.success.mock.callCount() + toast.error.mock.callCount(), 0)
  assert.equal(seletor()!.value, 'id-Loja Bairro', 'a escolha fica para o admin rever')
  assert.deepEqual(perguntou.map(p => p.replace(/\u00a0/g, ' ')),
    ['Ligar esta ficha à loja Loja Bairro? A loja não se troca depois. Se o grupo já usa o MOVA, a loja e o sócio ficam bloqueados até o pagamento da adesão de R$ 399,00.'])
  resposta = true
  await t.clique('Ligar à loja')
  assert.deepEqual(ligar.mock.calls.map(c => c.arguments), [['ficha-1', 'id-Loja Bairro']])
  assert.equal(perguntou.length, 2)
})

test('sem adesão a cobrar (taxa zero, contrato antigo, contrato ainda não assinado ou grupo isento), a pergunta só diz que a loja não se troca depois', async () => {
  const naoAssinado = { contrato: { ...ficha().contrato!, status: 'pendente', versaoCobranca: 2 } }
  for (const o of [{ taxaImplantacao: '0.00' }, { contrato: { ...ficha().contrato!, versaoCobranca: 1 } }, naoAssinado, { isento: true }]) {
    const t = await montar(ficha(o))
    await escolher(seletor()!, 'id-Loja Bairro')
    await t.clique('Ligar à loja')
    await montados.pop()!()
  }
  assert.deepEqual(perguntou, Array(4).fill('Ligar esta ficha à loja Loja Bairro? A loja não se troca depois.'))
})

test('escolhendo e ligando: pede a ligação da ficha à loja escolhida, trava o campo e o botão enquanto envia e confirma no toast', async () => {
  let liberar: () => void = () => {}
  ligar.mock.mockImplementationOnce(() => new Promise(ok => { liberar = () => ok({ ok: true }) }))
  const t = await montar(ficha())
  await escolher(seletor()!, 'id-Loja Bairro')
  assert.equal((botao('Ligar à loja') as HTMLButtonElement).disabled, false)
  await t.act(async () => { clicar(botao('Ligar à loja')); await esperar(20) })
  assert.deepEqual(ligar.mock.calls.map(c => c.arguments), [['ficha-1', 'id-Loja Bairro']])
  assert.equal((botao('Ligar à loja') as HTMLButtonElement).disabled, true, 'botão travado enquanto envia')
  assert.equal(seletor()!.disabled, true, 'campo travado enquanto envia')
  await t.act(async () => { liberar(); await esperar(20) })
  assert.deepEqual(toast.success.mock.calls.map(c => c.arguments[0]), ['Loja ligada à adesão'])
})

test('trocar o grupo da ficha com uma loja já escolhida: o botão volta a esperar a escolha, e a loja do grupo antigo não vai ao servidor', async () => {
  const t = await montar(ficha())
  await escolher(seletor()!, 'id-Loja Bairro')
  assert.equal((botao('Ligar à loja') as HTMLButtonElement).disabled, false)
  await t.redesenhar({ adesao: ficha({ grupoId: GRUPO_SUL.id, lojas: [loja('Loja Sul 1'), loja('Loja Sul 2')] }), grupos: [GRUPO_NORTE, GRUPO_SUL] })
  assert.deepEqual(opcoes(), ['Escolha a loja', 'Loja Sul 1', 'Loja Sul 2'])
  assert.equal((botao('Ligar à loja') as HTMLButtonElement).disabled, true)
  await t.clique('Ligar à loja')
  assert.equal(ligar.mock.callCount() + perguntou.length, 0)
})

test('a recusa do servidor aparece no toast com a frase dele, a escolha fica e os controles voltam', async () => {
  const frase = 'Esta loja já está ligada à adesão de Loja Centro'
  ligar.mock.mockImplementation(async () => ({ ok: false, erro: frase }))
  const t = await montar(ficha())
  await escolher(seletor()!, 'id-Loja Bairro')
  await t.clique('Ligar à loja')
  assert.deepEqual(toast.error.mock.calls.map(c => c.arguments[0]), [frase])
  assert.equal(toast.success.mock.callCount(), 0)
  assert.equal(seletor()!.value, 'id-Loja Bairro')
  assert.equal(seletor()!.disabled, false)
  assert.equal((botao('Ligar à loja') as HTMLButtonElement).disabled, false)
})

test('ligar dá a confirmação uma vez, e a ficha recarregada com a loja ligada troca o campo pela loja, no mesmo componente', async () => {
  const t = await montar(ficha())
  await escolher(seletor()!, 'id-Loja Bairro')
  await t.clique('Ligar à loja')
  // A action chama o revalidatePath: a tela volta com a ficha já ligada, no mesmo componente.
  await t.redesenhar({ adesao: ficha({ lojaId: 'id-Loja Bairro', lojaLigadaEm: new Date('2026-12-14T15:00:00Z'), lojas: NORTE.map(l => (l.nome === 'Loja Bairro' ? { ...l, adesaoId: 'ficha-1' } : l)) }), grupos: [GRUPO_NORTE] })
  assert.deepEqual(toast.success.mock.calls.map(c => c.arguments[0]), ['Loja ligada à adesão'])
  assert.match(textoDaTela(), /Loja BairroLigadaem 14\/12\/2026/)
  assert.ok(!seletor())
})

test('loja ligada: o nome, o selo, a data e os valores da ficha, sem campo nem botão para trocar a loja', async () => {
  await montar(ficha({ lojaId: 'id-Loja Bairro', lojaLigadaEm: new Date('2026-12-14T15:00:00Z'), lojas: NORTE.map(l => (l.nome === 'Loja Bairro' ? { ...l, adesaoId: 'ficha-1' } : l)) }))
  const tela = textoDaTela()
  assert.match(tela, /Loja BairroLigadaem 14\/12\/2026/)
  assert.ok(tela.includes('A cobrança desta loja segue os valores desta ficha: adesão de R$ 399,00 e mensalidade de R$ 499,00, a 1ª 30 dias depois do pagamento da adesão.'))
  assert.ok(textoBruto().includes('mensalidade de R$\u00a0499,00'), 'o valor sai de moeda(), com o espaço não separável do app')
  assert.ok(tela.includes('Lojas do grupo: CD Norte (não paga), Loja Bairro (esta ficha), Loja Centro (ficha própria), Loja Fechada (não paga).'))
  assert.ok(!seletor())
  assert.ok(!botao('Ligar à loja'))
})

const LIGADA = { lojaId: 'id-Loja Bairro', lojaLigadaEm: new Date('2026-12-14T15:00:00Z') }

test('loja ligada sem adesão a cobrar (taxa zero): só a mensalidade, sem falar da adesão nem de taxa', async () => {
  await montar(ficha({ ...LIGADA, taxaImplantacao: '0.00' }))
  assert.ok(textoDaTela().includes('A cobrança desta loja segue os valores desta ficha: mensalidade de R$ 499,00.'))
})

test('contrato antigo com taxa: não há adesão, e a frase diz que a 1ª mensalidade leva a taxa; contrato ainda não assinado conta como antigo', async () => {
  const antigo = 'A cobrança desta loja segue os valores desta ficha: mensalidade de R$ 499,00, e a 1ª mensalidade leva a taxa de R$ 399,00.'
  await montar(ficha({ ...LIGADA, contrato: { ...ficha().contrato!, versaoCobranca: 1 } }))
  assert.ok(textoDaTela().includes(antigo))
  await montados.pop()!()
  // O servidor só lê a versão do contrato assinado: um contrato v2 ainda pendente não promete adesão.
  await montar(ficha({ ...LIGADA, contrato: { ...ficha().contrato!, status: 'pendente', assinadoEm: null, versaoCobranca: 2 } }))
  assert.ok(textoDaTela().includes(antigo))
  assert.ok(!textoDaTela().includes('adesão de'))
})

test('grupo isento: a ficha ligada diz que não gera cobrança, sem prometer valores, também no grupo de 1 loja', async () => {
  await montar(ficha({ ...LIGADA, isento: true }))
  assert.ok(textoDaTela().includes('O grupo é isento: esta ficha não gera cobrança.'))
  assert.ok(!textoDaTela().includes('A cobrança desta loja segue'))
  await montados.pop()!()
  await montar(ficha({ grupoId: GRUPO_SUL.id, lojaId: 'id-Loja Única', isento: true, lojas: [loja('Loja Única', { adesaoId: 'ficha-1' })] }))
  assert.ok(textoDaTela().includes('O grupo é isento: esta ficha não gera cobrança.'))
  assert.ok(!textoDaTela().includes('ligada a esta ficha na hora'))
})

test('ficha ligada sem valor mensal: manda preencher na aba Contrato, sem "R$ 0,00", também no grupo de 1 loja', async () => {
  await montar(ficha({ ...LIGADA, valorMensal: null }))
  assert.ok(textoDaTela().includes('A ficha está sem valor mensal: preencha na aba Contrato.'))
  assert.ok(!textoDaTela().includes('R$ 0,00') && !textoDaTela().includes('A cobrança desta loja segue'))
  await montados.pop()!()
  await montar(ficha({ grupoId: GRUPO_SUL.id, lojaId: 'id-Loja Única', valorMensal: null, lojas: [loja('Loja Única', { adesaoId: 'ficha-1' })] }))
  assert.ok(textoDaTela().includes('A ficha está sem valor mensal: preencha na aba Contrato.'))
})

test('ficha ligada a uma loja que depois foi desativada: diz que a loja não gera cobrança, com ou sem data de ligação, e não fala de valores nem de ligação na hora', async () => {
  const fechada = (lojaLigadaEm: Date | null) => ficha({ lojaId: 'id-Loja Fechada', lojaLigadaEm, lojas: [loja('Loja Fechada', { paga: false, adesaoId: 'ficha-1' }), loja('Loja Nova')] })
  await montar(fechada(new Date('2026-12-14T15:00:00Z')))
  assert.match(textoDaTela(), /Loja FechadaLigadaem 14\/12\/2026/)
  assert.ok(textoDaTela().includes('A loja está desativada: esta ficha não gera cobrança.'))
  await montados.pop()!()
  await montar(fechada(null))
  assert.ok(textoDaTela().includes('A loja está desativada: esta ficha não gera cobrança.'))
  assert.ok(!textoDaTela().includes('A cobrança desta loja segue') && !textoDaTela().includes('ligada a esta ficha na hora'))
})

test('grupo de 1 loja pagante, ligada na hora pelo sistema (sem data de ligação): diz que foi sem escolher', async () => {
  await montar(ficha({ grupoId: GRUPO_SUL.id, lojaId: 'id-Loja Única', lojas: [loja('Loja Única', { adesaoId: 'ficha-1' })] }))
  const tela = textoDaTela()
  assert.match(tela, /Loja ÚnicaLigada/)
  assert.doesNotMatch(tela, /Ligadaem/, 'sem data: o sistema não grava a data nessa ligação')
  assert.ok(tela.includes('O Grupo Sul tem 1 loja pagante: ela foi ligada a esta ficha na hora, sem escolher.'))
  assert.ok(tela.includes('Lojas do grupo: Loja Única (esta ficha).'))
})

test('ligada pela tela num grupo que hoje tem 1 loja pagante: a data aparece e a frase é a dos valores, não a da ligação na hora', async () => {
  await montar(ficha({ grupoId: GRUPO_SUL.id, lojaId: 'id-Loja Única', lojaLigadaEm: new Date('2026-12-14T15:00:00Z'), lojas: [loja('Loja Única', { adesaoId: 'ficha-1' }), loja('Loja Antiga', { paga: false })] }))
  assert.match(textoDaTela(), /Loja ÚnicaLigadaem 14\/12\/2026/)
  assert.ok(textoDaTela().includes('A cobrança desta loja segue os valores desta ficha: adesão de R$ 399,00 e mensalidade de R$ 499,00'))
  assert.ok(!textoDaTela().includes('ligada a esta ficha na hora'))
})
