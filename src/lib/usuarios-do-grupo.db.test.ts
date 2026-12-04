// Teste de banco: roda contra o Postgres descartável do CI (job `banco` do ci.yml).
// Como montar local: ver o cabeçalho de src/lib/efetivar-pedido.db.test.ts.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { PAPEIS_VENDE } from '@/lib/papeis-vende'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Usuarios = typeof import('@/lib/usuarios-do-grupo')
let db: Db['db']
let listarUsuariosDoGrupo: Usuarios['listarUsuariosDoGrupo']
let listarUsuariosDosGruposVisiveis: Usuarios['listarUsuariosDosGruposVisiveis']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ listarUsuariosDoGrupo, listarUsuariosDosGruposVisiveis } = await import('@/lib/usuarios-do-grupo'))
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}

test('listas de usuários da tela trazem só quem é do grupo', async () => {
  await assert.rejects(db.transaction(async tx => {
    const linha = async (q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: { id: string }[] }).rows[0]
    const conta = await linha(sql`insert into contas (nome) values ('Conta do dono') returning id`)
    const outraConta = await linha(sql`insert into contas (nome) values ('Outro cliente') returning id`)
    const grupoA = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Grupo A', '00000000000191', ${conta.id}) returning id`)
    const grupoB = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Grupo B', '00000000000272', ${conta.id}) returning id`)
    const grupoX = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Grupo X', '00000000000353', ${outraConta.id}) returning id`)
    const lojaX = await linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('Loja X', 'Rua 3', 'Z', ${grupoX.id}) returning id`)
    const lojaA = await linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('Loja A', 'Rua 1', 'X', ${grupoA.id}) returning id`)
    const lojaB = await linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('Loja B', 'Rua 2', 'Y', ${grupoB.id}) returning id`)
    const usuario = (nome: string, papel: string, lojaId: string | null, extras: string[] = [], acesso: string[] = [], contaId: string | null = papel === 'admin_geral' ? null : conta.id) =>
      tx.execute(sql`insert into usuarios (id, nome, email, papel, loja_id, papeis_extras, grupos_acesso, conta_id)
        values (gen_random_uuid(), ${nome}, ${nome + '@teste.invalid'}, ${papel}, ${lojaId}, ${sql.param(extras)}::text[], ${sql.param(acesso)}::uuid[], ${contaId})`)
    await usuario('Mecânico A', 'mecanico', lojaA.id)
    await usuario('Mecânico B', 'mecanico', lojaB.id)
    await usuario('Vendedor A', 'vendedor', lojaA.id)
    await usuario('Vendedor B', 'vendedor', lojaB.id)
    await usuario('Aux que vende A', 'aux_adm', lojaA.id, ['vendedor'])
    await usuario('Sócio de B com acesso a A', 'admin_socio', lojaB.id, [], [grupoA.id])
    await usuario('Sócio só de B', 'admin_socio', lojaB.id)
    await usuario('Admin geral sem loja', 'admin_geral', null)
    await usuario('Sócio de outra Conta marcado em A', 'admin_socio', lojaX.id, [], [grupoA.id], outraConta.id)

    const nomes = async (papeis?: ('mecanico' | 'vendedor' | 'aux_adm')[]) =>
      (await listarUsuariosDoGrupo(grupoA.id, { papeis }, tx)).map(u => u.nome)

    assert.deepEqual(await nomes(['mecanico']), ['Mecânico A'], 'mecânicos: só os de loja do grupo A')
    assert.deepEqual(await nomes(['vendedor']), ['Aux que vende A', 'Vendedor A'], 'vendedores: do grupo A, inclusive quem vende como papel extra')
    assert.deepEqual(await nomes(['mecanico', 'aux_adm']), ['Aux que vende A', 'Mecânico A'], 'vários papéis: qualquer um deles, principal ou extra')
    assert.deepEqual(
      await nomes(),
      ['Aux que vende A', 'Mecânico A', 'Sócio de B com acesso a A', 'Vendedor A'],
      'todos: loja do grupo A ou grupo A no grupos_acesso, em ordem de nome; admin_geral sem loja e sócio de outra Conta ficam de fora',
    )
    throw new Desfazer()
  }), Desfazer)
})

test('quem vende: cargo vale o papel base, desativado sai e outro grupo ou Conta não entra', async () => {
  await assert.rejects(db.transaction(async tx => {
    const linha = async (q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: { id: string }[] }).rows[0]
    const conta = await linha(sql`insert into contas (nome) values ('Conta do dono') returning id`)
    const outraConta = await linha(sql`insert into contas (nome) values ('Outro cliente') returning id`)
    const grupoA = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Grupo A', '00000000000191', ${conta.id}) returning id`)
    const grupoB = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Grupo B', '00000000000272', ${conta.id}) returning id`)
    const grupoX = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Grupo X', '00000000000353', ${outraConta.id}) returning id`)
    const lojaA = await linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('Loja A', 'Rua 1', 'X', ${grupoA.id}) returning id`)
    const lojaB = await linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('Loja B', 'Rua 2', 'Y', ${grupoB.id}) returning id`)
    const lojaX = await linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('Loja X', 'Rua 3', 'Z', ${grupoX.id}) returning id`)
    const cargo = (nome: string, papelBase: string, contaId: string) =>
      linha(sql`insert into cargos (conta_id, nome, papel_base) values (${contaId}, ${nome}, ${papelBase}) returning id`)
    const cargoAux = await cargo('Gerente de loja', 'aux_adm', conta.id)
    const cargoVendedor = await cargo('Vendedor de balcão', 'vendedor', conta.id)
    const cargoDeOutraConta = await cargo('Vendedor do outro cliente', 'vendedor', outraConta.id)
    const usuario = (nome: string, papel: string, lojaId: string, opcoes: { ativo?: boolean; cargoId?: string; contaId?: string; acesso?: string[] } = {}) =>
      tx.execute(sql`insert into usuarios (id, nome, email, papel, loja_id, cargo_id, ativo, grupos_acesso, conta_id)
        values (gen_random_uuid(), ${nome}, ${nome + '@teste.invalid'}, ${papel}, ${lojaId}, ${opcoes.cargoId ?? null}, ${opcoes.ativo ?? true}, ${sql.param(opcoes.acesso ?? [])}::uuid[], ${opcoes.contaId ?? conta.id})`)
    await usuario('Gerente de A', 'cargo', lojaA.id, { cargoId: cargoAux.id })
    await usuario('Balcão de A', 'cargo', lojaA.id, { cargoId: cargoVendedor.id })
    await usuario('Balcão desligado de A', 'cargo', lojaA.id, { cargoId: cargoVendedor.id, ativo: false })
    await usuario('Vendedor de A', 'vendedor', lojaA.id)
    await usuario('Vendedor desligado de A', 'vendedor', lojaA.id, { ativo: false })
    await usuario('Mecânico de A', 'mecanico', lojaA.id)
    await usuario('Gerente de B', 'cargo', lojaB.id, { cargoId: cargoAux.id })
    await usuario('Balcão de outra Conta com acesso a A', 'cargo', lojaX.id, { cargoId: cargoDeOutraConta.id, contaId: outraConta.id, acesso: [grupoA.id] })

    const quemVende = async () => (await listarUsuariosDoGrupo(grupoA.id, { papeis: PAPEIS_VENDE }, tx)).map(u => u.nome)
    const todos = async () => (await listarUsuariosDoGrupo(grupoA.id, {}, tx)).map(u => u.nome)

    assert.deepEqual(await quemVende(), ['Balcão de A', 'Gerente de A', 'Vendedor de A'],
      'filtro de quem vende: cargo entra pelo papel base; desativado sai; outro grupo e outra Conta ficam de fora')
    assert.deepEqual(await todos(), ['Balcão de A', 'Gerente de A', 'Mecânico de A', 'Vendedor de A'],
      'sem filtro de papel: só ativos do grupo A')
    throw new Desfazer()
  }), Desfazer)
})

test('pessoas dos grupos visíveis (#471): um grupo igual à lista de hoje; dois com o grupo no nome; outra Conta, grupo fora e inativo ficam de fora', async () => {
  await assert.rejects(db.transaction(async tx => {
    const linha = async (q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: { id: string }[] }).rows[0]
    const conta = await linha(sql`insert into contas (nome) values ('Conta do dono') returning id`)
    const outraConta = await linha(sql`insert into contas (nome) values ('Outro cliente') returning id`)
    const grupoSul = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Sul', '00000000000191', ${conta.id}) returning id`)
    const grupoCentro = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Centro', '00000000000272', ${conta.id}) returning id`)
    const grupoFora = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Fora', '00000000000353', ${conta.id}) returning id`)
    const grupoX = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Grupo X', '00000000000434', ${outraConta.id}) returning id`)
    const loja = (nome: string, grupoId: string) =>
      linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values (${nome}, 'Rua', 'X', ${grupoId}) returning id`)
    const lojaSul = await loja('Loja Sul', grupoSul.id)
    const lojaCentro = await loja('Loja Centro', grupoCentro.id)
    const lojaFora = await loja('Loja Fora', grupoFora.id)
    const lojaX = await loja('Loja X', grupoX.id)
    const pessoa = (nome: string, papel: string, lojaId: string, opcoes: { ativo?: boolean; acesso?: string[]; contaId?: string } = {}) =>
      tx.execute(sql`insert into usuarios (id, nome, email, papel, loja_id, ativo, grupos_acesso, conta_id)
        values (gen_random_uuid(), ${nome}, ${nome + '@teste.invalid'}, ${papel}, ${lojaId}, ${opcoes.ativo ?? true}, ${sql.param(opcoes.acesso ?? [])}::uuid[], ${opcoes.contaId ?? conta.id})`)
    await pessoa('Ana Sul', 'vendedor', lojaSul.id)
    await pessoa('Bia Centro', 'vendedor', lojaCentro.id)
    await pessoa('Caio Sul com acesso ao Centro', 'vendedor', lojaSul.id, { acesso: [grupoCentro.id] })
    await pessoa('Duda Centro desligada', 'vendedor', lojaCentro.id, { ativo: false })
    await pessoa('Eva Fora', 'vendedor', lojaFora.id)
    await pessoa('Fábio de outra Conta com acesso ao Sul', 'vendedor', lojaX.id, { acesso: [grupoSul.id], contaId: outraConta.id })
    await pessoa('Gil Centro mecânico', 'mecanico', lojaCentro.id)

    type Usuario = Parameters<Usuarios['listarUsuariosDosGruposVisiveis']>[0]
    const socioSul: Usuario = { papel: 'admin_socio', contaId: conta.id, lojaId: lojaSul.id, gruposAcesso: [] }
    const socioCentro: Usuario = { papel: 'admin_socio', contaId: conta.id, lojaId: lojaCentro.id, gruposAcesso: [] }
    const socioSulECentro: Usuario = { papel: 'admin_socio', contaId: conta.id, lojaId: lojaSul.id, gruposAcesso: [grupoCentro.id] }
    const socioSemGrupo: Usuario = { papel: 'admin_socio', contaId: conta.id, lojaId: null, gruposAcesso: [] }
    const nomes = async (usuario: Usuario, papeis?: ('mecanico' | 'vendedor')[]) =>
      (await listarUsuariosDosGruposVisiveis(usuario, { papeis }, tx)).map(u => u.nome).sort()

    const daListaDeHoje = (await listarUsuariosDoGrupo(grupoSul.id, { papeis: ['vendedor'] }, tx)).map(u => u.nome).sort()
    assert.deepEqual(await nomes(socioSul, ['vendedor']), daListaDeHoje, 'um grupo visível: igual à lista de hoje')
    assert.deepEqual(await nomes(socioSul, ['vendedor']), ['Ana Sul', 'Caio Sul com acesso ao Centro'], 'um grupo visível: sem o grupo no nome')
    assert.deepEqual(await nomes(socioSulECentro, ['vendedor']),
      ['Ana Sul (Sul)', 'Bia Centro (Centro)', 'Caio Sul com acesso ao Centro (Sul)'],
      'dois grupos: traz os vendedores dos dois, com o grupo no nome; Caio aparece uma vez, no grupo da loja')
    assert.deepEqual(await nomes(socioSulECentro),
      ['Ana Sul (Sul)', 'Bia Centro (Centro)', 'Caio Sul com acesso ao Centro (Sul)', 'Gil Centro mecânico (Centro)'],
      'sem filtro de papel: só ativos dos grupos visíveis; outra Conta, grupo fora do conjunto e desligado ficam de fora')
    assert.deepEqual(await nomes(socioCentro, ['vendedor']), ['Bia Centro', 'Caio Sul com acesso ao Centro'],
      'grupo Sul fora do conjunto: Ana sai; Caio entra pelo acesso ao Centro')
    assert.deepEqual(await nomes(socioSemGrupo, ['vendedor']), [], 'sem grupo visível: lista vazia')
    const socioOutraConta: Usuario = { papel: 'admin_socio', contaId: outraConta.id, lojaId: lojaX.id, gruposAcesso: [], gruposLiberados: [{ grupoId: grupoSul.id }] }
    assert.deepEqual(await nomes(socioOutraConta, ['vendedor']), ['Fábio de outra Conta com acesso ao Sul'],
      'sócio de outra Conta com grupo da Sul marcado como liberado: não recebe ninguém da Sul')
    throw new Desfazer()
  }), Desfazer)
})
