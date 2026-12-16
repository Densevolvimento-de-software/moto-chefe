// Teste de banco: roda contra o Postgres descartável do CI (job `banco` do ci.yml).
// Como montar local: ver o cabeçalho de src/lib/efetivar-pedido.db.test.ts.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { semearCd } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Acesso = typeof import('@/lib/acesso-registro')
let db: Db['db']
let podeAbrirRegistroDaLoja: Acesso['podeAbrirRegistroDaLoja']
let podeAgirNaLoja: Acesso['podeAgirNaLoja']
let podeVenderMotoDaLoja: Acesso['podeVenderMotoDaLoja']
let lojaIdEhCd: Acesso['lojaIdEhCd']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ lojaIdEhCd, podeAbrirRegistroDaLoja, podeAgirNaLoja, podeVenderMotoDaLoja } = await import('@/lib/acesso-registro'))
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}

test('registro de loja de outro grupo só abre para quem tem o grupo', async () => {
  await assert.rejects(db.transaction(async tx => {
    const linha = async (q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: { id: string }[] }).rows[0]
    const conta = await linha(sql`insert into contas (nome) values ('Conta do dono') returning id`)
    const grupoA = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Grupo A', '00000000000191', ${conta.id}) returning id`)
    const grupoB = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Grupo B', '00000000000272', ${conta.id}) returning id`)
    const grupoInativo = await linha(sql`insert into grupos (nome, cnpj, ativo, conta_id) values ('Grupo Inativo', '00000000000353', false, ${conta.id}) returning id`)
    const lojaA = await linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('Loja A', 'Rua 1', 'X', ${grupoA.id}) returning id`)
    const lojaA2 = await linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('Loja A2', 'Rua 3', 'X', ${grupoA.id}) returning id`)
    const lojaB = await linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('Loja B', 'Rua 2', 'Y', ${grupoB.id}) returning id`)
    const lojaInativa = await linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('Loja Inativa', 'Rua 4', 'Z', ${grupoInativo.id}) returning id`)

    const vendedorA = { papel: 'vendedor', lojaId: lojaA.id, gruposAcesso: [], contaId: conta.id } as const
    const socioSoA = { papel: 'admin_socio', lojaId: lojaA.id, gruposAcesso: [], contaId: conta.id } as const
    const socioAeB = { papel: 'admin_socio', lojaId: lojaA.id, gruposAcesso: [grupoB.id], contaId: conta.id } as const
    const socioSemLojaComB = { papel: 'admin_socio', lojaId: null, gruposAcesso: [grupoB.id], contaId: conta.id } as const
    const socioSemNada = { papel: 'admin_socio', lojaId: null, gruposAcesso: [], contaId: conta.id } as const
    const socioComInativo = { papel: 'admin_socio', lojaId: lojaA.id, gruposAcesso: [grupoInativo.id], contaId: conta.id } as const
    const adminGeral = { papel: 'admin_geral', lojaId: null, gruposAcesso: [], contaId: null } as const

    assert.equal(await podeAbrirRegistroDaLoja(vendedorA, lojaA.id, tx), true, 'vendedor abre a própria loja')
    assert.equal(await podeAbrirRegistroDaLoja(vendedorA, lojaA2.id, tx), true, 'vendedor abre outra loja do mesmo grupo')
    assert.equal(await podeAbrirRegistroDaLoja(vendedorA, lojaB.id, tx), false, 'vendedor não abre loja de outro grupo')
    assert.equal(await podeAbrirRegistroDaLoja(socioSoA, lojaB.id, tx), false, 'sócio sem o grupo B não abre loja do B')
    assert.equal(await podeAbrirRegistroDaLoja(socioAeB, lojaB.id, tx), true, 'sócio com o grupo B no grupos_acesso abre loja do B')
    assert.equal(await podeAbrirRegistroDaLoja(socioSemLojaComB, lojaA.id, tx), false, 'sócio sem loja não abre grupo fora do grupos_acesso')
    assert.equal(await podeAbrirRegistroDaLoja(socioSemNada, lojaA.id, tx), false, 'sócio sem loja e sem grupos_acesso não abre loja nenhuma')
    assert.equal(await podeAbrirRegistroDaLoja(socioComInativo, lojaInativa.id, tx), false, 'sócio não abre loja de grupo inativo, mesmo com o grupo no grupos_acesso')
    assert.equal(await podeAbrirRegistroDaLoja(adminGeral, lojaB.id, tx), true, 'admin_geral abre loja de outro grupo')
    assert.equal(await podeAbrirRegistroDaLoja(adminGeral, lojaInativa.id, tx), true, 'admin_geral abre loja de grupo inativo')
    assert.equal(
      await podeAbrirRegistroDaLoja(adminGeral, '00000000-0000-0000-0000-000000000000', tx), false,
      'loja inexistente não abre, nem para admin_geral',
    )
    throw new Desfazer()
  }), Desfazer)
})

test('agir em registro de loja: admin no grupo que vê, os demais só na própria loja', async () => {
  await assert.rejects(db.transaction(async tx => {
    const linha = async (q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: { id: string }[] }).rows[0]
    const conta = await linha(sql`insert into contas (nome) values ('Conta do dono') returning id`)
    const grupoA = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Grupo A', '00000000000191', ${conta.id}) returning id`)
    const grupoB = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Grupo B', '00000000000272', ${conta.id}) returning id`)
    const lojaA = await linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('Loja A', 'Rua 1', 'X', ${grupoA.id}) returning id`)
    const lojaA2 = await linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('Loja A2', 'Rua 3', 'X', ${grupoA.id}) returning id`)
    const lojaB = await linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('Loja B', 'Rua 2', 'Y', ${grupoB.id}) returning id`)

    const auxA = { papel: 'aux_adm', lojaId: lojaA.id, gruposAcesso: [], contaId: conta.id } as const
    const socioSoA = { papel: 'admin_socio', lojaId: lojaA.id, gruposAcesso: [], contaId: conta.id } as const
    const socioAeB = { papel: 'admin_socio', lojaId: lojaA.id, gruposAcesso: [grupoB.id], contaId: conta.id } as const
    const adminGeral = { papel: 'admin_geral', lojaId: null, gruposAcesso: [], contaId: null } as const

    assert.equal(await podeAgirNaLoja(auxA, lojaA.id, tx), true, 'aux age na própria loja')
    assert.equal(await podeAgirNaLoja(auxA, lojaA2.id, tx), false, 'aux não age em outra loja, nem do mesmo grupo')
    assert.equal(await podeAgirNaLoja(socioSoA, lojaA2.id, tx), true, 'sócio age em outra loja do próprio grupo')
    assert.equal(await podeAgirNaLoja(socioSoA, lojaB.id, tx), false, 'sócio não age em loja de grupo que não vê')
    assert.equal(await podeAgirNaLoja(socioAeB, lojaB.id, tx), true, 'sócio age em loja de grupo do grupos_acesso')
    assert.equal(await podeAgirNaLoja(adminGeral, lojaB.id, tx), true, 'admin_geral age em qualquer grupo')
    throw new Desfazer()
  }), Desfazer)
})

test('vender moto: própria loja, e o Galpão Matriz para quem vende no grupo dele', async () => {
  const { LOJA_GALPAO_MATRIZ_ID } = await import('@/lib/loja-galpao')
  await assert.rejects(db.transaction(async tx => {
    const linha = async (q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: { id: string }[] }).rows[0]
    const conta = await linha(sql`insert into contas (nome) values ('Conta do dono') returning id`)
    const sul = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Sul', '00000000000191', ${conta.id}) returning id`)
    const bh = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('BH', '00000000000272', ${conta.id}) returning id`)
    const centro = await linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('Centro', 'Rua 1', 'X', ${sul.id}) returning id`)
    const norte = await linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('Norte', 'Rua 2', 'X', ${sul.id}) returning id`)
    await tx.execute(sql`insert into lojas (id, nome, endereco, cidade, grupo_id) values (${LOJA_GALPAO_MATRIZ_ID}, 'Galpão', 'Rua 3', 'X', ${sul.id})`)
    const lojaBh = await linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('BH Centro', 'Rua 4', 'Y', ${bh.id}) returning id`)

    const vendedor = { papel: 'vendedor', papeisExtras: [], lojaId: centro.id, gruposAcesso: [], contaId: conta.id }
    const auxComoVendedor = { papel: 'aux_adm', papeisExtras: ['vendedor'], lojaId: centro.id, gruposAcesso: [], contaId: conta.id }
    const aux = { papel: 'aux_adm', papeisExtras: [], lojaId: centro.id, gruposAcesso: [], contaId: conta.id }
    const vendedorBh = { papel: 'vendedor', papeisExtras: [], lojaId: lojaBh.id, gruposAcesso: [], contaId: conta.id }
    const socio = { papel: 'admin_socio', papeisExtras: [], lojaId: centro.id, gruposAcesso: [], contaId: conta.id }

    assert.equal(await podeVenderMotoDaLoja(vendedor, centro.id, tx), true, 'vendedor vende na própria loja')
    assert.equal(await podeVenderMotoDaLoja(vendedor, norte.id, tx), false, 'vendedor não vende moto de outra loja do grupo')
    assert.equal(await podeVenderMotoDaLoja(vendedor, LOJA_GALPAO_MATRIZ_ID, tx), true, 'vendedor vende moto do Galpão Matriz')
    assert.equal(await podeVenderMotoDaLoja(auxComoVendedor, LOJA_GALPAO_MATRIZ_ID, tx), true, 'quem também é vendedor usa a exceção do Galpão')
    assert.equal(await podeVenderMotoDaLoja(aux, LOJA_GALPAO_MATRIZ_ID, tx), false, 'aux sem papel de vendedor não usa a exceção')
    assert.equal(await podeVenderMotoDaLoja(vendedorBh, LOJA_GALPAO_MATRIZ_ID, tx), false, 'vendedor de outro grupo não vende moto do Galpão')
    assert.equal(await podeVenderMotoDaLoja(socio, norte.id, tx), true, 'sócio vende em qualquer loja do grupo')
    throw new Desfazer()
  }), Desfazer)
})

test('vender moto no CD (ADR-0030): ninguém vende, nem admin_geral; a loja comum e o Galpão Matriz do mesmo grupo seguem como sempre', async () => {
  const { LOJA_GALPAO_MATRIZ_ID } = await import('@/lib/loja-galpao')
  await assert.rejects(db.transaction(async tx => {
    const linha = async (q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: { id: string }[] }).rows[0]
    const conta = await linha(sql`insert into contas (nome) values ('Conta do dono') returning id`)
    const sul = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Sul', '00000000000191', ${conta.id}) returning id`)
    const centro = await linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('Centro', 'Rua 1', 'X', ${sul.id}) returning id`)
    const norte = await linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('Norte', 'Rua 2', 'X', ${sul.id}) returning id`)
    await tx.execute(sql`insert into lojas (id, nome, endereco, cidade, grupo_id) values (${LOJA_GALPAO_MATRIZ_ID}, 'Galpão', 'Rua 3', 'X', ${sul.id})`)
    const cdId = await semearCd(tx, sul.id, 'CD')

    const noCd = { lojaId: cdId, gruposAcesso: [], contaId: conta.id }
    const quemVende = {
      'admin_geral': { papel: 'admin_geral', papeisExtras: [], lojaId: null, gruposAcesso: [], contaId: null },
      'admin_socio': { papel: 'admin_socio', papeisExtras: [], lojaId: centro.id, gruposAcesso: [], contaId: conta.id },
      'aux_adm': { papel: 'aux_adm', papeisExtras: [], lojaId: centro.id, gruposAcesso: [], contaId: conta.id },
      'vendedor': { papel: 'vendedor', papeisExtras: [], lojaId: centro.id, gruposAcesso: [], contaId: conta.id },
      'aux_adm com papel extra de vendedor': { papel: 'aux_adm', papeisExtras: ['vendedor'], lojaId: centro.id, gruposAcesso: [], contaId: conta.id },
      'aux_adm com o CD como loja': { papel: 'aux_adm', papeisExtras: [], ...noCd },
      'vendedor com o CD como loja': { papel: 'vendedor', papeisExtras: [], ...noCd },
    }
    for (const [quem, usuario] of Object.entries(quemVende)) {
      assert.equal(await podeVenderMotoDaLoja(usuario, cdId, tx), false, `${quem} não vende moto do CD`)
    }

    // Guarda: com o CD no grupo, a regra do resto fica como era.
    assert.equal(await podeVenderMotoDaLoja(quemVende['vendedor'], centro.id, tx), true, 'vendedor vende na própria loja')
    assert.equal(await podeVenderMotoDaLoja(quemVende['vendedor'], LOJA_GALPAO_MATRIZ_ID, tx), true, 'vendedor vende moto do Galpão Matriz')
    assert.equal(await podeVenderMotoDaLoja(quemVende['admin_socio'], norte.id, tx), true, 'sócio vende em qualquer loja do grupo')
    assert.equal(await podeVenderMotoDaLoja(quemVende['admin_geral'], norte.id, tx), true, 'admin_geral vende em loja comum')

    assert.equal(await lojaIdEhCd(cdId, tx), true)
    assert.equal(await lojaIdEhCd(centro.id, tx), false)
    assert.equal(await lojaIdEhCd('00000000-0000-0000-0000-000000000000', tx), false, 'loja inexistente não é CD')
    throw new Desfazer()
  }), Desfazer)
})

test('grupo de outra Conta não abre, nem marcado em grupos_acesso', async () => {
  await assert.rejects(db.transaction(async tx => {
    const linha = async (q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: { id: string }[] }).rows[0]
    const contaA = await linha(sql`insert into contas (nome) values ('Conta A') returning id`)
    const contaX = await linha(sql`insert into contas (nome) values ('Conta X') returning id`)
    const grupoA = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Grupo A', '00000000000191', ${contaA.id}) returning id`)
    const grupoX = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Grupo X', '00000000000272', ${contaX.id}) returning id`)
    const lojaA = await linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('Loja A', 'Rua 1', 'X', ${grupoA.id}) returning id`)
    const lojaX = await linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('Loja X', 'Rua 2', 'Y', ${grupoX.id}) returning id`)

    const socioMarcadoX = { papel: 'admin_socio', lojaId: lojaA.id, gruposAcesso: [grupoX.id], contaId: contaA.id }
    const socioSemConta = { papel: 'admin_socio', lojaId: lojaA.id, gruposAcesso: [], contaId: null }
    const adminGeral = { papel: 'admin_geral', lojaId: null, gruposAcesso: [], contaId: null }

    assert.equal(await podeAbrirRegistroDaLoja(socioMarcadoX, lojaA.id, tx), true, 'sócio abre loja da própria Conta')
    assert.equal(await podeAbrirRegistroDaLoja(socioMarcadoX, lojaX.id, tx), false, 'sócio não abre loja de outra Conta, mesmo marcada')
    assert.equal(await podeAgirNaLoja(socioMarcadoX, lojaX.id, tx), false, 'sócio não age em loja de outra Conta')
    assert.equal(await podeAbrirRegistroDaLoja(socioSemConta, lojaA.id, tx), false, 'sócio sem Conta não abre nada')
    assert.equal(await podeAbrirRegistroDaLoja(adminGeral, lojaX.id, tx), true, 'admin_geral abre qualquer Conta')
    throw new Desfazer()
  }), Desfazer)
})

test('editar venda: sócio e admin_rede em qualquer loja que operam, aux_adm só na dele, nunca outra Conta (#576)', async () => {
  const { usuarioDaRede } = await import('@/lib/grupos-liberados')
  const { podeEditarVendaDaLoja } = await import('@/lib/acesso-registro')
  await assert.rejects(db.transaction(async tx => {
    const linha = async (q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: { id: string }[] }).rows[0]
    const contaA = await linha(sql`insert into contas (nome) values ('Conta A') returning id`)
    const contaB = await linha(sql`insert into contas (nome) values ('Conta B') returning id`)
    const grupoA = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Grupo A', '00000000000191', ${contaA.id}) returning id`)
    const liberadoB = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Liberado B', '00000000000272', ${contaB.id}) returning id`)
    const outroB = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Outro B', '00000000000353', ${contaB.id}) returning id`)
    const lojaA = await linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('Loja A', 'Rua 1', 'X', ${grupoA.id}) returning id`)
    const lojaA2 = await linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('Loja A2', 'Rua 2', 'X', ${grupoA.id}) returning id`)
    const lojaLiberada = await linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('Loja Liberada', 'Rua 3', 'Y', ${liberadoB.id}) returning id`)
    const lojaOutroB = await linha(sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('Loja Outro B', 'Rua 4', 'Y', ${outroB.id}) returning id`)

    const socioA = { papel: 'admin_socio', lojaId: lojaA.id, gruposAcesso: [], contaId: contaA.id }
    const auxA = { papel: 'aux_adm', lojaId: lojaA.id, gruposAcesso: [], contaId: contaA.id }
    const vendedorA = { papel: 'vendedor', lojaId: lojaA.id, gruposAcesso: [], contaId: contaA.id }
    const socioB = { papel: 'admin_socio', lojaId: lojaOutroB.id, gruposAcesso: [], contaId: contaB.id }
    const rede = { papel: 'admin_rede', lojaId: lojaA.id, gruposAcesso: [], gruposAprovacao: [], contaId: contaA.id }
    const liberados = [{ grupoId: liberadoB.id, contaId: contaB.id }]
    const redeEmCasa = usuarioDaRede(rede, liberados, grupoA.id)
    const redeNoLiberado = usuarioDaRede(rede, liberados, liberadoB.id)
    const redeSemLiberacao = usuarioDaRede(rede, [], liberadoB.id)

    assert.equal(await podeEditarVendaDaLoja(socioA, lojaA2.id, tx), true, 'sócio com loja edita venda de outra loja do grupo')
    assert.equal(await podeEditarVendaDaLoja(auxA, lojaA.id, tx), true, 'aux edita venda da própria loja')
    assert.equal(await podeEditarVendaDaLoja(auxA, lojaA2.id, tx), false, 'aux não edita venda de outra loja')
    assert.equal(await podeEditarVendaDaLoja(vendedorA, lojaA.id, tx), false, 'vendedor não edita venda')
    assert.equal(await podeEditarVendaDaLoja(socioB, lojaA.id, tx), false, 'Conta B não edita venda da Conta A')
    assert.equal(await podeEditarVendaDaLoja(socioA, lojaOutroB.id, tx), false, 'Conta A não edita venda da Conta B')

    assert.equal(await podeEditarVendaDaLoja(redeEmCasa, lojaA2.id, tx), true, 'admin_rede edita venda de outra loja da própria Conta')
    assert.equal(await podeEditarVendaDaLoja(redeEmCasa, lojaLiberada.id, tx), false, 'admin_rede não edita o liberado sem o grupo ativo nele')
    assert.equal(await podeEditarVendaDaLoja(redeNoLiberado, lojaLiberada.id, tx), true, 'admin_rede edita venda do grupo liberado com ele ativo')
    assert.equal(await podeEditarVendaDaLoja(redeNoLiberado, lojaOutroB.id, tx), false, 'admin_rede não edita grupo da outra Conta que não foi liberado')
    assert.equal(await podeEditarVendaDaLoja(redeNoLiberado, lojaA.id, tx), false, 'na persona do liberado, não edita a própria Conta')
    assert.equal(await podeEditarVendaDaLoja(redeSemLiberacao, lojaLiberada.id, tx), false, 'sem liberação, admin_rede não edita venda de outra Conta')
    throw new Desfazer()
  }), Desfazer)
})
