// Teste de banco: Postgres descartável. Forma da comissão e simulador do grupo (#511, ADR-0025). A troca vale a partir
// do mês seguinte a hoje, um mês que já passou não muda, duas trocas no mês deixam uma linha só, cada mudança sai no
// log com o valor de antes e de depois, e grupo inexistente, inativo ou de Conta desativada recebe a mesma frase.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { semearContaBase, semearUsuario } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
let db: Db['db']
let mod: typeof import('@/lib/comissao-forma-banco')
let forma: typeof import('@/lib/comissao-forma')
let metasMod: typeof import('@/lib/metas-individuais-opcao-banco')
type FormaComissao = import('@/lib/comissao-forma').FormaComissao

before(async () => {
  ;({ db } = await import('@/lib/db'))
  mod = await import('@/lib/comissao-forma-banco')
  forma = await import('@/lib/comissao-forma')
  metasMod = await import('@/lib/metas-individuais-opcao-banco')
})
after(async () => { await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end() })

class Desfazer extends Error {}
// Tudo que o teste grava se desfaz no fim: nada fica no banco compartilhado do test:db.
async function emTransacaoDesfeita(corpo: (tx: Tx) => Promise<void>) {
  try {
    await db.transaction(async tx => { await corpo(tx); throw new Desfazer() })
  } catch (e) {
    if (!(e instanceof Desfazer)) throw e
  }
}

const linhas = async <T>(tx: Tx, q: ReturnType<typeof sql>): Promise<T[]> =>
  ((await tx.execute(q)) as unknown as { rows: T[] }).rows

const P = 'CF511'
const cnpj = () => String(Math.floor(Math.random() * 1e14)).padStart(14, '0')

async function semear(tx: Tx) {
  const a = await semearContaBase(tx, { prefixo: P, nome: 'A', cnpj: cnpj() })
  const b = await semearContaBase(tx, { prefixo: P, nome: 'B', cnpj: cnpj() })
  const adm = await semearUsuario(tx, a, { papel: 'admin_geral', rotulo: 'adm' })
  const outroAdm = await semearUsuario(tx, a, { papel: 'admin_geral', rotulo: 'outro' })
  return { a, b, adm, outroAdm }
}

const semearForma = (tx: Tx, grupoId: string, vigencia: string, forma: string, autorId: string) =>
  tx.execute(sql`insert into forma_comissao_grupo (grupo_id, vigencia_inicio, forma, criado_por)
    values (${grupoId}, ${vigencia}, ${forma}, ${autorId})`)

const formasDoGrupo = (tx: Tx, grupoId: string) => linhas<{ vigencia_inicio: string; forma: string; criado_por: string }>(tx, sql`
  select vigencia_inicio, forma, criado_por from forma_comissao_grupo where grupo_id = ${grupoId} order by vigencia_inicio`)

// A ordem do SQL não vale aqui: duas linhas da mesma transação têm o mesmo criado_em. Ordena pelo valor de depois.
const logDaForma = async (tx: Tx, grupoId: string) => {
  const rows = await linhas<{ de: string; para: string; vigencia: string }>(tx, sql`
    select detalhe->>'de' as de, detalhe->>'para' as para, detalhe->>'vigenciaInicio' as vigencia
    from log_acoes where tipo = 'opcao_grupo_alterada' and detalhe->>'opcao' = 'forma_comissao' and detalhe->>'grupoId' = ${grupoId}`)
  return rows.sort((x, y) => x.para.localeCompare(y.para))
}

const logDoSimulador = (tx: Tx, grupoId: string) => linhas<{ de: boolean; para: boolean }>(tx, sql`
  select (detalhe->>'de')::boolean as de, (detalhe->>'para')::boolean as para
  from log_acoes where tipo = 'opcao_grupo_alterada' and detalhe->>'opcao' = 'simulador_comissao' and detalhe->>'grupoId' = ${grupoId}`)

// A tela lê pela mesma consulta de metas: forma e simulador vêm na linha do grupo, numa leitura só.
const grupoNaTela = async (tx: Tx, grupoId: string) =>
  (await metasMod.listarGruposComMetasIndividuais(tx)).find(o => o.id === grupoId)

const FRASE_GRUPO = { ok: false, erro: 'Grupo não encontrado' }

test('grupo novo nasce sem forma e com o simulador ligado', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a } = await semear(tx)
    const [dados] = await linhas<{ nome: string; conta: string }>(tx, sql`
      select g.nome, c.nome as conta from grupos g join contas c on c.id = g.conta_id where g.id = ${a.grupoId}`)
    assert.deepEqual(await grupoNaTela(tx, a.grupoId), {
      id: a.grupoId, nome: dados.nome, contaNome: dados.conta, ligada: false, simuladorLigado: true, linhas: [],
    })
  })
})

test('pedir forma 1 em 3 de dezembro grava para janeiro e registra de sem forma para forma 1', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, adm } = await semear(tx)
    assert.deepEqual(await mod.trocarFormaComissao(adm, { grupoId: a.grupoId, forma: 'forma_1' }, '2026-12-03', tx), { ok: true, dados: undefined })
    assert.deepEqual(await formasDoGrupo(tx, a.grupoId), [{ vigencia_inicio: '2027-01', forma: 'forma_1', criado_por: adm }])
    assert.deepEqual(await logDaForma(tx, a.grupoId), [{ de: 'sem_forma', para: 'forma_1', vigencia: '2027-01' }])
    assert.deepEqual((await grupoNaTela(tx, a.grupoId))?.linhas, [{ vigenciaInicio: '2027-01', forma: 'forma_1' }])
  })
})

test('virada de ano: troca em 31 de dezembro vale em janeiro; troca em 30 de junho vale em julho', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, b, adm } = await semear(tx)
    await mod.trocarFormaComissao(adm, { grupoId: a.grupoId, forma: 'forma_1' }, '2026-12-31', tx)
    await mod.trocarFormaComissao(adm, { grupoId: b.grupoId, forma: 'forma_2' }, '2026-06-30', tx)
    assert.deepEqual((await formasDoGrupo(tx, a.grupoId)).map(l => l.vigencia_inicio), ['2027-01'])
    assert.deepEqual((await formasDoGrupo(tx, b.grupoId)).map(l => l.vigencia_inicio), ['2026-07'])
  })
})

test('duas trocas no mesmo mês deixam uma linha, com a última forma, e o log mostra as duas', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, adm } = await semear(tx)
    await mod.trocarFormaComissao(adm, { grupoId: a.grupoId, forma: 'forma_1' }, '2026-12-03', tx)
    await mod.trocarFormaComissao(adm, { grupoId: a.grupoId, forma: 'forma_2' }, '2026-12-10', tx)
    assert.deepEqual(await formasDoGrupo(tx, a.grupoId), [{ vigencia_inicio: '2027-01', forma: 'forma_2', criado_por: adm }])
    assert.deepEqual(await logDaForma(tx, a.grupoId), [
      { de: 'sem_forma', para: 'forma_1', vigencia: '2027-01' },
      { de: 'forma_1', para: 'forma_2', vigencia: '2027-01' },
    ])
  })
})

test('um mês que já passou não muda: a troca grava só o mês seguinte', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, adm, outroAdm } = await semear(tx)
    await semearForma(tx, a.grupoId, '2026-03', 'forma_1', outroAdm)
    await mod.trocarFormaComissao(adm, { grupoId: a.grupoId, forma: 'forma_2' }, '2026-12-03', tx)
    assert.deepEqual(await formasDoGrupo(tx, a.grupoId), [
      { vigencia_inicio: '2026-03', forma: 'forma_1', criado_por: outroAdm },
      { vigencia_inicio: '2027-01', forma: 'forma_2', criado_por: adm },
    ])
  })
})

test('escolher sem forma grava sem forma para o mês seguinte; a forma antiga vale até lá', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, adm } = await semear(tx)
    await semearForma(tx, a.grupoId, '2026-03', 'forma_1', adm)
    await mod.trocarFormaComissao(adm, { grupoId: a.grupoId, forma: 'sem_forma' }, '2026-12-03', tx)
    assert.deepEqual(await logDaForma(tx, a.grupoId), [{ de: 'forma_1', para: 'sem_forma', vigencia: '2027-01' }])
    const linhasBase = (await formasDoGrupo(tx, a.grupoId)).map(l => ({ vigenciaInicio: l.vigencia_inicio, forma: l.forma as FormaComissao }))
    assert.equal(forma.formaVigenteNoMes(linhasBase, '2026-12'), 'forma_1')
    assert.equal(forma.formaVigenteNoMes(linhasBase, '2027-01'), 'sem_forma')
  })
})

test('pedir a forma que já vale para o mês seguinte não grava nem registra', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, b, adm } = await semear(tx)
    // Controle: sem uma troca que grava de verdade, o "não grava" abaixo passaria com a função inerte.
    const c = await semearContaBase(tx, { prefixo: P, nome: 'C', cnpj: cnpj() })
    await mod.trocarFormaComissao(adm, { grupoId: c.grupoId, forma: 'forma_1' }, '2026-12-03', tx)
    assert.equal((await formasDoGrupo(tx, c.grupoId)).length, 1)
    await semearForma(tx, a.grupoId, '2026-03', 'forma_2', adm)
    await semearForma(tx, b.grupoId, '2026-03', 'forma_2', adm)
    await semearForma(tx, b.grupoId, '2027-01', 'forma_1', adm)
    assert.deepEqual(await mod.trocarFormaComissao(adm, { grupoId: a.grupoId, forma: 'forma_2' }, '2026-12-03', tx), { ok: true, dados: undefined })
    assert.deepEqual(await mod.trocarFormaComissao(adm, { grupoId: b.grupoId, forma: 'forma_1' }, '2026-12-03', tx), { ok: true, dados: undefined })
    assert.equal((await formasDoGrupo(tx, a.grupoId)).length, 1)
    assert.equal((await formasDoGrupo(tx, b.grupoId)).length, 2)
    assert.deepEqual(await logDaForma(tx, a.grupoId), [])
    assert.deepEqual(await logDaForma(tx, b.grupoId), [])
  })
})

test('escolher a forma que vale hoje desfaz a troca pendente: a linha do mês seguinte sai e o log registra de e para', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, adm } = await semear(tx)
    await mod.trocarFormaComissao(adm, { grupoId: a.grupoId, forma: 'forma_1' }, '2026-12-03', tx)
    assert.deepEqual(await mod.trocarFormaComissao(adm, { grupoId: a.grupoId, forma: 'sem_forma' }, '2026-12-10', tx), { ok: true, dados: undefined })
    assert.deepEqual(await formasDoGrupo(tx, a.grupoId), [])
    assert.deepEqual(await logDaForma(tx, a.grupoId), [
      { de: 'sem_forma', para: 'forma_1', vigencia: '2027-01' },
      { de: 'forma_1', para: 'sem_forma', vigencia: '2027-01' },
    ])
    assert.deepEqual((await grupoNaTela(tx, a.grupoId))?.linhas, [])
  })
})

test('a forma de cada mês é a última troca que começou até ele', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, adm } = await semear(tx)
    await semearForma(tx, a.grupoId, '2026-03', 'forma_1', adm)
    await semearForma(tx, a.grupoId, '2026-09', 'forma_2', adm)
    const linhasBase = (await grupoNaTela(tx, a.grupoId))?.linhas ?? []
    const porMes = Object.fromEntries(['2026-02', '2026-03', '2026-08', '2026-09', '2026-12']
      .map(mes => [mes, forma.formaVigenteNoMes(linhasBase, mes)]))
    assert.deepEqual(porMes, {
      '2026-02': 'sem_forma', '2026-03': 'forma_1', '2026-08': 'forma_1', '2026-09': 'forma_2', '2026-12': 'forma_2',
    })
  })
})

test('grupo inexistente, inativo ou de Conta desativada recebe "Grupo não encontrado" e nada grava', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, b, adm } = await semear(tx)
    await tx.execute(sql`update grupos set ativo = false where id = ${a.grupoId}`)
    await tx.execute(sql`update contas set desativada_em = now() where id = ${b.contaId}`)
    for (const grupoId of [randomUUID(), a.grupoId, b.grupoId]) {
      assert.deepEqual(await mod.trocarFormaComissao(adm, { grupoId, forma: 'forma_1' }, '2026-12-03', tx), FRASE_GRUPO)
    }
    assert.deepEqual(await formasDoGrupo(tx, a.grupoId), [])
    assert.deepEqual(await formasDoGrupo(tx, b.grupoId), [])
    assert.deepEqual(await logDaForma(tx, a.grupoId), [])
  })
})

test('falha ao registrar o log desfaz a troca de forma', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, adm } = await semear(tx)
    await tx.execute(sql`create function falha_log_511() returns trigger language plpgsql as $$ begin raise exception 'falha de teste'; end $$`)
    await tx.execute(sql`create trigger falha_log_511 before insert on log_acoes for each row execute function falha_log_511()`)
    // O drizzle embrulha o erro: a mensagem do trigger fica na causa, então é ela que se confere.
    await assert.rejects(
      mod.trocarFormaComissao(adm, { grupoId: a.grupoId, forma: 'forma_1' }, '2026-12-03', tx),
      (e: unknown) => (e as { cause?: Error }).cause?.message === 'falha de teste',
    )
    assert.deepEqual(await formasDoGrupo(tx, a.grupoId), [])
  })
})

test('simulador: desligar grava e registra de e para; pedir o mesmo valor não registra de novo', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, adm } = await semear(tx)
    assert.deepEqual(await mod.gravarSimuladorComissao(adm, { grupoId: a.grupoId, ligada: false }, tx), { ok: true, dados: undefined })
    assert.equal((await grupoNaTela(tx, a.grupoId))?.simuladorLigado, false)
    assert.deepEqual(await mod.gravarSimuladorComissao(adm, { grupoId: a.grupoId, ligada: false }, tx), { ok: true, dados: undefined })
    assert.deepEqual(await logDoSimulador(tx, a.grupoId), [{ de: true, para: false }])
  })
})

test('simulador de grupo inexistente, inativo ou de Conta desativada recebe a mesma frase e nada muda', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, b, adm } = await semear(tx)
    await tx.execute(sql`update grupos set ativo = false where id = ${a.grupoId}`)
    await tx.execute(sql`update contas set desativada_em = now() where id = ${b.contaId}`)
    for (const grupoId of [randomUUID(), a.grupoId, b.grupoId]) {
      assert.deepEqual(await mod.gravarSimuladorComissao(adm, { grupoId, ligada: false }, tx), FRASE_GRUPO)
    }
    assert.deepEqual(await logDoSimulador(tx, b.grupoId), [])
    const [coluna] = await linhas<{ ligado: boolean }>(tx, sql`select simulador_comissao_ligado as ligado from grupos where id = ${a.grupoId}`)
    assert.equal(coluna.ligado, true)
  })
})

test('trocar a forma não muda o simulador, e desligar o simulador não muda a forma', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, adm } = await semear(tx)
    await mod.trocarFormaComissao(adm, { grupoId: a.grupoId, forma: 'forma_2' }, '2026-12-03', tx)
    await mod.gravarSimuladorComissao(adm, { grupoId: a.grupoId, ligada: false }, tx)
    const tela = await grupoNaTela(tx, a.grupoId)
    assert.equal(tela?.simuladorLigado, false)
    assert.deepEqual(tela?.linhas, [{ vigenciaInicio: '2027-01', forma: 'forma_2' }])
  })
})
