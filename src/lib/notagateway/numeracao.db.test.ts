// Teste de banco: a numeração da NF-e que o painel do CNPJ lê ao abrir (#628, PR11a): o que a NG tem configurado, a última nota do MOVA na série
// e, em produção, as últimas do acervo do Bling. Só leitura. Roda contra o Postgres descartável do CI (job `banco`); cada caso grava numa
// transação desfeita no fim. A NG é a fronteira de fora (`ngFalsa`).
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { getTableName, sql } from 'drizzle-orm'
import { cnpjDeTeste, cnpjIdDoGrupo, cnpjDoId, idDoInsert, semearContaBase, semearSegundoCnpj } from '@/test/semear-conta'
import { ngFalsa } from '@/test/ng-falsa'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url
// O token da Nota Gateway vem da variável (#628 PR3); valor de teste, nunca o real. `=`, não `??=`: o shell pode trazer o real.
process.env.NOTAGATEWAY_TOKEN = 'token-de-teste-nao-real'

type Db = typeof import('@/lib/db')
let db: Db['db']
let mod: typeof import('@/lib/notagateway/situacao-na-ng')
let usuarioDaRede: typeof import('@/lib/grupos-liberados')['usuarioDaRede']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  mod = await import('@/lib/notagateway/situacao-na-ng')
  ;({ usuarioDaRede } = await import('@/lib/grupos-liberados'))
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]

// Uma falha dentro de `fn` sai como ela mesma, não como "esperava Desfazer".
async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  let falha: { erro: unknown } | null = null
  await db.transaction(async tx => {
    try { await fn(tx) } catch (e) { falha = { erro: e } }
    throw new Desfazer()
  }).catch((e: unknown) => { if (!(e instanceof Desfazer)) throw e })
  if (falha) throw (falha as { erro: unknown }).erro
}

const PREFIXO = 'NUMNG11'
const EMPRESA = '11111111-2222-4333-8444-555555555555'
const CNPJ_NA_NG = '11111111000191'
const adminGeral = { id: 'a', papel: 'admin_geral', lojaId: null, contaId: null }
const NUMERACAO_1 = { serie: '1', proximoNumero: 31 }

/** Credencial gravada no CNPJ, como o salvar da credencial deixa. */
async function credencial(tx: Tx, grupoId: string, cnpjGrupoId: string, ambiente = 'Homologacao') {
  await tx.execute(sql`insert into notagateway_config (grupo_id, cnpj_grupo_id, empresa_id, ambiente) values (${grupoId}, ${cnpjGrupoId}, ${EMPRESA}, ${ambiente})`)
}

/** Conta com 1 grupo de 1 CNPJ já com a empresa na NG, e o sócio da loja dele. */
async function contaComEmpresa(tx: Tx, nome: string, ambiente = 'Homologacao') {
  const cnpj = cnpjDeTeste()
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome, cnpj })
  const cnpjId = await cnpjIdDoGrupo(tx, base.grupoId)
  await credencial(tx, base.grupoId, cnpjId, ambiente)
  return { ...base, cnpj, cnpjId, socio: { id: 's', papel: 'admin_socio', lojaId: base.lojaId, contaId: base.contaId } }
}

type NumeracoesNaNg = { Producao?: { serie: string; proximoNumero: number } | null; Homologacao?: { serie: string; proximoNumero: number } | null }

/** A NG falsa com a numeração dada (o que falta fica "não configurada"). */
const ngComNumeracao = (numeracao: NumeracoesNaNg) =>
  ngFalsa({ [EMPRESA]: { cnpj: CNPJ_NA_NG, numeracao: { Producao: null, Homologacao: null, ...numeracao } } })

type Escopo = { grupoId: string; cnpjId: string }
let contador = 0

/** Venda (NF de saída) do CNPJ: só o que a consulta lê; sem venda, o número da venda é só um contador. */
async function notaDeSaida(tx: Tx, e: Escopo, o: { numero: string | null; serie?: string | null; ambiente?: string; status?: string }) {
  return idDoInsert(tx, sql`insert into notas_fiscais_saida (venda_numero, grupo_id, cnpj_grupo_id, id_externo, ambiente, status, numero, serie, payload)
    values (${++contador}, ${e.grupoId}, ${e.cnpjId}, ${randomUUID()}, ${o.ambiente ?? 'Producao'}, ${o.status ?? 'Autorizada'}, ${o.numero}, ${o.serie === undefined ? '1' : o.serie}, '{}'::jsonb) returning id`)
}

/** NF de devolução do CNPJ, com a nota de saída de origem que ela exige. */
async function devolucao(tx: Tx, e: Escopo, o: { numero: string | null; serie?: string; ambiente?: string; status?: string }) {
  const origem = await notaDeSaida(tx, e, { numero: null, ambiente: o.ambiente })
  await tx.execute(sql`insert into notas_fiscais_devolucao (nota_original_id, grupo_id, cnpj_grupo_id, venda_numero, cliente_nome, id_externo, ambiente, status, numero, serie, motivo, payload)
    values (${origem}, ${e.grupoId}, ${e.cnpjId}, ${++contador}, 'Cliente', ${randomUUID()}, ${o.ambiente ?? 'Producao'}, ${o.status ?? 'Autorizada'}, ${o.numero}, ${o.serie ?? '1'}, 'devolução do cliente', '{}'::jsonb)`)
}

/** Faixa inutilizada (sem nota de origem). */
async function faixa(tx: Tx, e: Escopo, o: { inicial: number; final: number; situacao: string; serie?: string; ambiente?: string }) {
  await tx.execute(sql`insert into notas_fiscais_saida_inutilizacoes (grupo_id, cnpj_grupo_id, id_externo, ambiente, serie, numero_inicial, numero_final, justificativa, situacao)
    values (${e.grupoId}, ${e.cnpjId}, ${randomUUID()}, ${o.ambiente ?? 'Producao'}, ${o.serie ?? '1'}, ${o.inicial}, ${o.final}, 'faixa de teste da numeração', ${o.situacao})`)
}

/** Chave de 44 dígitos: cUF(2) AAMM(4) CNPJ(14) modelo(2) série(3) número(9) tpEmis(1) cNF(8) DV(1). */
const chaveDe = (cnpj: string, serie: string, numero: number, modelo = '55') =>
  `31${'2603'}${cnpj}${modelo}${serie.padStart(3, '0')}${String(numero).padStart(9, '0')}1${'12345678'}0`

/** Nota do acervo do Bling do grupo; `chave` nula é a nota sem chave. */
async function noAcervo(tx: Tx, grupoId: string, o: { chave: string | null; data?: string | null; situacao?: string }) {
  await tx.execute(sql`insert into nfe_bling_arquivo (grupo_id, bling_nfe_id, numero, serie, chave, data_emissao, situacao)
    values (${grupoId}, ${randomUUID()}, '1', '1', ${o.chave}, ${o.data ?? null}, ${o.situacao ?? 'Autorizada'})`)
}

const numeracaoLida = async (tx: Tx, c: { grupoId: string; cnpjId: string }, ng: ReturnType<typeof ngFalsa>, usuario: Parameters<typeof mod.situacaoNaNg>[0] = adminGeral) => {
  const r = await mod.situacaoNaNg(usuario, c.grupoId, c.cnpjId, ng.deps, tx)
  assert.ok(r.ok, r.ok ? undefined : r.erro)
  return r
}

test('N01c: a última do MOVA trata a série "001" e a "1" como uma só, e a "000" e a "0" também, e deixa de fora o número nulo ou com letra, sem erro de SQL', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'Serie', 'Producao')
    const e = { grupoId: c.grupoId, cnpjId: c.cnpjId }
    await notaDeSaida(tx, e, { numero: '10', serie: '1' })
    await notaDeSaida(tx, e, { numero: '0030', serie: '001' })
    await notaDeSaida(tx, e, { numero: '99', serie: '2' })
    await notaDeSaida(tx, e, { numero: null, serie: '1' })
    await notaDeSaida(tx, e, { numero: 'A12', serie: '1' })
    await notaDeSaida(tx, e, { numero: '', serie: '1' })
    await notaDeSaida(tx, e, { numero: '7000', serie: null })
    await devolucao(tx, e, { numero: 'B1', serie: '1' })
    await notaDeSaida(tx, e, { numero: '5', serie: '000' })
    const ultima = async (serieNaNg: string) =>
      (await numeracaoLida(tx, c, ngComNumeracao({ Producao: { serie: serieNaNg, proximoNumero: 31 } }))).numeracao?.Producao.ultimaDoMova
    assert.equal(await ultima('1'), 30)
    assert.equal(await ultima('001'), 30)
    assert.equal(await ultima('2'), 99)
    // Só zeros é a série 0, e a nota sem série não entra nela.
    assert.equal(await ultima('0'), 5)
    assert.equal(await ultima('000'), 5)
  })
})

test('a última do MOVA é a maior entre as vendas, as devoluções e as faixas inutilizadas, em qualquer situação da nota; faixa negada não conta', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'Maior', 'Producao')
    const e = { grupoId: c.grupoId, cnpjId: c.cnpjId }
    const ultima = async () => (await numeracaoLida(tx, c, ngComNumeracao({ Producao: NUMERACAO_1 }))).numeracao?.Producao.ultimaDoMova
    assert.equal(await ultima(), null)
    await notaDeSaida(tx, e, { numero: '5', status: 'Cancelada' })
    assert.equal(await ultima(), 5)
    await notaDeSaida(tx, e, { numero: '6', status: 'Negada' })
    assert.equal(await ultima(), 6)
    await devolucao(tx, e, { numero: '9', status: 'Autorizada' })
    assert.equal(await ultima(), 9)
    await faixa(tx, e, { inicial: 10, final: 12, situacao: 'pendente' })
    assert.equal(await ultima(), 12)
    await faixa(tx, e, { inicial: 13, final: 15, situacao: 'autorizada' })
    assert.equal(await ultima(), 15)
    await faixa(tx, e, { inicial: 16, final: 40, situacao: 'negada' })
    assert.equal(await ultima(), 15)
  })
})

test('a última do MOVA é só do CNPJ e do ambiente da numeração: nota de outro CNPJ do grupo, de outra Conta e de outro ambiente não entram', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await contaComEmpresa(tx, 'IsoMovaA', 'Producao')
    const b = await contaComEmpresa(tx, 'IsoMovaB', 'Producao')
    const outroCnpj = await semearSegundoCnpj(tx, a.grupoId)
    const eA = { grupoId: a.grupoId, cnpjId: a.cnpjId }
    await notaDeSaida(tx, eA, { numero: '20' })
    await notaDeSaida(tx, { grupoId: a.grupoId, cnpjId: outroCnpj }, { numero: '800' })
    await notaDeSaida(tx, eA, { numero: '700', ambiente: 'Homologacao' })
    await devolucao(tx, { grupoId: a.grupoId, cnpjId: outroCnpj }, { numero: '801' })
    await faixa(tx, { grupoId: a.grupoId, cnpjId: outroCnpj }, { inicial: 802, final: 803, situacao: 'autorizada' })
    await notaDeSaida(tx, { grupoId: b.grupoId, cnpjId: b.cnpjId }, { numero: '900' })
    const r = await numeracaoLida(tx, a, ngComNumeracao({ Producao: NUMERACAO_1, Homologacao: NUMERACAO_1 }))
    assert.equal(r.numeracao?.Producao.ultimaDoMova, 20)
    assert.equal(r.numeracao?.Homologacao.ultimaDoMova, 700)
  })
})

test('N05b: o acervo do Bling mostra só as NF-e (modelo 55) da chave com o CNPJ pedido e do grupo da Conta dele; sem chave ou com chave inválida fica de fora', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await contaComEmpresa(tx, 'BlingA', 'Producao')
    const b = await contaComEmpresa(tx, 'BlingB', 'Producao')
    const outroCnpj = await semearSegundoCnpj(tx, a.grupoId)
    const cnpjOutro = await cnpjDoId(tx, outroCnpj)
    await noAcervo(tx, a.grupoId, { chave: chaveDe(a.cnpj, '1', 800), data: '2026-03-04' })
    await noAcervo(tx, a.grupoId, { chave: chaveDe(a.cnpj, '1', 790), data: '2026-02-01' })
    await noAcervo(tx, a.grupoId, { chave: chaveDe(a.cnpj, '2', 15), data: '2026-01-10', situacao: 'Rejeitada' })
    // Outro CNPJ do mesmo grupo: o acervo não tem CNPJ, e só a chave diz de quem a nota é.
    await noAcervo(tx, a.grupoId, { chave: chaveDe(cnpjOutro, '1', 9000), data: '2026-03-05' })
    // Outra Conta com o CNPJ de A na chave: o acervo também não tem Conta, e ela sai do grupo da linha.
    await noAcervo(tx, b.grupoId, { chave: chaveDe(a.cnpj, '1', 7000), data: '2026-03-06' })
    // NFC-e (modelo 65) do mesmo CNPJ e série: a numeração dela é outra.
    await noAcervo(tx, a.grupoId, { chave: chaveDe(a.cnpj, '1', 6000, '65'), data: '2026-03-07' })
    await noAcervo(tx, a.grupoId, { chave: null })
    await noAcervo(tx, a.grupoId, { chave: chaveDe(a.cnpj, '1', 99999).slice(0, 40) })
    await noAcervo(tx, a.grupoId, { chave: `${chaveDe(a.cnpj, '1', 99999).slice(0, 43)}X` })
    const r = await numeracaoLida(tx, a, ngComNumeracao({ Producao: NUMERACAO_1 }))
    assert.deepEqual(r.numeracao?.Producao.ultimasDoBling, [
      { serie: '1', numero: 800, data: '2026-03-04' },
      { serie: '2', numero: 15, data: '2026-01-10' },
    ])
  })
})

test('N05: a 1ª vez em produção, sem nota do MOVA na série, não tem sugestão e mostra a última do Bling do CNPJ', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'Primeira', 'Producao')
    await noAcervo(tx, c.grupoId, { chave: chaveDe(c.cnpj, '1', 412), data: '2026-03-04' })
    const { numeracao } = await numeracaoLida(tx, c, ngComNumeracao({ Producao: { serie: '1', proximoNumero: 1 } }))
    assert.deepEqual(numeracao?.Producao, {
      atual: { serie: '1', proximoNumero: 1 }, ultimaDoMova: null, sugestao: null,
      ultimasDoBling: [{ serie: '1', numero: 412, data: '2026-03-04' }],
    })
  })
})

test('produção ainda sem numeração na NG: sem série para procurar a última do MOVA e sem sugestão, mas o Bling segue listado; o Bling nunca aparece na homologação, que ganha a sugestão', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'SemNumeracao')
    const e = { grupoId: c.grupoId, cnpjId: c.cnpjId }
    await notaDeSaida(tx, e, { numero: '50' })
    await noAcervo(tx, c.grupoId, { chave: chaveDe(c.cnpj, '1', 412) })
    const { numeracao } = await numeracaoLida(tx, c, ngComNumeracao({}))
    assert.deepEqual(numeracao?.Producao, { atual: null, ultimaDoMova: null, sugestao: null, ultimasDoBling: [{ serie: '1', numero: 412, data: null }] })
    assert.deepEqual(numeracao?.Homologacao, { atual: null, ultimaDoMova: null, sugestao: { serie: '2', proximoNumero: 1 }, ultimasDoBling: [] })
  })
})

test('N12: faltaNumeracao é a falta no ambiente da credencial, não no outro', async () => {
  await emTransacaoDesfeita(async tx => {
    const falta = async (c: Escopo, numeracao: NumeracoesNaNg) => (await numeracaoLida(tx, c, ngComNumeracao(numeracao))).faltaNumeracao
    const emHomologacao = await contaComEmpresa(tx, 'FaltaHomolog', 'Homologacao')
    assert.equal(await falta(emHomologacao, { Producao: NUMERACAO_1 }), true)
    assert.equal(await falta(emHomologacao, { Homologacao: NUMERACAO_1 }), false)
    assert.equal(await falta(emHomologacao, { Producao: NUMERACAO_1, Homologacao: NUMERACAO_1 }), false)
    const emProducao = await contaComEmpresa(tx, 'FaltaProd', 'Producao')
    assert.equal(await falta(emProducao, { Homologacao: NUMERACAO_1 }), true)
    assert.equal(await falta(emProducao, { Producao: NUMERACAO_1 }), false)
  })
})

test('CNPJ sem empresa na NG: sem falta de numeração e sem números, e a NG não é chamada', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'SemEmpresa')
    const semCredencial = await semearSegundoCnpj(tx, c.grupoId)
    const ng = ngComNumeracao({})
    for (const usuario of [adminGeral, c.socio]) {
      assert.deepEqual(await mod.situacaoNaNg(usuario, c.grupoId, semCredencial, ng.deps, tx), { ok: true, aviso: null, simples: null, faltaNumeracao: false, numeracao: null }, usuario.papel)
    }
    assert.deepEqual(ng.chamadas, [])
  })
})

test('N07: só o admin_geral recebe os números; sócio e admin_rede recebem só a falta da numeração; aux_adm e vendedor são recusados sem chamar a NG', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'Papeis', 'Homologacao')
    const contaDaRede = await idDoInsert(tx, sql`insert into contas (nome) values (${`Rede ${PREFIXO}`}) returning id`)
    const rede = { id: 'r', papel: 'admin_rede', lojaId: null, contaId: contaDaRede, gruposAcesso: [] as string[], gruposAprovacao: [] as string[] }
    const personaDaRede = usuarioDaRede(rede, [{ grupoId: c.grupoId, contaId: c.contaId }], c.grupoId)
    const naNg = { Producao: NUMERACAO_1 }

    const doAdmin = await numeracaoLida(tx, c, ngComNumeracao(naNg))
    assert.equal(doAdmin.faltaNumeracao, true)
    assert.equal(doAdmin.numeracao?.Producao.atual?.proximoNumero, NUMERACAO_1.proximoNumero)

    for (const [nome, usuario] of [['admin_socio', c.socio], ['admin_rede', personaDaRede]] as const) {
      const r = await mod.situacaoNaNg(usuario, c.grupoId, c.cnpjId, ngComNumeracao(naNg).deps, tx)
      assert.deepEqual(r, { ok: true, aviso: null, simples: null, faltaNumeracao: true, numeracao: null }, nome)
    }

    const ng = ngComNumeracao(naNg)
    for (const papel of ['aux_adm', 'vendedor']) {
      assert.deepEqual(await mod.situacaoNaNg({ ...c.socio, papel }, c.grupoId, c.cnpjId, ng.deps, tx), { ok: false, erro: 'Acesso restrito a Admin Geral e Sócio' }, papel)
    }
    assert.deepEqual(ng.chamadas, [])
  })
})

const TABELAS_DA_ULTIMA = ['notas_fiscais_saida', 'notas_fiscais_devolucao', 'notas_fiscais_saida_inutilizacoes', 'nfe_bling_arquivo']

/** O executor do teste anota as tabelas lidas; `falharEm` faz a leitura delas lançar, como um erro do banco, com um segredo na mensagem. */
function executorObservado(tx: Tx, falharEm: string[] = []) {
  const tabelas: string[] = []
  const exec = new Proxy(tx, {
    get(alvo, prop) {
      const valor = Reflect.get(alvo, prop)
      if (prop !== 'select') return typeof valor === 'function' ? valor.bind(alvo) : valor
      return (...args: unknown[]) => {
        const consulta = (alvo.select as (...a: unknown[]) => { from: (t: Parameters<typeof getTableName>[0]) => unknown })(...args)
        const from = consulta.from.bind(consulta)
        consulta.from = tabela => {
          const nome = getTableName(tabela)
          tabelas.push(nome)
          if (falharEm.includes(nome)) throw new Error('SEGREDO-DO-BANCO')
          return from(tabela)
        }
        return consulta
      }
    },
  }) as Tx
  return { exec, tabelas }
}

test('sócio: a última do MOVA e as do Bling nem são consultadas; o admin_geral consulta as quatro tabelas', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'SemConsulta', 'Producao')
    const leitura = async (usuario: Parameters<typeof mod.situacaoNaNg>[0]) => {
      const { exec, tabelas } = executorObservado(tx)
      assert.equal((await mod.situacaoNaNg(usuario, c.grupoId, c.cnpjId, ngComNumeracao({ Producao: NUMERACAO_1 }).deps, exec)).ok, true)
      return tabelas
    }
    assert.deepEqual((await leitura(c.socio)).filter(t => TABELAS_DA_ULTIMA.includes(t)), [])
    const doAdmin = await leitura(adminGeral)
    assert.deepEqual(TABELAS_DA_ULTIMA.filter(t => !doAdmin.includes(t)), [])
  })
})

test('erro do banco ao buscar a última do MOVA: ela some, o resto da leitura da NG segue e o log leva só o nome do erro', async t => {
  const log = t.mock.method(console, 'error', () => {})
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'FalhaMova', 'Producao')
    await noAcervo(tx, c.grupoId, { chave: chaveDe(c.cnpj, '1', 412), data: '2026-03-04' })
    const { exec } = executorObservado(tx, ['notas_fiscais_saida'])
    const ng = ngFalsa({ [EMPRESA]: { cnpj: CNPJ_NA_NG, status: 'EmAvaliacao', optanteSimplesNacional: true, numeracao: { Producao: NUMERACAO_1, Homologacao: NUMERACAO_1 } } })
    const r = await mod.situacaoNaNg(adminGeral, c.grupoId, c.cnpjId, ng.deps, exec)
    assert.ok(r.ok && r.aviso !== null && r.simples === true && r.faltaNumeracao === false)
    assert.deepEqual(r.numeracao?.Producao, { atual: NUMERACAO_1, ultimaDoMova: null, sugestao: null, ultimasDoBling: [{ serie: '1', numero: 412, data: '2026-03-04' }] })
    assert.equal(r.numeracao?.Homologacao.ultimaDoMova, null)
    assert.equal(r.numeracao?.Homologacao.atual?.proximoNumero, NUMERACAO_1.proximoNumero)
  })
  const linhas = log.mock.calls.map(c => c.arguments.map(String).join(' '))
  assert.equal(linhas.length, 2)
  assert.ok(linhas.every(l => /falhou: Error$/.test(l) && !l.includes('SEGREDO')), linhas.join(' | '))
})

test('erro do banco ao buscar as do Bling: a lista some, a última do MOVA e a leitura da NG seguem e o log leva só o nome do erro', async t => {
  const log = t.mock.method(console, 'error', () => {})
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'FalhaBling', 'Producao')
    await notaDeSaida(tx, { grupoId: c.grupoId, cnpjId: c.cnpjId }, { numero: '30' })
    const { exec } = executorObservado(tx, ['nfe_bling_arquivo'])
    const ng = ngFalsa({ [EMPRESA]: { cnpj: CNPJ_NA_NG, status: 'EmAvaliacao', numeracao: { Producao: NUMERACAO_1, Homologacao: null } } })
    const r = await mod.situacaoNaNg(adminGeral, c.grupoId, c.cnpjId, ng.deps, exec)
    assert.ok(r.ok && r.aviso !== null)
    assert.deepEqual(r.numeracao?.Producao, { atual: NUMERACAO_1, ultimaDoMova: 30, sugestao: null, ultimasDoBling: [] })
  })
  const linhas = log.mock.calls.map(c => c.arguments.map(String).join(' '))
  assert.equal(linhas.length, 1)
  assert.ok(/falhou: Error$/.test(linhas[0]) && !linhas[0].includes('SEGREDO'), linhas[0])
})
