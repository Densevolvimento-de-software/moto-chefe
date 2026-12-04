// Grupos visíveis com a Conta dentro da consulta (AGENTS, Multi-grupo; #473). Quem não é admin_geral lê no banco só
// a própria Conta e os grupos liberados de outra (ADR-0019). Na persona do admin_rede (#517), só o grupo liberado.
// O admin_geral lê e recebe os grupos das duas Contas do teste. Cada caso confere o que a consulta leu no banco, não só o que a função devolveu.
// Dados gravados de verdade e apagados no after. Prefixo e CNPJs são deste teste (o test:db roda em paralelo).
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas } from '@/test/semear-conta'
import { semearContaComMotos } from '@/test/semear-motos'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

// O grupo ativo lê o cookie; fora de uma requisição, cookies() não existe.
const mocks = [mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => undefined }) } })]

const P = 'GV474'
const ordenado = (ids: string[]) => [...ids].sort()

let db: typeof import('@/lib/db')['db']
let listarGruposVisiveis: typeof import('@/lib/grupo')['listarGruposVisiveis']
let usuarioDaRede: typeof import('@/lib/grupos-liberados')['usuarioDaRede']
let a: Awaited<ReturnType<typeof semearContaComMotos>>
let b: Awaited<ReturnType<typeof semearContaComMotos>>

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ listarGruposVisiveis } = await import('@/lib/grupo'))
  ;({ usuarioDaRede } = await import('@/lib/grupos-liberados'))
  a = await semearContaComMotos(db, P, 'SA', '48200000000101', '48200000000202')
  b = await semearContaComMotos(db, P, 'SB', '48200000000303', '48200000000404')
})

after(async () => {
  await db.execute(sql`delete from motos where chassi like ${P + '%'}`)
  await apagarContasSemeadas(db, { contaIds: [a.base.contaId, b.base.contaId], prefixo: P })
  mocks.forEach(m => m.restore())
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

// Leitor que faz cada consulta no banco de verdade e guarda as linhas que o banco devolveu.
type Linha = Record<string, unknown>
function leitorQueGuarda(lidos: Linha[][]) {
  const guarda = (consulta: object): object => new Proxy(consulta, {
    get(alvo, propriedade) {
      const valor = Reflect.get(alvo, propriedade)
      if (propriedade === 'then') {
        return (ok: (linhas: unknown) => unknown, falha?: (erro: unknown) => unknown) =>
          (valor as (...args: unknown[]) => Promise<unknown>).call(alvo, (linhas: Linha[]) => {
            lidos.push(linhas)
            return ok(linhas)
          }, falha)
      }
      return typeof valor === 'function' ? (...args: unknown[]) => guarda(valor.apply(alvo, args)) : valor
    },
  })
  return { select: (...args: unknown[]) => guarda((db.select as (...a: unknown[]) => object)(...args)) }
}

// Só as linhas de grupo (têm cnpj); as de loja, que a mesma função lê para a própria loja, não entram.
const gruposLidos = (lidos: Linha[][]) => lidos.flat().filter(l => 'cnpj' in l) as { id: string; contaId: string }[]
const idsLidos = (lidos: Linha[][]) => gruposLidos(lidos).map(g => g.id)

// Persona do admin_rede da Conta A com o grupo da Conta B liberado (usuarioDaRede, como na sessão real).
const personaDaRede = () => usuarioDaRede(
  { id: a.socioId, papel: 'admin_rede', lojaId: a.base.lojaId, gruposAcesso: [], gruposAprovacao: [], categorizaDespesaBanco: false, contaId: a.base.contaId },
  [{ grupoId: b.base.grupoId, contaId: b.base.contaId }],
  b.base.grupoId,
)

test('sócio de A: o banco devolve só grupos da Conta A na consulta de grupos visíveis', async () => {
  const lidos: Linha[][] = []
  const visiveis = await listarGruposVisiveis(a.socio, undefined, leitorQueGuarda(lidos) as never)
  assert.deepEqual(ordenado(visiveis.map(g => g.id)), ordenado([a.base.grupoId, a.outro.grupoId]))
  assert.ok(gruposLidos(lidos).length > 0, 'a consulta leu grupos')
  assert.ok(gruposLidos(lidos).every(g => g.contaId === a.base.contaId), 'o banco devolveu grupo de outra Conta')
})

test('admin_geral: a consulta lê e a função devolve os grupos das duas Contas, base e outro de cada', async () => {
  const dasDuasContas = [a.base.grupoId, a.outro.grupoId, b.base.grupoId, b.outro.grupoId]
  const lidos: Linha[][] = []
  const visiveis = await listarGruposVisiveis({ ...a.socio, papel: 'admin_geral' }, undefined, leitorQueGuarda(lidos) as never)
  assert.ok(dasDuasContas.every(id => idsLidos(lidos).includes(id)), 'a consulta leu os quatro grupos')
  assert.ok(dasDuasContas.every(id => visiveis.some(g => g.id === id)), 'a função devolveu os quatro grupos')
})

test('grupo liberado de outra Conta (ADR-0019) no seletor: a consulta lê só com comLiberados, na persona da Conta dona', async () => {
  const persona = {
    ...a.socio,
    origem: { lojaId: null, contaId: a.base.contaId, gruposAcesso: [], gruposLiberados: [{ grupoId: b.base.grupoId }] },
  }
  const semLidos: Linha[][] = []
  const sem = await listarGruposVisiveis(persona, undefined, leitorQueGuarda(semLidos) as never)
  assert.ok(!sem.some(g => g.id === b.base.grupoId))
  assert.ok(!idsLidos(semLidos).includes(b.base.grupoId), 'sem comLiberados a consulta não lê o grupo liberado')
  const comLidos: Linha[][] = []
  const com = await listarGruposVisiveis(persona, { comLiberados: true }, leitorQueGuarda(comLidos) as never)
  assert.ok(com.some(g => g.id === b.base.grupoId))
  assert.deepEqual(ordenado(idsLidos(comLidos)), ordenado([a.base.grupoId, a.outro.grupoId, b.base.grupoId]))
})

test('persona do admin_rede com o grupo da Conta B liberado: a consulta lê só esse grupo, sem comLiberados', async () => {
  const persona = personaDaRede()
  const lidos: Linha[][] = []
  const visiveis = await listarGruposVisiveis(persona, undefined, leitorQueGuarda(lidos) as never)
  assert.deepEqual(visiveis.map(g => g.id), [b.base.grupoId])
  assert.ok(!idsLidos(lidos).includes(b.outro.grupoId), 'a consulta leu B.outro, que não é o grupo liberado')
  assert.deepEqual(ordenado(idsLidos(lidos)), [b.base.grupoId])
})

test('persona do admin_rede com comLiberados (seletor): lê a Conta A e o grupo liberado de B, e nada além', async () => {
  const lidos: Linha[][] = []
  await listarGruposVisiveis(personaDaRede(), { comLiberados: true }, leitorQueGuarda(lidos) as never)
  assert.deepEqual(ordenado(idsLidos(lidos)), ordenado([a.base.grupoId, a.outro.grupoId, b.base.grupoId]))
})
