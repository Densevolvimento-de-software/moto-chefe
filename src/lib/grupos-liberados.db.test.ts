// Teste de banco: roda contra o Postgres descartável do CI (job `banco` do ci.yml).
// Como montar local: ver o cabeçalho de src/lib/efetivar-pedido.db.test.ts.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { semearAdesao, semearLoja } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Liberados = typeof import('@/lib/grupos-liberados')
type Conta = typeof import('@/lib/conta')
type Agendamento = typeof import('@/lib/agendamento-do-usuario')
type Vinculos = typeof import('@/lib/vinculos-da-conta')
type Vendedor = typeof import('@/lib/vendedor-da-conta')
type Chassi = typeof import('@/lib/busca-chassi')
let db: Db['db']
let gruposLiberadosVivos: Liberados['gruposLiberadosVivos']
let usuarioDaRede: Liberados['usuarioDaRede']
let lojasDoEscopo: Conta['lojasDoEscopo']
let grupoNoEscopo: Conta['grupoNoEscopo']
let clientesDoEscopo: Conta['clientesDoEscopo']
let agendamentoDoUsuario: Agendamento['agendamentoDoUsuario']
let conferirVinculosDaConta: Vinculos['conferirVinculosDaConta']
let vendedorDaConta: Vendedor['vendedorDaConta']
let motoDaContaPorChassi: Chassi['motoDaContaPorChassi']
let chassisNasMotos: Chassi['chassisNasMotos']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ gruposLiberadosVivos, usuarioDaRede } = await import('@/lib/grupos-liberados'))
  ;({ lojasDoEscopo, grupoNoEscopo, clientesDoEscopo } = await import('@/lib/conta'))
  ;({ agendamentoDoUsuario } = await import('@/lib/agendamento-do-usuario'))
  ;({ conferirVinculosDaConta } = await import('@/lib/vinculos-da-conta'))
  ;({ vendedorDaConta } = await import('@/lib/vendedor-da-conta'))
  ;({ motoDaContaPorChassi, chassisNasMotos } = await import('@/lib/busca-chassi'))
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}

type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
const linha = async (tx: Tx, q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: { id: string }[] }).rows[0]

// Conta dona com o grupo liberado e outro grupo; Conta do admin_rede; terceira Conta.
async function cenario(tx: Tx) {
  const modelo = await linha(tx, sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max) values ('M', 'R517', 'autopropelido', '1000', 'hub', '32') returning id`)
  const grupoComLoja = async (conta: string, nome: string, cnpj: string) => {
    const g = await linha(tx, sql`insert into grupos (nome, cnpj, conta_id) values (${nome}, ${cnpj}, ${conta}) returning id`)
    const l = await linha(tx, sql`insert into lojas (nome, cidade, endereco, grupo_id) values (${'Loja ' + nome}, 'C', 'R', ${g.id}) returning id`)
    const ag = await linha(tx, sql`insert into agendamentos (loja_id, cliente_nome, cliente_fone, tipo_servico, data_hora_inicio)
      values (${l.id}, 'Cliente', '35999990000', 'Freios', '2026-11-03T13:00:00Z') returning id`)
    const chassi = 'R517' + cnpj
    const moto = await linha(tx, sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade)
      values (${chassi}, ${modelo.id}, ${l.id}, 'CINZA', '1', 'vendida', 'vendida') returning id`)
    const mecanico = await linha(tx, sql`insert into usuarios (id, nome, email, papel, loja_id, conta_id)
      values (gen_random_uuid(), 'Mecânico', ${'mec-517-' + cnpj + '@teste.invalid'}, 'mecanico', ${l.id}, ${conta}) returning id`)
    const os = await linha(tx, sql`insert into ordens_servico (loja_id, aberta_por, descricao) values (${l.id}, ${mecanico.id}, 'OS 517') returning id`)
    const cliente = await linha(tx, sql`insert into clientes (nome, cpf_cnpj, conta_id) values ('Cliente', ${cnpj}, ${conta}) returning id`)
    await tx.execute(sql`update agendamentos set cliente_id = ${cliente.id} where id = ${ag.id}`)
    return { grupo: g.id, loja: l.id, ag: ag.id, chassi, moto: moto.id, mecanico: mecanico.id, os: os.id, cliente: cliente.id }
  }
  const dona = await linha(tx, sql`insert into contas (nome) values ('Conta dona') returning id`)
  const rede = await linha(tx, sql`insert into contas (nome) values ('Conta da rede') returning id`)
  const terceira = await linha(tx, sql`insert into contas (nome) values ('Terceira') returning id`)
  const liberado = await grupoComLoja(dona.id, 'Liberado', '00000000000191')
  const irmao = await grupoComLoja(dona.id, 'Irmão', '00000000000272')
  const casa = await grupoComLoja(rede.id, 'Casa', '00000000000353')
  const deFora = await grupoComLoja(terceira.id, 'De fora', '00000000000434')
  const socioDona = await linha(tx, sql`insert into usuarios (id, nome, email, papel, conta_id)
    values (gen_random_uuid(), 'Sócio da dona', 'socio-dona-517@teste.invalid', 'admin_socio', ${dona.id}) returning id`)
  const geral = await linha(tx, sql`insert into usuarios (id, nome, email, papel) values (gen_random_uuid(), 'Geral', 'geral-517@teste.invalid', 'admin_geral') returning id`)
  const redeUsuario = await linha(tx, sql`insert into usuarios (id, nome, email, papel, loja_id, conta_id)
    values (gen_random_uuid(), 'Rede', 'rede-517@teste.invalid', 'admin_rede', ${casa.loja}, ${rede.id}) returning id`)
  await tx.execute(sql`insert into grupos_liberados (usuario_id, grupo_id, liberado_por) values (${redeUsuario.id}, ${liberado.grupo}, ${geral.id})`)
  const cadastro = { papel: 'admin_rede' as const, lojaId: casa.loja, contaId: rede.id, gruposAcesso: [] as string[], gruposAprovacao: [] as string[] }
  return { socioDona: socioDona.id, dona: dona.id, rede: rede.id, liberado, irmao, casa, deFora, usuarioId: redeUsuario.id, cadastro }
}

test('admin_rede no grupo liberado vê só ele: nem o outro grupo da Conta dona, nem outra Conta', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const vivos = await gruposLiberadosVivos(c.usuarioId, new Date('2026-10-29T12:00:00Z'), tx)
    assert.deepEqual(vivos, [{ grupoId: c.liberado.grupo, contaId: c.dona }])

    const persona = usuarioDaRede(c.cadastro, vivos, c.liberado.grupo)
    assert.equal(persona.contaId, c.dona, 'dados da Conta dona')

    const lojas = (await tx.select().from(lojasDoEscopo(persona).as('l'))).map(l => l.id)
    assert.deepEqual(lojas, [c.liberado.loja], 'só a loja do grupo liberado')

    assert.equal(await grupoNoEscopo(c.liberado.grupo, persona, tx), true)
    assert.equal(await grupoNoEscopo(c.irmao.grupo, persona, tx), false, 'outro grupo da Conta dona')
    assert.equal(await grupoNoEscopo(c.deFora.grupo, persona, tx), false, 'outra Conta')
    assert.equal(await grupoNoEscopo(c.casa.grupo, persona, tx), false, 'a própria Conta fica fora da persona')

    assert.ok(await agendamentoDoUsuario(persona, c.liberado.ag, tx), 'registro do grupo liberado')
    assert.equal(await agendamentoDoUsuario(persona, c.irmao.ag, tx), null, 'registro do outro grupo da Conta dona')
    assert.equal(await agendamentoDoUsuario(persona, c.deFora.ag, tx), null, 'registro de outra Conta')
    assert.equal(await agendamentoDoUsuario(persona, c.casa.ag, tx), null, 'registro da própria Conta, na persona')
    throw new Desfazer()
  }), Desfazer)
})

test('admin_rede na própria Conta não lê registro do grupo liberado nem da Conta dona', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const vivos = await gruposLiberadosVivos(c.usuarioId, new Date('2026-10-29T12:00:00Z'), tx)
    const emCasa = usuarioDaRede(c.cadastro, vivos, c.casa.grupo)
    assert.equal(emCasa.contaId, c.rede)
    assert.ok(await agendamentoDoUsuario(emCasa, c.casa.ag, tx))
    assert.equal(await agendamentoDoUsuario(emCasa, c.liberado.ag, tx), null)
    assert.equal(await agendamentoDoUsuario(emCasa, c.irmao.ag, tx), null)
    throw new Desfazer()
  }), Desfazer)
})

test('revogar corta na hora; grupo bloqueado por mensalidade também', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const agora = new Date('2026-10-29T12:00:00Z')
    await tx.execute(sql`insert into mensalidades (grupo_id, competencia, valor, vencimento) values (${c.liberado.grupo}, '2026-01', 499, '2026-01-10')`)
    assert.deepEqual(await gruposLiberadosVivos(c.usuarioId, agora, tx), [], 'bloqueado')
    await tx.execute(sql`delete from mensalidades where grupo_id = ${c.liberado.grupo}`)
    assert.equal((await gruposLiberadosVivos(c.usuarioId, agora, tx)).length, 1)

    await tx.execute(sql`update grupos_liberados set revogado_em = now() where usuario_id = ${c.usuarioId}`)
    const vivos = await gruposLiberadosVivos(c.usuarioId, agora, tx)
    assert.deepEqual(vivos, [], 'revogado')
    const semPersona = usuarioDaRede(c.cadastro, vivos, c.liberado.grupo)
    assert.equal(semPersona.contaId, c.rede)
    assert.equal(await agendamentoDoUsuario(semPersona, c.liberado.ag, tx), null)
    throw new Desfazer()
  }), Desfazer)
})

// Mensalidade por loja (#704): o acesso liberado cai pela mesma regra do sócio (`deveCairNaTela`), só com a mensalidade. Até a 0257
// o grupo tem uma ficha só: a loja do cenário (A) é a que paga, e a B só tem cobrança.
async function grupoLiberadoComDuasLojas(tx: Tx) {
  const c = await cenario(tx)
  const lojaB = (await linha(tx, sql`insert into lojas (nome, cidade, endereco, grupo_id) values ('Loja B Liberado', 'C', 'R', ${c.liberado.grupo}) returning id`)).id
  await semearAdesao(tx, { prefixo: 'LIB517', nome: 'Liberado', grupoId: c.liberado.grupo }, { lojaId: c.liberado.loja })
  const abrir = (loja: string, competencia: string, vencimento: string, tipo = 'mensalidade') => tx.execute(sql`
    insert into mensalidades (grupo_id, loja_id, tipo, competencia, valor, vencimento)
    values (${c.liberado.grupo}, ${loja}, ${tipo}, ${tipo === 'adesao' ? null : competencia}, 499, ${vencimento})`)
  return { ...c, lojaA: c.liberado.loja, lojaB, abrir }
}

test('grupo liberado com duas lojas: uma bloqueada e a outra que paga em dia, o acesso segue; as duas bloqueadas, cai', async () => {
  await assert.rejects(db.transaction(async tx => {
    const g = await grupoLiberadoComDuasLojas(tx)
    const agora = new Date('2026-10-29T12:00:00Z')
    await g.abrir(g.lojaB, '2026-01', '2026-01-10')
    assert.deepEqual((await gruposLiberadosVivos(g.usuarioId, agora, tx)).map(l => l.grupoId), [g.liberado.grupo], 'B bloqueada, A em dia')
    await g.abrir(g.lojaA, '2026-02', '2026-01-10')
    assert.deepEqual(await gruposLiberadosVivos(g.usuarioId, agora, tx), [], 'as duas bloqueadas')
    throw new Desfazer()
  }), Desfazer)
})

test('grupo liberado: a adesão aberta, da loja nova ou da que paga, não derruba o acesso, e a mensalidade no 5º dia também não', async () => {
  await assert.rejects(db.transaction(async tx => {
    const g = await grupoLiberadoComDuasLojas(tx)
    const agora = new Date('2026-10-29T12:00:00Z')
    const vivos = async () => (await gruposLiberadosVivos(g.usuarioId, agora, tx)).length
    await g.abrir(g.lojaB, '', '2026-10-29', 'adesao')
    assert.equal(await vivos(), 1, 'adesão da loja B')
    // Só a adesão da loja que paga: antes de ser por loja ela também não derrubava, e continua assim (a mensalidade é que conta).
    await tx.execute(sql`delete from mensalidades where grupo_id = ${g.liberado.grupo}`)
    await g.abrir(g.lojaA, '', '2026-10-29', 'adesao')
    assert.equal(await vivos(), 1, 'adesão da loja A, a que paga')
    await g.abrir(g.lojaA, '2026-09', '2026-10-24')
    assert.equal(await vivos(), 1, 'mensalidade da loja A no 5º dia, com a adesão aberta')
    throw new Desfazer()
  }), Desfazer)
})

test('clientes na persona: só os que movimentaram no grupo liberado (provisório, decisão do Luis)', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const doLiberado = await linha(tx, sql`insert into clientes (nome, cpf_cnpj, conta_id) values ('Do liberado', '52998224725', ${c.dona}) returning id`)
    const doIrmao = await linha(tx, sql`insert into clientes (nome, cpf_cnpj, conta_id) values ('Do irmão', '11144477735', ${c.dona}) returning id`)
    await tx.execute(sql`update agendamentos set cliente_id = ${doLiberado.id} where id = ${c.liberado.ag}`)
    await tx.execute(sql`update agendamentos set cliente_id = ${doIrmao.id} where id = ${c.irmao.ag}`)
    const vivos = await gruposLiberadosVivos(c.usuarioId, new Date('2026-10-29T12:00:00Z'), tx)
    const persona = usuarioDaRede(c.cadastro, vivos, c.liberado.grupo)
    const { clientes } = await import('@/lib/db/schema')
    const vistos = (await tx.select({ id: clientes.id }).from(clientes).where(clientesDoEscopo(persona.contaId!, persona))).map(r => r.id)
    assert.deepEqual(vistos, [doLiberado.id])
    throw new Desfazer()
  }), Desfazer)
})

test('gravação na persona: vínculo, vendedor e chassi só do grupo liberado', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const g = c.liberado.grupo
    const ok = { motoId: c.liberado.moto, clienteId: c.liberado.cliente, osId: c.liberado.os, mecanicoId: c.liberado.mecanico, novaLojaId: c.liberado.loja }
    await conferirVinculosDaConta(c.liberado.loja, ok, g, tx)
    for (const [campo, msg] of [['motoId', /Moto/], ['clienteId', /Cliente/], ['osId', /OS/], ['mecanicoId', /Mecânico/], ['novaLojaId', /Loja/]] as const) {
      const doIrmao = { [campo]: (c.irmao as Record<string, string>)[campo === 'motoId' ? 'moto' : campo === 'clienteId' ? 'cliente' : campo === 'osId' ? 'os' : campo === 'mecanicoId' ? 'mecanico' : 'loja'] }
      await assert.rejects(conferirVinculosDaConta(c.liberado.loja, doIrmao, g, tx), msg, `${campo} do outro grupo da Conta dona`)
    }
    await assert.rejects(conferirVinculosDaConta(c.liberado.loja, { mecanicoId: c.socioDona }, g, tx), /Mecânico/, 'sócio só com conta_id da Conta dona')
    await assert.rejects(conferirVinculosDaConta(c.liberado.loja, { motoId: c.deFora.moto }, g, tx), /Moto/, 'outra Conta')
    // Fora da persona a regra da Conta continua: o outro grupo da mesma Conta serve.
    await conferirVinculosDaConta(c.liberado.loja, { motoId: c.irmao.moto, mecanicoId: c.socioDona }, null, tx)

    assert.equal(await vendedorDaConta(c.liberado.mecanico, c.liberado.loja, g, tx), true)
    assert.equal(await vendedorDaConta(c.irmao.mecanico, c.liberado.loja, g, tx), false, 'vendedor do outro grupo da Conta dona')
    assert.equal(await vendedorDaConta(c.socioDona, c.liberado.loja, g, tx), false, 'sócio só com conta_id')
    assert.equal(await vendedorDaConta(c.deFora.mecanico, c.liberado.loja, g, tx), false, 'outra Conta')

    // Usuário de outra Conta não trabalha no grupo liberado, qualquer que seja o cadastro dele.
    const deOutraConta = await linha(tx, sql`insert into usuarios (id, nome, email, papel, loja_id, conta_id, grupos_acesso)
      values (gen_random_uuid(), 'Fora', 'fora-517@teste.invalid', 'mecanico', ${c.deFora.loja}, (select conta_id from grupos where id = ${c.deFora.grupo}), array[${g}]::uuid[]) returning id`)
    assert.equal(await vendedorDaConta(deOutraConta.id, c.liberado.loja, g, tx), false, 'outra Conta, outro cadastro')
    await assert.rejects(conferirVinculosDaConta(c.liberado.loja, { mecanicoId: deOutraConta.id }, g, tx), /Mecânico não encontrado/, 'mecânico de outra Conta, outro cadastro')

    assert.equal((await motoDaContaPorChassi(c.liberado.chassi, c.dona, g, tx))?.chassi, c.liberado.chassi)
    assert.equal(await motoDaContaPorChassi(c.irmao.chassi, c.dona, g, tx), null, 'chassi do outro grupo da Conta dona')
    assert.equal(await motoDaContaPorChassi(c.deFora.chassi, c.dona, g, tx), null, 'chassi de outra Conta')
    assert.deepEqual(await chassisNasMotos([c.liberado.chassi, c.irmao.chassi, c.deFora.chassi], c.dona, g, tx), [c.liberado.chassi])
    throw new Desfazer()
  }), Desfazer)
})

test('aprovar: na persona só no grupo liberado; fora dela, nunca no grupo liberado', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const { aprovaEmGrupoExtra } = await import('@/lib/aprovacao-permissao')
    const vivos = await gruposLiberadosVivos(c.usuarioId, new Date('2026-10-29T12:00:00Z'), tx)
    const aprovador = (u: ReturnType<typeof usuarioDaRede>) => ({ ...u, email: 'rede-517@teste.invalid', aprovaPagamentoSensivel: false })
    const comAprovacao = { ...c.cadastro, gruposAprovacao: [c.liberado.grupo] }
    const persona = aprovador(usuarioDaRede(comAprovacao, vivos, c.liberado.grupo))
    const pode = async (u: typeof persona, grupoId: string) => (await grupoNoEscopo(grupoId, u, tx)) && aprovaEmGrupoExtra(u, grupoId)
    assert.equal(await pode(persona, c.liberado.grupo), true, 'aprovação marcada no grupo liberado')
    assert.equal(await pode(aprovador(usuarioDaRede(c.cadastro, vivos, c.liberado.grupo)), c.liberado.grupo), false, 'sem marcar, não aprova')
    assert.equal(await pode(persona, c.irmao.grupo), false, 'outro grupo da Conta dona')
    const emCasa = aprovador(usuarioDaRede(comAprovacao, vivos, c.casa.grupo))
    assert.equal(await pode(emCasa, c.liberado.grupo), false, 'fora da persona')
    throw new Desfazer()
  }), Desfazer)
})

test('usuários na persona: gerencia só quem é do grupo liberado (decisão do Luis, 31/10)', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const { ehGestorDeUsuarios, recusaDaGravacao } = await import('@/lib/gestao-usuarios')
    const { listarUsuariosGerenciaveis } = await import('@/lib/usuarios-gerenciaveis')
    const { gruposVisiveis } = await import('@/lib/acesso-grupo')
    const persona = usuarioDaRede(c.cadastro, await gruposLiberadosVivos(c.usuarioId, new Date('2026-10-29T12:00:00Z'), tx), c.liberado.grupo)
    assert.equal(ehGestorDeUsuarios(persona), true)

    // Gestor montado à mão, nos moldes do gestorDaSessao (que depende de next/headers): prova a
    // regra de alcance, não a montagem real da sessão.
    const todos = [c.liberado, c.irmao, c.casa, c.deFora].map(g => ({ id: g.grupo, contaId: g === c.casa ? c.rede : g === c.deFora ? 'outra' : c.dona }))
    const visiveis = gruposVisiveis(persona, null, todos)
    assert.deepEqual(visiveis, [c.liberado.grupo])
    const gestor = { id: c.usuarioId, papel: persona.papel, gruposVisiveis: visiveis, gruposAprovacao: persona.gruposAprovacao, itensLiberaveis: [], aprovaPagamentoSensivel: false }

    const misto = await linha(tx, sql`insert into usuarios (id, nome, email, papel, loja_id, grupos_acesso)
      values (gen_random_uuid(), 'Misto', 'misto-517@teste.invalid', 'vendedor', ${c.liberado.loja}, ${sql.param([c.irmao.grupo])}::uuid[]) returning id`)
    const lista = (await listarUsuariosGerenciaveis(gestor, c.dona, tx)).map(u => u.id)
    assert.ok(lista.includes(c.liberado.mecanico), 'funcionário do grupo liberado')
    assert.ok(!lista.includes(c.irmao.mecanico), 'outro grupo da Conta dona')
    assert.ok(!lista.includes(misto.id), 'quem também tem grupo não liberado')
    assert.ok(!lista.includes(c.casa.mecanico), 'a própria Conta fica fora da persona')
    assert.ok(!lista.includes(c.deFora.mecanico), 'outra Conta')
    assert.ok(!lista.includes(c.socioDona), 'sócio da Conta dona')

    const novo = (grupoDaLoja: string) => ({ papel: 'vendedor', grupoDaLoja, gruposAcesso: [], gruposAprovacao: [], modulosExtras: [], modulosBloqueados: [], aprovaPagamentoSensivel: false, ativo: true })
    assert.equal(recusaDaGravacao(gestor, null, novo(c.liberado.grupo)), null, 'cria no grupo liberado')
    assert.ok(recusaDaGravacao(gestor, null, novo(c.irmao.grupo)), 'não cria em outro grupo da Conta dona')
    assert.ok(recusaDaGravacao(gestor, null, novo(c.casa.grupo)), 'não cria na própria Conta pela persona')
    assert.ok(recusaDaGravacao(gestor, { ...novo(c.irmao.grupo), id: c.irmao.mecanico }, novo(c.liberado.grupo)), 'não edita quem é de fora')
    assert.ok(recusaDaGravacao(gestor, null, { ...novo(c.liberado.grupo), gruposAcesso: [c.irmao.grupo] }), 'não dá acesso a grupo não liberado')
    throw new Desfazer()
  }), Desfazer)
})

test('venda na persona com CPF de outro grupo da Conta dona: não toca nem liga o cadastro de fora (decisão do Luis, 31/10)', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const { clientes } = await import('@/lib/db/schema')
    const persona = usuarioDaRede(c.cadastro, await gruposLiberadosVivos(c.usuarioId, new Date('2026-10-29T12:00:00Z'), tx), c.liberado.grupo)
    // Mesmo upsert da venda (criarVendaTx): prova a regra do setWhere, não a action inteira.
    const upsert = (cpf: string, escopo: { contaId: string; grupoLiberado: string | null }) =>
      tx.insert(clientes).values({ nome: 'Novo nome', cpfCnpj: cpf, contaId: c.dona })
        .onConflictDoUpdate({ target: [clientes.contaId, clientes.cpfCnpj], set: { nome: sql`excluded.nome` }, setWhere: clientesDoEscopo(c.dona, escopo) })
        .returning({ id: clientes.id })
    const nome = async (id: string) => (await tx.execute(sql`select nome as id from clientes where id = ${id}`) as unknown as { rows: { id: string }[] }).rows[0].id

    assert.deepEqual(await upsert('00000000000272', persona), [], 'cadastro do grupo irmão não volta para ligar à venda')
    assert.equal(await nome(c.irmao.cliente), 'Cliente', 'nem é sobrescrito')
    assert.deepEqual(await upsert('00000000000191', persona), [{ id: c.liberado.cliente }], 'cliente do grupo liberado se atualiza')
    assert.equal(await nome(c.liberado.cliente), 'Novo nome')
    assert.equal((await upsert('11144477735', persona)).length, 1, 'CPF novo vira cadastro')
    assert.deepEqual(await upsert('00000000000272', { contaId: c.dona, grupoLiberado: null }), [{ id: c.irmao.cliente }], 'fora da persona, a Conta inteira como antes')
    throw new Desfazer()
  }), Desfazer)
})

test('cadastro de cliente na persona: CPF do grupo liberado e de outro grupo da Conta dona dão a mesma resposta', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const { cadastrarCliente } = await import('@/lib/cliente-cadastro')
    const persona = usuarioDaRede(c.cadastro, await gruposLiberadosVivos(c.usuarioId, new Date('2026-10-29T12:00:00Z'), tx), c.liberado.grupo)
    const erro = async (escopo: { contaId: string; grupoLiberado: string | null }, cpf: string) => {
      try {
        await tx.transaction(sp => cadastrarCliente(sp, escopo, { nome: 'X', tipoPessoa: 'fisica', sexo: 'nao_identificado', cpfCnpj: cpf }))
        return null
      } catch (e) { return e instanceof Error ? e.message : String(e) }
    }
    const escopo = { contaId: c.dona, grupoLiberado: persona.grupoLiberado }
    const doLiberado = await erro(escopo, '00000000000191')
    const doIrmao = await erro(escopo, '00000000000272')
    assert.ok(doIrmao, 'recusa')
    assert.equal(doIrmao, doLiberado, 'mesma frase: não revela que o CPF existe em outro grupo')
    assert.doesNotMatch(doIrmao!, /já cadastrad|grupo/i)
    assert.equal(await erro({ contaId: c.dona, grupoLiberado: null }, '00000000000272'), 'CPF/CNPJ já cadastrado', 'fora da persona, como antes')
    assert.equal(await erro(escopo, '52998224725'), null, 'CPF novo entra')
    throw new Desfazer()
  }), Desfazer)
})

test('edição de cliente na persona: CPF repetido dá a frase neutra; cliente do grupo irmão recebe a mesma frase de id inexistente', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const { atualizarCliente, CPF_RECUSADO_NA_PERSONA } = await import('@/lib/cliente-cadastro')
    const persona = usuarioDaRede(c.cadastro, await gruposLiberadosVivos(c.usuarioId, new Date('2026-10-29T12:00:00Z'), tx), c.liberado.grupo)
    const escopo = { contaId: c.dona, grupoLiberado: persona.grupoLiberado }
    const erro = async (id: string, dados: { nome?: string; cpfCnpj?: string }) => {
      try {
        await tx.transaction(sp => atualizarCliente(sp, escopo, id, dados))
        return null
      } catch (e) { return e instanceof Error ? e.message : String(e) }
    }
    const cadastro = async (id: string) =>
      ((await tx.execute(sql`select nome, cpf_cnpj from clientes where id = ${id}`)) as unknown as { rows: { nome: string; cpf_cnpj: string }[] }).rows[0]

    assert.equal(await erro(c.liberado.cliente, { cpfCnpj: '00000000000272' }), CPF_RECUSADO_NA_PERSONA, 'CPF de cliente do grupo irmão: frase neutra')
    assert.equal((await cadastro(c.liberado.cliente)).cpf_cnpj, '00000000000191', 'o CPF não muda')
    assert.equal(await erro(c.irmao.cliente, { nome: 'Invasor' }), 'Cliente não encontrado')
    assert.equal(await erro('00000000-0000-0000-0000-000000000000', { nome: 'Invasor' }), 'Cliente não encontrado', 'mesma frase de id inexistente')
    assert.equal((await cadastro(c.irmao.cliente)).nome, 'Cliente', 'o cliente do grupo irmão não muda')
    assert.equal(await erro(c.liberado.cliente, { nome: 'Novo nome' }), null, 'cliente do grupo liberado se edita')
    assert.equal((await cadastro(c.liberado.cliente)).nome, 'Novo nome')
    throw new Desfazer()
  }), Desfazer)
})

test('persona acima do sócio: edita e desativa o admin_socio do grupo liberado; não alcança sócio com grupo de fora, admin_geral nem admin_rede (decisão do Luis)', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const { recusaDaGravacao, podeGerenciar } = await import('@/lib/gestao-usuarios')
    const { listarUsuariosGerenciaveis, cadastroAtual } = await import('@/lib/usuarios-gerenciaveis')
    const { gruposVisiveis } = await import('@/lib/acesso-grupo')
    const persona = usuarioDaRede(c.cadastro, await gruposLiberadosVivos(c.usuarioId, new Date('2026-10-29T12:00:00Z'), tx), c.liberado.grupo)
    const todos = [c.liberado, c.irmao, c.casa, c.deFora].map(g => ({ id: g.grupo, contaId: g === c.casa ? c.rede : g === c.deFora ? 'outra' : c.dona }))
    // Gestor montado à mão, nos moldes do gestorDaSessao (que depende de next/headers).
    const gestor = { id: c.usuarioId, papel: persona.papel, gruposVisiveis: gruposVisiveis(persona, null, todos), gruposAprovacao: persona.gruposAprovacao, itensLiberaveis: [], aprovaPagamentoSensivel: false }

    const novo = async (papel: string, email: string, lojaId: string | null, acesso: string[] = []) =>
      (await linha(tx, sql`insert into usuarios (id, nome, email, papel, loja_id, conta_id, grupos_acesso)
        values (gen_random_uuid(), ${email}, ${email + '@teste.invalid'}, ${papel}, ${lojaId}, ${c.dona}, ${sql.param(acesso)}::uuid[]) returning id`)).id
    const socio = await novo('admin_socio', 'socio-liberado-517', c.liberado.loja)
    const socioMisto = await novo('admin_socio', 'socio-misto-517', c.liberado.loja, [c.irmao.grupo])
    const geral = await novo('admin_geral', 'geral-no-liberado-517', c.liberado.loja)
    const outraRede = await novo('admin_rede', 'rede-no-liberado-517', c.liberado.loja)

    const lista = (await listarUsuariosGerenciaveis(gestor, c.dona, tx)).map(u => u.id)
    assert.ok(lista.includes(socio), 'sócio do grupo liberado')
    for (const [id, quem] of [[socioMisto, 'sócio com grupo de fora'], [geral, 'admin_geral'], [outraRede, 'admin_rede']] as const) {
      assert.ok(!lista.includes(id), quem)
    }

    const antes = (await cadastroAtual(socio, tx, c.dona))!
    assert.equal(recusaDaGravacao(gestor, antes, { ...antes, ativo: false }), null, 'desativa o sócio')
    assert.equal(recusaDaGravacao(gestor, antes, { ...antes, papel: 'aux_adm' }), null, 'troca o papel do sócio')
    assert.equal(recusaDaGravacao(gestor, antes, antes), null, 'edita (inclusive a senha, que vai junto da edição)')
    assert.ok(recusaDaGravacao(gestor, antes, { ...antes, papel: 'admin_rede' }), 'não promove a admin_rede')
    for (const id of [socioMisto, geral, outraRede]) {
      const cad = (await cadastroAtual(id, tx, c.dona))!
      assert.equal(podeGerenciar(gestor, cad), false)
      assert.ok(recusaDaGravacao(gestor, cad, { ...cad, ativo: false }), 'não desativa quem está fora do alcance')
    }
    throw new Desfazer()
  }), Desfazer)
})

test('Entrada (#488): na persona, o admin_rede libera para aux_adm do grupo liberado, não de outro grupo da Conta dona', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const { recusaDaGravacao } = await import('@/lib/gestao-usuarios')
    const { gruposVisiveis } = await import('@/lib/acesso-grupo')
    const { itensVisiveis } = await import('@/lib/navegacao')
    const persona = usuarioDaRede(c.cadastro, await gruposLiberadosVivos(c.usuarioId, new Date('2026-10-29T12:00:00Z'), tx), c.liberado.grupo)
    const todos = [c.liberado, c.irmao, c.casa, c.deFora].map(g => ({ id: g.grupo, contaId: g === c.casa ? c.rede : g === c.deFora ? 'outra' : c.dona }))
    // Gestor montado à mão, nos moldes do gestorDaSessao (que depende de next/headers).
    const gestor = { id: c.usuarioId, papel: persona.papel, gruposVisiveis: gruposVisiveis(persona, null, todos), gruposAprovacao: persona.gruposAprovacao,
      itensLiberaveis: itensVisiveis(persona, {}).map(i => i.id), aprovaPagamentoSensivel: false }
    assert.ok(gestor.itensLiberaveis.includes('entrada'), 'na persona ele tem a Entrada pelo papel de sócio')
    const aux = (grupo: string) => ({ papel: 'aux_adm', grupoDaLoja: grupo, gruposAcesso: [], gruposAprovacao: [], modulosExtras: ['entrada'], modulosBloqueados: [], aprovaPagamentoSensivel: false, ativo: true })
    assert.equal(recusaDaGravacao(gestor, null, aux(c.liberado.grupo)), null, 'aux_adm do grupo liberado')
    assert.ok(recusaDaGravacao(gestor, null, aux(c.irmao.grupo)), 'aux_adm de outro grupo da Conta dona')
    throw new Desfazer()
  }), Desfazer)
})
