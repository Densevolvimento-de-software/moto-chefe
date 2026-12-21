// Teste de banco: num grupo com 2 CNPJs, a linha da conciliação de cartão só recebe e só lista venda das lojas
// do CNPJ dela. Roda as actions de verdade contra o Postgres descartável; só a sessão, o cookie do grupo ativo e
// o cache do Next são simulados.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, cnpjIdDoGrupo, recusadoPorNulo, semearContaBase, semearDoisCnpjs, semearGrupo, semearUsuario, semearVenda } from '@/test/semear-conta'
import { sessaoDe, type Sessao } from '@/test/sessao'
import { cartaoInfinitePay, montarRelatorioInfinitePay } from '@/test/relatorio-infinitepay-sintetico'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

let db: typeof import('@/lib/db')['db']
let actions: typeof import('@/app/(dashboard)/conciliacao/actions')
let usuario: Sessao

const authMock = mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => usuario } })
const cacheMock = mock.module('next/cache', { namedExports: { revalidatePath: () => {} } })
const headersMock = mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => undefined }) } })

before(async () => {
  ;({ db } = await import('@/lib/db'))
  actions = await import('@/app/(dashboard)/conciliacao/actions')
})
after(async () => {
  authMock.restore(); cacheMock.restore(); headersMock.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (q: ReturnType<typeof sql>) => ((await db.execute(q)) as unknown as { rows: any[] }).rows

// Grupo com 2 CNPJs: a loja A (da base, CNPJ A) e a loja B (CNPJ B). O usuário é do aux_adm da loja A.
async function grupoComDoisCnpjs() {
  const c = await semearDoisCnpjs(db, { prefixo: 'CNPJRELAT', nome: randomUUID() })
  const usuarioId = await semearUsuario(db, c, { papel: 'aux_adm' })
  return { ...c, usuarioId }
}
type Grupo = Awaited<ReturnType<typeof grupoComDoisCnpjs>>

const entrarComo = (c: Grupo) => { usuario = sessaoDe(c, 'aux_adm', c.usuarioId) }

// Venda de moto na loja, com o CNPJ de entrada da loja (com 2 CNPJs o banco exige o da moto) e um nome único,
// para a busca manual achar só esta.
async function vendaNaLoja(c: { usuarioId: string }, lojaId: string, valor: number, nome: string, autorizacao?: string) {
  const [loja] = await linhas(sql`select cnpj_grupo_id from lojas where id = ${lojaId}`)
  const id = await semearVenda(db, lojaId, c.usuarioId, loja.cnpj_grupo_id)
  const pagamento = { tipo: 'cartao_credito', valor, parcelas: 1, ...(autorizacao ? { autorizacao } : {}) }
  await linhas(sql`update vendas set cliente_nome = ${nome}, valor = ${valor}, data_venda = '2026-11-05 12:00:00-03'::timestamptz,
    pagamentos = ${JSON.stringify([pagamento])}::jsonb where id = ${id}`)
  return id as string
}

// Maquininha do CNPJ dado; devolve o id, que a tela manda no formulário.
async function maquininha(c: { grupoId: string }, operadora: string, cnpjGrupoId: string) {
  const [m] = await linhas(sql`insert into maquininhas (grupo_id, nome, operadora, cnpj_grupo_id)
    values (${c.grupoId}, ${operadora}, ${operadora}, ${cnpjGrupoId}) returning id`)
  return m.id as string
}
const maquininhaStone = (c: { grupoId: string }, cnpjGrupoId: string) => maquininha(c, 'stone', cnpjGrupoId)

// Relatório Stone no formato que a action lê: cabeçalho que a detecta e 16 colunas por venda (STONE ID na 6ª, serial na 15ª).
const CABECALHO_STONE = 'DOCUMENTO;STONECODE;DATA;BANDEIRA;PRODUTO;STONE ID;PARCELAS;VALOR;LIQUIDO;A;B;C;PORTADOR;D;N DE SERIE;STATUS'
function relatorioStone(vendas: { stoneId: string; valor: string; serial?: string }[]) {
  const corpo = vendas.map(v => ['', '', '05/11/2026 10:00', 'visa', 'Crédito à vista', v.stoneId, '1', v.valor, v.valor, '', '', '', 'portador', '', v.serial ?? '', 'Aprovada'].join(';'))
  return [CABECALHO_STONE, ...corpo].join('\n')
}
// O formato do relatório vem do cabeçalho do arquivo, não do nome: serve a qualquer operadora.
function importarArquivo(texto: string, maquininhaId: string) {
  const fd = new FormData()
  fd.set('maquininhaId', maquininhaId)
  fd.set('file', new File([texto], 'relatorio.csv'))
  return actions.importarRelatorioAction(fd)
}

// Linha da maquininha com o serial dela, no CNPJ dado (o serial é o que a trava de relatório de outro CNPJ procura).
async function linhaComSerial(c: { grupoId: string }, cnpjGrupoId: string, serial: string, nsu: string) {
  await linhas(sql`insert into conciliacoes_cartao (grupo_id, cnpj_grupo_id, operadora, data_transacao, nsu, valor_bruto, tipo, raw_data)
    values (${c.grupoId}, ${cnpjGrupoId}, 'stone', '2026-11-05', ${nsu}, 100, 'credito', jsonb_build_object('serial', ${serial}::text))`)
}

const linhaPeloNsu = async (grupoId: string, nsu: string) =>
  (await linhas(sql`select conciliado, venda_id, cnpj_grupo_id from conciliacoes_cartao where grupo_id = ${grupoId} and nsu = ${nsu}`))[0]

// Linha de cartão pendente no CNPJ dado (o id do CNPJ entra explícito, como o relatório da maquininha faz).
async function linhaNoCnpj(c: { grupoId: string }, cnpjGrupoId: string, valor: number, nsu: string) {
  const [l] = await linhas(sql`insert into conciliacoes_cartao (grupo_id, cnpj_grupo_id, operadora, data_transacao, nsu, valor_bruto, tipo)
    values (${c.grupoId}, ${cnpjGrupoId}, 'stone', '2026-11-05', ${nsu}, ${valor}, 'credito') returning id`)
  return l.id as string
}

const estadoDaLinha = async (id: string) =>
  (await linhas(sql`select conciliado, venda_id from conciliacoes_cartao where id = ${id}`))[0]

test('linha de A vincula venda da loja A (mesmo CNPJ) e a grava conciliada', async () => {
  const c = await grupoComDoisCnpjs()
  entrarComo(c)
  const nsu = `NSUA${randomUUID().slice(0, 8)}`
  const linhaA = await linhaNoCnpj(c, c.cnpjAId, 150.1, nsu)
  const vendaA = await vendaNaLoja(c, c.lojaId, 150.1, `ClienteA ${nsu}`)

  const r = await actions.vincularVendaAction(linhaA, { tipo: 'moto', id: vendaA })

  assert.equal(r.ok, true)
  assert.deepEqual(await estadoDaLinha(linhaA), { conciliado: true, venda_id: vendaA })
})

test('linha de A não vincula venda da loja B do mesmo grupo; a linha segue sem vínculo', async () => {
  const c = await grupoComDoisCnpjs()
  entrarComo(c)
  const nsu = `NSUB${randomUUID().slice(0, 8)}`
  const linhaA = await linhaNoCnpj(c, c.cnpjAId, 160.2, nsu)
  const vendaB = await vendaNaLoja(c, c.lojaBId, 160.2, `ClienteB ${nsu}`)

  const r = await actions.vincularVendaAction(linhaA, { tipo: 'moto', id: vendaB })

  assert.equal(r.ok, false)
  assert.equal(r.erro, 'Venda não encontrada')
  assert.deepEqual(await estadoDaLinha(linhaA), { conciliado: false, venda_id: null })
})

// Conta B, de outro grupo e de outra Conta, com a sua loja, a sua linha e a sua venda.
async function contaDeOutraRede() {
  const contaB = await semearContaBase(db, { prefixo: 'CNPJRELAT', nome: randomUUID(), cnpj: cnpjDeTeste() })
  const usuarioId = await semearUsuario(db, contaB, { papel: 'aux_adm' })
  const cnpjId = await cnpjIdDoGrupo(db, contaB.grupoId)
  return { ...contaB, usuarioId, cnpjId }
}

test('conta B não vincula venda da conta A a uma linha da própria conta', async () => {
  const a = await grupoComDoisCnpjs()
  const b = await contaDeOutraRede()
  const nsu = `NSUC${randomUUID().slice(0, 8)}`
  const linhaB = await linhaNoCnpj(b, b.cnpjId, 170.3, nsu)
  const vendaA = await vendaNaLoja(a, a.lojaId, 170.3, `ClienteAB ${nsu}`)
  usuario = sessaoDe(b, 'aux_adm', b.usuarioId)

  const r = await actions.vincularVendaAction(linhaB, { tipo: 'moto', id: vendaA })

  assert.equal(r.ok, false)
  assert.equal(r.erro, 'Venda não encontrada')
  assert.deepEqual(await estadoDaLinha(linhaB), { conciliado: false, venda_id: null })
})

test('conta B não vincula nem lista candidatos de uma linha da conta A', async () => {
  const a = await grupoComDoisCnpjs()
  const b = await contaDeOutraRede()
  const nsu = `NSUD${randomUUID().slice(0, 8)}`
  const linhaA = await linhaNoCnpj(a, a.cnpjAId, 180.4, nsu)
  const vendaDeB = await vendaNaLoja(b, b.lojaId, 180.4, `ClienteD ${nsu}`)
  usuario = sessaoDe(b, 'aux_adm', b.usuarioId)

  const r = await actions.vincularVendaAction(linhaA, { tipo: 'moto', id: vendaDeB })

  assert.equal(r.ok, false)
  assert.equal(r.erro, 'Conciliação não encontrada')
  assert.deepEqual(await actions.buscarVendasParaVincular(linhaA), [])
})

test('candidatos da linha de A não trazem venda da loja B de mesmo valor', async () => {
  const c = await grupoComDoisCnpjs()
  entrarComo(c)
  const nsu = `NSUE${randomUUID().slice(0, 8)}`
  const linhaA = await linhaNoCnpj(c, c.cnpjAId, 190.5, nsu)
  const vendaA = await vendaNaLoja(c, c.lojaId, 190.5, `ClienteE ${nsu}`)
  await vendaNaLoja(c, c.lojaBId, 190.5, `ClienteF ${nsu}`)

  const candidatos = (await actions.buscarVendasParaVincular(linhaA)).map(v => v.id)

  assert.deepEqual(candidatos, [vendaA])
})

test('busca manual com a linha de A não traz venda da loja B; sem a linha, a mesma busca traz', async () => {
  const c = await grupoComDoisCnpjs()
  entrarComo(c)
  const nsu = `NSUG${randomUUID().slice(0, 8)}`
  const linhaA = await linhaNoCnpj(c, c.cnpjAId, 200.6, nsu)
  const nomeB = `BuscaB ${nsu}`
  const vendaB = await vendaNaLoja(c, c.lojaBId, 200.6, nomeB)

  assert.deepEqual((await actions.buscarVendaManual(nomeB, linhaA)).map(v => v.id), [])
  assert.deepEqual((await actions.buscarVendaManual(nomeB)).map(v => v.id), [vendaB])
})

test('com alvo da loja A, as listas de pendentes só trazem linhas do CNPJ A; sem alvo, trazem as dos dois CNPJs', async () => {
  const c = await grupoComDoisCnpjs()
  entrarComo(c)
  const nsu = `NSUH${randomUUID().slice(0, 8)}`
  const linhaA = await linhaNoCnpj(c, c.cnpjAId, 210.7, `${nsu}A`)
  const linhaB = await linhaNoCnpj(c, c.cnpjBId, 210.7, `${nsu}B`)
  const vendaA = await vendaNaLoja(c, c.lojaId, 210.7, `ClienteH ${nsu}`)

  assert.deepEqual((await actions.buscarConciliacoesPorValor(210.7, 'cartao', { tipo: 'moto', id: vendaA })).map(l => l.id), [linhaA])
  assert.deepEqual((await actions.buscarConciliacoesLivres(`${nsu}B`, 'cartao', { tipo: 'moto', id: vendaA })).map(l => l.id), [])
  assert.deepEqual((await actions.buscarConciliacoesPorValor(210.7)).map(l => l.id).sort(), [linhaA, linhaB].sort())
  assert.deepEqual((await actions.buscarConciliacoesLivres(`${nsu}B`)).map(l => l.id), [linhaB])
})

test('relatório da maquininha de A casa com a venda da loja A e grava a linha com o CNPJ A', async () => {
  const c = await grupoComDoisCnpjs()
  entrarComo(c)
  const stone = await maquininhaStone(c, c.cnpjAId)
  const stoneId = `SA${randomUUID().slice(0, 10)}`
  const vendaA = await vendaNaLoja(c, c.lojaId, 150.1, `ClienteCN7 ${stoneId}`, stoneId)

  const r = await importarArquivo(relatorioStone([{ stoneId, valor: '150,10' }]), stone)

  assert.equal(r.ok, true)
  assert.deepEqual(await linhaPeloNsu(c.grupoId, stoneId), { conciliado: true, venda_id: vendaA, cnpj_grupo_id: c.cnpjAId })
})

test('relatório da maquininha de A não casa com a venda da loja B de mesma autorização', async () => {
  const c = await grupoComDoisCnpjs()
  entrarComo(c)
  const stone = await maquininhaStone(c, c.cnpjAId)
  const stoneId = `SB${randomUUID().slice(0, 10)}`
  await vendaNaLoja(c, c.lojaBId, 160.2, `ClienteCN8 ${stoneId}`, stoneId)

  const r = await importarArquivo(relatorioStone([{ stoneId, valor: '160,20' }]), stone)

  assert.equal(r.ok, true)
  assert.deepEqual(await linhaPeloNsu(c.grupoId, stoneId), { conciliado: false, venda_id: null, cnpj_grupo_id: c.cnpjAId })
})

test('trava de serial: relatório da maquininha de A com serial já visto em linha do CNPJ B é recusado e nada grava', async () => {
  const c = await grupoComDoisCnpjs()
  entrarComo(c)
  const stone = await maquininhaStone(c, c.cnpjAId)
  const serial = `SERB${randomUUID().slice(0, 8)}`
  await linhaComSerial(c, c.cnpjBId, serial, `JaB${randomUUID().slice(0, 8)}`)
  const stoneId = `SN${randomUUID().slice(0, 10)}`

  const r = await importarArquivo(relatorioStone([{ stoneId, valor: '170,30', serial }]), stone)

  assert.equal(r.ok, false)
  assert.equal(r.erro, 'Esse relatório parece ser de outro CNPJ do grupo. Confira a maquininha; nada foi gravado.')
  assert.equal(await linhaPeloNsu(c.grupoId, stoneId), undefined)
})

test('trava de serial: serial de linha do próprio CNPJ A passa; serial de outro grupo da mesma Conta segue recusado com a frase de hoje', async () => {
  const c = await grupoComDoisCnpjs()
  entrarComo(c)
  const stone = await maquininhaStone(c, c.cnpjAId)
  const serialA = `SERA${randomUUID().slice(0, 8)}`
  await linhaComSerial(c, c.cnpjAId, serialA, `JaA${randomUUID().slice(0, 8)}`)
  const stoneA = `SP${randomUUID().slice(0, 10)}`
  assert.equal((await importarArquivo(relatorioStone([{ stoneId: stoneA, valor: '180,40', serial: serialA }]), stone)).ok, true)

  // Outro grupo da mesma Conta (a trava de grupo errado só enxerga a Conta do grupo ativo).
  const { grupoId: outroGrupo } = await semearGrupo(db, c.contaId, { prefixo: 'CNPJRELAT', nome: randomUUID(), cnpj: cnpjDeTeste() })
  const serialOutro = `SERO${randomUUID().slice(0, 8)}`
  await linhaComSerial({ grupoId: outroGrupo }, await cnpjIdDoGrupo(db, outroGrupo), serialOutro, `JaO${randomUUID().slice(0, 8)}`)
  const stoneOutro = `SO${randomUUID().slice(0, 10)}`
  const recusa = await importarArquivo(relatorioStone([{ stoneId: stoneOutro, valor: '190,50', serial: serialOutro }]), stone)

  assert.equal(recusa.ok, false)
  assert.equal(recusa.erro, 'Esse relatório parece ser de outro grupo. Confira o grupo ativo; nada foi gravado.')
  assert.equal(await linhaPeloNsu(c.grupoId, stoneOutro), undefined)
})

test('maquininha escolhida do CNPJ B: a linha grava com o CNPJ B e casa com a venda da loja B, não com a da loja A de mesma autorização', async () => {
  const c = await grupoComDoisCnpjs()
  entrarComo(c)
  await maquininha(c, 'rede', c.cnpjAId)
  const stoneB = await maquininhaStone(c, c.cnpjBId)
  const stoneId = `SQ${randomUUID().slice(0, 10)}`
  const vendaB = await vendaNaLoja(c, c.lojaBId, 155.5, `ClienteCN39B ${stoneId}`, stoneId)
  await vendaNaLoja(c, c.lojaId, 155.5, `ClienteCN39A ${stoneId}`, stoneId)

  const r = await importarArquivo(relatorioStone([{ stoneId, valor: '155,50' }]), stoneB)

  assert.equal(r.ok, true)
  assert.deepEqual(await linhaPeloNsu(c.grupoId, stoneId), { conciliado: true, venda_id: vendaB, cnpj_grupo_id: c.cnpjBId })
})

test('maquininha de fora do grupo (de outra Conta, de outro grupo da Conta, inexistente ou id fora do formato): mesma frase e nada grava', async () => {
  const c = await grupoComDoisCnpjs()
  entrarComo(c)
  await maquininhaStone(c, c.cnpjAId)
  const b = await contaDeOutraRede()
  const deOutraConta = await maquininhaStone(b, b.cnpjId)
  const { grupoId: irmao } = await semearGrupo(db, c.contaId, { prefixo: 'CNPJRELAT', nome: randomUUID(), cnpj: cnpjDeTeste() })
  const deOutroGrupo = await maquininhaStone({ grupoId: irmao }, await cnpjIdDoGrupo(db, irmao))
  const stoneId = `SF${randomUUID().slice(0, 10)}`

  for (const maquininhaId of [deOutraConta, deOutroGrupo, randomUUID(), 'nao-e-uuid']) {
    const r = await importarArquivo(relatorioStone([{ stoneId, valor: '165,40' }]), maquininhaId)
    assert.deepEqual(r, { ok: false, erro: 'Maquininha não encontrada' }, maquininhaId)
  }
  for (const grupoId of [c.grupoId, b.grupoId, irmao]) assert.equal(await linhaPeloNsu(grupoId, stoneId), undefined)
})

// Pedido montado à mão, sem um dos campos: cada falta recusa com a sua frase.
test('formulário sem maquininha, ausente ou vazia: recusa com "Escolha a maquininha." e nada grava', async () => {
  const c = await grupoComDoisCnpjs()
  entrarComo(c)
  await maquininhaStone(c, c.cnpjAId)
  const stoneId = `SG${randomUUID().slice(0, 10)}`
  const arquivo = new File([relatorioStone([{ stoneId, valor: '166,10' }])], 'stone.csv')
  const ausente = new FormData()
  ausente.set('file', arquivo)
  const vazia = new FormData()
  vazia.set('maquininhaId', '')
  vazia.set('file', arquivo)

  for (const fd of [ausente, vazia]) {
    assert.deepEqual(await actions.importarRelatorioAction(fd), { ok: false, erro: 'Escolha a maquininha.' })
  }
  assert.equal(await linhaPeloNsu(c.grupoId, stoneId), undefined)
})

test('formulário com a maquininha e sem arquivo: recusa com "Arquivo não informado", sem citar a operadora', async () => {
  const c = await grupoComDoisCnpjs()
  entrarComo(c)
  const fd = new FormData()
  fd.set('maquininhaId', await maquininhaStone(c, c.cnpjAId))

  assert.deepEqual(await actions.importarRelatorioAction(fd), { ok: false, erro: 'Arquivo não informado' })
})

// O arquivo vale mais que a maquininha escolhida (o formato é detectado), mas só dentro do CNPJ dela.
test('arquivo da Stone com a Rede escolhida: usa a Stone do mesmo CNPJ e grava a linha como Stone, no CNPJ da Rede escolhida', async () => {
  const c = await grupoComDoisCnpjs()
  entrarComo(c)
  const rede = await maquininha(c, 'rede', c.cnpjAId)
  await maquininhaStone(c, c.cnpjAId)
  const stoneId = `SR${randomUUID().slice(0, 10)}`
  const vendaA = await vendaNaLoja(c, c.lojaId, 175.2, `ClienteM2 ${stoneId}`, stoneId)

  const r = await importarArquivo(relatorioStone([{ stoneId, valor: '175,20' }]), rede)

  assert.equal(r.ok, true)
  assert.deepEqual(await linhaPeloNsu(c.grupoId, stoneId), { conciliado: true, venda_id: vendaA, cnpj_grupo_id: c.cnpjAId })
  assert.equal((await linhas(sql`select operadora from conciliacoes_cartao where grupo_id = ${c.grupoId} and nsu = ${stoneId}`))[0].operadora, 'stone')
})

test('arquivo da Stone com a Rede do CNPJ A escolhida e a Stone só no CNPJ B: recusa e nada grava, em nenhum dos dois CNPJs', async () => {
  const c = await grupoComDoisCnpjs()
  entrarComo(c)
  const rede = await maquininha(c, 'rede', c.cnpjAId)
  await maquininhaStone(c, c.cnpjBId)
  const stoneId = `ST${randomUUID().slice(0, 10)}`

  const r = await importarArquivo(relatorioStone([{ stoneId, valor: '185,30' }]), rede)

  assert.deepEqual(r, { ok: false, erro: 'Maquininha não encontrada' })
  assert.equal(await linhaPeloNsu(c.grupoId, stoneId), undefined)
})

// A duplicada é a do mesmo CNPJ: a mesma transação em outro CNPJ do grupo é outra linha. Cada maquininha tem o serial dela
// (a trava de serial recusa o relatório de um serial já visto em outro CNPJ).
const importou = (importadas: number, duplicadas: number) =>
  ({ ok: true, dados: { importadas, duplicadas, conciliadas: 0, semCodigo: 0, incompletas: 0, naoPagas: 0 } })
const cnpjsDasLinhas = async (grupoId: string, nsu: string) =>
  (await linhas(sql`select cnpj_grupo_id from conciliacoes_cartao where grupo_id = ${grupoId} and nsu = ${nsu} order by cnpj_grupo_id`))
    .map(l => l.cnpj_grupo_id as string)

test('o mesmo STONE ID nas maquininhas de A e de B entra uma vez em cada CNPJ; reimportar o relatório de A não duplica', async () => {
  const c = await grupoComDoisCnpjs()
  entrarComo(c)
  const stoneA = await maquininhaStone(c, c.cnpjAId)
  const stoneB = await maquininhaStone(c, c.cnpjBId)
  const stoneId = `SD${randomUUID().slice(0, 10)}`
  const deA = relatorioStone([{ stoneId, valor: '150,10', serial: `SERA${randomUUID().slice(0, 8)}` }])
  const deB = relatorioStone([{ stoneId, valor: '150,10', serial: `SERB${randomUUID().slice(0, 8)}` }])

  assert.deepEqual(await importarArquivo(deA, stoneA), importou(1, 0))
  assert.deepEqual(await importarArquivo(deB, stoneB), importou(1, 0))
  assert.deepEqual(await cnpjsDasLinhas(c.grupoId, stoneId), [c.cnpjAId, c.cnpjBId].sort())

  assert.deepEqual(await importarArquivo(deA, stoneA), importou(0, 1))
  assert.deepEqual(await cnpjsDasLinhas(c.grupoId, stoneId), [c.cnpjAId, c.cnpjBId].sort())
})

test('relatório sem NSU (InfinitePay) de mesma data, valor, tipo e parcelas nas maquininhas de A e de B entra uma vez em cada CNPJ; reimportar o de A não duplica', async () => {
  const c = await grupoComDoisCnpjs()
  entrarComo(c)
  const infinityA = await maquininha(c, 'infinitypay', c.cnpjAId)
  const infinityB = await maquininha(c, 'infinitypay', c.cnpjBId)
  const venda = (serial: string) => montarRelatorioInfinitePay([cartaoInfinitePay({ 'NSU': '', 'Tipo - Dados adicionais': `NS: ${serial}`, 'Valor (R$)': '321,45', 'Líquido (R$)': '321,45' })])
  const deA = venda(`SERA${randomUUID().slice(0, 8)}`)
  const deB = venda(`SERB${randomUUID().slice(0, 8)}`)
  const cnpjsDasLinhasSemNsu = async () =>
    (await linhas(sql`select cnpj_grupo_id from conciliacoes_cartao where grupo_id = ${c.grupoId} and operadora = 'infinitypay' and nsu is null order by cnpj_grupo_id`))
      .map(l => l.cnpj_grupo_id as string)

  assert.deepEqual(await importarArquivo(deA, infinityA), importou(1, 0))
  assert.deepEqual(await importarArquivo(deB, infinityB), importou(1, 0))
  assert.deepEqual(await cnpjsDasLinhasSemNsu(), [c.cnpjAId, c.cnpjBId].sort())

  assert.deepEqual(await importarArquivo(deA, infinityA), importou(0, 1))
  assert.deepEqual(await cnpjsDasLinhasSemNsu(), [c.cnpjAId, c.cnpjBId].sort())
})

// Guarda: casarPorValor não muda neste PR; o teste fixa o resultado com as lojas do CNPJ A passadas pelo chamador.
test('casarPorValor com as lojas do CNPJ A não casa a venda da loja B de mesmo valor e data', async () => {
  const c = await grupoComDoisCnpjs()
  await vendaNaLoja(c, c.lojaBId, 201.1, `ClienteCN9 ${randomUUID().slice(0, 8)}`)
  const { casarPorValor } = await import('@/lib/conciliacao-casamento')
  const lojasDoA = [c.lojaId]

  const alvos = await casarPorValor(db, lojasDoA, { dataTransacao: '2026-11-05', valorBruto: 201.1, parcelas: 1, tipo: 'credito' })

  assert.deepEqual(alvos, { vendaId: null, pecaVendaId: null, osId: null })
})

// O banco não grava maquininha nem linha de cartão sem CNPJ, nem num grupo de 2 CNPJs, onde o gatilho não escolhe (0247).
// Os `if (!cnpjGrupoId)` do código ficam como defesa e o banco já não tem como exercitá-los.
test('maquininha sem CNPJ, num grupo de 2 CNPJs, é recusada pelo banco e nada grava', async () => {
  const c = await grupoComDoisCnpjs()

  await recusadoPorNulo(db, sp => sp.execute(sql`insert into maquininhas (grupo_id, nome, operadora) values (${c.grupoId}, 'stone', 'stone')`),
    { tabela: 'maquininhas', coluna: 'cnpj_grupo_id' })

  assert.deepEqual(await linhas(sql`select id from maquininhas where grupo_id = ${c.grupoId}`), [])
})

test('linha de cartão sem CNPJ, num grupo de 2 CNPJs, é recusada pelo banco e nada grava', async () => {
  const c = await grupoComDoisCnpjs()

  await recusadoPorNulo(db, sp => sp.execute(sql`insert into conciliacoes_cartao (grupo_id, operadora, data_transacao, nsu, valor_bruto, tipo)
    values (${c.grupoId}, 'stone', '2026-11-05', ${`NSUJ${randomUUID().slice(0, 8)}`}, 220.8, 'credito')`),
    { tabela: 'conciliacoes_cartao', coluna: 'cnpj_grupo_id' })

  assert.deepEqual(await linhas(sql`select id from conciliacoes_cartao where grupo_id = ${c.grupoId}`), [])
})

test('busca manual com linha de outra conta ou id inexistente não traz venda', async () => {
  const a = await grupoComDoisCnpjs()
  const b = await contaDeOutraRede()
  const nsu = `NSUK${randomUUID().slice(0, 8)}`
  const linhaB = await linhaNoCnpj(b, b.cnpjId, 230.9, nsu)
  const nome = `BuscaK ${nsu}`
  const vendaA = await vendaNaLoja(a, a.lojaId, 230.9, nome)
  entrarComo(a)

  assert.deepEqual((await actions.buscarVendaManual(nome, linhaB)).map(v => v.id), [])
  assert.deepEqual((await actions.buscarVendaManual(nome, randomUUID())).map(v => v.id), [])
  assert.deepEqual((await actions.buscarVendaManual(nome)).map(v => v.id), [vendaA])
})

test('listas de pendentes com alvo de outra conta ou de outro grupo da mesma conta não trazem linha', async () => {
  const a = await grupoComDoisCnpjs()
  entrarComo(a)
  const nsu = `NSUL${randomUUID().slice(0, 8)}`
  const linhaA = await linhaNoCnpj(a, a.cnpjAId, 240.1, nsu)
  const vendaA = await vendaNaLoja(a, a.lojaId, 240.1, `ClienteL ${nsu}`)
  const b = await contaDeOutraRede()
  const vendaB = await vendaNaLoja(b, b.lojaId, 240.1, `ClienteLB ${nsu}`)
  const outroGrupo = await semearGrupo(db, a.contaId, { prefixo: 'CNPJRELAT', nome: randomUUID(), cnpj: cnpjDeTeste() })
  const vendaOutroGrupo = await vendaNaLoja(a, outroGrupo.lojaId, 240.1, `ClienteLO ${nsu}`)

  const porValor = (alvo: string) => actions.buscarConciliacoesPorValor(240.1, 'cartao', { tipo: 'moto', id: alvo })
  const livres = (alvo: string) => actions.buscarConciliacoesLivres(nsu, 'cartao', { tipo: 'moto', id: alvo })

  assert.deepEqual((await porValor(vendaA)).map(l => l.id), [linhaA])
  assert.deepEqual((await livres(vendaA)).map(l => l.id), [linhaA])
  for (const alvo of [vendaB, vendaOutroGrupo]) {
    assert.deepEqual((await porValor(alvo)).map(l => l.id), [])
    assert.deepEqual((await livres(alvo)).map(l => l.id), [])
  }
})
