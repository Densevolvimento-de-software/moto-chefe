// Teste de banco: Postgres descartável. O CD só recebe, monta e transfere motos (ADR-0030, #631): nenhum lançamento grava nele,
// nem o de quem tem o CD como loja no cadastro nem o do sócio que o escolhe. As Server Actions rodam de verdade; só a fronteira
// de fora é simulada: sessão, cookie do grupo ativo, revalidatePath e o Storage. O CD é semeado direto (tipo 'cd', sem CNPJ):
// criar o CD é do #632. O que cada teste grava leva uma marca própria, e a conferência é por ela, nunca pela tabela inteira.
import { after, before, describe, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { ate, sessaoQueSegura } from '@/test/corrida'
import { idDoInsert, semearUsuario } from '@/test/semear-conta'
import { NaoEncontrada } from '@/test/pagina-por-conta'
import { semearDespesa, semearSaidaDoExtrato } from '@/test/semear-despesas'
import { PERSONAS, semearContaComCd, semearMotoDisponivel, sessaoDaPersona, type ContaComCd, type Persona } from '@/test/semear-loja-cd'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import { CHAVE_CATALOGO_PECAS_POR_LOJA } from '@/lib/liberacao-gradual-lista'
import { FRASE_CD_SO_MOTO } from '@/lib/loja-cd'
import { acessaModulo, type UsuarioNav } from '@/lib/navegacao'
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
let despesas: typeof import('@/app/(dashboard)/despesas/actions')
let contasPagar: typeof import('@/app/(dashboard)/contas-pagar/actions')
let demandas: typeof import('@/app/(dashboard)/demandas/actions')
let garantias: typeof import('@/app/(dashboard)/garantias/actions')
let veiculoGarantia: typeof import('@/app/(dashboard)/garantias/buscar-veiculo-action')
let pecas: typeof import('@/app/(dashboard)/pecas/actions')
let orcamentoPecas: typeof import('@/app/(dashboard)/pecas/orcamento-actions')
let entrada: typeof import('@/app/(dashboard)/entrada/actions')
let transferencias: typeof import('@/app/(dashboard)/transferencias/actions')
let estoque: typeof import('@/app/(dashboard)/estoque/[id]/actions')
let usuario: Record<string, unknown> = {}
let grupoAtivoNoCookie: string | null = null
const subidosAoStorage: string[] = []

const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => usuario, podeCategorizarDespesaBanco: () => true } }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => {} } }),
  mock.module('next/navigation', { namedExports: { redirect: (destino: string) => { throw new Error(`redirect ${destino}`) }, notFound: () => { throw new NaoEncontrada() } } }),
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
  despesas = await import('@/app/(dashboard)/despesas/actions')
  contasPagar = await import('@/app/(dashboard)/contas-pagar/actions')
  demandas = await import('@/app/(dashboard)/demandas/actions')
  garantias = await import('@/app/(dashboard)/garantias/actions')
  veiculoGarantia = await import('@/app/(dashboard)/garantias/buscar-veiculo-action')
  pecas = await import('@/app/(dashboard)/pecas/actions')
  orcamentoPecas = await import('@/app/(dashboard)/pecas/orcamento-actions')
  entrada = await import('@/app/(dashboard)/entrada/actions')
  transferencias = await import('@/app/(dashboard)/transferencias/actions')
  estoque = await import('@/app/(dashboard)/estoque/[id]/actions')
})
after(async () => {
  for (const m of mocks) m.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const CATEGORIA = 'CD631L Categoria'
const CATEGORIA_DESPESA = 'CD631L Despesa'
const OUTRA_CATEGORIA_DESPESA = 'CD631L Despesa 2'

// Conta nova por teste, com as categorias de caixa e de despesa que o lançamento precisa.
async function novaConta(opcoes: { comCd?: boolean } = {}) {
  const c = await semearContaComCd(db, { prefixo: 'CD631L', ...opcoes })
  await admin.criarCategoriaCaixa(db, c.grupoId, { nome: CATEGORIA, tipo: 'ambos' })
  for (const nome of [CATEGORIA_DESPESA, OUTRA_CATEGORIA_DESPESA]) await admin.criarCategoriaDespesa(db, c.grupoId, { nome, contaComoDespesa: true })
  return c
}

function entrarComo(c: ContaComCd, p: Persona, extra: Record<string, unknown> = {}) {
  usuario = sessaoDaPersona(c, p, extra)
  grupoAtivoNoCookie = c.grupoId
}

// O aux_adm só abre a Entrada com o módulo liberado para ele (liberavelPara em navegacao.ts).
const COM_ENTRADA = { modulosExtras: ['entrada'] }

// Maiúscula e sem hífen: serve de texto livre e de chassi.
const novaMarca = () => `CD631L${randomUUID().replaceAll('-', '').toUpperCase()}`

// Lojas das linhas gravadas com a marca, uma entrada por linha (`null`: linha sem loja, como a despesa "Geral").
const lojasGravadas = async (tabela: string, coluna: string, marca: string): Promise<(string | null)[]> =>
  (await execRows(sql`select loja_id from ${sql.raw(tabela)} where ${sql.raw(coluna)} = ${marca}`)).map(r => r.loja_id)

// A despesa muda de categoria quando a edição vale; a categoria separa a linha editada da que já existia.
const lojasDeDespesas = async (marca: string, categoria?: string): Promise<(string | null)[]> =>
  (await execRows(sql`select loja_id from despesas where descricao = ${marca} ${categoria ? sql`and categoria = ${categoria}` : sql``}`)).map(r => r.loja_id)

// Peça do catálogo da Conta; o estoque não barra a venda e o catálogo por loja está desligado, então ela serve a qualquer loja da Conta.
const semearPeca = (c: ContaComCd) => idDoInsert(db, sql`insert into pecas_catalogo (nome, valor, conta_id) values (${`Peça ${novaMarca()}`}, 50, ${c.contaId}) returning id`)

const linhaDe = async (tabela: string, id: string) => (await execRows(sql`select * from ${sql.raw(tabela)} where id = ${id}`))[0]

const despesaDe = (lojaId: string, marca: string, categoria = CATEGORIA_DESPESA) =>
  ({ lojaId, categoria, descricao: marca, valor: '10.00', data: '2026-12-01', formaPagamento: 'Pix', banco: 'Banco' })

const contaPagarDe = (lojaId: string, marca: string) => ({
  descricao: marca, categoria: '', lojaId, tipo: 'unica', valor: 10, dataVencimento: '2026-12-20', diaVencimento: null,
  formulaBase: null, formulaPercentual: null, formulaMesRef: 'anterior', inicio: null, fim: null, observacao: '',
})

// Demanda: a marca vai na cor (sem sinal) e, com sinal, também no nome do cliente do recibo.
const demandaDe = (c: ContaComCd, lojaId: string, marca: string) => ({ modelo: 'CD631L Modelo', modeloId: c.modeloId, cor: marca, lojaId })
const sinalDe = (marca: string) => ({
  clienteNome: marca, clienteCpf: '52998224725', clienteCelular: '35999990631', clienteEmail: '', clienteCep: '', clienteLogradouro: '',
  clienteNumero: '', clienteComplemento: '', clienteBairro: '', clienteCidade: '', clienteEstado: '', valorSinal: 100, pagamentos: [{ tipo: 'pix', valor: 100 }],
})
// Nenhuma tela cria demanda no CD, mas uma antiga (de uma loja que virou CD) pode estar nele: semeada direto no banco.
const semearDemanda = (c: ContaComCd, lojaId: string, marca: string, comSinal = false) =>
  idDoInsert(db, sql`insert into demandas (modelo, modelo_id, cor, loja_id, solicitante_id, sinal_recebido, valor_sinal)
    values ('CD631L Modelo', ${c.modeloId}, ${marca}, ${lojaId}, ${c.usuarioIds['socio']}, ${comSinal}, ${comSinal ? '100.00' : null}) returning id`)

// A resposta como a tela a recebe: a recusa devolvida, a mensagem do erro lançado ou, se gravou, só `ok` (o id gerado muda a cada chamada).
const resposta = (p: Promise<ResultadoAction<unknown>>) =>
  p.then(r => (r.ok ? { ok: true } : r), (e: unknown) => ({ lancou: (e as Error).message }))

type Lancamento = {
  rotulo: string
  /** Chaves de `PERSONAS` de quem tem o CD como loja no cadastro e faz este lançamento; ausente quando só a administração o faz. */
  comOCd?: string[]
  /**
   * Registro que já existe antes da chamada e que ela altera (o agendamento que vira OS, a despesa que muda de loja). Nasce na
   * `lojaAlvo` ou numa loja da Conta dela, e devolve o id.
   */
  semear?: (c: ContaComCd, lojaAlvo: string, marca: string) => Promise<string>
  /** `lojaAlvo` é a loja que o pedido manda gravar; `registroId`, o que `semear` devolveu (vazio sem ele). */
  chamar: (lojaAlvo: string, marca: string, c: ContaComCd, registroId: string) => Promise<ResultadoAction<unknown>>
  /** As lojas das linhas deste lançamento gravadas com a marca. */
  gravados: (marca: string) => Promise<(string | null)[]>
  /** O registro semeado como está agora: a recusa não pode mudá-lo. */
  retrato?: (registroId: string) => Promise<unknown>
}

const LANCAMENTOS: Lancamento[] = [
  {
    rotulo: 'caixa',
    comOCd: ['aux_adm com o CD como loja'],
    chamar: (lojaId, marca) => caixa.criarLancamentoAction({ lojaId, tipo: 'entrada', categoria: CATEGORIA, descricao: marca, valor: '10.00', data: '2026-12-01' }),
    gravados: marca => lojasGravadas('lancamentos_caixa', 'descricao', marca),
  },
  {
    rotulo: 'OS',
    comOCd: ['aux_adm com o CD como loja'],
    chamar: (lojaId, marca) => ordens.abrirOSAction({ lojaId, descricao: marca }),
    gravados: marca => lojasGravadas('ordens_servico', 'descricao', marca),
  },
  {
    rotulo: 'agendamento',
    comOCd: ['aux_adm com o CD como loja'],
    chamar: (lojaId, marca) => agenda.criarAgendamentoAction({
      lojaId, clienteNome: marca, clienteFone: '35999990631', tipoServico: 'Revisão geral', dataHoraInicio: '2026-12-20T13:00:00Z',
    }),
    gravados: marca => lojasGravadas('agendamentos', 'cliente_nome', marca),
  },
  {
    rotulo: 'agendamento virando OS',
    comOCd: ['aux_adm com o CD como loja'],
    // Nenhuma tela cria agendamento no CD, mas um antigo (ou gravado por script) pode estar nele.
    semear: (_c, lojaAlvo) => idDoInsert(db, sql`insert into agendamentos (loja_id, cliente_nome, cliente_fone, tipo_servico, data_hora_inicio)
      values (${lojaAlvo}, 'Cliente CD631L', '35999990631', 'Revisão geral', '2026-12-20T13:00:00Z') returning id`),
    chamar: (_lojaAlvo, marca, _c, agendamentoId) => agenda.agendamentoVirarOSAction(agendamentoId, { descricao: marca }),
    gravados: marca => lojasGravadas('ordens_servico', 'descricao', marca),
    retrato: id => linhaDe('agendamentos', id),
  },
  {
    rotulo: 'cupom',
    comOCd: ['aux_adm com o CD como loja'],
    chamar: (lojaId, marca) => cupons.emitirCupomAction({ lojaId, clienteNome: marca, validoAte: '2099-12-31' }),
    gravados: marca => lojasGravadas('cupons_revisao', 'cliente_nome', marca),
  },
  {
    rotulo: 'despesa',
    chamar: (lojaId, marca) => despesas.criarDespesaAction(despesaDe(lojaId, marca)),
    gravados: marca => lojasDeDespesas(marca),
  },
  {
    rotulo: 'despesa editada para o CD',
    semear: (c, _lojaAlvo, marca) => semearDespesa(db, { grupoId: c.grupoId, usuarioId: c.usuarioIds['socio'], lojaId: c.lojaId, categoria: CATEGORIA_DESPESA, descricao: marca }),
    chamar: (lojaId, marca, _c, id) => despesas.editarDespesaAction(id, despesaDe(lojaId, marca, OUTRA_CATEGORIA_DESPESA)),
    gravados: marca => lojasDeDespesas(marca, OUTRA_CATEGORIA_DESPESA),
    retrato: id => linhaDe('despesas', id),
  },
  {
    rotulo: 'despesa lançada do extrato',
    semear: (c, _lojaAlvo, marca) => semearSaidaDoExtrato(db, { grupoId: c.grupoId, descricao: marca }),
    chamar: (lojaId, _marca, _c, saidaId) => despesas.lancarDespesaOpenFinanceAction(saidaId, CATEGORIA_DESPESA, lojaId),
    gravados: marca => lojasDeDespesas(marca),
    retrato: id => linhaDe('despesas_open_finance', id),
  },
  {
    rotulo: 'categorização do extrato editada para o CD',
    semear: async (c, _lojaAlvo, marca) => {
      const despesaId = await semearDespesa(db, { grupoId: c.grupoId, usuarioId: c.usuarioIds['socio'], lojaId: c.lojaId, categoria: CATEGORIA_DESPESA, descricao: marca })
      return semearSaidaDoExtrato(db, { grupoId: c.grupoId, categoria: CATEGORIA_DESPESA, lojaId: c.lojaId, despesaId, lancadoPorId: c.usuarioIds['socio'], descricao: marca })
    },
    chamar: (lojaId, _marca, _c, saidaId) => despesas.editarCategorizacaoOpenFinanceAction(saidaId, OUTRA_CATEGORIA_DESPESA, lojaId),
    gravados: marca => lojasDeDespesas(marca, OUTRA_CATEGORIA_DESPESA),
    // A saída e a despesa dela: as duas guardam a loja e a categoria.
    retrato: async saidaId => (await execRows(sql`select o.categoria, o.loja_id, o.despesa_id, d.categoria as despesa_categoria, d.loja_id as despesa_loja
      from despesas_open_finance o join despesas d on d.id = o.despesa_id where o.id = ${saidaId}`))[0],
  },
  {
    rotulo: 'garantia aberta à mão',
    comOCd: ['aux_adm com o CD como loja'],
    // A loja da garantia é a da moto: a do CD já pode estar lá (entrada, montagem) quando alguém tenta abrir a garantia.
    semear: (c, lojaAlvo) => semearMotoDisponivel(db, c, lojaAlvo),
    chamar: (_lojaAlvo, marca, _c, motoId) => garantias.abrirGarantiaAction({ motoId, descricao: marca, dataInicio: '2026-12-01' }),
    gravados: marca => lojasGravadas('garantias', 'descricao', marca),
    retrato: id => linhaDe('motos', id),
  },
  {
    rotulo: 'cadastro da moto da garantia',
    comOCd: ['aux_adm com o CD como loja'],
    chamar: (lojaId, marca, c) => veiculoGarantia.cadastrarVeiculoGarantiaAction({ chassi: marca, modeloId: c.modeloId, cor: 'PRETA', lojaId, notaFiscalEntrada: '9001' }),
    gravados: marca => lojasGravadas('motos', 'chassi', marca),
  },
  {
    rotulo: 'orçamento de peças',
    comOCd: ['aux_adm com o CD como loja', 'vendedor com o CD como loja'],
    chamar: async (lojaId, marca, c) => orcamentoPecas.gravarOrcamentoPecasAction({ lojaId, cliente: marca, itens: [{ pecaId: await semearPeca(c), quantidade: 1 }] }),
    gravados: marca => lojasGravadas('orcamentos_pecas', 'cliente_nome', marca),
  },
  {
    rotulo: 'venda de peças',
    comOCd: ['aux_adm com o CD como loja', 'vendedor com o CD como loja'],
    chamar: async (lojaId, marca, c) => pecas.registrarVendaPecaAction({
      lojaId, clienteNome: marca, clienteDocumento: '52998224725', itens: [{ pecaId: await semearPeca(c), quantidade: 1 }], pagamentos: [{ tipo: 'dinheiro', valor: 100 }],
    }),
    gravados: marca => lojasGravadas('vendas_pecas', 'cliente_nome', marca),
  },
  {
    rotulo: 'conta a pagar',
    chamar: (lojaId, marca) => contasPagar.criarContaAction(contaPagarDe(lojaId, marca)),
    gravados: marca => lojasGravadas('contas_pagar', 'descricao', marca),
  },
  {
    rotulo: 'demanda',
    comOCd: ['aux_adm com o CD como loja', 'vendedor com o CD como loja'],
    chamar: (lojaId, marca, c) => demandas.criarDemandaAction(demandaDe(c, lojaId, marca)),
    gravados: marca => lojasGravadas('demandas', 'cor', marca),
  },
  {
    rotulo: 'demanda com sinal',
    comOCd: ['aux_adm com o CD como loja', 'vendedor com o CD como loja'],
    chamar: (lojaId, marca, c) => demandas.criarDemandaAction({ ...demandaDe(c, lojaId, marca), sinal: sinalDe(marca) }),
    gravados: marca => lojasGravadas('demandas', 'cor', marca),
  },
  {
    rotulo: 'sinal marcado em demanda que já está no CD',
    comOCd: ['aux_adm com o CD como loja', 'vendedor com o CD como loja'],
    semear: (c, lojaAlvo, marca) => semearDemanda(c, lojaAlvo, marca),
    chamar: (_lojaAlvo, marca, _c, demandaId) => demandas.marcarSinalDemandaAction(demandaId, sinalDe(marca)),
    // O sinal grava o cliente (a marca) na demanda; a demanda semeada tem só a cor.
    gravados: marca => lojasGravadas('demandas', 'cliente_nome', marca),
    retrato: id => linhaDe('demandas', id),
  },
]

const semearOuNada = (l: Lancamento, c: ContaComCd, lojaAlvo: string, marca: string) => (l.semear ? l.semear(c, lojaAlvo, marca) : Promise.resolve(''))
const retratoOuNada = (l: Lancamento, registroId: string) => (l.retrato ? l.retrato(registroId) : Promise.resolve(undefined))

for (const l of LANCAMENTOS) {
  // Guarda: a regra decide pelo tipo da loja, então sem CD no grupo nada muda.
  test(`${l.rotulo}: em grupo sem CD, a administração lança na loja como sempre`, async () => {
    const c = await novaConta({ comCd: false })
    entrarComo(c, PERSONAS['admin_socio'])
    const marca = novaMarca()
    const r = await l.chamar(c.lojaId, marca, c, await semearOuNada(l, c, c.lojaId, marca))
    assert.equal(r.ok, true, r.ok ? '' : r.erro)
    assert.deepEqual(await l.gravados(marca), [c.lojaId])
  })

  for (const persona of l.comOCd ?? []) {
    test(`${l.rotulo}: ${persona} recebe a frase do CD e nada é gravado`, async () => {
      const c = await novaConta()
      entrarComo(c, PERSONAS[persona])
      const marca = novaMarca()
      const registroId = await semearOuNada(l, c, c.cdId!, marca)
      const antes = await retratoOuNada(l, registroId)
      assert.deepEqual(await l.chamar(c.cdId!, marca, c, registroId), { ok: false, erro: FRASE_CD_SO_MOTO })
      assert.deepEqual(await l.gravados(marca), [])
      assert.deepEqual(await retratoOuNada(l, registroId), antes)
    })
  }

  for (const quem of ['admin_socio', 'admin_geral']) {
    test(`${l.rotulo}: ${quem} que escolhe o CD recebe a frase do CD e nada é gravado`, async () => {
      const c = await novaConta()
      entrarComo(c, PERSONAS[quem])
      const marca = novaMarca()
      const registroId = await semearOuNada(l, c, c.cdId!, marca)
      const antes = await retratoOuNada(l, registroId)
      assert.deepEqual(await l.chamar(c.cdId!, marca, c, registroId), { ok: false, erro: FRASE_CD_SO_MOTO })
      assert.deepEqual(await l.gravados(marca), [])
      assert.deepEqual(await retratoOuNada(l, registroId), antes)
    })
  }

  // Isolamento (CLAUDE.md): a frase do CD só chega a quem já provou que a loja é da sua Conta. Quem forja o CD (ou o registro dele) da
  // Conta A recebe a mesma resposta do id inexistente; a frase revelaria que o id existe. Quem só opera a própria loja (aux_adm) manda
  // uma loja que não é a dele: os lançamentos com loja no pedido a recusam (#1080); o que mesmo assim grava, grava na loja dele, igual
  // ao que grava com o id inexistente.
  for (const quem of ['admin_socio', ...(l.comOCd?.length ? ['aux_adm'] : [])]) {
    test(`${l.rotulo}: ${quem} da Conta B com o CD da Conta A forjado recebe a resposta do id inexistente, nunca a frase do CD, e nada é gravado na Conta A`, async () => {
      const a = await novaConta()
      const b = await novaConta()
      entrarComo(b, PERSONAS[quem])
      const marcaDeA = novaMarca()
      const marcaInexistente = novaMarca()
      const registroDeA = await semearOuNada(l, a, a.cdId!, marcaDeA)
      const antes = await retratoOuNada(l, registroDeA)
      const doCdDeA = await resposta(l.chamar(a.cdId!, marcaDeA, b, registroDeA))
      const inexistente = await resposta(l.chamar(randomUUID(), marcaInexistente, b, l.semear ? randomUUID() : ''))
      assert.deepEqual(doCdDeA, inexistente)
      assert.ok(!JSON.stringify(doCdDeA).includes(FRASE_CD_SO_MOTO), 'a frase do CD não pode aparecer')
      const gravadosComOCdDeA = await l.gravados(marcaDeA)
      assert.deepEqual(gravadosComOCdDeA, await l.gravados(marcaInexistente))
      assert.deepEqual(gravadosComOCdDeA.filter(loja => loja === a.cdId || loja === a.lojaId), [])
      assert.deepEqual(await retratoOuNada(l, registroDeA), antes)
    })
  }
}

// O sócio que não escolhe a loja abre a OS na loja do cadastro (abrirOS: input.lojaId || usuario.lojaId); se ela é o CD, a OS recusa também.
test('OS: o sócio com o CD no cadastro, sem escolher a loja, recebe a frase do CD e nada é gravado', async () => {
  const c = await novaConta()
  entrarComo(c, PERSONAS['admin_socio'], { lojaId: c.cdId })
  const marca = novaMarca()
  assert.deepEqual(await ordens.abrirOSAction({ lojaId: '', descricao: marca }), { ok: false, erro: FRASE_CD_SO_MOTO })
  assert.deepEqual(await lojasGravadas('ordens_servico', 'descricao', marca), [])
})

// Guarda: o que já estava no CD (a loja virou CD com demanda aberta) segue podendo ser limpo; só o lançamento novo é recusado.
test('demanda que já está no CD: o sócio dá baixa e a demanda sai', async () => {
  const c = await novaConta()
  entrarComo(c, PERSONAS['admin_socio'])
  const demandaId = await semearDemanda(c, c.cdId!, novaMarca())
  await demandas.darBaixaAction(demandaId)
  assert.equal(await linhaDe('demandas', demandaId), undefined)
})

test('demanda com sinal que já está no CD: o sócio desmarca o sinal e a demanda fica, sem o sinal', async () => {
  const c = await novaConta()
  entrarComo(c, PERSONAS['admin_socio'])
  const demandaId = await semearDemanda(c, c.cdId!, novaMarca(), true)
  await demandas.desmarcarSinalDemandaAction(demandaId)
  assert.equal((await linhaDe('demandas', demandaId))?.sinal_recebido, false)
})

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

// Agendamento público (sem login): o CD não aparece, e responde como loja que não existe, nunca com a frase do CD. A página é
// aberta por quem não tem conta, então a frase também revelaria que o id é de um CD, de qualquer Conta.
const agendamentoPublico = (lojaId: string, marca: string) => agenda.agendarPublicoAction({
  lojaId, clienteNome: marca, clienteFone: '35999990631', tipoServico: 'Revisão geral', dataHoraInicio: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
})
const paginaDeAgendar = async (lojaId: string) => (await import('@/app/agendar/[lojaId]/page')).default({ params: Promise.resolve({ lojaId }) })

test('agendamento público: a loja comum agenda e a página abre', async () => {
  const c = await novaConta()
  const marca = novaMarca()
  assert.equal((await agendamentoPublico(c.lojaId, marca)).ok, true)
  assert.deepEqual(await lojasGravadas('agendamentos', 'cliente_nome', marca), [c.lojaId])
  assert.ok(await paginaDeAgendar(c.lojaId))
})

test('agendamento público: o CD responde "Loja não encontrada", igual a id inexistente, e nada é gravado', async () => {
  const c = await novaConta()
  const marca = novaMarca()
  const inexistente = await agendamentoPublico(randomUUID(), novaMarca())
  assert.deepEqual(inexistente, { ok: false, erro: 'Loja não encontrada' })
  assert.deepEqual(await agendamentoPublico(c.cdId!, marca), inexistente)
  assert.deepEqual(await lojasGravadas('agendamentos', 'cliente_nome', marca), [])
})

test('agendamento público: a página do CD dá notFound(), como a de id inexistente', async () => {
  const c = await novaConta()
  await assert.rejects(paginaDeAgendar(randomUUID()), NaoEncontrada)
  await assert.rejects(paginaDeAgendar(c.cdId!), NaoEncontrada)
})

// ── Garantia à mão: o CD é conferido com a moto travada ──────────────────────────────────────────────────────────────────────

// Corrida (molde de loja-cd-venda.db.test.ts): o aceite da transferência para o CD ainda não comitou quando a garantia lê a loja da moto.
// A garantia espera a linha e, quando o aceite comita, a moto já está no CD: a recusa sai da linha travada, com a frase do CD, e não da
// função do banco, que só compara a loja e estoura um erro cru.
test('garantia à mão com o aceite da transferência para o CD ainda sem commit: espera a linha da moto e, quando o aceite comita, recusa com a frase do CD; nada é gravado', async () => {
  const c = await novaConta()
  const motoId = await semearMotoDisponivel(db, c, c.lojaId)
  const marca = novaMarca()
  const socio = PERSONAS['admin_socio']
  entrarComo(c, socio)
  assert.deepEqual(await transferencias.solicitarTransferenciaAction(motoId, c.cdId!), { ok: true, dados: undefined })
  const [{ id: transferenciaId }] = await execRows(sql`select id from transferencias where moto_id = ${motoId}`)
  const segura = await sessaoQueSegura(url)
  try {
    await segura.travar('select aceitar_transferencia($1::uuid, $2::uuid)', [transferenciaId, c.usuarioIds[socio.chave]])
    entrarComo(c, PERSONAS['aux_adm'])
    const garantia = resposta(garantias.abrirGarantiaAction({ motoId, descricao: marca, dataInicio: '2026-12-01' }))
    await ate(async () => (await segura.esperandoPor([segura.pid])).length === 1, 'a garantia esperando a linha da moto')
    await segura.soltar()
    assert.deepEqual(await garantia, { ok: false, erro: FRASE_CD_SO_MOTO })
  } finally {
    await segura.fim()
  }
  assert.deepEqual(await lojasGravadas('garantias', 'descricao', marca), [])
  assert.deepEqual(await execRows(sql`select loja_id, status from motos where id = ${motoId}`), [{ loja_id: c.cdId, status: 'montada' }])
})

// ── Peças no CD (D4): a entrada de peças (nota com peças e planilha) é recusada; a de motos segue ────────────────────────────

const numeroDeNota = () => String(Math.floor(Math.random() * 1e12)).padStart(12, '0')
const chaveDeNota = () => numeroDeNota().padEnd(44, '7')
const motoDeEntrada = (c: ContaComCd, chassi: string) => ({ chassi, cor: 'CINZA', motor: '', modeloId: c.modeloId, precoCompra: '6400', notaFiscal: '4631' })
const pecaNovaDeEntrada = (marca: string) => ({ codigo: 'P1', nomeXml: marca, quantidade: 2, custoUnitario: 10, nova: { nome: marca, valor: 50 } })
const notaDeEntrada = (lojaId: string, motos: object[], pecas: object[], chaveAcesso = chaveDeNota()) =>
  ({ lojaId, nota: { chaveAcesso, numero: '4631', fornecedorCnpj: '12345678000199' }, motos, pecas }) as Parameters<typeof entrada.registrarEntradaNota>[0]
const planilhaDePecas = (lojaId: string, pecas: object[]) => ({ lojaId, fornecedorCnpj: null, linhas: pecas }) as Parameters<typeof entrada.registrarEntradaPlanilhaPecas>[0]

const contar = async (q: ReturnType<typeof sql>) => Number((await execRows(q))[0].n)
// O que uma entrada recusada não pode deixar: a moto, a peça nova, o saldo dela e o registro da nota.
const gravadoDaEntrada = async (chassi: string, nomeDaPeca: string, chaveAcesso?: string) => ({
  motos: await contar(sql`select count(*) as n from motos where chassi = ${chassi}`),
  pecas: await contar(sql`select count(*) as n from pecas_catalogo where nome = ${nomeDaPeca}`),
  saldos: await contar(sql`select count(*) as n from pecas_estoque_loja where peca_id in (select id from pecas_catalogo where nome = ${nomeDaPeca})`),
  notas: chaveAcesso ? await contar(sql`select count(*) as n from notas_entrada where chave_acesso = ${chaveAcesso}`) : 0,
})
const NADA = { motos: 0, pecas: 0, saldos: 0, notas: 0 }

for (const quem of ['aux_adm com o CD como loja', 'admin_socio']) {
  test(`entrada: nota com peças no CD recusa com a frase do CD, para ${quem}, e nenhuma moto, peça, saldo ou registro da nota é gravado`, async () => {
    const c = await novaConta()
    entrarComo(c, PERSONAS[quem], COM_ENTRADA)
    const marca = novaMarca()
    const chave = chaveDeNota()
    assert.deepEqual(await entrada.registrarEntradaNota(notaDeEntrada(c.cdId!, [motoDeEntrada(c, marca)], [pecaNovaDeEntrada(marca)], chave)),
      { error: `Nada foi gravado. Corrija:\n${FRASE_CD_SO_MOTO}` })
    assert.deepEqual(await gravadoDaEntrada(marca, marca, chave), NADA)
  })

  test(`entrada: planilha de peças no CD recusa com a frase do CD, para ${quem}, e nenhuma peça, saldo ou registro da planilha é gravado`, async () => {
    const c = await novaConta()
    entrarComo(c, PERSONAS[quem], COM_ENTRADA)
    const marca = novaMarca()
    assert.deepEqual(await entrada.registrarEntradaPlanilhaPecas(planilhaDePecas(c.cdId!, [pecaNovaDeEntrada(marca)])), { error: `Nada foi gravado. ${FRASE_CD_SO_MOTO}` })
    assert.deepEqual(await gravadoDaEntrada(marca, marca), NADA)
    assert.equal(await contar(sql`select count(*) as n from notas_entrada where conta_id = ${c.contaId}`), 0)
  })
}

test('entrada: nota só com motos no CD entra, com 0 itens de peça (as peças em "não dar entrada" saem da lista)', async () => {
  const c = await novaConta()
  entrarComo(c, PERSONAS['aux_adm com o CD como loja'], COM_ENTRADA)
  const marca = novaMarca()
  assert.match((await entrada.registrarEntradaNota(notaDeEntrada(c.cdId!, [motoDeEntrada(c, marca)], []))).success ?? '', /^Nota lançada: 1 moto\(s\) e 0 item\(ns\) de peça\./)
  assert.deepEqual(await lojasGravadas('motos', 'chassi', marca), [c.cdId])
})

test('entrada: em grupo sem CD, a nota com peças e a planilha de peças gravam na loja como sempre', async () => {
  const c = await novaConta({ comCd: false })
  entrarComo(c, PERSONAS['admin_socio'], COM_ENTRADA)
  const daNota = novaMarca()
  const chave = chaveDeNota()
  assert.match((await entrada.registrarEntradaNota(notaDeEntrada(c.lojaId, [motoDeEntrada(c, daNota)], [pecaNovaDeEntrada(daNota)], chave))).success ?? '', /^Nota lançada: 1 moto\(s\) e 1 item\(ns\) de peça\./)
  assert.deepEqual(await gravadoDaEntrada(daNota, daNota, chave), { motos: 1, pecas: 1, saldos: 1, notas: 1 })
  const daPlanilha = novaMarca()
  assert.match((await entrada.registrarEntradaPlanilhaPecas(planilhaDePecas(c.lojaId, [pecaNovaDeEntrada(daPlanilha)]))).success ?? '', /^Planilha lançada: 1 item\(ns\) de peça\./)
  assert.deepEqual(await gravadoDaEntrada(daPlanilha, daPlanilha), { motos: 0, pecas: 1, saldos: 1, notas: 0 })
})

// Isolamento: a frase do CD só chega a quem já provou que a loja é da sua Conta (podeAbrirRegistroDaLoja vem antes da conferência das linhas).
test('entrada: Conta B com o CD da Conta A como destino recebe a resposta da loja inexistente, nunca a frase do CD, e nada é gravado', async () => {
  const a = await novaConta()
  const b = await novaConta()
  entrarComo(b, PERSONAS['admin_socio'], COM_ENTRADA)
  const marcaDeA = novaMarca()
  const marcaInexistente = novaMarca()
  const daNota = await entrada.registrarEntradaNota(notaDeEntrada(a.cdId!, [motoDeEntrada(b, marcaDeA)], [pecaNovaDeEntrada(marcaDeA)]))
  assert.deepEqual(daNota, await entrada.registrarEntradaNota(notaDeEntrada(randomUUID(), [motoDeEntrada(b, marcaInexistente)], [pecaNovaDeEntrada(marcaInexistente)])))
  const daPlanilha = await entrada.registrarEntradaPlanilhaPecas(planilhaDePecas(a.cdId!, [pecaNovaDeEntrada(marcaDeA)]))
  assert.deepEqual(daPlanilha, await entrada.registrarEntradaPlanilhaPecas(planilhaDePecas(randomUUID(), [pecaNovaDeEntrada(marcaInexistente)])))
  assert.ok(!JSON.stringify([daNota, daPlanilha]).includes(FRASE_CD_SO_MOTO), 'a frase do CD não pode aparecer')
  assert.deepEqual(await gravadoDaEntrada(marcaDeA, marcaDeA), NADA)
})

// Guarda (C13): a trava dos lançamentos não pega a moto. O CD segue recebendo, montando e transferindo, nas duas pontas.
test('o aux_adm com o CD como loja dá entrada, monta e transfere para a loja; a loja devolve ao CD e ele aceita', async () => {
  const c = await novaConta()
  const mecanicoId = await semearUsuario(db, c, { papel: 'mecanico', rotulo: 'mec', comConta: true })
  const chassi = novaMarca()
  const motoId = async () => (await execRows(sql`select id from motos where chassi = ${chassi}`))[0].id as string
  const estadoDaMoto = async () => (await execRows(sql`select loja_id, status from motos where chassi = ${chassi}`))[0]
  const responder = async (motoDe: string, quem: Persona, aceitar: boolean) => {
    const [{ id }] = await execRows(sql`select id from transferencias where moto_id = ${motoDe} and status = 'pendente'`)
    entrarComo(c, quem)
    assert.deepEqual(await (aceitar ? transferencias.aceitarTransferenciaAction(id) : transferencias.recusarTransferenciaAction(id, 'não')), { ok: true, dados: undefined })
  }

  entrarComo(c, PERSONAS['aux_adm com o CD como loja'], COM_ENTRADA)
  // Entrada aberta (pela liberação) e Caixa fechado: a sessão está sob a regra do menu do CD. Sem o tipo da loja nela, o Caixa abriria.
  assert.deepEqual([acessaModulo(usuario as UsuarioNav, 'entrada'), acessaModulo(usuario as UsuarioNav, 'caixa')], [true, false])
  assert.match((await entrada.registrarEntradaLote({ lojaId: c.cdId!, motos: [motoDeEntrada(c, chassi)], fiscais: [] } as Parameters<typeof entrada.registrarEntradaLote>[0])).success ?? '', /^1 moto\(s\) inserida\(s\) com sucesso!/)
  assert.deepEqual(await estadoDaMoto(), { loja_id: c.cdId, status: 'caixa' })

  await estoque.alterarStatusAction(await motoId(), 'montada', 'montagem no CD', mecanicoId)
  assert.deepEqual(await estadoDaMoto(), { loja_id: c.cdId, status: 'montada' })

  assert.deepEqual(await transferencias.solicitarTransferenciaAction(await motoId(), c.lojaId), { ok: true, dados: undefined })
  await responder(await motoId(), PERSONAS['aux_adm'], true)
  assert.deepEqual(await estadoDaMoto(), { loja_id: c.lojaId, status: 'montada' })

  entrarComo(c, PERSONAS['aux_adm'])
  assert.deepEqual(await transferencias.solicitarTransferenciaAction(await motoId(), c.cdId!), { ok: true, dados: undefined })
  await responder(await motoId(), PERSONAS['aux_adm com o CD como loja'], true)
  assert.deepEqual(await estadoDaMoto(), { loja_id: c.cdId, status: 'montada' })
})

// ── Criar e atualizar peça (D4): o catálogo por loja ligado ou desligado não muda a recusa ─────────────────────────────────

const PECA = (nome: string, quantidadeEstoque = 0, lojaId?: string) => ({ nome, valor: 10, quantidadeEstoque, lojaId })
const pecasComNome = (nome: string) => contar(sql`select count(*) as n from pecas_catalogo where nome = ${nome}`)
const saldosDaPeca = (nome: string) => execRows(sql`select s.loja_id, s.quantidade from pecas_estoque_loja s join pecas_catalogo p on p.id = s.peca_id where p.nome = ${nome}`)
const idDaPeca = async (c: ContaComCd, nome: string, saldoNaLoja?: string) => {
  const id = await idDoInsert(db, sql`insert into pecas_catalogo (nome, valor, conta_id) values (${nome}, 10, ${c.contaId}) returning id`)
  if (saldoNaLoja) await db.execute(sql`insert into pecas_estoque_loja (peca_id, loja_id, quantidade) values (${id}, ${saldoNaLoja}, 4)`)
  return id
}

for (const catalogoPorLoja of [false, true]) {
  describe(`peças no CD, com o catálogo por loja ${catalogoPorLoja ? 'ligado' : 'desligado'}`, () => {
    let soltarTrava: () => Promise<void>
    before(async () => { soltarTrava = await travarChaveDeTeste() })
    after(async () => {
      try { await desligarLiberacao(db, CHAVE_CATALOGO_PECAS_POR_LOJA) } finally { await soltarTrava() }
    })

    // A chave vale por grupo: liga para as Contas do teste (uma ou duas).
    async function contas(quantas = 1, opcoes: { comCd?: boolean } = {}) {
      const lista = await Promise.all(Array.from({ length: quantas }, () => novaConta(opcoes)))
      if (catalogoPorLoja) await ligarLiberacao(db, CHAVE_CATALOGO_PECAS_POR_LOJA, 'escolhidos', lista.map(c => c.grupoId))
      else await desligarLiberacao(db, CHAVE_CATALOGO_PECAS_POR_LOJA)
      return lista
    }

    for (const persona of ['aux_adm com o CD como loja', 'vendedor com o CD como loja']) {
      test(`criar peça: ${persona} recebe a frase do CD, com ou sem estoque, e nada é gravado`, async () => {
        const [c] = await contas()
        entrarComo(c, PERSONAS[persona])
        for (const [quantidade, lojaId] of [[0, undefined], [0, c.cdId!], [3, c.cdId!]] as const) {
          const nome = novaMarca()
          assert.deepEqual(await pecas.criarPecaAction(PECA(nome, quantidade, lojaId)), { ok: false, erro: FRASE_CD_SO_MOTO })
          assert.equal(await pecasComNome(nome), 0)
        }
      })
    }

    test('criar peça: o sócio que escolhe o CD recebe a frase do CD, com ou sem estoque, e nada é gravado', async () => {
      const [c] = await contas()
      for (const quem of ['admin_socio', 'admin_geral']) {
        entrarComo(c, PERSONAS[quem])
        for (const quantidade of [0, 3]) {
          const nome = novaMarca()
          assert.deepEqual(await pecas.criarPecaAction(PECA(nome, quantidade, c.cdId!)), { ok: false, erro: FRASE_CD_SO_MOTO })
          assert.equal(await pecasComNome(nome), 0)
          assert.deepEqual(await saldosDaPeca(nome), [])
        }
      }
    })

    // A loja de cadastro do sócio é o CD, então a loja padrão de lojaDoEstoque também, sem ele ter escolhido o CD. Ligado, o dono da
    // peça é a loja com saldo nela e o CD não pode ter: recusa. Desligado, a peça é da Conta e a lista de peças a mostra.
    if (catalogoPorLoja) {
      test('criar peça: o sócio com o CD no cadastro, sem loja escolhida e sem estoque, recebe a frase do CD e nada é gravado', async () => {
        const [c] = await contas()
        entrarComo(c, PERSONAS['admin_socio'], { lojaId: c.cdId })
        const nome = novaMarca()
        assert.deepEqual(await pecas.criarPecaAction(PECA(nome)), { ok: false, erro: FRASE_CD_SO_MOTO })
        assert.equal(await pecasComNome(nome), 0)
        assert.deepEqual(await saldosDaPeca(nome), [])
      })
    } else {
      test('criar peça: o sócio com o CD no cadastro, sem loja escolhida e sem estoque, cria a peça e ela aparece na lista de peças', async () => {
        const [c] = await contas()
        entrarComo(c, PERSONAS['admin_socio'], { lojaId: c.cdId })
        const nome = novaMarca()
        assert.equal((await pecas.criarPecaAction(PECA(nome))).ok, true)
        assert.equal(await pecasComNome(nome), 1)
        assert.deepEqual(await saldosDaPeca(nome), [])
        assert.deepEqual((await pecas.listarPecasAction()).filter(p => p.nome === nome).map(p => Number(p.quantidadeEstoque)), [0])
      })
    }

    test('criar peça: o sócio com o CD no cadastro, sem loja escolhida e com estoque, é recusado e nada é gravado', async () => {
      const [c] = await contas()
      entrarComo(c, PERSONAS['admin_socio'], { lojaId: c.cdId })
      const nome = novaMarca()
      // Desligado, a loja padrão não vale: sem loja no pedido, a recusa é a de sempre, a de escolher a loja.
      assert.deepEqual(await pecas.criarPecaAction(PECA(nome, 3)), { ok: false, erro: catalogoPorLoja ? FRASE_CD_SO_MOTO : 'Escolha a loja do estoque' })
      assert.equal(await pecasComNome(nome), 0)
    })

    test('criar peça: em grupo sem CD, a administração e o aux_adm criam como sempre', async () => {
      const [c] = await contas(1, { comCd: false })
      entrarComo(c, PERSONAS['admin_socio'])
      const doSocio = novaMarca()
      assert.equal((await pecas.criarPecaAction(PECA(doSocio, 5, c.lojaId))).ok, true)
      assert.deepEqual((await saldosDaPeca(doSocio)).map(l => [l.loja_id, Number(l.quantidade)]), [[c.lojaId, 5]])
      entrarComo(c, PERSONAS['aux_adm'])
      const doAux = novaMarca()
      assert.equal((await pecas.criarPecaAction(PECA(doAux))).ok, true)
      assert.equal(await pecasComNome(doAux), 1)
    })

    test('criar peça: Conta B com o CD da Conta A forjado recebe a resposta do id inexistente, nunca a frase do CD, e nada é gravado no CD', async () => {
      const [a, b] = await contas(2)
      entrarComo(b, PERSONAS['admin_socio'])
      const marcaDeA = novaMarca()
      const marcaInexistente = novaMarca()
      const doCdDeA = await resposta(pecas.criarPecaAction(PECA(marcaDeA, 0, a.cdId!)))
      assert.deepEqual(doCdDeA, await resposta(pecas.criarPecaAction(PECA(marcaInexistente, 0, randomUUID()))))
      assert.ok(!JSON.stringify(doCdDeA).includes(FRASE_CD_SO_MOTO), 'a frase do CD não pode aparecer')
      assert.deepEqual(await saldosDaPeca(marcaDeA), [])
      const comEstoque = novaMarca()
      assert.deepEqual(await resposta(pecas.criarPecaAction(PECA(comEstoque, 3, a.cdId!))), await resposta(pecas.criarPecaAction(PECA(novaMarca(), 3, randomUUID()))))
      assert.equal(await pecasComNome(comEstoque), 0)
    })

    test('atualizar peça: o sócio que manda o estoque do CD recebe a frase do CD, e o nome e o saldo da peça ficam como estavam', async () => {
      const [c] = await contas()
      const nome = novaMarca()
      const peca = await idDaPeca(c, nome, c.lojaId)
      for (const quem of ['admin_socio', 'admin_geral']) {
        entrarComo(c, PERSONAS[quem])
        assert.deepEqual(await pecas.atualizarPecaAction(peca, { nome: novaMarca(), valor: 99, quantidadeEstoque: 7, lojaId: c.cdId! }), { ok: false, erro: FRASE_CD_SO_MOTO })
        assert.equal(await pecasComNome(nome), 1)
        assert.deepEqual((await saldosDaPeca(nome)).map(l => [l.loja_id, Number(l.quantidade)]), [[c.lojaId, 4]])
      }
    })

    test('atualizar peça: sem loja no pedido (só nome e valor), o sócio com o CD no cadastro atualiza como sempre', async () => {
      const [c] = await contas()
      const nome = novaMarca()
      const peca = await idDaPeca(c, nome, c.lojaId)
      entrarComo(c, PERSONAS['admin_socio'], { lojaId: c.cdId })
      const novoNome = novaMarca()
      assert.equal((await pecas.atualizarPecaAction(peca, { nome: novoNome, valor: 99, quantidadeEstoque: 0 })).ok, true)
      assert.equal(await pecasComNome(novoNome), 1)
    })

    test('atualizar peça: em grupo sem CD, o sócio muda nome, valor e estoque da loja como sempre', async () => {
      const [c] = await contas(1, { comCd: false })
      const peca = await idDaPeca(c, novaMarca(), c.lojaId)
      entrarComo(c, PERSONAS['admin_socio'])
      const novoNome = novaMarca()
      assert.equal((await pecas.atualizarPecaAction(peca, { nome: novoNome, valor: 99, quantidadeEstoque: 9, lojaId: c.lojaId })).ok, true)
      assert.deepEqual((await saldosDaPeca(novoNome)).map(l => [l.loja_id, Number(l.quantidade)]), [[c.lojaId, 9]])
    })

    test('atualizar peça: Conta B com o CD da Conta A forjado como loja recebe a resposta da loja inexistente, nunca a frase do CD, e nada é gravado no CD', async () => {
      const [a, b] = await contas(2)
      entrarComo(b, PERSONAS['admin_socio'])
      const daB = await idDaPeca(b, novaMarca(), b.lojaId)
      const doCdDeA = await resposta(pecas.atualizarPecaAction(daB, { nome: novaMarca(), valor: 1, quantidadeEstoque: 7, lojaId: a.cdId! }))
      assert.deepEqual(doCdDeA, await resposta(pecas.atualizarPecaAction(daB, { nome: novaMarca(), valor: 1, quantidadeEstoque: 7, lojaId: randomUUID() })))
      assert.ok(!JSON.stringify(doCdDeA).includes(FRASE_CD_SO_MOTO), 'a frase do CD não pode aparecer')
      assert.deepEqual(await execRows(sql`select 1 from pecas_estoque_loja where loja_id = ${a.cdId}`), [])
    })
  })
}
