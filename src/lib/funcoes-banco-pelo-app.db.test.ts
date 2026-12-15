// Teste de banco: as ações que chamam funções do banco (transferência, garantia, status da moto)
// gravam pela conexão do app, sem depender da sessão do usuário no Supabase (#891).
// Roda no Postgres descartável do CI. Local: `npm run test:db:local`.
import { after, before, describe, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { semearCd, semearContaBase, semearGrupo, semearUsuario } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

const P = 'FBA891'
let usuarioDaSessao: Record<string, unknown> = {}
// O portal da fábrica é a fronteira de fora: devolve os pedidos que cada teste define.
let portal = { pedidos: [] as { numeroPedido: string; dataAbertura: string; status: string }[], chassi: '', chassiPorPedido: {} as Record<string, string> }
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => usuarioDaSessao } }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => {} } }),
  mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => undefined }) } }),
  mock.module('@/lib/fabrica-scraper', { namedExports: {
    loginFabrica: async () => ({ cookie: 'sessao' }),
    listarPedidosGarantiaFabrica: async () => portal.pedidos,
    buscarDetalhePedidoGarantia: async (_sessao: unknown, numeroPedido: string) => ({ chassi: portal.chassiPorPedido[numeroPedido] ?? portal.chassi, peca: 'Bateria', status: 'Pedido enviado' }),
    buscarStatusGarantiaFabrica: async () => null,
  } }),
]

type Db = typeof import('@/lib/db')
let db: Db['db']
let execRows: Db['execRows']
let transf: typeof import('@/app/(dashboard)/transferencias/actions')
let garantiasActions: typeof import('@/app/(dashboard)/garantias/actions')
let alterarStatusAction: typeof import('@/app/(dashboard)/estoque/[id]/actions')['alterarStatusAction']
let correcaoStatusAdminAction: typeof import('@/app/(dashboard)/admin/acoes/actions')['correcaoStatusAdminAction']
const s = { contaId: '', grupoId: '', lojaId: '', destinoId: '', cdId: '', modeloId: '', contaBId: '', grupoBId: '', lojaBId: '', mecanicoA: '', mecanicoB: '', grupoA2Id: '', mecanicoA2: '' }
const quem = { socio: {}, aux: {}, admin: {}, socioB: {}, auxB: {} } as Record<'socio' | 'aux' | 'admin' | 'socioB' | 'auxB', Record<string, unknown>>

const umaLinha = async (q: ReturnType<typeof sql>) => (await execRows(q))[0]

let chassis = 0
const novaMoto = async (status = 'montada', lojaId = s.lojaId) => (await umaLinha(sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade)
  values (${`${P}${++chassis}`}, ${s.modeloId}, ${lojaId}, 'CINZA', '1', ${status}, 'disponivel') returning id`)).id as string

const ultimoHistorico = (motoId: string) => umaLinha(sql`select status_anterior, status_novo, observacao, usuario_id
  from historico_estoque where moto_id = ${motoId} and tipo = 'mudanca_status' order by data desc limit 1`)

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  transf = await import('@/app/(dashboard)/transferencias/actions')
  garantiasActions = await import('@/app/(dashboard)/garantias/actions')
  ;({ alterarStatusAction } = await import('@/app/(dashboard)/estoque/[id]/actions'))
  ;({ correcaoStatusAdminAction } = await import('@/app/(dashboard)/admin/acoes/actions'))
  // As actions usam o db global: a semente é gravada e apagada no after.
  const base = await semearContaBase(db, { prefixo: P, nome: 'A', cnpj: '00000000089111' })
  const destino = await umaLinha(sql`insert into lojas (nome, cidade, endereco, grupo_id) values (${'Destino ' + P}, 'C', 'R', ${base.grupoId}) returning id`)
  const modelo = await umaLinha(sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max) values ('M', ${P}, 'autopropelido', '1000', 'hub', '32') returning id`)
  Object.assign(s, { contaId: base.contaId, grupoId: base.grupoId, lojaId: base.lojaId, destinoId: destino.id, modeloId: modelo.id, cdId: await semearCd(db, base.grupoId, 'CD ' + P) })
  const comum = { gruposAcesso: [base.grupoId], contaId: base.contaId, grupoLiberado: null }
  quem.socio = { ...comum, id: await semearUsuario(db, base, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true }), papel: 'admin_socio', lojaId: null }
  quem.aux = { ...comum, id: await semearUsuario(db, base, { papel: 'aux_adm', rotulo: 'aux' }), papel: 'aux_adm', lojaId: base.lojaId }
  quem.admin = { ...comum, id: await semearUsuario(db, base, { papel: 'admin_geral', rotulo: 'admin', semLoja: true }), papel: 'admin_geral', lojaId: null }
  const contaB = await semearContaBase(db, { prefixo: P, nome: 'B', cnpj: '00000000089112' })
  Object.assign(s, { contaBId: contaB.contaId, grupoBId: contaB.grupoId, lojaBId: contaB.lojaId })
  const comumB = { gruposAcesso: [contaB.grupoId], contaId: contaB.contaId, grupoLiberado: null }
  quem.socioB = { ...comumB, id: await semearUsuario(db, contaB, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true }), papel: 'admin_socio', lojaId: null }
  quem.auxB = { ...comumB, id: await semearUsuario(db, contaB, { papel: 'aux_adm', rotulo: 'aux' }), papel: 'aux_adm', lojaId: contaB.lojaId }
  s.mecanicoA = await semearUsuario(db, base, { papel: 'mecanico', rotulo: 'mec', nomeDoUsuario: 'Mecânico A', comConta: true })
  s.mecanicoB = await semearUsuario(db, contaB, { papel: 'mecanico', rotulo: 'mec', nomeDoUsuario: 'Mecânico B', comConta: true })
  // Outro grupo da Conta A: na persona do admin_rede com o grupo da A liberado, o mecânico daqui não vale.
  const a2 = await semearGrupo(db, base.contaId, { prefixo: P, nome: 'A2', cnpj: '00000000089113' })
  s.grupoA2Id = a2.grupoId
  s.mecanicoA2 = await semearUsuario(db, { ...base, ...a2, nome: 'A2' }, { papel: 'mecanico', rotulo: 'mec', nomeDoUsuario: 'Mecânico A2', comConta: true })
})

after(async () => {
  const motosDoTeste = sql`select id from motos where chassi like ${P + '%'}`
  await db.execute(sql`delete from transferencias where moto_id in (${motosDoTeste})`)
  await db.execute(sql`delete from garantias where moto_id in (${motosDoTeste})`)
  await db.execute(sql`delete from historico_estoque where moto_id in (${motosDoTeste})`)
  await db.execute(sql`delete from motos where chassi like ${P + '%'}`)
  await db.execute(sql`delete from modelos where modelo = ${P}`)
  await db.execute(sql`delete from usuarios where email like ${'%-' + P.toLowerCase() + '-%'}`)
  await db.execute(sql`update lojas set fabrica_email = null, fabrica_senha = null where id = ${s.lojaId}`)
  await db.execute(sql`delete from lojas where grupo_id in (${s.grupoId}, ${s.grupoBId}, ${s.grupoA2Id})`)
  await db.execute(sql`delete from grupos where id in (${s.grupoId}, ${s.grupoBId}, ${s.grupoA2Id})`)
  await db.execute(sql`delete from contas where id in (${s.contaId}, ${s.contaBId})`)
  for (const m of mocks) m.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

async function transferenciaPendente(motoId: string) {
  usuarioDaSessao = quem.socio
  assert.deepEqual(await transf.solicitarTransferenciaAction(motoId, s.destinoId), { ok: true, dados: undefined })
  return (await umaLinha(sql`select id from transferencias where moto_id = ${motoId} and status = 'pendente'`)).id as string
}

const estadoTransferencia = (id: string) => umaLinha(sql`
  select t.status, t.respondido_por, m.loja_id from transferencias t join motos m on m.id = t.moto_id where t.id = ${id}`)

test('aceitar transferência leva a moto para a loja de destino', async () => {
  const id = await transferenciaPendente(await novaMoto())
  assert.deepEqual(await transf.aceitarTransferenciaAction(id), { ok: true, dados: undefined })
  assert.deepEqual(await estadoTransferencia(id), { status: 'aceita', respondido_por: quem.socio.id, loja_id: s.destinoId })
})

test('recusar transferência deixa a moto na loja de origem, com a observação', async () => {
  const id = await transferenciaPendente(await novaMoto())
  await transf.recusarTransferenciaAction(id, 'sem espaço')
  assert.deepEqual(await estadoTransferencia(id), { status: 'recusada', respondido_por: quem.socio.id, loja_id: s.lojaId })
  assert.equal((await umaLinha(sql`select observacao from transferencias where id = ${id}`)).observacao, 'sem espaço')
})

test('aceitar de novo a transferência já aceita recusa com o motivo do banco e não muda nada', async () => {
  const id = await transferenciaPendente(await novaMoto())
  assert.deepEqual(await transf.aceitarTransferenciaAction(id), { ok: true, dados: undefined })
  await assert.rejects(transf.aceitarTransferenciaAction(id),
    (e: { cause?: { message?: string } }) => /não está pendente/.test(e.cause?.message ?? ''))
  assert.deepEqual(await estadoTransferencia(id), { status: 'aceita', respondido_por: quem.socio.id, loja_id: s.destinoId })
})

// Guarda: dentro da mesma Conta a frase de permissão segue valendo (a de outra Conta está mais abaixo).
test('aux_adm de outra loja da mesma Conta não aceita nem recusa a transferência: a frase de permissão de sempre', async () => {
  const id = await transferenciaPendente(await novaMoto())
  usuarioDaSessao = quem.aux
  assert.deepEqual(await transf.aceitarTransferenciaAction(id), { ok: false, erro: 'Sem permissão para responder transferência de outra loja' })
  await assert.rejects(transf.recusarTransferenciaAction(id, 'x'), { message: 'Sem permissão para responder transferência de outra loja' })
  assert.deepEqual(await estadoTransferencia(id), { status: 'pendente', respondido_por: null, loja_id: s.lojaId })
})

test('vendedor não aceita transferência: a frase de permissão volta como valor e a transferência segue pendente', async () => {
  const id = await transferenciaPendente(await novaMoto())
  usuarioDaSessao = { ...quem.aux, papel: 'vendedor' }
  assert.deepEqual(await transf.aceitarTransferenciaAction(id), { ok: false, erro: 'Sem permissão para aceitar transferência' })
  assert.deepEqual(await estadoTransferencia(id), { status: 'pendente', respondido_por: null, loja_id: s.lojaId })
})

test('encerrar garantia fecha a garantia e devolve a moto, com a data informada', async () => {
  const motoId = await novaMoto()
  usuarioDaSessao = quem.socio
  assert.deepEqual(await garantiasActions.abrirGarantiaAction({ motoId, descricao: 'bateria', dataInicio: '2026-11-05' }), { ok: true, dados: undefined })
  const g = await umaLinha(sql`select id, data_fim::text from garantias where moto_id = ${motoId}`)
  assert.equal(g.data_fim, '2026-12-05')
  await garantiasActions.encerrarGarantiaAction(g.id, 'trocada', '2026-11-10')
  assert.deepEqual(await umaLinha(sql`select g.status, g.data_encerramento::text, g.encerrada_por, m.status as moto
    from garantias g join motos m on m.id = g.moto_id where g.id = ${g.id}`),
  { status: 'encerrada', data_encerramento: '2026-11-10', encerrada_por: quem.socio.id, moto: 'disponivel' })
})

test('alterar status da moto grava o status e o histórico com quem mudou', async () => {
  const motoId = await novaMoto('montada')
  usuarioDaSessao = quem.aux
  await alterarStatusAction(motoId, 'em_garantia', 'barulho no motor')
  assert.equal((await umaLinha(sql`select status from motos where id = ${motoId}`)).status, 'em_garantia')
  assert.deepEqual(await ultimoHistorico(motoId),
    { status_anterior: 'montada', status_novo: 'em_garantia', observacao: 'barulho no motor', usuario_id: quem.aux.id })
})

test('guarda: montar a moto com mecânico da Conta grava o responsável, a data e o histórico com o nome', async () => {
  const motoId = await novaMoto('caixa')
  usuarioDaSessao = quem.aux
  await alterarStatusAction(motoId, 'montada', undefined, s.mecanicoA, '2026-11-10')
  assert.deepEqual(await umaLinha(sql`select status, responsavel_montagem_id, data_montagem::text, disponibilidade from motos where id = ${motoId}`),
    { status: 'montada', responsavel_montagem_id: s.mecanicoA, data_montagem: '2026-11-10', disponibilidade: 'disponivel' })
  assert.equal((await ultimoHistorico(motoId)).observacao, 'Mecânico responsável: Mecânico A')
})

const montadaCom = async (motoId: string) => umaLinha(sql`select status, responsavel_montagem_id from motos where id = ${motoId}`)

test('guarda: admin_geral (sem Conta) monta com mecânico da Conta da moto', async () => {
  const motoId = await novaMoto('caixa')
  usuarioDaSessao = { ...quem.admin, contaId: null, gruposAcesso: [] }
  await alterarStatusAction(motoId, 'montada', undefined, s.mecanicoA)
  assert.deepEqual(await montadaCom(motoId), { status: 'montada', responsavel_montagem_id: s.mecanicoA })
})

test('admin_rede na persona do grupo liberado: monta com mecânico dele; o de outro grupo da Conta dona recebe "não encontrado"', async () => {
  const persona = { id: quem.socioB.id, papel: 'admin_socio', papelReal: 'admin_rede', lojaId: null, contaId: s.contaId,
    gruposAcesso: [s.grupoId], gruposAprovacao: [], grupoLiberado: s.grupoId }
  usuarioDaSessao = persona
  const recusada = await novaMoto('caixa')
  await assert.rejects(alterarStatusAction(recusada, 'montada', undefined, s.mecanicoA2), { message: 'Mecânico não encontrado' })
  assert.deepEqual(await montadaCom(recusada), { status: 'caixa', responsavel_montagem_id: null })
  const montada = await novaMoto('caixa')
  await alterarStatusAction(montada, 'montada', undefined, s.mecanicoA)
  assert.deepEqual(await montadaCom(montada), { status: 'montada', responsavel_montagem_id: s.mecanicoA })
})

test('correção de status pelo admin grava o status e o histórico', async () => {
  const motoId = await novaMoto('montada')
  usuarioDaSessao = quem.admin
  await correcaoStatusAdminAction(motoId, 'caixa', 'montada por engano')
  assert.equal((await umaLinha(sql`select status from motos where id = ${motoId}`)).status, 'caixa')
  assert.deepEqual(await ultimoHistorico(motoId),
    { status_anterior: 'montada', status_novo: 'caixa', observacao: 'montada por engano', usuario_id: quem.admin.id })
})

// Conta B: a mesma frase de um id que não existe, e nada muda na Conta A.
describe('usuário de outra Conta', () => {
  const inexistente = '00000000-0000-4000-8000-000000000891'
  const recusaIgualAInexistente = async (agir: (id: string) => Promise<unknown>, id: string) => {
    // A frase vem da recusa devolvida como valor ({ ok: false, erro }) ou da lançada (message).
    const frase = async (alvo: string) => {
      try {
        const r = (await agir(alvo)) as { ok?: boolean; erro?: string } | undefined
        return r?.ok === false ? String(r.erro) : 'aceitou'
      } catch (e) { return (e as Error).message }
    }
    const paraInexistente = await frase(inexistente)
    assert.match(paraInexistente, /não encontrad[oa]$/)
    assert.equal(await frase(id), paraInexistente)
  }

  test('não aceita nem recusa transferência da Conta A', async () => {
    const id = await transferenciaPendente(await novaMoto())
    usuarioDaSessao = quem.socioB
    await recusaIgualAInexistente(alvo => transf.aceitarTransferenciaAction(alvo), id)
    await recusaIgualAInexistente(alvo => transf.recusarTransferenciaAction(alvo, 'x'), id)
    assert.deepEqual(await estadoTransferencia(id), { status: 'pendente', respondido_por: null, loja_id: s.lojaId })
  })

  // A frase de permissão ("outra loja") só vale dentro da Conta do aux_adm: a transferência da Conta A recebe a do id inexistente.
  test('aux_adm de outra Conta não aceita nem recusa transferência da Conta A: a mesma frase do id inexistente', async () => {
    const id = await transferenciaPendente(await novaMoto())
    usuarioDaSessao = quem.auxB
    await recusaIgualAInexistente(alvo => transf.aceitarTransferenciaAction(alvo), id)
    await recusaIgualAInexistente(alvo => transf.recusarTransferenciaAction(alvo, 'x'), id)
    assert.deepEqual(await estadoTransferencia(id), { status: 'pendente', respondido_por: null, loja_id: s.lojaId })
  })

  test('não encerra garantia da Conta A', async () => {
    const motoId = await novaMoto()
    usuarioDaSessao = quem.socio
    await garantiasActions.abrirGarantiaAction({ motoId, descricao: 'bateria', dataInicio: '2026-11-05' })
    const { id } = await umaLinha(sql`select id from garantias where moto_id = ${motoId}`)
    usuarioDaSessao = quem.socioB
    await recusaIgualAInexistente(alvo => garantiasActions.encerrarGarantiaAction(alvo, 'x'), id)
    assert.equal((await umaLinha(sql`select status from garantias where id = ${id}`)).status, 'ativa')
  })

  test('montagem com mecânico da Conta B: mesma frase de mecânico inexistente e a moto fica intacta', async () => {
    const motoId = await novaMoto('caixa')
    usuarioDaSessao = quem.aux
    await recusaIgualAInexistente(mec => alterarStatusAction(motoId, 'montada', undefined, mec), s.mecanicoB)
    assert.deepEqual(await umaLinha(sql`select status, responsavel_montagem_id, data_montagem, disponibilidade,
      (select count(*)::int from historico_estoque where moto_id = ${motoId}) as historicos from motos where id = ${motoId}`),
    { status: 'caixa', responsavel_montagem_id: null, data_montagem: null, disponibilidade: 'disponivel', historicos: 0 })
  })

  test('não muda o status de moto da Conta A', async () => {
    const motoId = await novaMoto('montada')
    usuarioDaSessao = quem.auxB
    await recusaIgualAInexistente(alvo => alterarStatusAction(alvo, 'em_garantia', 'x'), motoId)
    assert.equal((await umaLinha(sql`select status from motos where id = ${motoId}`)).status, 'montada')
  })
})

// Importação da fábrica: abre a garantia pelo mesmo caminho da abertura manual.
describe('importar garantias da fábrica', () => {
  const importar = async (motoId: string, numeroPedido: string) => {
    portal = { pedidos: [{ numeroPedido, dataAbertura: '2026-11-03', status: 'Pedido enviado' }],
      chassi: (await umaLinha(sql`select chassi from motos where id = ${motoId}`)).chassi, chassiPorPedido: {} }
    await db.execute(sql`update lojas set fabrica_email = 'loja@teste.invalid', fabrica_senha = 'senha' where id = ${s.lojaId}`)
    usuarioDaSessao = quem.aux
    return garantiasActions.importarGarantiasFabricaAction()
  }

  // O aux_adm da loja dada importa os pedidos: o falso do portal devolve o chassi de cada um.
  const importarComo = async (importador: { lojaId: string; usuario: Record<string, unknown> }, pedidos: { numero: string; chassi: string }[]) => {
    portal = {
      pedidos: pedidos.map(p => ({ numeroPedido: p.numero, dataAbertura: '2026-11-03', status: 'Pedido enviado' })),
      chassi: '',
      chassiPorPedido: Object.fromEntries(pedidos.map(p => [p.numero, p.chassi])),
    }
    await db.execute(sql`update lojas set fabrica_email = 'loja@teste.invalid', fabrica_senha = 'senha' where id = ${importador.lojaId}`)
    usuarioDaSessao = importador.usuario
    return garantiasActions.importarGarantiasFabricaAction()
  }

  // Duas motos da mesma conta, cada uma no seu pedido.
  const importarDuas = async (pedidos: { numero: string; motoId: string }[]) => {
    const chassiDe = async (motoId: string) => (await umaLinha(sql`select chassi from motos where id = ${motoId}`)).chassi as string
    return importarComo({ lojaId: s.lojaId, usuario: quem.aux }, await Promise.all(pedidos.map(async p => ({ numero: p.numero, chassi: await chassiDe(p.motoId) }))))
  }
  const garantiasDaMoto = async (motoId: string) => (await execRows(sql`select loja_id from garantias where moto_id = ${motoId}`)).map(g => g.loja_id)

  test('moto no CD não ganha garantia: sai em noCd, não conta como importada nem sem chassi, e a da loja entra', async () => {
    const noCd = await novaMoto('montada', s.cdId)
    const naLoja = await novaMoto('montada')
    const r = await importarDuas([{ numero: `${P}-3`, motoId: noCd }, { numero: `${P}-4`, motoId: naLoja }])
    const chassiDoCd = (await umaLinha(sql`select chassi from motos where id = ${noCd}`)).chassi
    assert.deepEqual(r.porLoja.map(l => [l.importadas, l.semChassi, l.erro, l.noCd]), [[1, 0, undefined, [chassiDoCd]]])
    assert.deepEqual(await garantiasDaMoto(noCd), [])
    assert.deepEqual(await garantiasDaMoto(naLoja), [s.lojaId])
    assert.equal((await umaLinha(sql`select status from motos where id = ${noCd}`)).status, 'montada')
  })

  test('depois de levar a moto do CD para a loja, a nova importação abre a garantia dela', async () => {
    const motoId = await novaMoto('montada', s.cdId)
    const chassi = (await umaLinha(sql`select chassi from motos where id = ${motoId}`)).chassi
    assert.deepEqual((await importarDuas([{ numero: `${P}-5`, motoId }])).porLoja.map(l => [l.importadas, l.noCd]), [[0, [chassi]]])
    await db.execute(sql`update motos set loja_id = ${s.lojaId} where id = ${motoId}`)
    assert.deepEqual((await importarDuas([{ numero: `${P}-5`, motoId }])).porLoja.map(l => [l.importadas, l.noCd]), [[1, []]])
    assert.deepEqual(await garantiasDaMoto(motoId), [s.lojaId])
  })

  test('o mesmo chassi em dois pedidos aparece uma vez só em noCd', async () => {
    const motoId = await novaMoto('montada', s.cdId)
    const chassi = (await umaLinha(sql`select chassi from motos where id = ${motoId}`)).chassi
    const r = await importarDuas([{ numero: `${P}-6`, motoId }, { numero: `${P}-7`, motoId }])
    assert.deepEqual(r.porLoja.map(l => [l.importadas, l.semChassi, l.noCd]), [[0, 0, [chassi]]])
  })

  // Isolamento: "no CD" diria à Conta B que o chassi existe na Conta A; a resposta é a do chassi que não existe.
  test('a Conta B com o chassi de moto do CD da Conta A no pedido recebe semChassi, igual a chassi inexistente: noCd vazio e nada gravado', async () => {
    const motoDoCdDeA = await novaMoto('montada', s.cdId)
    const chassiDeA = (await umaLinha(sql`select chassi from motos where id = ${motoDoCdDeA}`)).chassi as string
    const daContaB = { lojaId: s.lojaBId, usuario: quem.auxB }
    const doCdDeA = await importarComo(daContaB, [{ numero: `${P}-10`, chassi: chassiDeA }])
    const inexistente = await importarComo(daContaB, [{ numero: `${P}-11`, chassi: `${P}INEXISTENTE` }])
    assert.deepEqual(doCdDeA.porLoja.map(l => [l.importadas, l.semChassi, l.erro, l.noCd]), [[0, 1, undefined, []]])
    assert.deepEqual(doCdDeA, inexistente)
    assert.deepEqual(await garantiasDaMoto(motoDoCdDeA), [])
    assert.equal((await umaLinha(sql`select status from motos where id = ${motoDoCdDeA}`)).status, 'montada')
    assert.equal((await umaLinha(sql`select count(*)::int as n from garantias where numero_pedido_fabrica in (${`${P}-10`}, ${`${P}-11`})`)).n, 0)
  })

  test('falha numa moto da conta: o resultado com erro leva também os chassis do CD já vistos', async () => {
    const noCd = await novaMoto('montada', s.cdId)
    const reservada = await novaMoto('reservada')
    const chassi = (await umaLinha(sql`select chassi from motos where id = ${noCd}`)).chassi
    const r = await importarDuas([{ numero: `${P}-8`, motoId: noCd }, { numero: `${P}-9`, motoId: reservada }])
    assert.deepEqual(r.porLoja.map(l => [l.importadas, l.erro, l.noCd]), [[0, 'Garantia não pode ser aberta para moto com status "reservada"', [chassi]]])
  })

  test('abre a garantia da moto do pedido, com prazo de 30 dias', async () => {
    const motoId = await novaMoto('montada')
    const r = await importar(motoId, `${P}-1`)
    assert.deepEqual(r.porLoja.map(l => [l.importadas, l.semChassi, l.erro]), [[1, 0, undefined]])
    assert.deepEqual(await umaLinha(sql`select g.loja_id, g.descricao, g.data_inicio::text, g.data_fim::text, g.status, m.status as moto
      from garantias g join motos m on m.id = g.moto_id where g.numero_pedido_fabrica = ${P + '-1'}`),
    { loja_id: s.lojaId, descricao: 'Bateria', data_inicio: '2026-11-03', data_fim: '2026-12-03', status: 'ativa', moto: 'em_garantia' })
  })

  // Caixa e em transporte o servidor recusa antes, com frase própria (#9); o legado 'reservada' só o banco recusa.
  test('recusa do banco chega à tela com o motivo, sem a consulta nem os ids', async () => {
    const motoId = await novaMoto('reservada')
    const r = await importar(motoId, `${P}-2`)
    assert.deepEqual(r.porLoja.map(l => [l.importadas, l.erro]), [[0, 'Garantia não pode ser aberta para moto com status "reservada"']])
  })
})
