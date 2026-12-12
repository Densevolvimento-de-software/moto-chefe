// Teste de banco: roda contra o Postgres descartável do CI (job `banco` do ci.yml).
// Como montar local: ver o cabeçalho de src/lib/pedido-venda.db.test.ts.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
let db: Db['db']
let listarMotosTransferiveis: typeof import('@/lib/queries/transferencias')['listarMotosTransferiveis']
let buscarTransferenciaDoGrupo: typeof import('@/lib/queries/transferencias')['buscarTransferenciaDoGrupo']
let lojasDaConta: typeof import('@/lib/conta')['lojasDaConta']
let comprovanteDaTransferencia: typeof import('@/lib/transferencia-tela')['comprovanteDaTransferencia']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ listarMotosTransferiveis, buscarTransferenciaDoGrupo } = await import('@/lib/queries/transferencias'))
  ;({ lojasDaConta } = await import('@/lib/conta'))
  ;({ comprovanteDaTransferencia } = await import('@/lib/transferencia-tela'))
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}

test('transferências: a lista de motos só traz as lojas pedidas, nunca as de outra Conta', async () => {
  await assert.rejects(db.transaction(async tx => {
    const linha = async (q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: { id: string }[] }).rows[0]
    const contaA = await linha(sql`insert into contas (nome) values ('Transf 328 A') returning id`)
    const contaB = await linha(sql`insert into contas (nome) values ('Transf 328 B') returning id`)
    const grupoA = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Transf 328 A', ${cnpjDeTeste()}, ${contaA.id}) returning id`)
    const grupoB = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Transf 328 B', ${cnpjDeTeste()}, ${contaB.id}) returning id`)
    const lojaA = await linha(sql`insert into lojas (nome, cidade, endereco, grupo_id) values ('Loja 328 A', 'C', 'R', ${grupoA.id}) returning id`)
    const lojaB = await linha(sql`insert into lojas (nome, cidade, endereco, grupo_id) values ('Loja 328 B', 'C', 'R', ${grupoB.id}) returning id`)
    const modelo = await linha(sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max) values ('TESTE-328', 'T328', 'autopropelido', '1000', '', '') returning id`)
    for (const [loja, chassi, status] of [[lojaA, 'TRANSF328A1', 'disponivel'], [lojaA, 'TRANSF328A2', 'vendida'], [lojaB, 'TRANSF328B1', 'disponivel']] as const) {
      await tx.execute(sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade)
        values (${chassi}, ${modelo.id}, ${loja.id}, 'CINZA', '1', ${status}, 'disponivel')`)
    }

    const chassis = async (ids: string[]) => (await listarMotosTransferiveis(ids, tx)).map(m => m.chassi).sort()
    assert.deepEqual(await chassis([lojaA.id]), ['TRANSF328A1'], 'A: só a dela, e só em status transferível')
    assert.deepEqual(await chassis([lojaB.id]), ['TRANSF328B1'])
    assert.deepEqual(await chassis([]), [], 'sem loja, nada (não vira "todas")')

    const daContaA = (await tx.select({ id: sql<string>`id` }).from(lojasDaConta(contaA.id).as('l'))).map(r => r.id)
    assert.deepEqual(await chassis(daContaA), ['TRANSF328A1'], 'exceção entre grupos: só lojas da própria Conta')
    throw new Desfazer()
  }), Desfazer)
})

// Comprovante (#877): a página busca pelo id com as lojas do grupo ativo no `where`.
test('comprovante: outra Conta e id inexistente recebem o mesmo null; o grupo de destino lê com a empresa da origem', async () => {
  await assert.rejects(db.transaction(async tx => {
    const linha = async (q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: { id: string }[] }).rows[0]
    const contaA = await linha(sql`insert into contas (nome) values ('Comprov 877 A') returning id`)
    const contaB = await linha(sql`insert into contas (nome) values ('Comprov 877 B') returning id`)
    const origem = await linha(sql`insert into grupos (nome, razao_social, cnpj, conta_id) values ('Comprov 877 Origem', 'Origem 877 Ltda', '00000000087701', ${contaA.id}) returning id`)
    const destino = await linha(sql`insert into grupos (nome, razao_social, cnpj, conta_id) values ('Comprov 877 Destino', 'Destino 877 Ltda', '00000000087702', ${contaA.id}) returning id`)
    const grupoB = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Comprov 877 B', '00000000087703', ${contaB.id}) returning id`)
    const lojaOrigem = await linha(sql`insert into lojas (nome, cidade, endereco, grupo_id) values ('Loja 877 Origem', 'C', 'R', ${origem.id}) returning id`)
    const lojaDestino = await linha(sql`insert into lojas (nome, cidade, endereco, grupo_id) values ('Loja 877 Destino', 'C', 'R', ${destino.id}) returning id`)
    const lojaB = await linha(sql`insert into lojas (nome, cidade, endereco, grupo_id) values ('Loja 877 B', 'C', 'R', ${grupoB.id}) returning id`)
    const ana = await linha(sql`insert into usuarios (id, nome, email, papel, loja_id) values (gen_random_uuid(), 'Ana 877', 'ana877@teste.test', 'vendedor', ${lojaOrigem.id}) returning id`)
    const bruno = await linha(sql`insert into usuarios (id, nome, email, papel, loja_id) values (gen_random_uuid(), 'Bruno 877', 'bruno877@teste.test', 'aux_adm', ${lojaDestino.id}) returning id`)
    const modelo = await linha(sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max) values ('TESTE-877', 'T877', 'autopropelido', '1000', '1000W', '') returning id`)
    const moto = await linha(sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade, motor)
      values ('COMPROV877A', ${modelo.id}, ${lojaDestino.id}, 'CINZA', '1', 'disponivel', 'disponivel', 'MOTOR877') returning id`)
    const transf = await linha(sql`insert into transferencias (moto_id, loja_origem_id, loja_destino_id, solicitado_por, respondido_por, status, data_resposta, observacao)
      values (${moto.id}, ${lojaOrigem.id}, ${lojaDestino.id}, ${ana.id}, ${bruno.id}, 'aceita', now(), 'Levar com carregador.') returning id`)

    const daOrigem = await buscarTransferenciaDoGrupo(transf.id, [lojaOrigem.id], tx)
    assert.equal(daOrigem?.chassi, 'COMPROV877A', 'o grupo de origem lê')
    assert.equal(daOrigem?.motor, 'MOTOR877', 'nº do motor da própria moto')

    const daDestino = await buscarTransferenciaDoGrupo(transf.id, [lojaDestino.id], tx)
    assert.equal(daDestino?.lojaOrigemNome, 'Loja 877 Origem', 'o grupo de destino lê')
    assert.equal(daDestino?.empresaRazaoSocial, 'Origem 877 Ltda', 'a empresa é a do grupo da loja de origem')
    assert.equal(daDestino?.empresaCnpj, '00000000087701')
    assert.equal(daDestino?.solicitadoPorNome, 'Ana 877')
    assert.equal(daDestino?.respondidoPorNome, 'Bruno 877')

    const inexistente = await buscarTransferenciaDoGrupo('00000000-0000-4000-8000-000000000877', [lojaB.id], tx)
    const deOutraConta = await buscarTransferenciaDoGrupo(transf.id, [lojaB.id], tx)
    assert.equal(inexistente, null)
    assert.equal(deOutraConta, null, 'Conta B com o id da Conta A: igual a id inexistente')
    assert.equal(await buscarTransferenciaDoGrupo(transf.id, [], tx), null, 'sem loja, nada (não vira "todas")')
    throw new Desfazer()
  }), Desfazer)
})

test('comprovante com origem em CD: a empresa é a da loja de destino; CD para CD sai sem CNPJ', async () => {
  await assert.rejects(db.transaction(async tx => {
    const linha = async (q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: { id: string }[] }).rows[0]
    const conta = await linha(sql`insert into contas (nome) values ('Comprov 877 CD') returning id`)
    const cnpjDestinoCd = cnpjDeTeste()
    const origem = await linha(sql`insert into grupos (nome, razao_social, cnpj, conta_id) values ('Comprov 877 CD Origem', 'Origem CD 877 Ltda', ${cnpjDeTeste()}, ${conta.id}) returning id`)
    const destino = await linha(sql`insert into grupos (nome, razao_social, cnpj, conta_id) values ('Comprov 877 CD Destino', 'Destino CD 877 Ltda', ${cnpjDestinoCd}, ${conta.id}) returning id`)
    const cdOrigem = await linha(sql`insert into lojas (nome, cidade, endereco, grupo_id, tipo) values ('CD 877 Origem', 'C', 'R', ${origem.id}, 'cd') returning id`)
    const lojaDestino = await linha(sql`insert into lojas (nome, cidade, endereco, grupo_id) values ('Loja 877 CD Destino', 'C', 'R', ${destino.id}) returning id`)
    const cdDestino = await linha(sql`insert into lojas (nome, cidade, endereco, grupo_id, tipo) values ('CD 877 Destino', 'C', 'R', ${destino.id}, 'cd') returning id`)
    const ana = await linha(sql`insert into usuarios (id, nome, email, papel, loja_id) values (gen_random_uuid(), 'Ana CD 877', 'anacd877@teste.test', 'aux_adm', ${cdOrigem.id}) returning id`)
    const bruno = await linha(sql`insert into usuarios (id, nome, email, papel, loja_id) values (gen_random_uuid(), 'Bruno CD 877', 'brunocd877@teste.test', 'aux_adm', ${lojaDestino.id}) returning id`)
    const modelo = await linha(sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max) values ('TESTE-877', 'T877CD', 'autopropelido', '1000', '1000W', '') returning id`)
    const motoLoja = await linha(sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade)
      values ('COMPROV877C', ${modelo.id}, ${lojaDestino.id}, 'CINZA', '1', 'disponivel', 'disponivel') returning id`)
    const motoCd = await linha(sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade)
      values ('COMPROV877D', ${modelo.id}, ${cdDestino.id}, 'CINZA', '1', 'disponivel', 'disponivel') returning id`)
    const daLoja = await linha(sql`insert into transferencias (moto_id, loja_origem_id, loja_destino_id, solicitado_por, respondido_por, status, data_resposta)
      values (${motoLoja.id}, ${cdOrigem.id}, ${lojaDestino.id}, ${ana.id}, ${bruno.id}, 'aceita', now()) returning id`)
    const daCd = await linha(sql`insert into transferencias (moto_id, loja_origem_id, loja_destino_id, solicitado_por, status)
      values (${motoCd.id}, ${cdOrigem.id}, ${cdDestino.id}, ${ana.id}, 'pendente') returning id`)

    const paraLoja = await buscarTransferenciaDoGrupo(daLoja.id, [lojaDestino.id], tx)
    assert.equal(paraLoja?.empresaCnpj, null, 'origem CD não tem CNPJ')
    assert.equal(paraLoja?.destinoEmpresaCnpj, cnpjDestinoCd, 'o CNPJ do comprovante é o da loja de destino')
    assert.equal(paraLoja?.destinoEmpresaRazaoSocial, 'Destino CD 877 Ltda')

    const paraCd = await buscarTransferenciaDoGrupo(daCd.id, [cdDestino.id], tx)
    assert.equal(paraCd?.empresaCnpj, null)
    assert.equal(paraCd?.destinoEmpresaCnpj, null, 'CD para CD: nenhum CNPJ no comprovante')
    throw new Desfazer()
  }), Desfazer)
})

test('origem em CD com destino de outra Conta: o destino fica de fora e o comprovante sai com o nome do grupo da origem', async () => {
  await assert.rejects(db.transaction(async tx => {
    const linha = async (q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: { id: string }[] }).rows[0]
    const contaA = await linha(sql`insert into contas (nome) values ('Comprov 627 A') returning id`)
    const contaB = await linha(sql`insert into contas (nome) values ('Comprov 627 B') returning id`)
    const origem = await linha(sql`insert into grupos (nome, razao_social, cnpj, conta_id) values ('Comprov 627 Origem', 'Origem 627 Ltda', ${cnpjDeTeste()}, ${contaA.id}) returning id`)
    const destinoB = await linha(sql`insert into grupos (nome, razao_social, cnpj, conta_id) values ('Comprov 627 Destino B', 'Destino 627 B Ltda', ${cnpjDeTeste()}, ${contaB.id}) returning id`)
    const cdOrigem = await linha(sql`insert into lojas (nome, cidade, endereco, grupo_id, tipo) values ('CD 627 Origem', 'C', 'R', ${origem.id}, 'cd') returning id`)
    const lojaB = await linha(sql`insert into lojas (nome, cidade, endereco, grupo_id) values ('Loja 627 B', 'C', 'R', ${destinoB.id}) returning id`)
    const ana = await linha(sql`insert into usuarios (id, nome, email, papel, loja_id) values (gen_random_uuid(), 'Ana 627', 'ana627@teste.test', 'aux_adm', ${cdOrigem.id}) returning id`)
    const modelo = await linha(sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max) values ('TESTE-627', 'T627', 'autopropelido', '1000', '', '') returning id`)
    const moto = await linha(sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade)
      values ('COMPROV627B', ${modelo.id}, ${lojaB.id}, 'CINZA', '1', 'disponivel', 'disponivel') returning id`)
    const transf = await linha(sql`insert into transferencias (moto_id, loja_origem_id, loja_destino_id, solicitado_por, status, data_resposta)
      values (${moto.id}, ${cdOrigem.id}, ${lojaB.id}, ${ana.id}, 'aceita', now()) returning id`)

    const deOrigem = await buscarTransferenciaDoGrupo(transf.id, [cdOrigem.id], tx)
    assert.ok(deOrigem)
    assert.equal(deOrigem.destinoEmpresaNome, null, 'destino de outra Conta: nem o nome do grupo dele')
    assert.equal(deOrigem.destinoEmpresaRazaoSocial, null, 'nem a razão dele')
    assert.equal(deOrigem.destinoEmpresaCnpj, null, 'nem o CNPJ dele')
    const comprovante = comprovanteDaTransferencia(deOrigem)
    assert.equal(comprovante.empresa, 'Comprov 627 Origem', 'sai o nome do grupo da origem')
    assert.equal(comprovante.cnpj, null, 'sem linha de CNPJ')
    throw new Desfazer()
  }), Desfazer)
})
