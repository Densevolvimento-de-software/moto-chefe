// Teste de banco: Postgres descartável. O CD só recebe, monta e transfere motos (ADR-0030, #631): nenhum lançamento grava nele,
// nem o de quem tem o CD como loja no cadastro nem o do sócio que o escolhe. As Server Actions rodam de verdade; só a fronteira
// de fora é simulada: sessão, cookie do grupo ativo, revalidatePath e o Storage. O CD é semeado direto (tipo 'cd', sem CNPJ):
// criar o CD é do #632. O que cada teste grava leva uma marca própria, e a conferência é por ela, nunca pela tabela inteira.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { idDoInsert } from '@/test/semear-conta'
import { PERSONAS, semearContaComCd, sessaoDaPersona, type ContaComCd, type Persona } from '@/test/semear-loja-cd'
import { FRASE_CD_SO_MOTO } from '@/lib/loja-cd'
import type { ResultadoAction } from '@/lib/resultado-action'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
let db: Db['db']
let execRows: Db['execRows']
let admin: typeof import('@/lib/categorias-admin')
let caixa: typeof import('@/app/(dashboard)/caixa/actions')
let ordens: typeof import('@/app/(dashboard)/ordens-servico/actions')
let agenda: typeof import('@/app/(dashboard)/agenda/actions')
let cupons: typeof import('@/app/(dashboard)/cupons/actions')
let usuario: Record<string, unknown> = {}
let grupoAtivoNoCookie: string | null = null
const subidosAoStorage: string[] = []

const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => usuario, podeCategorizarDespesaBanco: () => true } }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => {} } }),
  mock.module('next/headers', {
    namedExports: { cookies: async () => ({ get: (n: string) => (n === 'grupoAtivo' && grupoAtivoNoCookie ? { value: grupoAtivoNoCookie } : undefined) }) },
  }),
  mock.module('@/lib/supabase/admin', { namedExports: { clienteSupabaseAdmin: () => ({ storage: { from: () => ({
    upload: async (caminho: string) => { subidosAoStorage.push(caminho); return { error: null } },
    remove: async () => ({ error: null }),
  }) } }) } }),
]

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  admin = await import('@/lib/categorias-admin')
  caixa = await import('@/app/(dashboard)/caixa/actions')
  ordens = await import('@/app/(dashboard)/ordens-servico/actions')
  agenda = await import('@/app/(dashboard)/agenda/actions')
  cupons = await import('@/app/(dashboard)/cupons/actions')
})
after(async () => {
  for (const m of mocks) m.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const CATEGORIA = 'CD631L Categoria'

// Conta nova por teste, com a categoria de caixa que o lançamento precisa.
async function novaConta(opcoes: { comCd?: boolean } = {}) {
  const c = await semearContaComCd(db, { prefixo: 'CD631L', ...opcoes })
  await admin.criarCategoriaCaixa(db, c.grupoId, { nome: CATEGORIA, tipo: 'ambos' })
  return c
}

function entrarComo(c: ContaComCd, p: Persona) {
  usuario = sessaoDaPersona(c, p)
  grupoAtivoNoCookie = c.grupoId
}

// Maiúscula e sem hífen: serve de texto livre e de chassi.
const novaMarca = () => `CD631L${randomUUID().replaceAll('-', '').toUpperCase()}`

// Lojas das linhas gravadas com a marca, uma entrada por linha (`null`: linha sem loja, como a despesa "Geral").
const lojasGravadas = async (tabela: string, coluna: string, marca: string): Promise<(string | null)[]> =>
  (await execRows(sql`select loja_id from ${sql.raw(tabela)} where ${sql.raw(coluna)} = ${marca}`)).map(r => r.loja_id)

// A resposta como a tela a recebe: a recusa devolvida, a mensagem do erro lançado ou, se gravou, só `ok` (o id gerado muda a cada chamada).
const resposta = (p: Promise<ResultadoAction<unknown>>) =>
  p.then(r => (r.ok ? { ok: true } : r), (e: unknown) => ({ lancou: (e as Error).message }))

type Lancamento = {
  rotulo: string
  /** Chave de `PERSONAS` de quem tem o CD como loja no cadastro e faz este lançamento; ausente quando só a administração o faz. */
  comOCd?: string
  /** O que a chamada recebe no lugar da loja: a própria loja (padrão) ou um registro dela (moto, agendamento) semeado para a chamada. */
  alvo?: (c: ContaComCd, lojaId: string, marca: string) => Promise<string>
  chamar: (alvo: string, marca: string, c: ContaComCd) => Promise<ResultadoAction<unknown>>
  /** As lojas das linhas deste lançamento gravadas com a marca. */
  gravados: (marca: string) => Promise<(string | null)[]>
}

const LANCAMENTOS: Lancamento[] = [
  {
    rotulo: 'caixa',
    comOCd: 'aux_adm com o CD como loja',
    chamar: (lojaId, marca) => caixa.criarLancamentoAction({ lojaId, tipo: 'entrada', categoria: CATEGORIA, descricao: marca, valor: '10.00', data: '2026-12-01' }),
    gravados: marca => lojasGravadas('lancamentos_caixa', 'descricao', marca),
  },
  {
    rotulo: 'OS',
    comOCd: 'aux_adm com o CD como loja',
    chamar: (lojaId, marca) => ordens.abrirOSAction({ lojaId, descricao: marca }),
    gravados: marca => lojasGravadas('ordens_servico', 'descricao', marca),
  },
  {
    rotulo: 'agendamento',
    comOCd: 'aux_adm com o CD como loja',
    chamar: (lojaId, marca) => agenda.criarAgendamentoAction({
      lojaId, clienteNome: marca, clienteFone: '35999990631', tipoServico: 'Revisão geral', dataHoraInicio: '2026-12-20T13:00:00Z',
    }),
    gravados: marca => lojasGravadas('agendamentos', 'cliente_nome', marca),
  },
  {
    rotulo: 'agendamento virando OS',
    comOCd: 'aux_adm com o CD como loja',
    // Nenhuma tela cria agendamento no CD, mas um antigo (ou gravado por script) pode estar nele.
    alvo: (_c, lojaId) => idDoInsert(db, sql`insert into agendamentos (loja_id, cliente_nome, cliente_fone, tipo_servico, data_hora_inicio)
      values (${lojaId}, 'Cliente CD631L', '35999990631', 'Revisão geral', '2026-12-20T13:00:00Z') returning id`),
    chamar: (agendamentoId, marca) => agenda.agendamentoVirarOSAction(agendamentoId, { descricao: marca }),
    gravados: marca => lojasGravadas('ordens_servico', 'descricao', marca),
  },
  {
    rotulo: 'cupom',
    comOCd: 'aux_adm com o CD como loja',
    chamar: (lojaId, marca) => cupons.emitirCupomAction({ lojaId, clienteNome: marca, validoAte: '2099-12-31' }),
    gravados: marca => lojasGravadas('cupons_revisao', 'cliente_nome', marca),
  },
]

const alvoDe = (l: Lancamento, c: ContaComCd, lojaId: string, marca: string) => (l.alvo ? l.alvo(c, lojaId, marca) : Promise.resolve(lojaId))

for (const l of LANCAMENTOS) {
  // Guarda: a regra decide pelo tipo da loja, então sem CD no grupo nada muda.
  test(`${l.rotulo}: em grupo sem CD, a administração lança na loja como sempre`, async () => {
    const c = await novaConta({ comCd: false })
    entrarComo(c, PERSONAS['admin_socio'])
    const marca = novaMarca()
    const r = await l.chamar(await alvoDe(l, c, c.lojaId, marca), marca, c)
    assert.equal(r.ok, true, r.ok ? '' : r.erro)
    assert.deepEqual(await l.gravados(marca), [c.lojaId])
  })

  if (l.comOCd) {
    test(`${l.rotulo}: quem tem o CD como loja recebe a frase do CD e nada é gravado`, async () => {
      const c = await novaConta()
      entrarComo(c, PERSONAS[l.comOCd!])
      const marca = novaMarca()
      assert.deepEqual(await l.chamar(await alvoDe(l, c, c.cdId!, marca), marca, c), { ok: false, erro: FRASE_CD_SO_MOTO })
      assert.deepEqual(await l.gravados(marca), [])
    })
  }

  for (const quem of ['admin_socio', 'admin_geral']) {
    test(`${l.rotulo}: ${quem} que escolhe o CD recebe a frase do CD e nada é gravado`, async () => {
      const c = await novaConta()
      entrarComo(c, PERSONAS[quem])
      const marca = novaMarca()
      assert.deepEqual(await l.chamar(await alvoDe(l, c, c.cdId!, marca), marca, c), { ok: false, erro: FRASE_CD_SO_MOTO })
      assert.deepEqual(await l.gravados(marca), [])
    })
  }

  // Isolamento (CLAUDE.md): a frase do CD só chega a quem já provou que a loja é da sua Conta. Quem forja o CD (ou o registro dele) da
  // Conta A recebe a mesma resposta do id inexistente; a frase revelaria que o id existe. Quem só opera a própria loja (aux_adm) tem a
  // loja do pedido ignorada em algumas actions: o que grava, grava na loja dele, igual ao que grava com o id inexistente.
  for (const quem of ['admin_socio', ...(l.comOCd ? ['aux_adm'] : [])]) {
    test(`${l.rotulo}: ${quem} da Conta B com o CD da Conta A forjado recebe a resposta do id inexistente, nunca a frase do CD, e nada é gravado na Conta A`, async () => {
      const a = await novaConta()
      const b = await novaConta()
      entrarComo(b, PERSONAS[quem])
      const marcaDeA = novaMarca()
      const marcaInexistente = novaMarca()
      const doCdDeA = await resposta(l.chamar(await alvoDe(l, a, a.cdId!, marcaDeA), marcaDeA, b))
      const inexistente = await resposta(l.chamar(randomUUID(), marcaInexistente, b))
      assert.deepEqual(doCdDeA, inexistente)
      assert.ok(!JSON.stringify(doCdDeA).includes(FRASE_CD_SO_MOTO), 'a frase do CD não pode aparecer')
      const gravadosComOCdDeA = await l.gravados(marcaDeA)
      assert.deepEqual(gravadosComOCdDeA, await l.gravados(marcaInexistente))
      assert.deepEqual(gravadosComOCdDeA.filter(loja => loja === a.cdId || loja === a.lojaId), [])
    })
  }
}

// Comprovante: o arquivo sobe ao Storage antes da gravação; no CD a recusa vem antes dele (nada fica órfão no bucket).
const comprovante = () => {
  const form = new FormData()
  form.append('file', new File([new Uint8Array(32)], 'recibo.pdf', { type: 'application/pdf' }))
  return form
}
const saidaComArquivo = (lojaId: string, marca: string) =>
  caixa.criarLancamentoAction({ lojaId, tipo: 'saida', categoria: CATEGORIA, descricao: marca, valor: '10.00', data: '2026-12-01' }, comprovante())

test('caixa: saída com comprovante em grupo sem CD sobe o arquivo ao Storage e grava', async () => {
  const c = await novaConta({ comCd: false })
  entrarComo(c, PERSONAS['aux_adm'])
  subidosAoStorage.length = 0
  const marca = novaMarca()
  assert.equal((await saidaComArquivo(c.lojaId, marca)).ok, true)
  assert.equal(subidosAoStorage.length, 1)
  assert.deepEqual(await lojasGravadas('lancamentos_caixa', 'descricao', marca), [c.lojaId])
})

test('caixa: saída com comprovante no CD recusa com a frase do CD, nada sobe ao Storage e nada é gravado', async () => {
  const c = await novaConta()
  entrarComo(c, PERSONAS['aux_adm com o CD como loja'])
  subidosAoStorage.length = 0
  const marca = novaMarca()
  assert.deepEqual(await saidaComArquivo(c.cdId!, marca), { ok: false, erro: FRASE_CD_SO_MOTO })
  assert.equal(subidosAoStorage.length, 0)
  assert.deepEqual(await lojasGravadas('lancamentos_caixa', 'descricao', marca), [])
})
