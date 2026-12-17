// Teste de banco: a numeração da NF-e do CNPJ (#628). PR11a: o que o painel lê ao abrir (o que a NG tem configurado, a última nota do MOVA na
// série e, em produção, as últimas do acervo do Bling). PR11b: a gravação dela na NG (`gravarNumeracao`), com a trava do maior número usado, as
// confirmações, a corrida com nota em envio e o log. Roda contra o Postgres descartável do CI (job `banco`); cada caso grava numa transação
// desfeita no fim. A NG é a fronteira de fora: a leitura usa `ngFalsa`; a gravação passa pelo cliente de verdade, com o `fetch` trocado.
import { after, afterEach, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { getTableName, sql } from 'drizzle-orm'
import { cnpjDeTeste, cnpjIdDoGrupo, cnpjDoId, idDoInsert, semearContaBase, semearGrupo, semearSegundoCnpj } from '@/test/semear-conta'
import { ngFalsa } from '@/test/ng-falsa'
import { comDeployDeProducao } from '@/test/deploy-de-producao'
import { capturarErros } from '@/test/capturar-erros'
import { responderEmSequencia, restaurarFetch } from './fetch-de-teste'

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
let gravacao: typeof import('@/lib/notagateway/gravar-numeracao')

before(async () => {
  ;({ db } = await import('@/lib/db'))
  mod = await import('@/lib/notagateway/situacao-na-ng')
  ;({ usuarioDaRede } = await import('@/lib/grupos-liberados'))
  gravacao = await import('@/lib/notagateway/gravar-numeracao')
})

afterEach(() => {
  restaurarFetch()
  mock.restoreAll()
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
async function notaDeSaida(tx: Tx, e: Escopo, o: { numero: string | null; serie?: string | null; ambiente?: string; status?: string; minutosAtras?: number }) {
  return idDoInsert(tx, sql`insert into notas_fiscais_saida (venda_numero, grupo_id, cnpj_grupo_id, id_externo, ambiente, status, numero, serie, payload, atualizado_em)
    values (${++contador}, ${e.grupoId}, ${e.cnpjId}, ${randomUUID()}, ${o.ambiente ?? 'Producao'}, ${o.status ?? 'Autorizada'}, ${o.numero}, ${o.serie === undefined ? '1' : o.serie}, '{}'::jsonb,
      now() - make_interval(mins => ${o.minutosAtras ?? 0}::int)) returning id`)
}

/** NF de devolução do CNPJ, com a nota de saída de origem que ela exige. */
async function devolucao(tx: Tx, e: Escopo, o: { numero: string | null; serie?: string; ambiente?: string; status?: string; minutosAtras?: number }) {
  const origem = await notaDeSaida(tx, e, { numero: null, ambiente: o.ambiente })
  await tx.execute(sql`insert into notas_fiscais_devolucao (nota_original_id, grupo_id, cnpj_grupo_id, venda_numero, cliente_nome, id_externo, ambiente, status, numero, serie, motivo, payload, atualizado_em)
    values (${origem}, ${e.grupoId}, ${e.cnpjId}, ${++contador}, 'Cliente', ${randomUUID()}, ${o.ambiente ?? 'Producao'}, ${o.status ?? 'Autorizada'}, ${o.numero}, ${o.serie ?? '1'}, 'devolução do cliente', '{}'::jsonb,
      now() - make_interval(mins => ${o.minutosAtras ?? 0}::int))`)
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

// ─── Gravação (PR11b) ────────────────────────────────────────────────────────────────────────────────────────────────────────
// O cliente da NG é o de verdade; só o `fetch` é trocado, por uma NG que responde GET, POST e GET, e guarda o que recebeu.

const FRASE_ADMIN = 'Acesso restrito ao Admin Geral'
const FRASE_CNPJ = 'CNPJ não encontrado neste grupo.'
const FRASE_EM_ENVIO = 'Há uma nota em envio neste CNPJ. Espere ela terminar e tente de novo.'
const FRASE_NG_RECUSOU = 'A Nota Gateway não aceitou a numeração. Nada foi alterado.'
const FRASE_SEM_CONFIRMAR = 'Não deu para confirmar a gravação. Reabra o painel e confira os números antes de emitir.'
const FRASE_PRIMEIRA_VEZ = 'Se este CNPJ já emitiu NF-e por outro sistema nesta série, use o número seguinte ao da última nota de lá, ou uma série que ele não usa.'
const frasePulo = (de: number, ate: number) => `Os números ${de} a ${ate} não têm nota do MOVA. Se não foram usados por outro sistema, precisam ser inutilizados até o dia 10 do mês seguinte.`
const fraseMaiorQue = (n: number) => `O número precisa ser maior que ${n}, o último usado pelo MOVA nesta série.`

// A gravação é do admin_geral, e o log guarda o id dele: um uuid de verdade.
const admin = { ...adminGeral, id: randomUUID() }

const entradaNg = (n: { serie: string; proximoNumero: number } | null | undefined) => n ? { sequencialNFe: n.proximoNumero, serieNFe: n.serie, sequencialLoteNFe: 1 } : null
/** O que a NG devolve da empresa do CNPJ `c`: o `cnpj` é o do grupo e o `id` é o da credencial, senão a gravação recusa. */
const respostaNg = (c: { cnpj: string }, naNg: NumeracoesNaNg, uf = 'MG') => ({
  status: 200,
  corpo: JSON.stringify({ id: EMPRESA, cnpj: c.cnpj, razaoSocial: 'Empresa Sintética Ltda', endereco: { uf }, emissaoNFeProduto: { ambienteProducao: entradaNg(naNg.Producao), ambienteHomologacao: entradaNg(naNg.Homologacao) } }),
})
const POST_OK = { status: 200, corpo: '{"empresaId":"x"}' }
/** NG que grava: GET com `antes`, POST aceito, GET com `depois`. */
const ngQueGrava = (c: { cnpj: string }, antes: NumeracoesNaNg, depois: NumeracoesNaNg) => responderEmSequencia([respostaNg(c, antes), POST_OK, respostaNg(c, depois)])
/** NG que só é lida: qualquer POST a mais cai como "pedido a mais do que respostas". */
const ngSoLida = (c: { cnpj: string }, antes: NumeracoesNaNg, uf?: string) => responderEmSequencia([respostaNg(c, antes, uf)])
const metodosDe = (pedidos: { init: RequestInit }[]) => pedidos.map(p => p.init.method)
/** Roda `efeito` quando a NG falsa recebe o 1º pedido (o GET), antes de responder: o que muda no banco enquanto o MOVA espera a leitura. Vem depois de `ngQueGrava` ou `ngSoLida`. */
function noPrimeiroPedido(efeito: () => Promise<unknown>) {
  const ng = globalThis.fetch
  let rodou = false
  globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
    if (!rodou) { rodou = true; await efeito() }
    return ng(...args)
  }) as typeof fetch
}

type Conta = Awaited<ReturnType<typeof contaComEmpresa>>
const pedidoDe = (c: Conta, o: Partial<Parameters<typeof gravacao.gravarNumeracao>[1]> = {}): Parameters<typeof gravacao.gravarNumeracao>[1] =>
  ({ grupoId: c.grupoId, cnpjGrupoId: c.cnpjId, ambiente: 'Producao', serie: '1', proximoNumero: 31, esperado: NUMERACAO_1, ...o })
const gravar = (tx: Tx, p: Parameters<typeof gravacao.gravarNumeracao>[1], usuario: Parameters<typeof gravacao.gravarNumeracao>[0] = admin) =>
  gravacao.gravarNumeracao(usuario, p, tx)
const emProducao = <T>(fn: () => Promise<T>) => comDeployDeProducao(fn)

// Linhas gravadas na mesma transação têm o mesmo `criado_em`: a ordem de leitura não é garantida, e quem compara mais de uma linha as ordena antes.
async function logDaNumeracao(tx: Tx, grupoId: string) {
  const { rows } = (await tx.execute(sql`select usuario_id, grupo_id, detalhe from log_acoes where tipo = 'opcao_grupo_alterada' and grupo_id = ${grupoId} and detalhe->>'opcao' = 'numeracao_nfe'`)) as unknown as
    { rows: { usuario_id: string; grupo_id: string; detalhe: Record<string, unknown> }[] }
  return rows
}

// A NG parada em 25 e o MOVA com a última nota 30: número menor que o da NG não entra, e o seguinte ao 30 grava sem nada a confirmar.
const NG_EM_25 = { serie: '1', proximoNumero: 25 }

test('N02: em produção, o número seguinte ao maior usado pelo MOVA grava e vai ao log com de e para', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'GravaSeguinte', 'Producao')
    await notaDeSaida(tx, { grupoId: c.grupoId, cnpjId: c.cnpjId }, { numero: '30' })
    const pedidos = ngQueGrava(c, { Producao: NG_EM_25 }, { Producao: { serie: '1', proximoNumero: 31 } })
    const r = await emProducao(() => gravar(tx, pedidoDe(c, { esperado: NG_EM_25 })))
    assert.deepEqual(r, { ok: true, numeracao: { serie: '1', proximoNumero: 31 } })
    assert.deepEqual(metodosDe(pedidos), ['GET', 'POST', 'GET'])
    assert.equal(pedidos[1].url, 'https://api.notagateway.com.br/v2/empresas')
    const linhas = await logDaNumeracao(tx, c.grupoId)
    assert.equal(linhas.length, 1)
    assert.equal(linhas[0].usuario_id, admin.id)
    assert.deepEqual(linhas[0].detalhe, {
      opcao: 'numeracao_nfe', cnpjGrupoId: c.cnpjId, cnpj: c.cnpj, ambiente: 'Producao',
      de: NG_EM_25, para: { serie: '1', proximoNumero: 31 }, resultado: 'gravada',
    })
  })
})

test('N01: em produção, número menor ou igual ao maior usado pelo MOVA é recusado, sem POST e sem log, qualquer que seja a nota que o ocupa', async () => {
  const ocupantes: [string, (tx: Tx, e: Escopo) => Promise<unknown>][] = [
    ['venda autorizada', (tx, e) => notaDeSaida(tx, e, { numero: '40' })],
    ['venda cancelada', (tx, e) => notaDeSaida(tx, e, { numero: '40', status: 'Cancelada' })],
    ['venda recusada', (tx, e) => notaDeSaida(tx, e, { numero: '40', status: 'Negada' })],
    ['venda em envio', (tx, e) => notaDeSaida(tx, e, { numero: '40', status: 'Enviando', minutosAtras: 60 })],
    ['devolução', (tx, e) => devolucao(tx, e, { numero: '40' })],
    ['faixa inutilizada pendente', (tx, e) => faixa(tx, e, { inicial: 35, final: 40, situacao: 'pendente' })],
    ['faixa inutilizada autorizada', (tx, e) => faixa(tx, e, { inicial: 35, final: 40, situacao: 'autorizada' })],
    ['venda de 9 dígitos', (tx, e) => notaDeSaida(tx, e, { numero: '000000040' })],
  ]
  await emTransacaoDesfeita(async tx => {
    for (const [nome, ocupar] of ocupantes) {
      const c = await contaComEmpresa(tx, `Ocupa${contador}`, 'Producao')
      await ocupar(tx, { grupoId: c.grupoId, cnpjId: c.cnpjId })
      for (const numero of [40, 39, 1]) {
        const pedidos = ngSoLida(c, { Producao: { serie: '1', proximoNumero: 45 } })
        const r = await emProducao(() => gravar(tx, pedidoDe(c, { proximoNumero: numero, esperado: { serie: '1', proximoNumero: 45 } })))
        assert.deepEqual(r, { ok: false, erro: fraseMaiorQue(40) }, `${nome}, número ${numero}`)
        assert.deepEqual(metodosDe(pedidos), ['GET'], nome)
      }
      assert.deepEqual(await logDaNumeracao(tx, c.grupoId), [], nome)
    }
  })
})

test('N01b: faixa inutilizada negada acima do maior não conta, e o número seguinte ao último da nota grava', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'FaixaNegada', 'Producao')
    const e = { grupoId: c.grupoId, cnpjId: c.cnpjId }
    await notaDeSaida(tx, e, { numero: '30' })
    await faixa(tx, e, { inicial: 31, final: 40, situacao: 'negada' })
    ngQueGrava(c, { Producao: NG_EM_25 }, { Producao: { serie: '1', proximoNumero: 31 } })
    assert.deepEqual(await emProducao(() => gravar(tx, pedidoDe(c, { esperado: NG_EM_25 }))), { ok: true, numeracao: { serie: '1', proximoNumero: 31 } })
  })
})

test('N03: pulo em produção pede a confirmação com a faixa pulada e não grava; confirmado grava e o log leva o pulo; frase de outra faixa pede de novo', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'Pulo', 'Producao')
    await notaDeSaida(tx, { grupoId: c.grupoId, cnpjId: c.cnpjId }, { numero: '30' })
    const pedir = (o: Partial<Parameters<typeof gravacao.gravarNumeracao>[1]>) => emProducao(() => gravar(tx, pedidoDe(c, { esperado: NG_EM_25, proximoNumero: 35, ...o })))

    let pedidos = ngSoLida(c, { Producao: NG_EM_25 })
    assert.deepEqual(await pedir({}), { ok: false, confirmar: [frasePulo(31, 34)] })
    assert.deepEqual(metodosDe(pedidos), ['GET'])
    assert.deepEqual(await logDaNumeracao(tx, c.grupoId), [])

    // A frase de uma faixa que já mudou (31 a 39) não vale para o pedido de agora (31 a 34): pede de novo, sem POST.
    pedidos = ngSoLida(c, { Producao: NG_EM_25 })
    assert.deepEqual(await pedir({ confirmado: [frasePulo(31, 39)] }), { ok: false, confirmar: [frasePulo(31, 34)] })
    pedidos = ngSoLida(c, { Producao: NG_EM_25 })
    assert.deepEqual(await pedir({ confirmado: [] }), { ok: false, confirmar: [frasePulo(31, 34)] })
    assert.deepEqual(metodosDe(pedidos), ['GET'])

    pedidos = ngQueGrava(c, { Producao: NG_EM_25 }, { Producao: { serie: '1', proximoNumero: 35 } })
    assert.deepEqual(await pedir({ confirmado: [frasePulo(31, 34)] }), { ok: true, numeracao: { serie: '1', proximoNumero: 35 } })
    assert.deepEqual(metodosDe(pedidos), ['GET', 'POST', 'GET'])
    const linhas = await logDaNumeracao(tx, c.grupoId)
    assert.deepEqual(linhas.map(l => [l.detalhe.resultado, l.detalhe.pulo]), [['gravada', { de: 31, ate: 34 }]])
  })
})

test('N03b: pulo em estado sem inutilização (UF da NG) confirma com a frase própria; o pedido de 1 número usa o singular', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'PuloSp', 'Producao')
    await notaDeSaida(tx, { grupoId: c.grupoId, cnpjId: c.cnpjId }, { numero: '30' })
    ngSoLida(c, { Producao: NG_EM_25 }, 'SP')
    assert.deepEqual(await emProducao(() => gravar(tx, pedidoDe(c, { esperado: NG_EM_25, proximoNumero: 35 }))),
      { ok: false, confirmar: ['Os números 31 a 34 não têm nota do MOVA. Neste estado não é preciso inutilizar.'] })
    ngSoLida(c, { Producao: NG_EM_25 })
    assert.deepEqual(await emProducao(() => gravar(tx, pedidoDe(c, { esperado: NG_EM_25, proximoNumero: 32 }))),
      { ok: false, confirmar: ['O número 31 não tem nota do MOVA. Se não foi usado por outro sistema, precisa ser inutilizado até o dia 10 do mês seguinte.'] })
  })
})

test('N2: voltar para antes do próximo número da NG, mas acima do último do MOVA, pede confirmação com o número da NG', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'Voltar', 'Producao')
    await notaDeSaida(tx, { grupoId: c.grupoId, cnpjId: c.cnpjId }, { numero: '30' })
    const naNg = { serie: '1', proximoNumero: 50 }
    const frase = 'A Nota Gateway está no número 50. Voltar para 31 pode repetir um número já usado por outro sistema. Confira antes de gravar.'
    ngSoLida(c, { Producao: naNg })
    assert.deepEqual(await emProducao(() => gravar(tx, pedidoDe(c, { esperado: naNg }))), { ok: false, confirmar: [frase] })
    ngQueGrava(c, { Producao: naNg }, { Producao: { serie: '1', proximoNumero: 31 } })
    assert.equal((await emProducao(() => gravar(tx, pedidoDe(c, { esperado: naNg, confirmado: [frase] })))).ok, true)
  })
})

test('N05: a 1ª vez em produção, sem nota do MOVA na série, pede a confirmação da N2 (sem número do Bling na frase) e então grava', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'PrimeiraGrava', 'Producao')
    await noAcervo(tx, c.grupoId, { chave: chaveDe(c.cnpj, '1', 412), data: '2026-03-04' })
    const naNg = { serie: '1', proximoNumero: 1 }
    ngSoLida(c, { Producao: naNg })
    const r = await emProducao(() => gravar(tx, pedidoDe(c, { esperado: naNg, proximoNumero: 413 })))
    assert.deepEqual(r, { ok: false, confirmar: [FRASE_PRIMEIRA_VEZ] })
    assert.ok(!JSON.stringify(r).includes('412'))
    ngQueGrava(c, { Producao: naNg }, { Producao: { serie: '1', proximoNumero: 413 } })
    assert.equal((await emProducao(() => gravar(tx, pedidoDe(c, { esperado: naNg, proximoNumero: 413, confirmado: [FRASE_PRIMEIRA_VEZ] })))).ok, true)
  })
})

test('N04: na homologação o número pode voltar, sem trava e sem confirmação, e o maior usado em produção não conta', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'Homolog', 'Homologacao')
    const e = { grupoId: c.grupoId, cnpjId: c.cnpjId }
    await notaDeSaida(tx, e, { numero: '700', ambiente: 'Homologacao', serie: '2' })
    await notaDeSaida(tx, e, { numero: '9000', ambiente: 'Producao', serie: '2' })
    const antes = { serie: '2', proximoNumero: 701 }
    const pedidos = ngQueGrava(c, { Homologacao: antes }, { Homologacao: { serie: '2', proximoNumero: 5 } })
    const r = await gravar(tx, pedidoDe(c, { ambiente: 'Homologacao', serie: '2', proximoNumero: 5, esperado: antes }))
    assert.deepEqual(r, { ok: true, numeracao: { serie: '2', proximoNumero: 5 } })
    assert.deepEqual(metodosDe(pedidos), ['GET', 'POST', 'GET'])
    assert.equal((await logDaNumeracao(tx, c.grupoId))[0].detalhe.ambiente, 'Homologacao')
  })
})

test('numeração igual à da NG: ok sem POST e sem log', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'Igual', 'Homologacao')
    const pedidos = ngSoLida(c, { Homologacao: { serie: '2', proximoNumero: 5 } })
    assert.deepEqual(await gravar(tx, pedidoDe(c, { ambiente: 'Homologacao', serie: '2', proximoNumero: 5, esperado: { serie: '2', proximoNumero: 5 } })), { ok: true, numeracao: { serie: '2', proximoNumero: 5 } })
    assert.deepEqual(metodosDe(pedidos), ['GET'])
    assert.deepEqual(await logDaNumeracao(tx, c.grupoId), [])
  })
})

test('N07: só o admin_geral grava; sócio, admin_rede, aux_adm e vendedor são recusados sem chamar a NG nem ir ao log', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'PapeisGrava', 'Homologacao')
    const contaDaRede = await idDoInsert(tx, sql`insert into contas (nome) values (${`Rede ${PREFIXO}G`}) returning id`)
    const rede = { id: randomUUID(), papel: 'admin_rede', lojaId: null, contaId: contaDaRede, gruposAcesso: [] as string[], gruposAprovacao: [] as string[] }
    const personaDaRede = usuarioDaRede(rede, [{ grupoId: c.grupoId, contaId: c.contaId }], c.grupoId)
    const pedidos = ngSoLida(c, { Homologacao: { serie: '2', proximoNumero: 5 } })
    const quem: [string, Parameters<typeof gravacao.gravarNumeracao>[0]][] = [
      ['admin_socio', { ...c.socio, id: randomUUID() }], ['admin_rede', personaDaRede],
      ['aux_adm', { ...c.socio, id: randomUUID(), papel: 'aux_adm' }], ['vendedor', { ...c.socio, id: randomUUID(), papel: 'vendedor' }],
    ]
    for (const [nome, usuario] of quem) {
      assert.deepEqual(await gravar(tx, pedidoDe(c, { ambiente: 'Homologacao', serie: '2', proximoNumero: 9, esperado: { serie: '2', proximoNumero: 5 } }), usuario), { ok: false, erro: FRASE_ADMIN }, nome)
    }
    assert.deepEqual(pedidos, [])
    assert.deepEqual(await logDaNumeracao(tx, c.grupoId), [])
  })
})

test('N09: CNPJ de outro grupo, de outra Conta, inexistente ou ausente recebe a mesma frase, sem chamar a NG; grupo que não existe também', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await contaComEmpresa(tx, 'IsoGravaA', 'Homologacao')
    const b = await contaComEmpresa(tx, 'IsoGravaB', 'Homologacao')
    const doutroGrupoDaConta = await semearGrupo(tx, a.contaId, { prefixo: PREFIXO, nome: 'OutroGrupoA', cnpj: cnpjDeTeste() })
    const outroCnpj = await cnpjIdDoGrupo(tx, doutroGrupoDaConta.grupoId)
    const pedidos = ngSoLida(a, { Homologacao: { serie: '2', proximoNumero: 5 } })
    const doPedido = { ambiente: 'Homologacao' as const, serie: '2', proximoNumero: 9, esperado: { serie: '2', proximoNumero: 5 } }
    for (const [nome, cnpjGrupoId] of [['de outro grupo da Conta', outroCnpj], ['de outra Conta', b.cnpjId], ['inexistente', randomUUID()], ['que não é id', 'abc'], ['vazio', ''], ['ausente', undefined]] as const) {
      assert.deepEqual(await gravar(tx, { ...pedidoDe(a, doPedido), cnpjGrupoId: cnpjGrupoId as string }), { ok: false, erro: FRASE_CNPJ }, nome)
    }
    // Com a escolha explícita do CNPJ da outra Conta e o grupo certo ou o errado, nunca grava na empresa dela.
    assert.deepEqual(await gravar(tx, { ...pedidoDe(b, doPedido), cnpjGrupoId: a.cnpjId }), { ok: false, erro: FRASE_CNPJ })
    assert.deepEqual(await gravar(tx, { ...pedidoDe(a, doPedido), grupoId: randomUUID() }), { ok: false, erro: 'Grupo não encontrado' })
    assert.deepEqual(pedidos, [])
    assert.deepEqual(await logDaNumeracao(tx, a.grupoId), [])
    assert.deepEqual(await logDaNumeracao(tx, b.grupoId), [])
  })
})

test('CNPJ sem credencial da NG recusa sem chamar a NG; sem a variável do token, a frase do servidor', async () => {
  capturarErros()
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'SemCredGrava', 'Homologacao')
    const semCredencial = await semearSegundoCnpj(tx, c.grupoId)
    const pedidos = ngSoLida(c, { Homologacao: { serie: '2', proximoNumero: 5 } })
    const doPedido = { ambiente: 'Homologacao' as const, serie: '2', proximoNumero: 9, esperado: { serie: '2', proximoNumero: 5 } }
    assert.deepEqual(await gravar(tx, { ...pedidoDe(c, doPedido), cnpjGrupoId: semCredencial }), { ok: false, erro: 'Nota Gateway não configurada para esta empresa.' })
    assert.deepEqual(pedidos, [])
    const token = process.env.NOTAGATEWAY_TOKEN
    delete process.env.NOTAGATEWAY_TOKEN
    try {
      const r = await gravar(tx, pedidoDe(c, doPedido))
      assert.ok(!r.ok && 'erro' in r && !r.erro.includes('token-de-teste'), JSON.stringify(r))
      assert.deepEqual(pedidos, [])
    } finally {
      process.env.NOTAGATEWAY_TOKEN = token
    }
  })
})

test('credencial em produção fora do deploy de produção: o pedido de homologação recebe a frase do ambiente, sem nenhum fetch nem log', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'ForaDaProducao', 'Producao')
    const pedidos = responderEmSequencia([])
    const antes = process.env.VERCEL_ENV
    process.env.VERCEL_ENV = 'preview'
    try {
      const r = await gravar(tx, pedidoDe(c, { ambiente: 'Homologacao', serie: '2', proximoNumero: 9, esperado: { serie: '2', proximoNumero: 5 } }))
      assert.deepEqual(r, { ok: false, erro: 'Fora da produção, a Nota Gateway só roda em homologação: troque o ambiente do grupo em Admin → Notas fiscais' })
    } finally {
      if (antes === undefined) delete process.env.VERCEL_ENV
      else process.env.VERCEL_ENV = antes
    }
    assert.deepEqual(pedidos, [])
    assert.deepEqual(await logDaNumeracao(tx, c.grupoId), [])
  })
})

test('pedido forjado: série e número fora do limite, ambiente fora da lista e campos a mais não chegam à NG nem mudam a empresa que ela recebe', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'Forjado', 'Homologacao')
    const antes = { serie: '2', proximoNumero: 5 }
    const pedidos = responderEmSequencia([])
    // Chave a mais no `esperado`: a conferência só compara série e número, e o log não pode levar o que veio do navegador.
    const valido = pedidoDe(c, { ambiente: 'Homologacao', serie: '2', proximoNumero: 9, esperado: { ...antes, extra: 'DO-NAVEGADOR' } as typeof antes })
    const FRASE_SERIE = 'A série vai de 1 a 889.'
    const FRASE_NUMERO = 'O número vai de 1 a 999.999.999.'
    const FRASE_MUDOU = 'A numeração mudou na Nota Gateway desde que você abriu o painel. Confira os números e grave de novo.'
    for (const [forjado, frase] of [
      [{ serie: '0' }, FRASE_SERIE], [{ serie: '890' }, FRASE_SERIE], [{ serie: '1a' }, FRASE_SERIE],
      [{ proximoNumero: 0 }, FRASE_NUMERO], [{ proximoNumero: 1_000_000_000 }, FRASE_NUMERO], [{ proximoNumero: 1.5 }, FRASE_NUMERO],
      [{ ambiente: 'Outro' as 'Producao' }, FRASE_MUDOU],
    ] as const) {
      assert.deepEqual(await gravar(tx, { ...valido, ...forjado }), { ok: false, erro: frase }, JSON.stringify(forjado))
    }
    assert.deepEqual(pedidos, [])
    const lidos = ngQueGrava(c, { Homologacao: antes }, { Homologacao: { serie: '2', proximoNumero: 9 } })
    const comExtras = { ...valido, empresaId: 'OUTRA-EMPRESA', token: 'outro', cnpj: '99999999000199', usuarioId: randomUUID() } as typeof valido
    assert.equal((await gravar(tx, comExtras)).ok, true)
    assert.ok(lidos[0].url.endsWith(`/v2/empresas/${EMPRESA}`), 'a empresa lida é a da credencial do CNPJ')
    assert.ok(!String(lidos[1].init.body).includes('OUTRA-EMPRESA') && !String(lidos[1].init.body).includes('99999999000199'))
    const [linha] = await logDaNumeracao(tx, c.grupoId)
    assert.equal(linha.usuario_id, admin.id)
    assert.deepEqual(linha.detalhe.de, antes)
  })
})

test('C1: venda ou devolução em envio recente, em qualquer ambiente, segura a gravação antes de a NG ser lida; a de 16 minutos, a autorizada e a em cancelamento não', async () => {
  const segura: [string, (tx: Tx, e: Escopo) => Promise<unknown>][] = [
    ['venda Enviando de produção', (tx, e) => notaDeSaida(tx, e, { numero: null, status: 'Enviando', ambiente: 'Producao', minutosAtras: 1 })],
    ['venda Enviando de homologação', (tx, e) => notaDeSaida(tx, e, { numero: null, status: 'Enviando', ambiente: 'Homologacao', minutosAtras: 14 })],
    ['venda Processando', (tx, e) => notaDeSaida(tx, e, { numero: '30', status: 'Processando', ambiente: 'Producao', minutosAtras: 5 })],
    ['devolução Enviando de produção', (tx, e) => devolucao(tx, e, { numero: null, status: 'Enviando', ambiente: 'Producao', minutosAtras: 1 })],
    ['devolução Enviando de homologação', (tx, e) => devolucao(tx, e, { numero: null, status: 'Enviando', ambiente: 'Homologacao', minutosAtras: 1 })],
  ]
  const nao: [string, (tx: Tx, e: Escopo) => Promise<unknown>][] = [
    ['venda Enviando há 16 minutos', (tx, e) => notaDeSaida(tx, e, { numero: null, status: 'Enviando', minutosAtras: 16 })],
    ['devolução Enviando há 16 minutos', (tx, e) => devolucao(tx, e, { numero: null, status: 'Enviando', minutosAtras: 16 })],
    ['venda em cancelamento', (tx, e) => notaDeSaida(tx, e, { numero: '30', status: 'SolicitandoCancelamento', minutosAtras: 1 })],
    ['venda Autorizada agora', (tx, e) => notaDeSaida(tx, e, { numero: '30', status: 'Autorizada', minutosAtras: 0 })],
    ['venda Negada agora', (tx, e) => notaDeSaida(tx, e, { numero: '30', status: 'Negada', minutosAtras: 0 })],
  ]
  await emTransacaoDesfeita(async tx => {
    for (const [seguraOuNao, casos] of [[true, segura], [false, nao]] as const) {
      for (const [nome, semear] of casos) {
        const c = await contaComEmpresa(tx, `Envio${contador}`, 'Producao')
        const e = { grupoId: c.grupoId, cnpjId: c.cnpjId }
        await notaDeSaida(tx, e, { numero: '30' })
        await semear(tx, e)
        if (seguraOuNao) {
          const pedidos = ngSoLida(c, { Producao: NG_EM_25 })
          assert.deepEqual(await emProducao(() => gravar(tx, pedidoDe(c, { esperado: NG_EM_25 }))), { ok: false, erro: FRASE_EM_ENVIO }, nome)
          assert.deepEqual(metodosDe(pedidos), [], nome)
          assert.deepEqual(await logDaNumeracao(tx, c.grupoId), [], nome)
        } else {
          ngQueGrava(c, { Producao: NG_EM_25 }, { Producao: { serie: '1', proximoNumero: 31 } })
          assert.equal((await emProducao(() => gravar(tx, pedidoDe(c, { esperado: NG_EM_25 })))).ok, true, nome)
        }
      }
    }
  })
})

test('C1: nota em envio de outro CNPJ ou de outra Conta não segura a gravação', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await contaComEmpresa(tx, 'EnvioOutroA', 'Producao')
    const b = await contaComEmpresa(tx, 'EnvioOutroB', 'Producao')
    const outroCnpj = await semearSegundoCnpj(tx, a.grupoId)
    await notaDeSaida(tx, { grupoId: a.grupoId, cnpjId: a.cnpjId }, { numero: '30' })
    await notaDeSaida(tx, { grupoId: a.grupoId, cnpjId: outroCnpj }, { numero: null, status: 'Enviando' })
    await notaDeSaida(tx, { grupoId: b.grupoId, cnpjId: b.cnpjId }, { numero: null, status: 'Enviando' })
    ngQueGrava(a, { Producao: NG_EM_25 }, { Producao: { serie: '1', proximoNumero: 31 } })
    assert.equal((await emProducao(() => gravar(tx, pedidoDe(a, { esperado: NG_EM_25 })))).ok, true)
  })
})

test('C1: nota de produção em envio que termina enquanto o GET responde segura o pedido de homologação: o contador de produção não volta ao valor lido', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'EnvioTerminaNoGet', 'Homologacao')
    const e = { grupoId: c.grupoId, cnpjId: c.cnpjId }
    const nota = await notaDeSaida(tx, e, { numero: null, status: 'Enviando', ambiente: 'Producao', minutosAtras: 1 })
    const antes = { serie: '2', proximoNumero: 5 }
    // A NG leu a produção em 31; a nota gasta o 31 e fica Autorizada antes de a leitura chegar ao MOVA.
    const pedidos = ngQueGrava(c, { Producao: NUMERACAO_1, Homologacao: antes }, { Producao: { serie: '1', proximoNumero: 32 }, Homologacao: { serie: '2', proximoNumero: 9 } })
    noPrimeiroPedido(() => tx.execute(sql`update notas_fiscais_saida set status = 'Autorizada', numero = '31', atualizado_em = now() where id = ${nota}`))
    const r = await emProducao(() => gravar(tx, pedidoDe(c, { ambiente: 'Homologacao', serie: '2', proximoNumero: 9, esperado: antes })))
    assert.deepEqual(r, { ok: false, erro: FRASE_EM_ENVIO })
    assert.deepEqual(metodosDe(pedidos), [])
    assert.deepEqual(await logDaNumeracao(tx, c.grupoId), [])
  })
})

test('C1: nota que entra em envio enquanto o GET responde segura a gravação antes do POST, sem log', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'EnvioEntraNoGet', 'Producao')
    const e = { grupoId: c.grupoId, cnpjId: c.cnpjId }
    await notaDeSaida(tx, e, { numero: '30' })
    const pedidos = ngSoLida(c, { Producao: NG_EM_25 })
    noPrimeiroPedido(() => notaDeSaida(tx, e, { numero: null, status: 'Enviando', minutosAtras: 0 }))
    assert.deepEqual(await emProducao(() => gravar(tx, pedidoDe(c, { esperado: NG_EM_25 }))), { ok: false, erro: FRASE_EM_ENVIO })
    assert.deepEqual(metodosDe(pedidos), ['GET'])
    assert.deepEqual(await logDaNumeracao(tx, c.grupoId), [])
  })
})

test('erro do banco ao conferir a trava (o maior usado ou a nota em envio): não grava e a NG não recebe POST, sem log', async () => {
  // A nota em envio é conferida também antes do GET: o erro nas tabelas de nota sai antes de a NG ser lida; o do maior usado, depois.
  for (const [tabela, esperado] of [['notas_fiscais_saida_inutilizacoes', ['GET']], ['notas_fiscais_saida', []], ['notas_fiscais_devolucao', []]] as const) {
    await emTransacaoDesfeita(async tx => {
      const c = await contaComEmpresa(tx, `BancoCai${contador++}`, 'Producao')
      await notaDeSaida(tx, { grupoId: c.grupoId, cnpjId: c.cnpjId }, { numero: '30' })
      const pedidos = ngSoLida(c, { Producao: NG_EM_25 })
      const { exec } = executorObservado(tx, [tabela])
      await assert.rejects(emProducao(() => gravar(exec, pedidoDe(c, { esperado: NG_EM_25 }))), /SEGREDO-DO-BANCO/, tabela)
      assert.deepEqual(metodosDe(pedidos), esperado, tabela)
      assert.deepEqual(await logDaNumeracao(tx, c.grupoId), [], tabela)
    })
  }
})

test('POST que a NG recusa (4xx) ou que não se sabe se chegou: a frase certa, o log com o resultado, e nada da NG no retorno, no log nem no console', async () => {
  const erros = capturarErros()
  const token = process.env.NOTAGATEWAY_TOKEN as string
  const corpoComSegredos = `empresa ${EMPRESA} negada para ${token} em /v2/empresas/${EMPRESA}`
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'PostFalha', 'Homologacao')
    const antes = { serie: '2', proximoNumero: 5 }
    const pedido = pedidoDe(c, { ambiente: 'Homologacao', serie: '2', proximoNumero: 9, esperado: antes })
    const retornos: unknown[] = []

    responderEmSequencia([respostaNg(c, { Homologacao: antes }), { status: 400, corpo: corpoComSegredos }])
    retornos.push(await gravar(tx, pedido))
    responderEmSequencia([respostaNg(c, { Homologacao: antes }), { status: 500, corpo: corpoComSegredos }, respostaNg(c, { Homologacao: antes })])
    retornos.push(await gravar(tx, pedido))
    responderEmSequencia([respostaNg(c, { Homologacao: antes }), { falha: new Error(corpoComSegredos) }, { status: 500, corpo: corpoComSegredos }])
    retornos.push(await gravar(tx, pedido))
    assert.deepEqual(retornos, [{ ok: false, erro: FRASE_NG_RECUSOU }, { ok: false, erro: FRASE_SEM_CONFIRMAR }, { ok: false, erro: FRASE_SEM_CONFIRMAR }])

    const log = await logDaNumeracao(tx, c.grupoId)
    assert.deepEqual(log.map(l => l.detalhe.resultado).sort(), ['recusada', 'sem_resposta', 'sem_resposta'])
    assert.deepEqual(log.map(l => l.detalhe.para), [{ serie: '2', proximoNumero: 9 }, { serie: '2', proximoNumero: 9 }, { serie: '2', proximoNumero: 9 }])
    const tudo = JSON.stringify(retornos) + JSON.stringify(log) + erros.map(l => l.map(String).join(' ')).join('\n')
    assert.ok(!tudo.includes(token) && !tudo.includes(EMPRESA), tudo)
  })
})

test('a NG que não responde ao GET: a frase fixa de cadastro não lido, sem POST e sem log', async () => {
  capturarErros()
  await emTransacaoDesfeita(async tx => {
    const c = await contaComEmpresa(tx, 'GetCai', 'Homologacao')
    const pedidos = responderEmSequencia([{ status: 500, corpo: `erro em ${EMPRESA}` }])
    const r = await gravar(tx, pedidoDe(c, { ambiente: 'Homologacao', serie: '2', proximoNumero: 9, esperado: { serie: '2', proximoNumero: 5 } }))
    assert.deepEqual(r, { ok: false, erro: 'Não deu para ler o cadastro da empresa na Nota Gateway agora. Tente de novo em alguns minutos.' })
    assert.deepEqual(metodosDe(pedidos), ['GET'])
    assert.deepEqual(await logDaNumeracao(tx, c.grupoId), [])
  })
})
