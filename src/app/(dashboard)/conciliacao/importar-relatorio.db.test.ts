// Teste de banco: a importação dos relatórios da Cielo, da Rede, da Rendimento e da InfinitePay pela Server Action de verdade, contra o
// Postgres descartável. Só a fronteira de fora é simulada: sessão, cookie do grupo ativo e
// revalidatePath. O usuário do admin_rede vem do `usuarioDaRede` real, como em produção.
import { after, afterEach, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { type Base, cnpjDeTeste, semearContaBase, semearGrupo, semearUsuario } from '@/test/semear-conta'
import { semearVendaPeca } from '@/test/semear-alvos-conciliacao'
import { montarRelatorioCielo, vendaCielo, type LinhaCielo } from '@/test/relatorio-cielo-sintetico'
import { montarRelatorioRede, parcelaRede, vendaParceladaRede, type LinhaRede } from '@/test/relatorio-rede-sintetico'
import { montarRelatorioRendimento, operacaoRendimento, type LinhaRendimento } from '@/test/relatorio-rendimento-sintetico'
import { cartaoInfinitePay, montarRelatorioInfinitePay, pixInfinitePay, type LinhaInfinitePay } from '@/test/relatorio-infinitepay-sintetico'
import { hojeBrt } from '@/lib/data-venda'
import { sessaoDe, type Sessao } from '@/test/sessao'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
let db: Db['db']
let actions: typeof import('./actions')
let usuario: Sessao
let grupoAtivoNoCookie: string | null = null

const authMock = mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => usuario } })
const cacheMock = mock.module('next/cache', { namedExports: { revalidatePath: () => {} } })
const headersMock = mock.module('next/headers', {
  namedExports: { cookies: async () => ({ get: (n: string) => (n === 'grupoAtivo' && grupoAtivoNoCookie ? { value: grupoAtivoNoCookie } : undefined) }) },
})

before(async () => {
  ;({ db } = await import('@/lib/db'))
  actions = await import('./actions')
})
afterEach(() => { grupoAtivoNoCookie = null })
after(async () => {
  authMock.restore(); cacheMock.restore(); headersMock.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

async function linhas<T>(q: ReturnType<typeof sql>): Promise<T[]> {
  return ((await db.execute(q)) as unknown as { rows: T[] }).rows
}

// Maquininha do grupo (o CNPJ é o único do grupo); devolve o id, que a tela manda no formulário.
async function maquininhaDoGrupo(grupoId: string, nome: string, operadora: string) {
  const [m] = await linhas<{ id: string }>(sql`insert into maquininhas (grupo_id, nome, operadora) values (${grupoId}, ${nome}, ${operadora}) returning id`)
  return m.id
}
type ComMaquininha = { maquininhaId: string }

// Conta nova com grupo, loja e maquininha Cielo cadastrada (a Cielo só importa com ela).
async function contaComCielo() {
  const suf = randomUUID()
  const base = await semearContaBase(db, { prefixo: 'CC656', nome: suf, cnpj: cnpjDeTeste() })
  return { ...base, maquininhaId: await maquininhaDoGrupo(base.grupoId, 'Cielo', 'cielo') }
}
const socio = (b: { contaId: string; lojaId: string }, extra: Partial<Sessao> = {}): Sessao =>
  sessaoDe(b, 'admin_socio', randomUUID(), extra)

async function importar(c: ComMaquininha, linhasDoRelatorio: LinhaCielo[], opcoes: { comCabecalho?: boolean } = {}) {
  const texto = montarRelatorioCielo({ linhas: linhasDoRelatorio, ...opcoes })
  const fd = new FormData()
  fd.set('maquininhaId', c.maquininhaId)
  // latin-1, como o arquivo real: o caminho de decodificação da action precisa dar conta.
  fd.set('file', new File([Buffer.from(texto, 'latin1')], 'cielo.csv'))
  return actions.importarRelatorioAction(fd)
}
const gravadasDoGrupo = (grupoId: string) =>
  linhas<{ nsu: string | null; raw_data: { serial: string | null } }>(sql`select nsu, raw_data from conciliacoes_cartao where grupo_id = ${grupoId} order by nsu`)

// Código da venda e serial só deste teste: o banco é compartilhado entre os arquivos do test:db.
const codigos = () => { const p = randomUUID().replace(/\D/g, '').padEnd(10, '7').slice(0, 10); return (n: number) => `${p}${String(n).padStart(9, '0')}` }

test('sem Código da venda a linha não entra e a tela recebe quantas ficaram de fora; reimportar não duplica', async () => {
  const b = await contaComCielo()
  usuario = socio(b)
  const cod = codigos()
  const arquivo = [vendaCielo({ 'Código da venda': cod(1) }), vendaCielo({ 'Código da venda': '' }), vendaCielo({ 'Código da venda': cod(3) })]
  const r = await importar(b, arquivo)
  assert.deepEqual(r, { ok: true, dados: { importadas: 2, duplicadas: 0, conciliadas: 0, semCodigo: 1, incompletas: 0, naoPagas: 0 } })
  assert.deepEqual((await gravadasDoGrupo(b.grupoId)).map(l => l.nsu), [cod(1), cod(3)])

  const de_novo = await importar(b, arquivo)
  assert.deepEqual(de_novo, { ok: true, dados: { importadas: 0, duplicadas: 2, conciliadas: 0, semCodigo: 1, incompletas: 0, naoPagas: 0 } })
  assert.equal((await gravadasDoGrupo(b.grupoId)).length, 2)
})

test('arquivo recusado não grava nenhuma linha', async () => {
  const b = await contaComCielo()
  usuario = socio(b)
  const cod = codigos()
  const semCabecalho = await importar(b, [vendaCielo({ 'Código da venda': cod(1) })], { comCabecalho: false })
  assert.equal(semCabecalho.ok, false)
  // a 2ª linha tem data impossível: a 1ª, boa, também não pode ficar gravada
  const dataRuim = await importar(b, [vendaCielo({ 'Código da venda': cod(1) }), vendaCielo({ 'Código da venda': cod(2), 'Data da venda': '31/02/2026' })])
  assert.equal(dataRuim.ok, false)
  assert.equal((await gravadasDoGrupo(b.grupoId)).length, 0)
})

test('admin_rede (persona real) importa no grupo liberado; em grupo não liberado, nada grava (sem vermelho: já valia)', async () => {
  const { usuarioDaRede } = await import('@/lib/grupos-liberados')
  const casa = await contaComCielo()
  const liberado = await contaComCielo()
  const naoLiberado = await contaComCielo()
  const rede = sessaoDe(casa, 'admin_rede', randomUUID())
  const vivos = [{ grupoId: liberado.grupoId, contaId: liberado.contaId }]
  const cod = codigos()

  grupoAtivoNoCookie = liberado.grupoId
  usuario = usuarioDaRede(rede, vivos, grupoAtivoNoCookie)
  const noLiberado = await importar(liberado, [vendaCielo({ 'Código da venda': cod(1) })])
  assert.equal(noLiberado.ok, true)
  assert.equal((await gravadasDoGrupo(liberado.grupoId)).length, 1)
  assert.equal((await gravadasDoGrupo(casa.grupoId)).length, 0)

  grupoAtivoNoCookie = naoLiberado.grupoId
  usuario = usuarioDaRede(rede, vivos, grupoAtivoNoCookie)
  await importar(naoLiberado, [vendaCielo({ 'Código da venda': cod(2) })])
  assert.equal((await gravadasDoGrupo(naoLiberado.grupoId)).length, 0)
})

// Decisão do Luis (19/11, #51): quem gere a conciliação importa o relatório, o aux_adm inclusive (a tela já mostrava).
test('aux_adm importa o relatório no grupo dele; com o cookie de um grupo de outra Conta, nada grava lá', async () => {
  const a = await contaComCielo()
  const b = await contaComCielo()
  usuario = socio(a, { papel: 'aux_adm' })
  grupoAtivoNoCookie = b.grupoId
  const cod = codigos()
  const r = await importar(a, [vendaCielo({ 'Código da venda': cod(1) })])
  assert.deepEqual(r, { ok: true, dados: { importadas: 1, duplicadas: 0, conciliadas: 0, semCodigo: 0, incompletas: 0, naoPagas: 0 } })
  assert.deepEqual((await gravadasDoGrupo(a.grupoId)).map(l => l.nsu), [cod(1)])
  assert.equal((await gravadasDoGrupo(b.grupoId)).length, 0)
})

test('quem não gere a conciliação continua sem permissão e nada grava (sem vermelho: já valia)', async () => {
  const b = await contaComCielo()
  for (const papel of ['vendedor', 'mecanico', 'motorista', 'cargo', 'fabrica']) {
    usuario = socio(b, { papel })
    const r = await importar(b, [vendaCielo({ 'Código da venda': codigos()(1) })])
    assert.deepEqual(r, { ok: false, erro: 'Sem permissão' }, papel)
  }
  assert.equal((await gravadasDoGrupo(b.grupoId)).length, 0)
})

test('Conta A e Conta B: o mesmo Código da venda grava nas duas', async () => {
  const a = await contaComCielo()
  const b = await contaComCielo()
  const cod = codigos()
  usuario = socio(a)
  assert.equal((await importar(a, [vendaCielo({ 'Código da venda': cod(1) })])).ok, true)
  usuario = socio(b)
  assert.equal((await importar(b, [vendaCielo({ 'Código da venda': cod(1) })])).ok, true)
  assert.equal((await gravadasDoGrupo(a.grupoId)).length, 1)
  assert.equal((await gravadasDoGrupo(b.grupoId)).length, 1)
})

test('serial da Conta A importado na Conta B: importa como serial desconhecido, sem revelar A', async () => {
  const a = await contaComCielo()
  const b = await contaComCielo()
  const cod = codigos()
  const serial = String(Math.floor(10000000 + Math.random() * 89999999))
  usuario = socio(a)
  await importar(a, [vendaCielo({ 'Código da venda': cod(1), 'Número da máquina': serial })])
  usuario = socio(b)
  const r = await importar(b, [vendaCielo({ 'Código da venda': cod(2), 'Número da máquina': serial })])
  assert.equal(r.ok, true)
  assert.equal((await gravadasDoGrupo(b.grupoId)).length, 1)
})

test('serial de outro grupo da MESMA Conta: recusa e nada grava', async () => {
  const a1 = await contaComCielo()
  const { grupoId: a2 } = await semearGrupo(db, a1.contaId, { prefixo: 'CC656', nome: `segundo-${randomUUID()}`, cnpj: cnpjDeTeste() })
  const maquininhaA2 = await maquininhaDoGrupo(a2, 'Cielo', 'cielo')
  const cod = codigos()
  const serial = String(Math.floor(10000000 + Math.random() * 89999999))
  usuario = socio(a1)
  await importar(a1, [vendaCielo({ 'Código da venda': cod(1), 'Número da máquina': serial })])

  usuario = socio(a1, { gruposAcesso: [a2] })
  grupoAtivoNoCookie = a2
  const r = await importar({ maquininhaId: maquininhaA2 }, [vendaCielo({ 'Código da venda': cod(2), 'Número da máquina': serial })])
  assert.equal(r.ok, false)
  assert.match(r.ok ? '' : r.erro, /outro grupo/)
  assert.equal((await gravadasDoGrupo(a2)).length, 0)
})

test('a trava da Cielo olha só o serial: Código da venda de outro grupo que CONTÉM o número não conta', async () => {
  const a1 = await contaComCielo()
  const { grupoId: a2 } = await semearGrupo(db, a1.contaId, { prefixo: 'CC656', nome: `segundo-${randomUUID()}`, cnpj: cnpjDeTeste() })
  const maquininhaA2 = await maquininhaDoGrupo(a2, 'Cielo', 'cielo')
  const serial = String(Math.floor(10000000 + Math.random() * 89999999))
  // Venda do grupo a1 cujo código tem o número do outro aparelho no meio, por acaso.
  await db.execute(sql`insert into conciliacoes_cartao (grupo_id, operadora, data_transacao, nsu, valor_bruto, raw_data)
    values (${a1.grupoId}, 'cielo', '2026-11-03', ${`11${serial}0000001`}, 10, '{"serial":"00000000"}'::jsonb)`)

  usuario = socio(a1, { gruposAcesso: [a2] })
  grupoAtivoNoCookie = a2
  const r = await importar({ maquininhaId: maquininhaA2 }, [vendaCielo({ 'Código da venda': codigos()(1), 'Número da máquina': serial })])
  assert.equal(r.ok, true)
  assert.equal((await gravadasDoGrupo(a2)).length, 1)
})

// ── Rede (#857) ──────────────────────────────────────────────────────────────

async function contaComRede() {
  const suf = randomUUID()
  const base = await semearContaBase(db, { prefixo: 'CR857', nome: suf, cnpj: cnpjDeTeste() })
  return { ...base, maquininhaId: await maquininhaDoGrupo(base.grupoId, 'Rede', 'rede') }
}
async function importarRede(c: ComMaquininha, linhasDoRelatorio: LinhaRede[]) {
  const fd = new FormData()
  fd.set('maquininhaId', c.maquininhaId)
  fd.set('file', new File([montarRelatorioRede(linhasDoRelatorio)], 'rede.csv'))
  return actions.importarRelatorioAction(fd)
}
// NSU/CV e estabelecimento só deste teste: o banco é compartilhado entre os arquivos do test:db.
const nsuUnico = () => String(Math.floor(10000000 + Math.random() * 89999999))
// Dia de Brasília como DD/MM/AAAA, deslocado de hoje: a action usa o relógio real, então o teste parte do mesmo dia.
const diaBr = (deslocamento: number) => {
  const [a, m, d] = hojeBrt().split('-').map(Number)
  const dia = new Date(Date.UTC(a, m - 1, d + deslocamento))
  return `${String(dia.getUTCDate()).padStart(2, '0')}/${String(dia.getUTCMonth() + 1).padStart(2, '0')}/${dia.getUTCFullYear()}`
}

test('Rede: parcelas viram uma venda; incompleta fica de fora e é contada; reimportar não duplica', async () => {
  const b = await contaComRede()
  usuario = socio(b)
  const [n1, n2] = [nsuUnico(), nsuUnico()]
  const arquivo = [...vendaParceladaRede(3, { 'NSU/CV': n1 }), ...vendaParceladaRede(2, { 'NSU/CV': n2 }).slice(0, 1)]
  const r = await importarRede(b, arquivo)
  assert.deepEqual(r, { ok: true, dados: { importadas: 1, duplicadas: 0, conciliadas: 0, semCodigo: 0, incompletas: 1, naoPagas: 0 } })
  const gravadas = await linhas<{ nsu: string; valor_bruto: string; parcelas: number }>(
    sql`select nsu, valor_bruto, parcelas from conciliacoes_cartao where grupo_id = ${b.grupoId}`)
  assert.deepEqual(gravadas.map(g => [g.nsu, Number(g.valor_bruto), g.parcelas]), [[`2026-11-03:${n1}:123456`, 300, 3]])

  const de_novo = await importarRede(b, arquivo)
  assert.deepEqual(de_novo, { ok: true, dados: { importadas: 0, duplicadas: 1, conciliadas: 0, semCodigo: 0, incompletas: 1, naoPagas: 0 } })
})

test('Rede: agendada com recebimento de ontem (Brasília) entra; a de hoje e a pendente ficam de fora e a tela conta as vendas não pagas', async () => {
  const b = await contaComRede()
  usuario = socio(b)
  const [recebida, deHoje, pendente] = [nsuUnico(), nsuUnico(), nsuUnico()]
  const r = await importarRede(b, [
    parcelaRede({ 'NSU/CV': recebida, status: 'agendada', 'data do recebimento': diaBr(-1) }),
    parcelaRede({ 'NSU/CV': deHoje, status: 'agendada', 'data do recebimento': diaBr(0) }),
    parcelaRede({ 'NSU/CV': pendente, status: 'pendente' }),
  ])
  assert.deepEqual(r, { ok: true, dados: { importadas: 1, duplicadas: 0, conciliadas: 0, semCodigo: 0, incompletas: 0, naoPagas: 2 } })
  const gravadas = await linhas<{ nsu: string }>(sql`select nsu from conciliacoes_cartao where grupo_id = ${b.grupoId}`)
  assert.deepEqual(gravadas.map(g => g.nsu), [`2026-11-03:${recebida}:123456`])
})

test('Rede: agendada com recebimento passado entra uma vez; reimportar o mesmo arquivo não duplica', async () => {
  const b = await contaComRede()
  usuario = socio(b)
  const arquivo = [parcelaRede({ 'NSU/CV': nsuUnico(), status: 'agendada', 'data do recebimento': diaBr(-1) })]
  assert.deepEqual(await importarRede(b, arquivo), { ok: true, dados: { importadas: 1, duplicadas: 0, conciliadas: 0, semCodigo: 0, incompletas: 0, naoPagas: 0 } })
  assert.deepEqual(await importarRede(b, arquivo), { ok: true, dados: { importadas: 0, duplicadas: 1, conciliadas: 0, semCodigo: 0, incompletas: 0, naoPagas: 0 } })
})

test('Rede: data do recebimento ilegível numa agendada recusa o arquivo inteiro, e a paga da mesma leva não grava', async () => {
  const b = await contaComRede()
  usuario = socio(b)
  const r = await importarRede(b, [
    parcelaRede({ 'NSU/CV': nsuUnico() }),
    parcelaRede({ 'NSU/CV': nsuUnico(), status: 'agendada', 'data do recebimento': '31/02/2026' }),
  ])
  assert.deepEqual(r, { ok: false, erro: 'Data do recebimento inválida na linha 3. Nada foi gravado.' })
  assert.equal((await gravadasDoGrupo(b.grupoId)).length, 0)
})

test('Rede, Conta A e Conta B: o mesmo NSU grava nas duas; estabelecimento de A importado em B não revela A', async () => {
  const a = await contaComRede()
  const b = await contaComRede()
  const nsu = nsuUnico()
  const estabelecimento = nsuUnico()
  usuario = socio(a)
  assert.equal((await importarRede(a, [parcelaRede({ 'NSU/CV': nsu, estabelecimento })])).ok, true)
  usuario = socio(b)
  const r = await importarRede(b, [parcelaRede({ 'NSU/CV': nsu, estabelecimento })])
  assert.equal(r.ok, true)
  assert.equal((await gravadasDoGrupo(a.grupoId)).length, 1)
  assert.equal((await gravadasDoGrupo(b.grupoId)).length, 1)
})

test('Rede: estabelecimento de outro grupo da MESMA Conta recusa e nada grava', async () => {
  const a1 = await contaComRede()
  const { grupoId: a2 } = await semearGrupo(db, a1.contaId, { prefixo: 'CR857', nome: `segundo-${randomUUID()}`, cnpj: cnpjDeTeste() })
  const maquininhaA2 = await maquininhaDoGrupo(a2, 'Rede', 'rede')
  const estabelecimento = nsuUnico()
  usuario = socio(a1)
  await importarRede(a1, [parcelaRede({ 'NSU/CV': nsuUnico(), estabelecimento })])

  usuario = socio(a1, { gruposAcesso: [a2] })
  grupoAtivoNoCookie = a2
  const r = await importarRede({ maquininhaId: maquininhaA2 }, [parcelaRede({ 'NSU/CV': nsuUnico(), estabelecimento })])
  assert.equal(r.ok, false)
  assert.match(r.ok ? '' : r.erro, /outro grupo/)
  assert.equal((await gravadasDoGrupo(a2)).length, 0)
})

// ── Rendimento (#870) ────────────────────────────────────────────────────────

async function contaComRendimento() {
  const suf = randomUUID()
  const base = await semearContaBase(db, { prefixo: 'CR870', nome: suf, cnpj: cnpjDeTeste() })
  return { ...base, maquininhaId: await maquininhaDoGrupo(base.grupoId, 'Rendimento', 'rendimento') }
}
async function importarRendimento(c: ComMaquininha, linhasDoRelatorio: LinhaRendimento[]) {
  const fd = new FormData()
  fd.set('maquininhaId', c.maquininhaId)
  // Codificado em latin-1, a codificação do arquivo da Rendimento: o cabeçalho tem "Código" e "Cód. Venda".
  fd.set('file', new File([Buffer.from(montarRelatorioRendimento(linhasDoRelatorio), 'latin1')], 'OperacoesCartao.csv'))
  return actions.importarRelatorioAction(fd)
}
// Código, conta e Cód. Venda só deste teste: o banco é compartilhado entre os arquivos do test:db.
const contaRendimento = () => `${nsuUnico().slice(0, 5)}-${nsuUnico().slice(0, 1)}`
const codVenda = () => randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase()

async function vendaDePecaComAutorizacao(base: Base, autorizacao: string) {
  const usuarioId = await semearUsuario(db, base, { papel: 'vendedor' })
  return semearVendaPeca(db, { lojaId: base.lojaId, usuarioId }, [{ tipo: 'credito', valor: 3990, autorizacao }])
}

test('Rendimento: arquivo em latin-1 grava só as pagas com os campos do relatório; reimportar não duplica', async () => {
  const b = await contaComRendimento()
  usuario = socio(b)
  const [c1, c2, c3] = [nsuUnico(), nsuUnico(), nsuUnico()]
  const arquivo = [
    operacaoRendimento({ 'Código': c1, 'Parcelas': '0', 'Valor Total da Operação': '1.000,00', 'Valor Total a Pagar': '980,00', 'Cód. Venda': '' }),
    operacaoRendimento({ 'Código': c2, 'Status': 'Cancelado' }),
    operacaoRendimento({ 'Código': c3, 'Parcelas': '12', 'Bandeira': 'MASTERCARD', 'Cód. Venda': codVenda() }),
  ]
  const r = await importarRendimento(b, arquivo)
  assert.deepEqual(r, { ok: true, dados: { importadas: 2, duplicadas: 0, conciliadas: 0, semCodigo: 0, incompletas: 0, naoPagas: 0 } })
  const gravadas = await linhas<{ nsu: string; operadora: string; data_transacao: string; valor_bruto: string; valor_liquido: string; parcelas: number; tipo: string; bandeira: string }>(
    sql`select nsu, operadora, data_transacao::text, valor_bruto, valor_liquido, parcelas, tipo, raw_data->>'bandeira' as bandeira
        from conciliacoes_cartao where grupo_id = ${b.grupoId} order by parcelas`)
  assert.deepEqual(gravadas.map(g => [g.nsu, g.operadora, g.data_transacao, Number(g.valor_bruto), Number(g.valor_liquido), g.parcelas, g.tipo, g.bandeira]), [
    [c1, 'rendimento', '2026-11-03', 1000, 980, 1, 'debito', 'visa'],
    [c3, 'rendimento', '2026-11-03', 3990, 3830.4, 12, 'credito', 'mastercard'],
  ])

  const de_novo = await importarRendimento(b, arquivo)
  assert.deepEqual(de_novo, { ok: true, dados: { importadas: 0, duplicadas: 2, conciliadas: 0, semCodigo: 0, incompletas: 0, naoPagas: 0 } })
})

test('Rendimento, Conta A e Conta B: a autorização casa só com a venda da própria Conta', async () => {
  const a = await contaComRendimento()
  const b = await contaComRendimento()
  const autorizacao = codVenda()
  const vendaDeA = await vendaDePecaComAutorizacao(a, autorizacao)

  usuario = socio(b)
  const emB = await importarRendimento(b, [operacaoRendimento({ 'Código': nsuUnico(), 'Conta': contaRendimento(), 'Cód. Venda': autorizacao })])
  assert.deepEqual(emB, { ok: true, dados: { importadas: 1, duplicadas: 0, conciliadas: 0, semCodigo: 0, incompletas: 0, naoPagas: 0 } })
  const deB = await linhas<{ peca_venda_id: string | null; conciliado: boolean }>(
    sql`select peca_venda_id, conciliado from conciliacoes_cartao where grupo_id = ${b.grupoId}`)
  assert.deepEqual(deB, [{ peca_venda_id: null, conciliado: false }])

  usuario = socio(a)
  const emA = await importarRendimento(a, [operacaoRendimento({ 'Código': nsuUnico(), 'Conta': contaRendimento(), 'Cód. Venda': autorizacao })])
  assert.deepEqual(emA, { ok: true, dados: { importadas: 0, duplicadas: 0, conciliadas: 1, semCodigo: 0, incompletas: 0, naoPagas: 0 } })
  const deA = await linhas<{ peca_venda_id: string | null }>(sql`select peca_venda_id from conciliacoes_cartao where grupo_id = ${a.grupoId}`)
  assert.deepEqual(deA, [{ peca_venda_id: vendaDeA }])
})

test('Rendimento, Conta A e Conta B: o mesmo Código grava nas duas; conta da Rendimento de A importada em B não revela A (sem vermelho: já valia)', async () => {
  const a = await contaComRendimento()
  const b = await contaComRendimento()
  const codigo = nsuUnico()
  const conta = contaRendimento()
  usuario = socio(a)
  assert.equal((await importarRendimento(a, [operacaoRendimento({ 'Código': codigo, 'Conta': conta })])).ok, true)
  usuario = socio(b)
  const r = await importarRendimento(b, [operacaoRendimento({ 'Código': codigo, 'Conta': conta })])
  assert.deepEqual(r, { ok: true, dados: { importadas: 1, duplicadas: 0, conciliadas: 0, semCodigo: 0, incompletas: 0, naoPagas: 0 } })
  assert.deepEqual((await gravadasDoGrupo(a.grupoId)).map(l => l.nsu), [codigo])
  assert.deepEqual((await gravadasDoGrupo(b.grupoId)).map(l => l.nsu), [codigo])
})

test('Rendimento: conta da Rendimento já vista em outro grupo da MESMA Conta recusa e nada grava', async () => {
  const a1 = await contaComRendimento()
  const { grupoId: a2 } = await semearGrupo(db, a1.contaId, { prefixo: 'CR870', nome: `segundo-${randomUUID()}`, cnpj: cnpjDeTeste() })
  const maquininhaA2 = await maquininhaDoGrupo(a2, 'Rendimento', 'rendimento')
  const conta = contaRendimento()
  usuario = socio(a1)
  await importarRendimento(a1, [operacaoRendimento({ 'Código': nsuUnico(), 'Conta': conta })])

  usuario = socio(a1, { gruposAcesso: [a2] })
  grupoAtivoNoCookie = a2
  const r = await importarRendimento({ maquininhaId: maquininhaA2 }, [operacaoRendimento({ 'Código': nsuUnico(), 'Conta': conta })])
  assert.equal(r.ok, false)
  assert.match(r.ok ? '' : r.erro, /outro grupo/)
  assert.equal((await gravadasDoGrupo(a2)).length, 0)
})

test('Rendimento: arquivo só com operações não pagas volta recusado com o motivo, sem gravar nada', async () => {
  const b = await contaComRendimento()
  usuario = socio(b)
  const r = await importarRendimento(b, [operacaoRendimento({ 'Código': nsuUnico(), 'Status': 'Cancelado' })])
  assert.deepEqual(r, { ok: false, erro: 'Nenhuma operação paga no arquivo. Nada foi gravado.' })
  assert.equal((await gravadasDoGrupo(b.grupoId)).length, 0)
})

test('Rendimento: grupo sem maquininha da Rendimento não importa e nada grava', async () => {
  const b = await contaComRede()   // tem maquininha, mas de outra operadora
  usuario = socio(b)
  const r = await importarRendimento(b, [operacaoRendimento({ 'Código': nsuUnico() })])
  assert.deepEqual(r, { ok: false, erro: 'Maquininha não encontrada' })
  assert.equal((await gravadasDoGrupo(b.grupoId)).length, 0)
})

// ── InfinitePay: o PIX vem em relatório separado (#237) ─────────────────────

async function contaComInfinitePay() {
  const suf = randomUUID()
  const base = await semearContaBase(db, { prefixo: 'CI237', nome: suf, cnpj: cnpjDeTeste() })
  return { ...base, maquininhaId: await maquininhaDoGrupo(base.grupoId, 'InfinitePay', 'infinitypay') }
}
async function importarInfinitePay(c: ComMaquininha, linhasDoRelatorio: LinhaInfinitePay[]) {
  const fd = new FormData()
  fd.set('maquininhaId', c.maquininhaId)
  fd.set('file', new File([montarRelatorioInfinitePay(linhasDoRelatorio)], 'infinitepay.csv'))
  return actions.importarRelatorioAction(fd)
}
const resultadoInfinitePay = (importadas: number, duplicadas: number) =>
  ({ ok: true, dados: { importadas, duplicadas, conciliadas: 0, semCodigo: 0, incompletas: 0, naoPagas: 0 } })
const gravadasInfinitePay = (grupoId: string) =>
  linhas<{ tipo: string; nsu: string | null; valor_bruto: string; valor_liquido: string; parcelas: number; bandeira: string; portador: string }>(
    sql`select tipo, nsu, valor_bruto, valor_liquido, parcelas, raw_data->>'bandeira' as bandeira, raw_data->>'portador' as portador
        from conciliacoes_cartao where grupo_id = ${grupoId} and operadora = 'infinitypay' order by tipo`)

test('InfinitePay: o relatório de PIX grava linhas pix com valor, líquido e NSU; a negada fica fora; reimportar não duplica', async () => {
  const b = await contaComInfinitePay()
  usuario = socio(b)
  const [n1, n2] = [nsuUnico(), nsuUnico()]
  const arquivo = [
    pixInfinitePay({ 'NSU': n1, 'Valor (R$)': '250,50', 'Líquido (R$)': '250,50' }),
    pixInfinitePay({ 'NSU': n2, 'Status': 'Negada' }),
  ]
  assert.deepEqual(await importarInfinitePay(b, arquivo), resultadoInfinitePay(1, 0))
  assert.deepEqual((await gravadasInfinitePay(b.grupoId)).map(g => [g.tipo, g.nsu, Number(g.valor_bruto), Number(g.valor_liquido), g.parcelas, g.bandeira, g.portador]),
    [['pix', n1, 250.5, 250.5, 1, 'Pix', 'PAGADOR FICTICIO DOIS']])

  assert.deepEqual(await importarInfinitePay(b, arquivo), resultadoInfinitePay(0, 1))
  assert.equal((await gravadasInfinitePay(b.grupoId)).length, 1)
})

test('InfinitePay: PIX e cartão do mesmo valor no mesmo dia entram os dois; reimportar o arquivo misto não duplica nenhum', async () => {
  const b = await contaComInfinitePay()
  usuario = socio(b)
  const arquivo = [
    cartaoInfinitePay({ 'NSU': `S${nsuUnico()}` }),
    pixInfinitePay({ 'NSU': nsuUnico() }),
  ]
  assert.deepEqual(await importarInfinitePay(b, arquivo), resultadoInfinitePay(2, 0))
  assert.deepEqual((await gravadasInfinitePay(b.grupoId)).map(g => [g.tipo, Number(g.valor_bruto)]), [['credito', 100], ['pix', 100]])

  assert.deepEqual(await importarInfinitePay(b, arquivo), resultadoInfinitePay(0, 2))
  assert.equal((await gravadasInfinitePay(b.grupoId)).length, 2)
})

test('InfinitePay, Conta A e Conta B: o mesmo NSU de PIX grava nas duas; uma não barra nem enxerga a outra', async () => {
  const a = await contaComInfinitePay()
  const b = await contaComInfinitePay()
  const arquivo = [pixInfinitePay({ 'NSU': nsuUnico() })]
  usuario = socio(a)
  assert.deepEqual(await importarInfinitePay(a, arquivo), resultadoInfinitePay(1, 0))
  usuario = socio(b)
  assert.deepEqual(await importarInfinitePay(b, arquivo), resultadoInfinitePay(1, 0))
  assert.equal((await gravadasInfinitePay(a.grupoId)).length, 1)
  assert.equal((await gravadasInfinitePay(b.grupoId)).length, 1)
})
