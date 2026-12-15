// Teste de banco: roda contra o Postgres descartável do CI (job `banco` do ci.yml).
// Como montar local: ver o cabeçalho de src/lib/efetivar-pedido.db.test.ts.
// Bloqueio por loja (#704, PR3): quem cai na /mensalidade e o que a faixa do topo mostra, lidos do banco por `situacaoMensalidade`.
// Até a 0257 o grupo só tem uma ficha (a unique por grupo fica): nos grupos de duas lojas, a loja A é a que tem a ficha ligada (a que
// paga) e a B só tem cobrança. As contas com duas lojas que pagam estão na regra pura (regras.test.ts).
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, nomeDeTeste, semearAdesao, semearCd, semearContaBase, semearLoja, type Base } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Bloqueio = typeof import('@/lib/mensalidade/bloqueio')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
let db: Db['db']
let abertasCobraveis: Bloqueio['abertasCobraveis']
let situacaoMensalidade: Bloqueio['situacaoMensalidade']
let usuarioDaRede: typeof import('@/lib/grupos-liberados')['usuarioDaRede']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ abertasCobraveis, situacaoMensalidade } = await import('@/lib/mensalidade/bloqueio'))
  ;({ usuarioDaRede } = await import('@/lib/grupos-liberados'))
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}

/** Roda o teste numa transação que sempre se desfaz; a falha de asserção sobe como ela é, não embrulhada. */
async function emTransacao(teste: (tx: Tx) => Promise<void>) {
  let falha: unknown = null
  await db.transaction(async tx => {
    try { await teste(tx) } catch (e) { falha = e }
    throw new Desfazer()
  }).catch(e => { if (!(e instanceof Desfazer)) throw e })
  if (falha) throw falha
}

// 14/12/2026, meio-dia em Brasília. Vencida em 09/12 é o 5º dia de atraso (ainda não bloqueia); em 08/12, o 6º (bloqueia).
const AGORA = new Date('2026-12-14T15:00:00Z')
const DIA_5 = '2026-12-09'
const DIA_6 = '2026-12-08'

type Usuario = { papel: string; papelReal: string; lojaId: string | null }
const socio: Usuario = { papel: 'admin_socio', papelReal: 'admin_socio', lojaId: null }
const lotado = (lojaId: string | null, papel = 'aux_adm'): Usuario => ({ papel, papelReal: papel, lojaId })
const adminRede = (lojaId: string | null = null): Usuario =>
  usuarioDaRede({ papel: 'admin_rede', lojaId, contaId: 'conta', gruposAcesso: [], gruposAprovacao: [] }, [], null)

/**
 * Grupo com a loja A (a da base), com ficha ligada que paga; `lojaB` e `cd` opcionais, sem ficha. `abrir` grava uma cobrança em
 * aberto da loja; a competência muda a cada uma porque a unique por grupo (até a 0257) deixa uma cobrança por competência no grupo.
 */
async function montar(tx: Tx, nome: string, o: { lojaB?: boolean; cd?: boolean; ficha?: false | { valorMensal: string | null } } = {}) {
  const base = await semearContaBase(tx, { prefixo: 'BLQ704', nome, cnpj: cnpjDeTeste() })
  const lojaB = o.lojaB ? await semearLoja(tx, base.grupoId, nomeDeTeste('BLQ704', nome, 'Loja B')) : null
  const cd = o.cd ? await semearCd(tx, base.grupoId, nomeDeTeste('BLQ704', nome, 'CD')) : null
  if (o.ficha !== false) await semearAdesao(tx, base, { lojaId: base.lojaId, ...(o.ficha ?? {}) })
  let n = 0
  const abrir = (lojaId: string, vencimento: string, tipo: 'mensalidade' | 'adesao' = 'mensalidade') => tx.execute(sql`
    insert into mensalidades (grupo_id, loja_id, tipo, competencia, valor, vencimento)
    values (${base.grupoId}, ${lojaId}, ${tipo}, ${tipo === 'adesao' ? null : `2026-${String(++n).padStart(2, '0')}`}, 499, ${vencimento})`)
  const situacao = (usuario: Usuario, visiveis: string[] = []) => situacaoMensalidade(base.grupoId, visiveis, usuario, AGORA, tx)
  const cai = async (usuario: Usuario) => (await situacao(usuario)).bloqueado
  return { ...base, lojaA: base.lojaId, lojaB, cd, abrir, situacao, cai }
}
type Montado = Awaited<ReturnType<typeof montar>>
const loja = (g: Montado) => g.lojaB as string
const doCd = (g: Montado) => g.cd as string

test('grupo isento com mensalidade vencida não aparece nem bloqueia; o pagante sim', async () => {
  await emTransacao(async tx => {
    const linha = async (q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: { id: string }[] }).rows[0]
    const isento = await linha(sql`with c as (insert into contas (nome) values ('Isento') returning id) insert into grupos (nome, cnpj, conta_id) select 'Isento', '00000000000191', id from c returning id`)
    const pagante = await linha(sql`with c as (insert into contas (nome) values ('Pagante') returning id) insert into grupos (nome, cnpj, conta_id) select 'Pagante', '00000000000272', id from c returning id`)
    await tx.execute(sql`insert into mensalidade_config (grupo_id, isento) values (${isento.id}, true)`)
    for (const g of [isento, pagante]) {
      // Toda cobrança é de uma loja (0256): o gatilho preenche com a única loja do grupo, então o grupo precisa de uma.
      await tx.execute(sql`insert into lojas (nome, cidade, endereco, grupo_id) values ('Loja', 'C', 'R', ${g.id})`)
      await tx.execute(sql`insert into mensalidades (grupo_id, competencia, valor, vencimento) values (${g.id}, '2026-01', 499, '2026-01-10')`)
    }

    const abertas = await abertasCobraveis({ grupoIds: [isento.id, pagante.id] }, tx)
    assert.deepEqual(abertas.map(a => a.grupoNome), ['Pagante'])
    const agora = new Date('2026-03-01T12:00:00Z')
    assert.equal((await situacaoMensalidade(isento.id, [], socio, agora, tx)).bloqueado, false)
    assert.equal((await situacaoMensalidade(pagante.id, [], socio, agora, tx)).bloqueado, true)
    assert.deepEqual((await situacaoMensalidade(pagante.id, [isento.id], socio, agora, tx)).outros, [])
  })
})

test('abertasCobraveis traz o nome da loja da cobrança e os ids das lojas que pagam, só as do grupo da cobrança', async () => {
  await emTransacao(async tx => {
    const g = await montar(tx, 'Nomes', { lojaB: true })
    const outro = await montar(tx, 'NomesOutro')
    await g.abrir(g.lojaA, DIA_6)
    await g.abrir(loja(g), DIA_5)
    await outro.abrir(outro.lojaA, DIA_5)
    const linhas = await abertasCobraveis({ grupoIds: [g.grupoId, outro.grupoId] }, tx)
    assert.deepEqual(linhas.map(l => [l.lojaNome, l.pagantes]).sort(), [
      [nomeDeTeste('BLQ704', 'Nomes', 'Loja B'), [g.lojaA]],
      [nomeDeTeste('BLQ704', 'Nomes', 'Loja'), [g.lojaA]],
      [nomeDeTeste('BLQ704', 'NomesOutro', 'Loja'), [outro.lojaA]],
    ].sort())
  })
})

test('loja que paga é a ativa, com a ficha ligada e o valor mensal: sem ficha, sem valor ou desativada, não conta', async () => {
  await emTransacao(async tx => {
    const comFicha = await montar(tx, 'Paga')
    const semFicha = await montar(tx, 'SemFicha', { ficha: false })
    const semValor = await montar(tx, 'SemValor', { ficha: { valorMensal: null } })
    const desativada = await montar(tx, 'Desativada')
    await tx.execute(sql`update lojas set ativa = false where id = ${desativada.lojaA}`)
    const pagantes = async (g: Montado) => {
      await g.abrir(g.lojaA, DIA_5)
      return (await abertasCobraveis({ grupoIds: [g.grupoId] }, tx))[0].pagantes
    }
    assert.deepEqual(await pagantes(comFicha), [comFicha.lojaA])
    assert.deepEqual(await pagantes(semFicha), [])
    assert.deepEqual(await pagantes(semValor), [])
    assert.deepEqual(await pagantes(desativada), [])
  })
})

/** O sócio, quem é lotado na loja e o admin_rede do grupo de uma loja: os três caem juntos. */
const tresPapeis = (g: Montado) => [['sócio', socio], ['aux_adm', lotado(g.lojaA)], ['admin_rede', adminRede(g.lojaA)]] as const

test('grupo de uma loja (guarda): sócio, aux_adm e admin_rede caem no 6º dia e não no 5º', async () => {
  await emTransacao(async tx => {
    const no5 = await montar(tx, 'Dia5')
    await no5.abrir(no5.lojaA, DIA_5)
    const no6 = await montar(tx, 'Dia6')
    await no6.abrir(no6.lojaA, DIA_6)
    for (const [quem, usuario] of tresPapeis(no5)) assert.equal(await no5.cai(usuario), false, `${quem} no 5º dia`)
    for (const [quem, usuario] of tresPapeis(no6)) assert.equal(await no6.cai(usuario), true, `${quem} no 6º dia`)
  })
})

test('grupo de uma loja (guarda): a adesão aberta bloqueia na hora e o grupo isento não cai', async () => {
  await emTransacao(async tx => {
    const novo = await montar(tx, 'Adesao')
    await novo.abrir(novo.lojaA, '2026-12-14', 'adesao')
    const isento = await montar(tx, 'Isento')
    await isento.abrir(isento.lojaA, DIA_6)
    await tx.execute(sql`insert into mensalidade_config (grupo_id, isento) values (${isento.grupoId}, true)`)
    for (const [quem, usuario] of tresPapeis(novo)) assert.equal(await novo.cai(usuario), true, `${quem} com a adesão aberta`)
    for (const [quem, usuario] of tresPapeis(isento)) assert.equal(await isento.cai(usuario), false, `${quem} no grupo isento`)
  })
})

test('2 lojas e 1 CD, B atrasada: cai o lotado em B; o lotado em A, o lotado no CD, o sócio e o admin_rede seguem', async () => {
  await emTransacao(async tx => {
    const g = await montar(tx, 'BAtrasada', { lojaB: true, cd: true })
    await g.abrir(loja(g), DIA_6)
    assert.equal(await g.cai(lotado(loja(g))), true, 'aux_adm lotado em B')
    assert.equal(await g.cai(lotado(loja(g), 'vendedor')), true, 'vendedor lotado em B')
    assert.equal(await g.cai(lotado(g.lojaA)), false, 'lotado em A')
    assert.equal(await g.cai(lotado(doCd(g))), false, 'lotado no CD')
    assert.equal(await g.cai(socio), false, 'sócio')
    assert.equal(await g.cai(adminRede(loja(g))), false, 'admin_rede, ainda que tenha B no cadastro')
  })
})

test('2 lojas e 1 CD, A também bloqueada: o sócio e o admin_rede caem, e o lotado no CD segue', async () => {
  await emTransacao(async tx => {
    const g = await montar(tx, 'AeB', { lojaB: true, cd: true })
    await g.abrir(loja(g), DIA_6)
    await g.abrir(g.lojaA, DIA_6)
    assert.equal(await g.cai(socio), true)
    assert.equal(await g.cai(adminRede()), true)
    assert.equal(await g.cai(lotado(g.lojaA)), true)
    assert.equal(await g.cai(lotado(doCd(g))), false)
  })
})

test('só a adesão da loja nova aberta: o sócio segue e quem é lotado nela cai; o lotado na outra loja segue', async () => {
  await emTransacao(async tx => {
    const g = await montar(tx, 'LojaNova', { lojaB: true })
    await g.abrir(loja(g), '2026-12-14', 'adesao')
    assert.equal(await g.cai(socio), false)
    assert.equal(await g.cai(adminRede()), false)
    assert.equal(await g.cai(lotado(loja(g))), true)
    assert.equal(await g.cai(lotado(g.lojaA)), false)
  })
})

test('loja que paga, bloqueada, e outra ativa sem ficha: o sócio cai, porque a outra não conta como em dia', async () => {
  await emTransacao(async tx => {
    const g = await montar(tx, 'SemFichaB', { lojaB: true })
    await g.abrir(g.lojaA, DIA_6)
    assert.equal(await g.cai(socio), true)
    assert.equal(await g.cai(adminRede()), true)
    assert.equal(await g.cai(lotado(g.lojaA)), true)
    assert.equal(await g.cai(lotado(loja(g))), false, 'lotado na loja sem cobrança')
  })
})

test('loja com a ficha sem valor mensal, ou desativada, não conta como em dia: com a outra bloqueada, o sócio cai', async () => {
  await emTransacao(async tx => {
    const semValor = await montar(tx, 'FichaSemValor', { lojaB: true, ficha: { valorMensal: null } })
    await semValor.abrir(loja(semValor), DIA_6)
    assert.equal(await semValor.cai(socio), true)
    const desativada = await montar(tx, 'AEmDiaDesativada', { lojaB: true })
    await desativada.abrir(loja(desativada), DIA_6)
    assert.equal(await desativada.cai(socio), false, 'com A ativa e em dia, o sócio segue')
    await tx.execute(sql`update lojas set ativa = false where id = ${desativada.lojaA}`)
    assert.equal(await desativada.cai(socio), true, 'A desativada deixou de pagar')
  })
})

test('loja desativada com cobrança vencida: sem outra que pague em dia o sócio cai; com outra em dia, não', async () => {
  await emTransacao(async tx => {
    const sozinha = await montar(tx, 'DesativadaSozinha', { lojaB: true, ficha: false })
    await sozinha.abrir(loja(sozinha), DIA_6)
    await tx.execute(sql`update lojas set ativa = false where id = ${loja(sozinha)}`)
    assert.equal(await sozinha.cai(socio), true)
    assert.equal(await sozinha.cai(adminRede()), true)

    const comOutra = await montar(tx, 'DesativadaComOutra', { lojaB: true })
    await comOutra.abrir(loja(comOutra), DIA_6)
    await tx.execute(sql`update lojas set ativa = false where id = ${loja(comOutra)}`)
    assert.equal(await comOutra.cai(socio), false)
    assert.equal(await comOutra.cai(adminRede()), false)
  })
})

test('a loja que paga em outro grupo não conta como em dia neste: cada grupo olha só as suas lojas', async () => {
  await emTransacao(async tx => {
    const bloqueado = await montar(tx, 'GrupoBloqueado')
    await bloqueado.abrir(bloqueado.lojaA, DIA_6)
    const emDia = await montar(tx, 'GrupoEmDia')
    const visiveis = [bloqueado.grupoId, emDia.grupoId]
    assert.equal((await bloqueado.situacao(socio, visiveis)).bloqueado, true)
  })
})

const linhaDaFaixa = (l: { lojaId: string; nome: string; tipo: string; vencimento: string; total: number; bloqueada: boolean }) =>
  ({ lojaId: l.lojaId, nome: l.nome, tipo: l.tipo, vencimento: l.vencimento, total: l.total, bloqueada: l.bloqueada })

test('a faixa lista uma linha por loja do grupo ativo, a bloqueada primeiro, ainda que a outra esteja vencida há mais tempo', async () => {
  await emTransacao(async tx => {
    const g = await montar(tx, 'FaixaOrdem', { lojaB: true, cd: true })
    // A venceu há 3 dias (ainda não bloqueia: multa de 9,98 e juros de 0,50, acréscimo de 10,48); a adesão da B bloqueia na hora e vence hoje.
    await g.abrir(g.lojaA, '2026-12-11')
    await g.abrir(loja(g), '2026-12-14', 'adesao')
    const { lojas, bloqueado, unico } = await g.situacao(socio)
    assert.deepEqual(lojas.map(linhaDaFaixa), [
      { lojaId: loja(g), nome: nomeDeTeste('BLQ704', 'FaixaOrdem', 'Loja B'), tipo: 'adesao', vencimento: '2026-12-14', total: 499, bloqueada: true },
      { lojaId: g.lojaA, nome: nomeDeTeste('BLQ704', 'FaixaOrdem', 'Loja'), tipo: 'mensalidade', vencimento: '2026-12-11', total: 509.48, bloqueada: false },
    ])
    assert.equal(bloqueado, false)
    assert.equal(unico, false)
  })
})

test('a linha da loja traz a cobrança mais antiga dela, com o valor do dia, ainda que a mais nova tenha sido gravada antes', async () => {
  await emTransacao(async tx => {
    const g = await montar(tx, 'FaixaMaisAntiga', { lojaB: true })
    await g.abrir(g.lojaA, '2027-01-08')
    // Venceu há 6 dias: multa de 9,98 e juros de 1,00 pro rata, acréscimo de 10,98.
    await g.abrir(g.lojaA, DIA_6)
    assert.deepEqual((await g.situacao(socio)).lojas.map(linhaDaFaixa), [
      { lojaId: g.lojaA, nome: nomeDeTeste('BLQ704', 'FaixaMaisAntiga', 'Loja'), tipo: 'mensalidade', vencimento: DIA_6, total: 509.98, bloqueada: true },
    ])
  })
})

test('a faixa é de quem paga e não é admin_rede: o admin_rede, o aux_adm e o vendedor não recebem as lojas nem os outros grupos', async () => {
  await emTransacao(async tx => {
    const g = await montar(tx, 'SemFaixa', { lojaB: true })
    const outro = await montar(tx, 'SemFaixaOutro')
    await g.abrir(loja(g), DIA_6)
    await outro.abrir(outro.lojaA, DIA_5)
    const visiveis = [g.grupoId, outro.grupoId]
    const doSocio = await g.situacao(socio, visiveis)
    assert.equal(doSocio.lojas.length, 1)
    assert.deepEqual(doSocio.outros, [{ nome: nomeDeTeste('BLQ704', 'SemFaixaOutro'), bloqueado: false }])
    for (const usuario of [adminRede(), lotado(loja(g)), lotado(g.lojaA, 'vendedor')]) {
      const s = await g.situacao(usuario, visiveis)
      assert.deepEqual({ lojas: s.lojas, outros: s.outros }, { lojas: [], outros: [] }, usuario.papelReal)
    }
    // Sem a faixa, quem é lotado na loja bloqueada ainda cai.
    assert.equal((await g.situacao(lotado(loja(g)), visiveis)).bloqueado, true)
  })
})

test('outros grupos da faixa: "(bloqueado)" é nenhuma loja que paga em dia, e não o grupo com cobrança', async () => {
  await emTransacao(async tx => {
    const ativo = await montar(tx, 'Ativo')
    const umaLoja = await montar(tx, 'OutroUmaLoja')
    await umaLoja.abrir(umaLoja.lojaA, DIA_6)
    const duasLojas = await montar(tx, 'OutroDuasLojas', { lojaB: true })
    await duasLojas.abrir(loja(duasLojas), DIA_6)
    const aVencer = await montar(tx, 'OutroAVencer')
    await aVencer.abrir(aVencer.lojaA, '2026-12-20')
    const { outros } = await ativo.situacao(socio, [ativo.grupoId, umaLoja.grupoId, duasLojas.grupoId, aVencer.grupoId])
    assert.deepEqual(outros.map(o => [o.nome, o.bloqueado]).sort(), [
      [nomeDeTeste('BLQ704', 'OutroAVencer'), false],
      [nomeDeTeste('BLQ704', 'OutroDuasLojas'), false],
      [nomeDeTeste('BLQ704', 'OutroUmaLoja'), true],
    ])
  })
})

test('grupo de uma loja só: pagantes e lojas com cobrança aberta, juntas, somam uma (faixa e topo citam o grupo)', async () => {
  await emTransacao(async tx => {
    const umaComCd = await montar(tx, 'UnicoComCd', { cd: true })
    await umaComCd.abrir(umaComCd.lojaA, DIA_5)
    assert.equal((await umaComCd.situacao(socio)).unico, true, 'a loja com ficha e o CD, que não paga')
    const semFichaNemCobranca = await montar(tx, 'UnicoSemFicha', { lojaB: true, ficha: false })
    await semFichaNemCobranca.abrir(semFichaNemCobranca.lojaA, DIA_5)
    assert.equal((await semFichaNemCobranca.situacao(socio)).unico, true, 'a outra loja, sem ficha nem cobrança, não conta')
    const duas = await montar(tx, 'UnicoDuas', { lojaB: true })
    await duas.abrir(loja(duas), DIA_5)
    assert.equal((await duas.situacao(socio)).unico, false, 'A paga e B tem cobrança')
  })
})
