// Teste de banco: Postgres descartável. Tela aberta antes de a loja da pessoa mudar (#1080): quem é preso à loja e manda outra é
// recusado, sem gravar, em OS, agendamento, demanda, veículo de garantia e caixa. As Server Actions rodam de verdade, chamadas
// direto; a fronteira de fora é simulada (sessão, cookie do grupo ativo, revalidatePath e Storage). Cada teste grava com uma marca
// própria e confere por ela. A1 é a loja da base; A2, outra loja comum do mesmo grupo.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { semearLoja, semearUsuario } from '@/test/semear-conta'
import { PERSONAS, semearContaComCd, sessaoDaPersona, type ContaComCd, type Persona } from '@/test/semear-loja-cd'
import { usuarioDaRede } from '@/lib/grupos-liberados'
import { FRASE_TELA_DE_OUTRA_LOJA } from '@/lib/loja-do-lancamento'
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
let demandas: typeof import('@/app/(dashboard)/demandas/actions')
let veiculoGarantia: typeof import('@/app/(dashboard)/garantias/buscar-veiculo-action')
let usuario: Record<string, unknown> = {}
let grupoAtivoNoCookie: string | null = null
const subidosAoStorage: string[] = []

const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => usuario } }),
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
  demandas = await import('@/app/(dashboard)/demandas/actions')
  veiculoGarantia = await import('@/app/(dashboard)/garantias/buscar-veiculo-action')
})
after(async () => {
  for (const m of mocks) m.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const CATEGORIA = 'ABA1080 Categoria'

type Conta = ContaComCd & { a2: string }
async function novaConta(): Promise<Conta> {
  const c = await semearContaComCd(db, { prefixo: 'ABA1080' })
  await admin.criarCategoriaCaixa(db, c.grupoId, { nome: CATEGORIA, tipo: 'ambos' })
  return { ...c, a2: await semearLoja(db, c.grupoId, `ABA1080 A2 ${randomUUID()}`) }
}

/** `lojaId` é a loja do cadastro na hora do pedido; a da tela vai no argumento da action. */
function entrarComo(c: Conta, p: Persona, lojaId?: string) {
  usuario = sessaoDaPersona(c, p, lojaId ? { lojaId } : {})
  grupoAtivoNoCookie = c.grupoId
}

// Maiúscula e sem hífen: serve de texto livre e de chassi.
const novaMarca = () => `ABA1080${randomUUID().replaceAll('-', '').toUpperCase()}`

/** Loja de cada linha gravada com a marca. */
const lojasGravadas = async (tabela: string, coluna: string, marca: string): Promise<string[]> =>
  (await execRows(sql`select loja_id from ${sql.raw(tabela)} where ${sql.raw(coluna)} = ${marca}`)).map(r => r.loja_id)

// A recusa devolvida, a mensagem do erro lançado ou, se gravou, só `ok`.
const resposta = (p: Promise<ResultadoAction<unknown>>) =>
  p.then(r => (r.ok ? { ok: true } : r), (e: unknown) => ({ lancou: (e as Error).message }))

const recusa = (erro: string) => ({ ok: false as const, erro })

const demandaDe = (c: Conta, lojaId: string, marca: string) => ({ modelo: 'ABA1080 Modelo', modeloId: c.modeloId, cor: marca, lojaId })
const sinalDe = (marca: string) => ({
  clienteNome: marca, clienteCpf: '52998224725', clienteCelular: '35999991080', clienteEmail: '', clienteCep: '', clienteLogradouro: '',
  clienteNumero: '', clienteComplemento: '', clienteBairro: '', clienteCidade: '', clienteEstado: '', valorSinal: 100, pagamentos: [{ tipo: 'pix', valor: 100 }],
})

type Lancamento = {
  rotulo: string
  /** A frase de "sem loja", que cada lançamento tem a sua. */
  semLoja: string
  chamar: (c: Conta, lojaId: string, marca: string) => Promise<ResultadoAction<unknown>>
  gravados: (marca: string) => Promise<string[]>
}

const OS: Lancamento = {
  rotulo: 'OS',
  semLoja: 'Loja não identificada',
  chamar: (_c, lojaId, marca) => ordens.abrirOSAction({ lojaId, descricao: marca }),
  gravados: marca => lojasGravadas('ordens_servico', 'descricao', marca),
}

const LANCAMENTOS: Lancamento[] = [
  OS,
  {
    rotulo: 'agendamento',
    semLoja: 'Loja não identificada',
    chamar: (_c, lojaId, marca) => agenda.criarAgendamentoAction({
      lojaId, clienteNome: marca, clienteFone: '35999991080', tipoServico: 'Revisão geral', dataHoraInicio: '2026-12-20T13:00:00Z',
    }),
    gravados: marca => lojasGravadas('agendamentos', 'cliente_nome', marca),
  },
  {
    rotulo: 'demanda',
    semLoja: 'Usuário sem loja associada',
    chamar: (c, lojaId, marca) => demandas.criarDemandaAction(demandaDe(c, lojaId, marca)),
    gravados: marca => lojasGravadas('demandas', 'cor', marca),
  },
  {
    rotulo: 'veículo de garantia',
    semLoja: 'Loja é obrigatória',
    chamar: (c, lojaId, marca) => veiculoGarantia.cadastrarVeiculoGarantiaAction({ chassi: marca, modeloId: c.modeloId, cor: 'PRETA', lojaId, notaFiscalEntrada: '9001' }),
    gravados: marca => lojasGravadas('motos', 'chassi', marca),
  },
]

for (const l of LANCAMENTOS) {
  test(`${l.rotulo}: aux_adm que mudou para a A2 com a tela da A1 é recusado e nada grava`, async () => {
    const c = await novaConta()
    entrarComo(c, PERSONAS['aux_adm'], c.a2)
    const marca = novaMarca()
    assert.deepEqual(await resposta(l.chamar(c, c.lojaId, marca)), recusa(FRASE_TELA_DE_OUTRA_LOJA))
    assert.deepEqual(await l.gravados(marca), [])
  })

  test(`${l.rotulo}: aux_adm com a tela da própria loja grava nela`, async () => {
    const c = await novaConta()
    entrarComo(c, PERSONAS['aux_adm'])
    const marca = novaMarca()
    assert.deepEqual(await resposta(l.chamar(c, c.lojaId, marca)), { ok: true })
    assert.deepEqual(await l.gravados(marca), [c.lojaId])
  })

  test(`${l.rotulo}: aux_adm sem loja no pedido grava na loja do cadastro`, async () => {
    const c = await novaConta()
    entrarComo(c, PERSONAS['aux_adm'])
    const marca = novaMarca()
    assert.deepEqual(await resposta(l.chamar(c, '', marca)), { ok: true })
    assert.deepEqual(await l.gravados(marca), [c.lojaId])
  })

  test(`${l.rotulo}: admin_socio com a A1 no cadastro escolhe a A2 e grava nela`, async () => {
    const c = await novaConta()
    entrarComo(c, PERSONAS['admin_socio'])
    const marca = novaMarca()
    assert.deepEqual(await resposta(l.chamar(c, c.a2, marca)), { ok: true })
    assert.deepEqual(await l.gravados(marca), [c.a2])
  })

  // Preso à loja compara só com a sessão: a frase é a da tela antiga, exista a loja ou não.
  test(`${l.rotulo}: aux_adm da Conta B com a loja da Conta A recebe o mesmo que com um id inexistente, e nada grava`, async () => {
    const a = await novaConta()
    const b = await novaConta()
    entrarComo(b, PERSONAS['aux_adm'])
    const marcaDeA = novaMarca()
    const marcaInexistente = novaMarca()
    const daContaA = await resposta(l.chamar(b, a.lojaId, marcaDeA))
    assert.deepEqual(daContaA, await resposta(l.chamar(b, randomUUID(), marcaInexistente)))
    assert.deepEqual(daContaA, recusa(FRASE_TELA_DE_OUTRA_LOJA))
    assert.deepEqual(await l.gravados(marcaDeA), [])
    assert.deepEqual(await l.gravados(marcaInexistente), [])
  })

  test(`${l.rotulo}: admin_socio da Conta B com a loja da Conta A recebe o mesmo que com um id inexistente, e nada grava`, async () => {
    const a = await novaConta()
    const b = await novaConta()
    entrarComo(b, PERSONAS['admin_socio'])
    const marcaDeA = novaMarca()
    const marcaInexistente = novaMarca()
    const daContaA = await resposta(l.chamar(b, a.lojaId, marcaDeA))
    assert.deepEqual(daContaA, await resposta(l.chamar(b, randomUUID(), marcaInexistente)))
    assert.deepEqual(daContaA, recusa('Sem permissão para esta loja'))
    assert.deepEqual(await l.gravados(marcaDeA), [])
    assert.deepEqual(await l.gravados(marcaInexistente), [])
  })
}

// Sem loja no pedido, só a OS cai na loja do cadastro do admin; os outros três pedem a escolha.
test('OS: admin_socio que não escolhe a loja abre na do cadastro', async () => {
  const c = await novaConta()
  entrarComo(c, PERSONAS['admin_socio'])
  const marca = novaMarca()
  assert.deepEqual(await resposta(OS.chamar(c, '', marca)), { ok: true })
  assert.deepEqual(await OS.gravados(marca), [c.lojaId])
})

for (const l of LANCAMENTOS.filter(x => x !== OS)) {
  test(`${l.rotulo}: admin_socio que não escolhe a loja é recusado com a frase de sem loja`, async () => {
    const c = await novaConta()
    entrarComo(c, PERSONAS['admin_socio'])
    const marca = novaMarca()
    assert.deepEqual(await resposta(l.chamar(c, '', marca)), recusa(l.semLoja))
    assert.deepEqual(await l.gravados(marca), [])
  })
}

test('OS: admin_rede, que chega à action como sócio, escolhe a A2 e grava nela', async () => {
  const c = await novaConta()
  const id = await semearUsuario(db, c, { papel: 'admin_rede', rotulo: `rede-${randomUUID()}`, comGrupo: true, comConta: true })
  entrarComo(c, PERSONAS['admin_socio'])
  usuario = usuarioDaRede({ ...(usuario as Parameters<typeof usuarioDaRede>[0]), id, papel: 'admin_rede', gruposAprovacao: [] }, [], null)
  const marca = novaMarca()
  assert.deepEqual(await resposta(OS.chamar(c, c.a2, marca)), { ok: true })
  assert.deepEqual(await OS.gravados(marca), [c.a2])
})

for (const comSinal of [false, true]) {
  test(`demanda ${comSinal ? 'com' : 'sem'} sinal: vendedor que mudou para a A2 com a tela da A1 é recusado e nada grava`, async () => {
    const c = await novaConta()
    entrarComo(c, PERSONAS['vendedor'], c.a2)
    const marca = novaMarca()
    const dados = { ...demandaDe(c, c.lojaId, marca), sinal: comSinal ? sinalDe(marca) : null }
    assert.deepEqual(await resposta(demandas.criarDemandaAction(dados)), recusa(FRASE_TELA_DE_OUTRA_LOJA))
    assert.deepEqual(await lojasGravadas('demandas', 'cor', marca), [])
  })
}

test('demanda: vendedor com a tela da própria loja grava nela', async () => {
  const c = await novaConta()
  entrarComo(c, PERSONAS['vendedor'])
  const marca = novaMarca()
  assert.deepEqual(await resposta(demandas.criarDemandaAction(demandaDe(c, c.lojaId, marca))), { ok: true })
  assert.deepEqual(await lojasGravadas('demandas', 'cor', marca), [c.lojaId])
})

test('OS: tela aberta no CD por quem agora é da A1 recebe a frase da tela antiga, não a do CD', async () => {
  const c = await novaConta()
  entrarComo(c, PERSONAS['aux_adm'])
  const marca = novaMarca()
  assert.deepEqual(await resposta(OS.chamar(c, c.cdId!, marca)), recusa(FRASE_TELA_DE_OUTRA_LOJA))
  assert.deepEqual(await OS.gravados(marca), [])
})

test('caixa: aux_adm que mudou para a A2 com a tela da A1 recebe a frase; nada sobe ao Storage e nada grava', async () => {
  const c = await novaConta()
  entrarComo(c, PERSONAS['aux_adm'], c.a2)
  const marca = novaMarca()
  const comprovante = new FormData()
  comprovante.append('file', new File([new Uint8Array(32)], 'recibo.pdf', { type: 'application/pdf' }))
  subidosAoStorage.length = 0
  const dados = { lojaId: c.lojaId, tipo: 'saida' as const, categoria: CATEGORIA, descricao: marca, valor: '10.00', data: '2026-12-01' }
  assert.deepEqual(await resposta(caixa.criarLancamentoAction(dados, comprovante)), recusa(FRASE_TELA_DE_OUTRA_LOJA))
  assert.deepEqual(subidosAoStorage, [])
  assert.deepEqual(await lojasGravadas('lancamentos_caixa', 'descricao', marca), [])
})
