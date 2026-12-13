// Moto já cadastrada que volta por NF de compra de outro CNPJ da mesma Conta (ADR-0026; Cesar, 08/12).
// Conferência e gravação de verdade no Postgres descartável: a moto muda de CNPJ no lugar, com a mesma
// linha, e a venda anterior continua no histórico.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, cnpjDoId, idDoInsert, semearContaBase, semearGrupo, semearModelo, semearSegundoCnpj, semearUsuario } from '@/test/semear-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import { CHAVE_MOVER_MOTO_OUTRO_CNPJ } from '@/lib/liberacao-gradual-lista'
import { motivoBloqueioPorVenda } from '@/lib/estado-moto'
import { vendaDoCicloAtual } from '@/lib/venda-do-ciclo'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
let db: Db['db']
let entrada: typeof import('@/lib/entrada-motos')
let soltarTrava: (() => Promise<void>) | undefined

// Grava liberação (só dentro de transação desfeita), então segura a trava de teste do banco.
before(async () => {
  ;({ db } = await import('@/lib/db'))
  entrada = await import('@/lib/entrada-motos')
  soltarTrava = await travarChaveDeTeste()
})

after(async () => {
  await soltarTrava?.()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}

async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await fn(tx); throw new Desfazer() }), Desfazer)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (tx: Tx, q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: any[] }).rows

const FICHA = { codigo: 'GIGA', descricao: 'GIGA MOTO CHEFE', ncm: '87116000', cest: '2600100', cfopEntrada: '5405', unidade: 'UN', origem: '4', cstIcmsEntrada: '60', cstPis: '01', cstCofins: '01', classTribIbsCbs: '', tpPint: '', valorUnitario: '6400.00' }

// Origem (CNPJ A) e destino (CNPJ B) são grupos diferentes da mesma Conta; outra é de outra Conta.
async function cenario(tx: Tx, prefixo: string) {
  // Ligada para todos os grupos; os testes de desligada e de grupo escolhido mudam isso dentro da própria transação.
  await ligarLiberacao(tx, CHAVE_MOVER_MOTO_OUTRO_CNPJ, 'todos')
  const cnpjA = cnpjDeTeste()
  const cnpjB = cnpjDeTeste()
  const cnpjC = cnpjDeTeste()
  const origem = await semearContaBase(tx, { prefixo, nome: 'Origem', cnpj: cnpjA })
  const destino = await semearGrupo(tx, origem.contaId, { prefixo, nome: 'Destino', cnpj: cnpjB })
  const outra = await semearContaBase(tx, { prefixo, nome: 'Outra', cnpj: cnpjC })
  const socioId = await semearUsuario(tx, origem, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comConta: true })
  const modeloId = await semearModelo(tx, prefixo + ' MODELO')

  const moto = (chassi: string, lojaId: string, nf: string, status: string, disponibilidade: string | null, conta = modeloId) =>
    idDoInsert(tx, sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade)
      values (${chassi}, ${conta}, ${lojaId}, 'PRETA', ${nf}, ${status}::moto_status, ${disponibilidade}::disponibilidade_moto) returning id`)

  const vender = async (motoId: string, lojaId: string, nfSaida: string) => {
    const pedidoId = await idDoInsert(tx, sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id, status)
      values (${motoId}, ${lojaId}, ${socioId}, 'efetivado') returning id`)
    await tx.execute(sql`insert into vendas (pedido_venda_id, moto_id, loja_id, vendedor_id, efetivado_por, cliente_nome, cliente_cpf, valor, forma_pagamento, nota_fiscal_saida)
      values (${pedidoId}, ${motoId}, ${lojaId}, ${socioId}, ${socioId}, 'Cliente', '52998224725', 1000, 'pix', ${nfSaida})`)
  }

  const entradaDoXml = (chassi: string, o: { nf?: string; emitente?: string; destinatario?: string; modeloId?: string } = {}) => ({
    chassi,
    cor: 'CINZA',
    motor: '',
    modeloId: o.modeloId ?? modeloId,
    precoCompra: '6400',
    notaFiscal: o.nf ?? '40697',
    emitenteCnpj: o.emitente ?? cnpjA,
    destinatarioCnpj: o.destinatario ?? cnpjB,
  })

  return { cnpjA, cnpjB, cnpjC, origem, destino, outra, socioId, modeloId, moto, vender, entradaDoXml }
}

const estadoDaMoto = async (tx: Tx, motoId: string) => (await linhas(tx, sql`
  select m.loja_id, m.grupo_entrada_id, m.cnpj_entrada_id, m.nota_fiscal_entrada, m.status, m.disponibilidade
  from motos m where m.id = ${motoId}`))[0]

test('moto vendida pela NF que chega sai do CNPJ de origem e entra no CNPJ da compra, sem duplicar', () => emTransacaoDesfeita(async tx => {
  const c = await cenario(tx, 'EMOV1')
  const chassi = 'EMOVCHASSI0001'
  const motoId = await c.moto(chassi, c.origem.lojaId, '596', 'vendida', 'vendida')
  await c.vender(motoId, c.origem.lojaId, '40697')
  const usuarioId = c.socioId

  const { prontas, erros } = await entrada.conferirMotosDaEntrada(tx, c.destino.lojaId, [c.entradaDoXml(chassi)], { grupoLiberado: null })
  assert.deepEqual(erros, [])
  assert.equal(prontas[0].movimento?.motoId, motoId)

  const fichas = [{ chassi, emitente: { cnpj: c.cnpjA, nome: 'Origem', nfNumero: '40697', nfChave: 'CHAVE40697' }, ficha: FICHA }]
  assert.equal(await entrada.gravarMotosConferidas(tx, { lojaId: c.destino.lojaId, usuarioId, status: 'caixa', prontas, fiscais: fichas }), 1)

  const [cnpjDeB] = await linhas(tx, sql`select id from cnpjs_grupo where cnpj = ${c.cnpjB}`)
  assert.deepEqual(await estadoDaMoto(tx, motoId), {
    loja_id: c.destino.lojaId,
    grupo_entrada_id: c.destino.grupoId,
    cnpj_entrada_id: cnpjDeB.id,
    nota_fiscal_entrada: '40697',
    status: 'caixa',
    disponibilidade: null,
  })
  assert.equal((await linhas(tx, sql`select count(*)::int as n from motos where chassi = ${chassi}`))[0].n, 1)
  assert.equal((await linhas(tx, sql`select count(*)::int as n from vendas where moto_id = ${motoId} and nota_fiscal_saida = '40697'`))[0].n, 1)
  assert.deepEqual(await linhas(tx, sql`select loja_origem_id, loja_destino_id, status_anterior, status_novo from historico_estoque
    where moto_id = ${motoId} and tipo = 'entrada'`), [{
    loja_origem_id: c.origem.lojaId,
    loja_destino_id: c.destino.lojaId,
    status_anterior: 'vendida',
    status_novo: 'caixa',
  }])
  assert.deepEqual(await linhas(tx, sql`select emitente_cnpj, nf_numero from motos_fiscal where moto_id = ${motoId}`), [{
    emitente_cnpj: c.cnpjA,
    nf_numero: '40697',
  }])
}))

test('o lote da tela também move a moto, pelo mesmo caminho', () => emTransacaoDesfeita(async tx => {
  const c = await cenario(tx, 'EMOV2')
  const chassi = 'EMOVCHASSI0002'
  const motoId = await c.moto(chassi, c.origem.lojaId, '596', 'vendida', 'vendida')
  await c.vender(motoId, c.origem.lojaId, '40697')
  const moto = c.entradaDoXml(chassi)
  const { idPorChassi, erros } = await entrada.inserirMotosUmaAUma(tx, {
    lojaId: c.destino.lojaId,
    usuario: { id: c.socioId, grupoLiberado: null },
    status: 'caixa',
    motos: [{ chassi, moto, precoCompra: moto.precoCompra }],
  })
  assert.deepEqual(erros, [])
  assert.equal(idPorChassi.get(chassi), motoId)
  assert.equal((await estadoDaMoto(tx, motoId)).loja_id, c.destino.lojaId)
}))

test('admin_rede na persona de um grupo: moto de outro grupo da mesma Conta não move e recebe a frase neutra', () => emTransacaoDesfeita(async tx => {
  const c = await cenario(tx, 'EMOV10')
  const chassi = 'EMOVCHASSI0010'
  const motoId = await c.moto(chassi, c.origem.lojaId, '596', 'vendida', 'vendida')
  await c.vender(motoId, c.origem.lojaId, '40697')
  const antes = await estadoDaMoto(tx, motoId)
  // A persona está no grupo de destino; a moto está no grupo de origem, da mesma Conta, fora do escopo.
  const persona = { grupoLiberado: c.destino.grupoId }

  const { erros } = await entrada.conferirMotosDaEntrada(tx, c.destino.lojaId, [c.entradaDoXml(chassi)], persona)
  assert.deepEqual(erros, [`${chassi}: ${entrada.CHASSI_RECUSADO}`])
  assert.deepEqual(await estadoDaMoto(tx, motoId), antes)

  const moto = c.entradaDoXml(chassi)
  const tela = await entrada.inserirMotosUmaAUma(tx, {
    lojaId: c.destino.lojaId,
    usuario: { id: c.socioId, ...persona },
    status: 'caixa',
    motos: [{ chassi, moto, precoCompra: moto.precoCompra }],
  })
  assert.deepEqual(tela.erros, [`${chassi}: ${entrada.CHASSI_RECUSADO}`])
  assert.equal(tela.idPorChassi.size, 0)
  assert.deepEqual(await estadoDaMoto(tx, motoId), antes)
}))

test('depois da entrada, a venda que trouxe a moto não conta para a trava de estoque; a venda nova conta', () => emTransacaoDesfeita(async tx => {
  const c = await cenario(tx, 'EMOV11')
  const chassi = 'EMOVCHASSI0011'
  const motoId = await c.moto(chassi, c.origem.lojaId, '596', 'vendida', 'vendida')
  await c.vender(motoId, c.origem.lojaId, '40697')
  const moto = c.entradaDoXml(chassi)
  const { idPorChassi, erros } = await entrada.inserirMotosUmaAUma(tx, {
    lojaId: c.destino.lojaId,
    usuario: { id: c.socioId, grupoLiberado: null },
    status: 'caixa',
    motos: [{ chassi, moto, precoCompra: moto.precoCompra }],
  })
  assert.deepEqual(erros, [])
  assert.equal(idPorChassi.get(chassi), motoId)

  const anterior = await vendaDoCicloAtual(tx, motoId)
  assert.equal(anterior, null)
  assert.equal(motivoBloqueioPorVenda(anterior, { status: 'montada' }), null)

  await c.vender(motoId, c.destino.lojaId, '40800')
  const nova = await vendaDoCicloAtual(tx, motoId)
  assert.equal(nova?.notaFiscalSaida, '40800')
  assert.notEqual(motivoBloqueioPorVenda(nova, { status: 'montada' }), null)
  assert.equal((await linhas(tx, sql`select count(*)::int as n from vendas where moto_id = ${motoId}`))[0].n, 2)
}))

test('mesma NF que a moto já tem: recusa e a moto não muda', () => emTransacaoDesfeita(async tx => {
  const c = await cenario(tx, 'EMOV3')
  const chassi = 'EMOVCHASSI0003'
  const motoId = await c.moto(chassi, c.origem.lojaId, '40697', 'caixa', 'disponivel')
  const antes = await estadoDaMoto(tx, motoId)

  const { erros } = await entrada.conferirMotosDaEntrada(tx, c.destino.lojaId, [c.entradaDoXml(chassi)], { grupoLiberado: null })
  assert.deepEqual(erros, [`${chassi}: chassi já existe no sistema (a moto já tem entrada com esta NF)`])
  assert.deepEqual(await estadoDaMoto(tx, motoId), antes)
}))

test('venda vigente em outra NF de saída: recusa e a moto não muda', () => emTransacaoDesfeita(async tx => {
  const c = await cenario(tx, 'EMOV4')
  const chassi = 'EMOVCHASSI0004'
  const motoId = await c.moto(chassi, c.origem.lojaId, '596', 'vendida', 'vendida')
  await c.vender(motoId, c.origem.lojaId, '351')
  const antes = await estadoDaMoto(tx, motoId)

  const { erros } = await entrada.conferirMotosDaEntrada(tx, c.destino.lojaId, [c.entradaDoXml(chassi)], { grupoLiberado: null })
  assert.deepEqual(erros, [`${chassi}: chassi já existe no sistema (a moto foi vendida em outra NF (351))`])
  assert.deepEqual(await estadoDaMoto(tx, motoId), antes)
}))

test('NF destinada a outro CNPJ, que não é o da loja: recusa e a moto não muda', () => emTransacaoDesfeita(async tx => {
  const c = await cenario(tx, 'EMOV5')
  const chassi = 'EMOVCHASSI0005'
  const motoId = await c.moto(chassi, c.origem.lojaId, '596', 'caixa', 'disponivel')
  const antes = await estadoDaMoto(tx, motoId)

  const { erros } = await entrada.conferirMotosDaEntrada(tx, c.destino.lojaId, [c.entradaDoXml(chassi, { destinatario: c.cnpjC })], { grupoLiberado: null })
  assert.deepEqual(erros, [`${chassi}: chassi já existe no sistema (a NF não é de CNPJ do grupo da loja de destino)`])
  assert.deepEqual(await estadoDaMoto(tx, motoId), antes)
}))

test('XML sem destinatário não move: a recusa é a de chassi já cadastrado', () => emTransacaoDesfeita(async tx => {
  const c = await cenario(tx, 'EMOV6')
  const chassi = 'EMOVCHASSI0006'
  const motoId = await c.moto(chassi, c.origem.lojaId, '596', 'vendida', 'vendida')
  await c.vender(motoId, c.origem.lojaId, '40697')
  const antes = await estadoDaMoto(tx, motoId)

  const { erros } = await entrada.conferirMotosDaEntrada(tx, c.destino.lojaId, [c.entradaDoXml(chassi, { destinatario: '' })], { grupoLiberado: null })
  assert.deepEqual(erros, [`${chassi}: chassi já existe no sistema`])
  assert.deepEqual(await estadoDaMoto(tx, motoId), antes)
}))

test('moto de outra Conta: recusa com a frase neutra e não muda', () => emTransacaoDesfeita(async tx => {
  const c = await cenario(tx, 'EMOV7')
  const chassi = 'EMOVCHASSI0007'
  const motoId = await c.moto(chassi, c.outra.lojaId, '596', 'caixa', 'disponivel')
  const antes = await estadoDaMoto(tx, motoId)

  const { erros } = await entrada.conferirMotosDaEntrada(tx, c.destino.lojaId, [c.entradaDoXml(chassi)], { grupoLiberado: null })
  assert.deepEqual(erros, [`${chassi}: ${entrada.CHASSI_RECUSADO}`])
  assert.deepEqual(await estadoDaMoto(tx, motoId), antes)
}))

test('liberação desligada: a mesma NF que moveria a moto vira a recusa de chassi já cadastrado', () => emTransacaoDesfeita(async tx => {
  const c = await cenario(tx, 'EMOV8')
  await desligarLiberacao(tx, CHAVE_MOVER_MOTO_OUTRO_CNPJ)
  const chassi = 'EMOVCHASSI0008'
  const motoId = await c.moto(chassi, c.origem.lojaId, '596', 'vendida', 'vendida')
  await c.vender(motoId, c.origem.lojaId, '40697')
  const antes = await estadoDaMoto(tx, motoId)

  const { erros } = await entrada.conferirMotosDaEntrada(tx, c.destino.lojaId, [c.entradaDoXml(chassi)], { grupoLiberado: null })
  assert.deepEqual(erros, [`${chassi}: chassi já existe no sistema`])
  assert.deepEqual(await estadoDaMoto(tx, motoId), antes)
}))

test('liberação ligada só no grupo de origem: não move para a loja de outro grupo', () => emTransacaoDesfeita(async tx => {
  const c = await cenario(tx, 'EMOV9')
  await ligarLiberacao(tx, CHAVE_MOVER_MOTO_OUTRO_CNPJ, 'escolhidos', [c.origem.grupoId])
  const chassi = 'EMOVCHASSI0009'
  const motoId = await c.moto(chassi, c.origem.lojaId, '596', 'vendida', 'vendida')
  await c.vender(motoId, c.origem.lojaId, '40697')
  const antes = await estadoDaMoto(tx, motoId)

  const { erros } = await entrada.conferirMotosDaEntrada(tx, c.destino.lojaId, [c.entradaDoXml(chassi)], { grupoLiberado: null })
  assert.deepEqual(erros, [`${chassi}: chassi já existe no sistema`])
  assert.deepEqual(await estadoDaMoto(tx, motoId), antes)
}))

// Grupo com 2 CNPJs (#630): a NF pode ser de qualquer CNPJ do grupo da loja de destino, CD incluso.

test('moto vendida pela NF do 2º CNPJ do grupo entra pela loja do 1º e grava o 2º como CNPJ de entrada', () => emTransacaoDesfeita(async tx => {
  const c = await cenario(tx, 'EMOV15')
  const chassi = 'EMOVCHASSI0015'
  const motoId = await c.moto(chassi, c.origem.lojaId, '596', 'vendida', 'vendida')
  await c.vender(motoId, c.origem.lojaId, '40697')
  const cnpjSegundo = await cnpjDoId(tx, await semearSegundoCnpj(tx, c.destino.grupoId))

  const { prontas, erros } = await entrada.conferirMotosDaEntrada(tx, c.destino.lojaId, [c.entradaDoXml(chassi, { destinatario: cnpjSegundo })], { grupoLiberado: null })
  assert.deepEqual(erros, [])
  assert.equal(prontas[0].movimento?.motoId, motoId)
  await entrada.gravarMotosConferidas(tx, { lojaId: c.destino.lojaId, usuarioId: c.socioId, status: 'caixa', prontas, fiscais: [] })

  const [cnpjDoSegundo] = await linhas(tx, sql`select id from cnpjs_grupo where cnpj = ${cnpjSegundo}`)
  assert.deepEqual(await estadoDaMoto(tx, motoId), {
    loja_id: c.destino.lojaId,
    grupo_entrada_id: c.destino.grupoId,
    cnpj_entrada_id: cnpjDoSegundo.id,
    nota_fiscal_entrada: '40697',
    status: 'caixa',
    disponibilidade: null,
  })
}))

test('moto vendida pela NF do CNPJ do grupo entra numa loja CD (sem CNPJ) e grava esse CNPJ como de entrada', () => emTransacaoDesfeita(async tx => {
  const c = await cenario(tx, 'EMOV16')
  const chassi = 'EMOVCHASSI0016'
  const motoId = await c.moto(chassi, c.origem.lojaId, '596', 'vendida', 'vendida')
  await c.vender(motoId, c.origem.lojaId, '40697')
  const [cd] = await linhas(tx, sql`insert into lojas (nome, cidade, endereco, grupo_id, tipo, cnpj_grupo_id)
    values ('EMOV16 CD', 'C', 'R', ${c.destino.grupoId}, 'cd', null) returning id`)

  const { prontas, erros } = await entrada.conferirMotosDaEntrada(tx, cd.id, [c.entradaDoXml(chassi)], { grupoLiberado: null })
  assert.deepEqual(erros, [])
  assert.equal(prontas[0].movimento?.motoId, motoId)
  await entrada.gravarMotosConferidas(tx, { lojaId: cd.id, usuarioId: c.socioId, status: 'caixa', prontas, fiscais: [] })

  const [cnpjDoDestino] = await linhas(tx, sql`select id from cnpjs_grupo where cnpj = ${c.cnpjB}`)
  assert.deepEqual(await estadoDaMoto(tx, motoId), {
    loja_id: cd.id,
    grupo_entrada_id: c.destino.grupoId,
    cnpj_entrada_id: cnpjDoDestino.id,
    nota_fiscal_entrada: '40697',
    status: 'caixa',
    disponibilidade: null,
  })
}))

test('NF de CNPJ de outro grupo da mesma Conta: a moto não move, nem para a loja de destino nem para o CD', () => emTransacaoDesfeita(async tx => {
  const c = await cenario(tx, 'EMOV17')
  const chassi = 'EMOVCHASSI0017'
  const motoId = await c.moto(chassi, c.origem.lojaId, '596', 'vendida', 'vendida')
  await c.vender(motoId, c.origem.lojaId, '40697')
  const antes = await estadoDaMoto(tx, motoId)
  const cnpjIrmao = cnpjDeTeste()
  await semearGrupo(tx, c.origem.contaId, { prefixo: 'EMOV17', nome: 'Irmao', cnpj: cnpjIrmao })
  const [cd] = await linhas(tx, sql`insert into lojas (nome, cidade, endereco, grupo_id, tipo, cnpj_grupo_id)
    values ('EMOV17 CD', 'C', 'R', ${c.destino.grupoId}, 'cd', null) returning id`)
  const xml = c.entradaDoXml(chassi, { destinatario: cnpjIrmao })

  for (const lojaId of [c.destino.lojaId, cd.id]) {
    const { erros } = await entrada.conferirMotosDaEntrada(tx, lojaId, [xml], { grupoLiberado: null })
    assert.deepEqual(erros, [`${chassi}: chassi já existe no sistema (a NF não é de CNPJ do grupo da loja de destino)`])
    assert.deepEqual(await estadoDaMoto(tx, motoId), antes)
  }
}))

// Achados da revisão da release v1.58.0 (#662), sobre o código do #648.

test('moto que volta ao CNPJ de origem (A→B→A): nenhuma venda dos ciclos encerrados trava a venda nova', () => emTransacaoDesfeita(async tx => {
  const c = await cenario(tx, 'EMOV12')
  const chassi = 'EMOVCHASSI0012'
  const motoId = await c.moto(chassi, c.origem.lojaId, '596', 'vendida', 'vendida')
  await c.vender(motoId, c.origem.lojaId, '40697')
  const usuario = { id: c.socioId, grupoLiberado: null }

  // A → B pela NF 40697.
  const ida = c.entradaDoXml(chassi)
  const r1 = await entrada.inserirMotosUmaAUma(tx, { lojaId: c.destino.lojaId, usuario, status: 'caixa', motos: [{ chassi, moto: ida, precoCompra: ida.precoCompra }] })
  assert.deepEqual(r1.erros, [])
  // B vende pela NF 40800 e a moto volta para A.
  await c.vender(motoId, c.destino.lojaId, '40800')
  const volta = c.entradaDoXml(chassi, { nf: '40800', emitente: c.cnpjB, destinatario: c.cnpjA })
  const r2 = await entrada.inserirMotosUmaAUma(tx, { lojaId: c.origem.lojaId, usuario, status: 'caixa', motos: [{ chassi, moto: volta, precoCompra: volta.precoCompra }] })
  assert.deepEqual(r2.erros, [])
  assert.equal((await estadoDaMoto(tx, motoId)).loja_id, c.origem.lojaId)

  const vigente = await vendaDoCicloAtual(tx, motoId)
  assert.equal(vigente, null)
  assert.equal(motivoBloqueioPorVenda(vigente, { status: 'montada' }), null)

  await c.vender(motoId, c.origem.lojaId, '40900')
  assert.equal((await vendaDoCicloAtual(tx, motoId))?.notaFiscalSaida, '40900')
}))

test('a mesma NF importada duas vezes depois de planejada: a segunda gravação recusa e não duplica o histórico', () => emTransacaoDesfeita(async tx => {
  const c = await cenario(tx, 'EMOV13')
  const chassi = 'EMOVCHASSI0013'
  const motoId = await c.moto(chassi, c.origem.lojaId, '596', 'vendida', 'vendida')
  await c.vender(motoId, c.origem.lojaId, '40697')
  const opcoes = { lojaId: c.destino.lojaId, usuarioId: c.socioId, status: 'caixa' as const, fiscais: [] }

  // As duas importações conferem antes de qualquer uma gravar: as duas planejam o mesmo movimento.
  const a = await entrada.conferirMotosDaEntrada(tx, c.destino.lojaId, [c.entradaDoXml(chassi)], { grupoLiberado: null })
  const b = await entrada.conferirMotosDaEntrada(tx, c.destino.lojaId, [c.entradaDoXml(chassi)], { grupoLiberado: null })
  assert.deepEqual([a.erros, b.erros], [[], []])

  await entrada.gravarMotosConferidas(tx, { ...opcoes, prontas: a.prontas })
  await assert.rejects(entrada.gravarMotosConferidas(tx, { ...opcoes, prontas: b.prontas }), /mudou/)
  assert.equal((await linhas(tx, sql`select count(*)::int as n from historico_estoque where moto_id = ${motoId} and tipo = 'entrada'`))[0].n, 1)
}))

test('venda ou reserva criada entre a conferência e a gravação: a moto não é movida', () => emTransacaoDesfeita(async tx => {
  const c = await cenario(tx, 'EMOV14')
  const chassi = 'EMOVCHASSI0014'
  const motoId = await c.moto(chassi, c.origem.lojaId, '596', 'vendida', 'vendida')
  await c.vender(motoId, c.origem.lojaId, '40697')
  const opcoes = { lojaId: c.destino.lojaId, usuarioId: c.socioId, status: 'caixa' as const, fiscais: [] }

  const conferida = await entrada.conferirMotosDaEntrada(tx, c.destino.lojaId, [c.entradaDoXml(chassi)], { grupoLiberado: null })
  assert.deepEqual(conferida.erros, [])
  await tx.execute(sql`insert into reservas (moto_id, loja_id, vendedor_id, valor_reserva, meio_pagamento, data_prevista_finalizacao, status)
    values (${motoId}, ${c.origem.lojaId}, ${c.socioId}, 100, 'pix', '2026-12-31', 'ativa')`)
  const antes = await estadoDaMoto(tx, motoId)

  await assert.rejects(entrada.gravarMotosConferidas(tx, { ...opcoes, prontas: conferida.prontas }), /mudou/)
  assert.deepEqual(await estadoDaMoto(tx, motoId), antes)
  assert.equal((await linhas(tx, sql`select count(*)::int as n from historico_estoque where moto_id = ${motoId} and tipo = 'entrada'`))[0].n, 0)
}))
