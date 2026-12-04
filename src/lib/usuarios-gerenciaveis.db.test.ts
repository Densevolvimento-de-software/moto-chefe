// Teste de banco: roda contra o Postgres descartável do CI (job `banco` do ci.yml).
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Mod = typeof import('@/lib/usuarios-gerenciaveis')
let db: Db['db']
let listarUsuariosGerenciaveis: Mod['listarUsuariosGerenciaveis']
let cadastroAtual: Mod['cadastroAtual']
let lojasDosGruposVisiveis: Mod['lojasDosGruposVisiveis']
let cadastroPedido: Mod['cadastroPedido']
let recusaDaGravacao: typeof import('@/lib/gestao-usuarios')['recusaDaGravacao']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ listarUsuariosGerenciaveis, cadastroAtual, cadastroPedido, lojasDosGruposVisiveis } = await import('@/lib/usuarios-gerenciaveis'))
  ;({ recusaDaGravacao } = await import('@/lib/gestao-usuarios'))
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}

test('sócio lista só usuários de loja de grupo que ele vê; admin_geral lista todos', async () => {
  await assert.rejects(db.transaction(async tx => {
    const linha = async (q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: { id: string }[] }).rows[0]
    const contaA = await linha(sql`insert into contas (nome) values ('Conta A') returning id`)
    const contaB = await linha(sql`insert into contas (nome) values ('Conta B') returning id`)
    const grupoA1 = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('A1', '00000000000191', ${contaA.id}) returning id`)
    const grupoA2 = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('A2', '00000000000272', ${contaA.id}) returning id`)
    const grupoB = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('B', '00000000000353', ${contaB.id}) returning id`)
    const loja = async (nome: string, grupoId: string) =>
      linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values (${nome}, 'Rua', 'X', ${grupoId}) returning id`)
    const lojaA1 = await loja('Loja A1', grupoA1.id)
    const lojaA2 = await loja('Loja A2', grupoA2.id)
    const lojaB = await loja('Loja B', grupoB.id)
    const usuario = async (email: string, papel: string, lojaId: string | null, contaId: string | null, gruposAcesso: string[] = []) =>
      linha(sql`insert into usuarios (id, nome, email, papel, loja_id, conta_id, grupos_acesso)
                values (gen_random_uuid(), ${email}, ${email}, ${papel}::papel, ${lojaId}, ${contaId}, ${sql.param(gruposAcesso)}::uuid[]) returning id`)
    await usuario('vend-a1@t', 'vendedor', lojaA1.id, contaA.id)
    await usuario('vend-a2@t', 'vendedor', lojaA2.id, contaA.id)
    await usuario('vend-b@t', 'vendedor', lojaB.id, contaB.id)
    await usuario('geral@t', 'admin_geral', null, null)
    await usuario('socio-a1-e-a2@t', 'admin_socio', lojaA1.id, contaA.id, [grupoA2.id])
    await usuario('socio-sem-loja-a1@t', 'admin_socio', null, contaA.id, [grupoA1.id])
    // Funcionário de loja pode ter só loja_id (usuarioOuLojaDaConta): a lista e a ação por id o acham.
    const funcionario = await usuario('func-loja-a1@t', 'vendedor', lojaA1.id, null)

    const emails = async (gestor: { papel: string; gruposVisiveis: string[] }, conta: string | null) =>
      (await listarUsuariosGerenciaveis(gestor, conta, tx)).map(u => u.email).filter(e => e.endsWith('@t')).sort()

    assert.deepEqual(await emails({ papel: 'admin_socio', gruposVisiveis: [grupoA1.id] }, contaA.id), ['func-loja-a1@t', 'socio-sem-loja-a1@t', 'vend-a1@t'],
      'sócio só do A1 não recebe o vendedor do A2 (mesma Conta), o da Conta B, nem o sócio que também vê o A2')
    assert.deepEqual(await emails({ papel: 'admin_socio', gruposVisiveis: [grupoB.id] }, contaB.id), ['vend-b@t'],
      'sócio da Conta B não recebe ninguém da Conta A')
    assert.deepEqual(await emails({ papel: 'admin_socio', gruposVisiveis: [grupoA1.id, grupoB.id] }, contaB.id), ['vend-b@t'],
      'grupo de outra Conta na lista de visíveis não traz o usuário dela: a consulta filtra pela Conta do gestor')
    assert.deepEqual(await emails({ papel: 'admin_socio', gruposVisiveis: [grupoA1.id, grupoB.id] }, null), [],
      'sócio sem Conta não lista ninguém, mesmo com grupos visíveis: só admin_geral fica sem filtro')
    assert.deepEqual((await lojasDosGruposVisiveis([grupoA1.id, grupoA2.id], tx)).map(l => l.nome), ['Loja A1 (A1)', 'Loja A2 (A2)'],
      'sócio de dois grupos escolhe loja dos dois, com o grupo no nome')
    assert.deepEqual((await lojasDosGruposVisiveis([grupoB.id], tx)).map(l => l.nome), ['Loja B'], 'um grupo só: nome sem o grupo')
    assert.deepEqual(await emails({ papel: 'aux_adm', gruposVisiveis: [grupoA1.id] }, contaA.id), [], 'aux_adm não lista ninguém')
    assert.deepEqual(await emails({ papel: 'admin_geral', gruposVisiveis: [] }, null),
      ['func-loja-a1@t', 'geral@t', 'socio-a1-e-a2@t', 'socio-sem-loja-a1@t', 'vend-a1@t', 'vend-a2@t', 'vend-b@t'], 'admin_geral lista todos')
    assert.ok(await cadastroAtual(funcionario.id, tx, contaA.id), 'funcionário só com a loja da Conta: a ação por id acha ele')
    throw new Desfazer()
  }), Desfazer)
})

test('sócio da Conta B não edita nem cria usuário na Conta A; o da A edita o dele', async () => {
  await assert.rejects(db.transaction(async tx => {
    const linha = async (q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: { id: string }[] }).rows[0]
    const contaA = await linha(sql`insert into contas (nome) values ('Conta A') returning id`)
    const contaB = await linha(sql`insert into contas (nome) values ('Conta B') returning id`)
    const grupoA = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('A', '00000000000191', ${contaA.id}) returning id`)
    const grupoB = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('B', '00000000000272', ${contaB.id}) returning id`)
    const lojaA = await linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('Loja A', 'Rua', 'X', ${grupoA.id}) returning id`)
    const vendedorA = await linha(sql`insert into usuarios (id, nome, email, papel, loja_id, conta_id)
      values (gen_random_uuid(), 'Vend A', 'vend-a@t', 'vendedor', ${lojaA.id}, ${contaA.id}) returning id`)

    const socio = (grupo: string) => ({ id: 'socio', papel: 'admin_socio', gruposVisiveis: [grupo], gruposAprovacao: [grupo], itensLiberaveis: [], aprovaPagamentoSensivel: false })
    const pedido = (lojaId: string) => cadastroPedido({ papel: 'vendedor', lojaId, gruposAcesso: [], gruposAprovacao: [], modulosExtras: [], modulosBloqueados: [], aprovaPagamentoSensivel: false }, true, tx)

    const atual = await cadastroAtual(vendedorA.id, tx, contaA.id)
    assert.ok(atual, 'cadastro gravado é lido com o grupo da loja')
    assert.match(recusaDaGravacao(socio(grupoB.id), atual, await pedido(lojaA.id)) ?? '', /não encontrado/, 'sócio da B não edita o vendedor da A')
    assert.equal(recusaDaGravacao(socio(grupoB.id), null, await pedido(lojaA.id)), 'Loja não encontrada', 'sócio da B não cria usuário na loja da A')
    assert.equal(recusaDaGravacao(socio(grupoB.id), null, await pedido('00000000-0000-0000-0000-000000000000')), 'Loja não encontrada',
      'loja inexistente: mesma frase da loja da A')
    assert.equal(recusaDaGravacao(socio(grupoA.id), atual, await pedido(lojaA.id)), null, 'sócio da A edita o vendedor da A')
    throw new Desfazer()
  }), Desfazer)
})

test('tela de usuários (#557): o que vai ao navegador do sócio da Conta A não tem usuário nem Conta da B; filtrar não alcança fora da lista', async () => {
  await assert.rejects(db.transaction(async tx => {
    const linha = async (q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: { id: string }[] }).rows[0]
    const contaA = await linha(sql`insert into contas (nome) values ('Conta A 557') returning id`)
    const contaB = await linha(sql`insert into contas (nome) values ('Conta B 557') returning id`)
    const grupoA = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('A557', '00000000000191', ${contaA.id}) returning id`)
    const grupoB = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('B557', '00000000000272', ${contaB.id}) returning id`)
    const lojaA = await linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('Loja A557', 'R', 'X', ${grupoA.id}) returning id`)
    const lojaB = await linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('Loja B557', 'R', 'X', ${grupoB.id}) returning id`)
    const usuario = (email: string, lojaId: string, contaId: string) =>
      linha(sql`insert into usuarios (id, nome, email, papel, loja_id, conta_id) values (gen_random_uuid(), ${email}, ${email}, 'vendedor', ${lojaId}, ${contaId}) returning id`)
    await usuario('a557@t', lojaA.id, contaA.id)
    await usuario('b557@t', lojaB.id, contaB.id)
    const { nomesDasContas } = await import('@/lib/conta')
    const { filtrarUsuarios } = await import('@/lib/usuarios-filtro')

    // Mesmo caminho da página: lista recortada e nomes só das Contas dela.
    const lista = await listarUsuariosGerenciaveis({ papel: 'admin_socio', gruposVisiveis: [grupoA.id] }, contaA.id, tx)
    const contas = await nomesDasContas(lista.map(u => u.contaId).filter((c): c is string => !!c), tx)
    assert.deepEqual(lista.map(u => u.email), ['a557@t'])
    assert.deepEqual([...contas.values()], ['Conta A 557'])
    assert.ok(!JSON.stringify(lista).includes('b557@t') && !JSON.stringify([...contas.values()]).includes('Conta B'), 'nada da Conta B')
    // Busca pelo e-mail ou pela Conta da B, a partir do navegador da A: nada aparece.
    assert.deepEqual(filtrarUsuarios(lista, { busca: 'b557', papel: '', contaId: '', situacao: 'todos' }), [])
    assert.deepEqual(filtrarUsuarios(lista, { busca: '', papel: '', contaId: contaB.id, situacao: 'todos' }), [])
    throw new Desfazer()
  }), Desfazer)
})
