// Teste de banco: roda contra o Postgres descartável do CI (job `banco` do ci.yml).
// Como montar local: ver o cabeçalho de src/lib/pedido-venda.db.test.ts.
// Tabela notas_fiscais_devolucao (NF de devolução, migração 0230).
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, semearContaBase, semearGrupo, semearUsuario } from '@/test/semear-conta'
import { filtroDeNfDaConta } from '@/lib/notagateway/nf-viva'
import { RecusaUsuario } from '@/lib/resultado-action'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url
// Chave descartável só para o cifrar() da credencial da NG no teste da faixa.
process.env.CERT_MASTER_KEY ??= 'a'.repeat(64)
process.env.NOTAGATEWAY_TOKEN = 'token-de-teste-nao-real'

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
type Banco = typeof import('@/lib/notagateway/devolucao-banco')
type DepsFaixa = import('@/lib/notagateway/inutilizar-faixa').DependenciasFaixa
let db: Db['db']
let bd: Banco
let mf: typeof import('@/lib/notagateway/inutilizar-faixa')
let mi: typeof import('@/lib/notagateway/inutilizar')

before(async () => {
  ;({ db } = await import('@/lib/db'))
  bd = await import('@/lib/notagateway/devolucao-banco')
  mf = await import('@/lib/notagateway/inutilizar-faixa')
  mi = await import('@/lib/notagateway/inutilizar')
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}

async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await fn(tx); throw new Desfazer() }), Desfazer)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (tx: Tx, q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: any[] }).rows

async function semearConta(tx: Tx, nome: string, cnpj: string) {
  const base = await semearContaBase(tx, { prefixo: 'NFDEV', nome, cnpj })
  const vendId = await semearUsuario(tx, base, { papel: 'vendedor', rotulo: 'vend' })
  const [modelo] = await linhas(tx, sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max)
    values ('M', ${'NFDEV' + nome}, 'autopropelido', '1000', 'hub', '32') returning id`)
  const socioId = await semearUsuario(tx, base, { papel: 'admin_socio', rotulo: 'socio' })
  const socio = { id: socioId, papel: 'admin_socio', lojaId: base.lojaId, gruposAcesso: null, contaId: base.contaId }
  return { grupoId: base.grupoId, lojaId: base.lojaId, contaId: base.contaId, vendId, socio, modeloId: modelo.id as string }
}

async function semearVenda(tx: Tx, c: Awaited<ReturnType<typeof semearConta>>, chassi: string) {
  const [moto] = await linhas(tx, sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade)
    values (${chassi}, ${c.modeloId}, ${c.lojaId}, 'CINZA', '1', 'vendida', 'vendida') returning id`)
  const [pedido] = await linhas(tx, sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${moto.id}, ${c.lojaId}, ${c.vendId}) returning id`)
  const [venda] = await linhas(tx, sql`insert into vendas (pedido_venda_id, moto_id, loja_id, vendedor_id, efetivado_por, cliente_nome, cliente_cpf, valor, forma_pagamento)
    values (${pedido.id}, ${moto.id}, ${c.lojaId}, ${c.vendId}, ${c.vendId}, 'Cliente', '52998224725', 1000, 'pix') returning id, numero`)
  return { id: venda.id as string, numero: venda.numero as number }
}

async function semearNota(tx: Tx, venda: { id: string, numero: number }, grupoId: string, idExterno: string, status: string) {
  const [nota] = await linhas(tx, sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, payload)
    values (${venda.id}, ${venda.numero}, ${grupoId}, ${idExterno}, 'Producao', ${status}, '{}'::jsonb) returning id`)
  return nota.id as string
}

function inserirDevolucao(tx: Tx, o: {
  notaId: string, grupoId: string, vendaId: string | null, vendaNumero: number, idExterno: string, ambiente: string, status: string,
  chassi?: string | null, numero?: string | null, serie?: string | null,
}) {
  return tx.execute(sql`insert into notas_fiscais_devolucao
      (nota_original_id, grupo_id, venda_id, venda_numero, cliente_nome, chassi, id_externo, ambiente, status, numero, serie, motivo, payload)
    values (${o.notaId}, ${o.grupoId}, ${o.vendaId}, ${o.vendaNumero}, 'Cliente', ${o.chassi ?? null}, ${o.idExterno}, ${o.ambiente}, ${o.status},
      ${o.numero ?? null}, ${o.serie ?? null}, 'devolução do cliente', '{}'::jsonb)`)
}

test('uma devolução viva por nota e ambiente', async () => {
  await emTransacaoDesfeita(async tx => {
    const conta = await semearConta(tx, 'A', '00000000230001')
    const venda = await semearVenda(tx, conta, 'NFDEVVIVA')
    const nota = await semearNota(tx, venda, conta.grupoId, 'NFDEV-ORIG-1', 'Autorizada')
    const base = { notaId: nota, grupoId: conta.grupoId, vendaId: venda.id, vendaNumero: venda.numero, ambiente: 'Producao' }

    await inserirDevolucao(tx, { ...base, idExterno: 'NFDEV-D1', status: 'Enviando' })
    // Insert recusado aborta a transação do Postgres: o savepoint (transação aninhada) protege o resto do teste.
    await assert.rejects(
      tx.transaction(async sp => { await inserirDevolucao(sp, { ...base, idExterno: 'NFDEV-D2', status: 'Enviando' }) }),
      (e: Error & { cause?: Error }) => /notas_fiscais_devolucao_uma_viva_idx/.test(`${e.message} ${e.cause?.message ?? ''}`),
    )

    // Negada libera a vez.
    await tx.execute(sql`update notas_fiscais_devolucao set status = 'Negada' where id_externo = 'NFDEV-D1'`)
    await inserirDevolucao(tx, { ...base, idExterno: 'NFDEV-D3', status: 'Enviando' })
    const [r] = await linhas(tx, sql`select count(*)::int as n from notas_fiscais_devolucao where nota_original_id = ${nota}`)
    assert.equal(r.n, 2)
  })
})

test('homologação e produção não se travam', async () => {
  await emTransacaoDesfeita(async tx => {
    const conta = await semearConta(tx, 'H', '00000000230002')
    const venda = await semearVenda(tx, conta, 'NFDEVAMB')
    const nota = await semearNota(tx, venda, conta.grupoId, 'NFDEV-ORIG-2', 'Autorizada')
    const base = { notaId: nota, grupoId: conta.grupoId, vendaId: venda.id, vendaNumero: venda.numero, status: 'Enviando' }

    await inserirDevolucao(tx, { ...base, idExterno: 'NFDEV-HOM', ambiente: 'Homologacao' })
    await inserirDevolucao(tx, { ...base, idExterno: 'NFDEV-PRO', ambiente: 'Producao' })
    const [r] = await linhas(tx, sql`select count(*)::int as n from notas_fiscais_devolucao where nota_original_id = ${nota}`)
    assert.equal(r.n, 2)
  })
})

test('a devolução sobrevive à venda', async () => {
  await emTransacaoDesfeita(async tx => {
    const conta = await semearConta(tx, 'S', '00000000230003')
    const venda = await semearVenda(tx, conta, 'NFDEVSOBREV')
    const nota = await semearNota(tx, venda, conta.grupoId, 'NFDEV-ORIG-3', 'Autorizada')
    await inserirDevolucao(tx, {
      notaId: nota, grupoId: conta.grupoId, vendaId: venda.id, vendaNumero: venda.numero,
      idExterno: 'NFDEV-SOBREV', ambiente: 'Producao', status: 'Autorizada', chassi: 'NFDEVSOBREV',
    })

    // A venda apagada leva a NF de saída original (venda_id nulo), não a devolução.
    await tx.execute(sql`delete from vendas where id = ${venda.id}`)

    const [d] = await linhas(tx, sql`select venda_id, venda_numero, cliente_nome, chassi from notas_fiscais_devolucao where id_externo = 'NFDEV-SOBREV'`)
    assert.ok(d, 'a devolução some junto com a venda')
    assert.equal(d.venda_id, null)
    assert.equal(d.venda_numero, venda.numero)
    assert.equal(d.cliente_nome, 'Cliente')
    assert.equal(d.chassi, 'NFDEVSOBREV')
  })
})

// --- Gravação (devolucao-banco.ts, #task 3) ---

type ContaSemeada = Awaited<ReturnType<typeof semearConta>>

/** Conta com uma venda, a NF de saída autorizada e os dados que a gravação da devolução pede. */
async function semearParaDevolver(tx: Tx, nome: string, cnpj: string, chassi: string) {
  const conta = await semearConta(tx, nome, cnpj)
  const venda = await semearVenda(tx, conta, chassi)
  const nota = await semearNota(tx, venda, conta.grupoId, `NFDEV-ORIG-${chassi}`, 'Autorizada')
  const entrada = (extra: Partial<Parameters<Banco['gravarDevolucao']>[1]> = {}): Parameters<Banco['gravarDevolucao']>[1] => ({
    notaOriginalId: nota, grupoId: conta.grupoId, vendaId: venda.id, vendaNumero: venda.numero, clienteNome: 'Cliente', chassi,
    ambiente: 'Producao', motivo: 'devolução do cliente', emitidaPor: conta.vendId,
    montar: idExterno => ({ idExterno }), filtroDaConta: filtroDeNfDaConta({ papel: 'aux_adm', contaId: conta.contaId }), ...extra,
  })
  return { conta, venda, nota, entrada }
}

const devolucaoPorId = async (tx: Tx, id: string) => (await linhas(tx, sql`select * from notas_fiscais_devolucao where id = ${id}`))[0]

test('original sem CNPJ gravado: gravarDevolucao recusa com a frase de NF sem CNPJ e não grava linha (#628 D5)', async () => {
  await emTransacaoDesfeita(async tx => {
    const { nota, entrada } = await semearParaDevolver(tx, 'N', '00000000230021', 'NFDEVSEMCNPJ')
    await tx.execute(sql`update notas_fiscais_saida set cnpj_grupo_id = null where id = ${nota}`)
    await assert.rejects(bd.gravarDevolucao(tx, entrada()), (e: unknown) => e instanceof RecusaUsuario && e.message === 'Esta nota está sem o CNPJ gravado. Avise a equipe do MOVA.')
    const [r] = await linhas(tx, sql`select count(*)::int as n from notas_fiscais_devolucao where nota_original_id = ${nota}`)
    assert.equal(r.n, 0)
  })
})

test('segunda devolução viva é barrada', async () => {
  await emTransacaoDesfeita(async tx => {
    const { nota, entrada } = await semearParaDevolver(tx, 'V', '00000000230011', 'NFDEVBARRA')
    const primeira = await bd.gravarDevolucao(tx, entrada())
    assert.deepEqual(primeira.payload, { idExterno: primeira.idExterno })
    await assert.rejects(bd.gravarDevolucao(tx, entrada()), (e: unknown) => e instanceof bd.DevolucaoJaExiste && e.message === 'Já existe uma devolução desta nota')
    // O savepoint segurou a recusa: a transação segue de pé e só a primeira linha existe.
    const [r] = await linhas(tx, sql`select count(*)::int as n from notas_fiscais_devolucao where nota_original_id = ${nota}`)
    assert.equal(r.n, 1)
  })
})

test('recusada comum reenvia o mesmo id; denegada ganha id novo', async () => {
  await emTransacaoDesfeita(async tx => {
    const { venda, entrada } = await semearParaDevolver(tx, 'R', '00000000230012', 'NFDEVREENVIA')
    const primeira = await bd.gravarDevolucao(tx, entrada())
    assert.equal(primeira.idExterno, `mova-dev-${venda.numero}-1`)

    // 539: recusa comum, volta a Enviando na mesma linha, com o motivo e o payload novos e o resultado anterior limpo.
    await tx.execute(sql`update notas_fiscais_devolucao set status = 'Negada', motivo_status = '539 - Duplicidade de NF-e', numero = '77', serie = '1',
      chave = 'C', protocolo = 'P', link_danfe = 'D', link_xml = 'X', data_autorizacao = now() where id = ${primeira.id}`)
    const reenvio = await bd.gravarDevolucao(tx, entrada({ motivo: 'motivo corrigido', montar: id => ({ id, v: 2 }) }))
    assert.equal(reenvio.id, primeira.id)
    assert.equal(reenvio.idExterno, primeira.idExterno)
    const l = await devolucaoPorId(tx, primeira.id)
    assert.equal(l.status, 'Enviando')
    assert.equal(l.motivo, 'motivo corrigido')
    assert.deepEqual(l.payload, { id: primeira.idExterno, v: 2 })
    // Como gravarEnvio: o resultado da tentativa some, mas número e série ficam.
    assert.deepEqual([l.motivo_status, l.chave, l.protocolo, l.link_danfe, l.link_xml, l.data_autorizacao], Array(6).fill(null))
    assert.deepEqual([l.numero, l.serie], ['77', '1'])
    assert.deepEqual(reenvio.anterior, { status: 'Negada', motivoStatus: '539 - Duplicidade de NF-e', numero: '77' })
    assert.equal(primeira.anterior, null)

    // 302: denegada, o número fica na SEFAZ; id novo, linha nova.
    await tx.execute(sql`update notas_fiscais_devolucao set status = 'Negada', motivo_status = '302 - Irregularidade fiscal do destinatário' where id = ${primeira.id}`)
    const nova = await bd.gravarDevolucao(tx, entrada())
    assert.notEqual(nova.id, primeira.id)
    assert.equal(nova.idExterno, `mova-dev-${venda.numero}-2`)
    const [r] = await linhas(tx, sql`select count(*)::int as n from notas_fiscais_devolucao where venda_numero = ${venda.numero}`)
    assert.equal(r.n, 2)
  })
})

test('segunda chamada seguida ao reenvio é recusada e deixa a linha como está', async () => {
  await emTransacaoDesfeita(async tx => {
    const { nota, entrada } = await semearParaDevolver(tx, 'G', '00000000230013', 'NFDEVGUARDA')
    const primeira = await bd.gravarDevolucao(tx, entrada())
    await tx.execute(sql`update notas_fiscais_devolucao set status = 'Negada', motivo_status = '539 - Duplicidade' where id = ${primeira.id}`)
    await bd.gravarDevolucao(tx, entrada({ motivo: 'primeiro reenvio' }))
    // A linha já voltou a Enviando: a segunda chamada vai para o insert e esbarra na devolução viva.
    await assert.rejects(bd.gravarDevolucao(tx, entrada({ motivo: 'segundo reenvio' })), bd.DevolucaoJaExiste)
    const l = await devolucaoPorId(tx, primeira.id)
    assert.deepEqual([l.status, l.motivo], ['Enviando', 'primeiro reenvio'])
    const [r] = await linhas(tx, sql`select count(*)::int as n from notas_fiscais_devolucao where nota_original_id = ${nota}`)
    assert.equal(r.n, 1)
  })
})

test('escolha conferida antes da transação: se mudou, DevolucaoMudou e nada grava; aPartirDe empurra o id novo', async () => {
  await emTransacaoDesfeita(async tx => {
    const { conta, venda, nota, entrada } = await semearParaDevolver(tx, 'E', '00000000230081', 'NFDEVESCOLHA')
    const chave = { grupoId: conta.grupoId, vendaNumero: venda.numero, ambiente: 'Producao' as const, notaOriginalId: nota }
    const livre = await bd.escolherDevolucao(tx, chave)
    assert.deepEqual([livre.idExterno, livre.reenvia], [`mova-dev-${venda.numero}-1`, null])
    const g = await bd.gravarDevolucao(tx, entrada({ esperado: { idExterno: livre.idExterno, reenviaId: null } }))
    assert.equal(g.idExterno, livre.idExterno)

    // Recusada comum: a escolha agora é o reenvio da linha. Quem conferiu o id livre (reenviaId nulo) perdeu a vez.
    await tx.execute(sql`update notas_fiscais_devolucao set status = 'Negada', motivo_status = '539 - Duplicidade' where id = ${g.id}`)
    const reenvio = await bd.escolherDevolucao(tx, chave)
    assert.equal(reenvio.reenvia?.id, g.id)
    await assert.rejects(
      bd.gravarDevolucao(tx, entrada({ esperado: { idExterno: livre.idExterno, reenviaId: null } })),
      (e: unknown) => e instanceof bd.DevolucaoMudou,
    )
    assert.equal((await devolucaoPorId(tx, g.id)).status, 'Negada', 'nada foi gravado')
    const certo = await bd.gravarDevolucao(tx, entrada({ esperado: { idExterno: reenvio.idExterno, reenviaId: g.id } }))
    assert.equal(certo.id, g.id)

    // aPartirDe só vale para id novo: com a vez de outra nota livre, o sufixo sobe.
    const b = await semearParaDevolver(tx, 'F', '00000000230082', 'NFDEVESCOLHAB')
    const chaveB = { grupoId: b.conta.grupoId, vendaNumero: b.venda.numero, ambiente: 'Producao' as const, notaOriginalId: b.nota }
    const pulado = await bd.escolherDevolucao(tx, chaveB, 3)
    assert.equal(pulado.idExterno, `mova-dev-${b.venda.numero}-3`)
    const gb = await bd.gravarDevolucao(tx, b.entrada({ aPartirDe: 3, esperado: { idExterno: pulado.idExterno, reenviaId: null } }))
    assert.equal(gb.idExterno, pulado.idExterno)
  })
})

test('nota de outro grupo não grava devolução (a Conta B não devolve a nota da A)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearParaDevolver(tx, 'NA', '00000000230071', 'NFDEVOUTROA')
    const b = await semearConta(tx, 'NB', '00000000230072')
    await assert.rejects(
      bd.gravarDevolucao(tx, a.entrada({ grupoId: b.grupoId, emitidaPor: b.vendId })),
      (e: unknown) => e instanceof Error && e.message === 'Nota não encontrada',
    )
    const [r] = await linhas(tx, sql`select count(*)::int as n from notas_fiscais_devolucao where nota_original_id = ${a.nota}`)
    assert.equal(r.n, 0)
  })
})

test('Conta B não acha devolução da Conta A', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearParaDevolver(tx, 'A', '00000000230021', 'NFDEVISOLA')
    const b = await semearConta(tx, 'B', '00000000230022')
    const gravada = await bd.gravarDevolucao(tx, a.entrada())

    assert.equal((await bd.devolucaoDoUsuario(a.conta.socio, gravada.id, tx))?.id, gravada.id)
    const deB = await bd.devolucaoDoUsuario(b.socio, gravada.id, tx)
    const inexistente = await bd.devolucaoDoUsuario(b.socio, '00000000-0000-0000-0000-000000000000', tx)
    assert.equal(deB, null)
    assert.equal(inexistente, null)
    // O vendedor da Conta B também não.
    assert.equal(await bd.devolucaoDoUsuario({ papel: 'vendedor', lojaId: b.lojaId, gruposAcesso: null, contaId: b.contaId }, gravada.id, tx), null)
  })
})

test('admin acha a devolução de venda apagada', async () => {
  await emTransacaoDesfeita(async tx => {
    const { conta, venda, entrada } = await semearParaDevolver(tx, 'D', '00000000230031', 'NFDEVAPAGADA')
    const gravada = await bd.gravarDevolucao(tx, entrada())
    await tx.execute(sql`delete from vendas where id = ${venda.id}`)
    assert.equal((await devolucaoPorId(tx, gravada.id)).venda_id, null)

    const admin = { papel: 'admin_geral', lojaId: null, gruposAcesso: null, contaId: null }
    assert.equal((await bd.devolucaoDoUsuario(admin, gravada.id, tx))?.id, gravada.id)
    // O sócio da própria Conta também: a nota original guarda o grupo.
    assert.equal((await bd.devolucaoDoUsuario(conta.socio, gravada.id, tx))?.id, gravada.id)
    const outra = await semearConta(tx, 'O', '00000000230032')
    assert.equal(await bd.devolucaoDoUsuario(outra.socio, gravada.id, tx), null)
  })
})

test('devolucoesDaNota lista só as devoluções da nota', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearParaDevolver(tx, 'L', '00000000230041', 'NFDEVLISTA1')
    const b = await semearParaDevolver(tx, 'M', '00000000230042', 'NFDEVLISTA2')
    const da = await bd.gravarDevolucao(tx, a.entrada())
    await bd.gravarDevolucao(tx, b.entrada())
    assert.deepEqual((await bd.devolucoesDaNota(tx, a.conta.socio, a.nota)).map(l => l.id), [da.id])
  })
})

test('devolucoesDaNota: a Conta B não lê as devoluções da nota da Conta A; sem Conta, nada (#706)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearParaDevolver(tx, 'V', '00000000230043', 'NFDEVCONTAVIVA')
    const b = await semearConta(tx, 'W', '00000000230044')
    const da = await bd.gravarDevolucao(tx, a.entrada())
    assert.deepEqual((await bd.devolucoesDaNota(tx, a.conta.socio, a.nota)).map(l => l.id), [da.id])
    assert.deepEqual(await bd.devolucoesDaNota(tx, b.socio, a.nota), [])
    assert.deepEqual(await bd.devolucoesDaNota(tx, { papel: 'aux_adm', contaId: null }, a.nota), [])
  })
})

test('retorno grava número e chave sem mexer na venda', async () => {
  await emTransacaoDesfeita(async tx => {
    const { venda, entrada } = await semearParaDevolver(tx, 'T', '00000000230051', 'NFDEVRETORNO')
    await tx.execute(sql`update vendas set nota_fiscal_saida = '555' where id = ${venda.id}`)
    const estado = async () => (await linhas(tx, sql`select v.nota_fiscal_saida, m.disponibilidade, m.status, p.status as pedido
      from vendas v join motos m on m.id = v.moto_id join pedidos_venda p on p.id = v.pedido_venda_id where v.id = ${venda.id}`))[0]
    const antes = await estado()
    const gravada = await bd.gravarDevolucao(tx, entrada())

    await bd.aplicarRetornoDevolucao(tx, gravada.id, {
      status: 'Autorizada', motivoStatus: null, statusSefaz: '100 - Autorizado o uso da NF-e', numero: '901', serie: '1',
      chave: '3'.repeat(44), protocolo: 'PROT-1', linkDanfe: 'https://exemplo.invalid/danfe', linkXml: 'https://exemplo.invalid/xml',
      dataAutorizacao: '2026-12-01T15:00:00.000Z', dataUltimaAlteracao: null,
    })
    const l = await devolucaoPorId(tx, gravada.id)
    assert.deepEqual([l.status, l.numero, l.serie, l.chave, l.protocolo], ['Autorizada', '901', '1', '3'.repeat(44), 'PROT-1'])
    assert.equal(new Date(l.data_autorizacao).toISOString(), '2026-12-01T15:00:00.000Z')
    assert.deepEqual(await estado(), antes)

    // Resposta sem data não apaga a data gravada.
    await bd.aplicarRetornoDevolucao(tx, gravada.id, {
      status: 'Autorizada', motivoStatus: null, statusSefaz: null, numero: '901', serie: '1', chave: '3'.repeat(44), protocolo: 'PROT-1',
      linkDanfe: null, linkXml: null, dataAutorizacao: null, dataUltimaAlteracao: null,
    })
    assert.equal(new Date((await devolucaoPorId(tx, gravada.id)).data_autorizacao).toISOString(), '2026-12-01T15:00:00.000Z')
    assert.deepEqual(await estado(), antes)
  })
})

test('número de devolução autorizada aparece no aviso da faixa', async () => {
  await emTransacaoDesfeita(async tx => {
    const { cifrar } = await import('@/lib/cripto')
    const a = await semearParaDevolver(tx, 'F', '00000000230061', 'NFDEVFAIXA')
    const b = await semearParaDevolver(tx, 'FB', '00000000230062', 'NFDEVFAIXB')
    for (const g of [a.conta.grupoId, b.conta.grupoId]) {
      await tx.execute(sql`insert into notagateway_config (grupo_id, token, empresa_id, ambiente) values (${g}, ${cifrar('tok-cifrado')}, 'emp-1', 'Homologacao')`)
    }
    // Notas originais sem venda: a nota viva única por venda não deixa várias na mesma venda.
    const origem = async (n: string) => (await linhas(tx, sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, payload)
      values (null, ${a.venda.numero}, ${a.conta.grupoId}, ${`NFDEV-FAIXA-${n}`}, 'Producao', 'Autorizada', '{}'::jsonb) returning id`))[0].id as string
    const base = { grupoId: a.conta.grupoId, vendaId: a.venda.id, vendaNumero: a.venda.numero, serie: '1' }
    // Conta no aviso: autorizada na faixa, no grupo e no ambiente.
    await inserirDevolucao(tx, { ...base, notaId: await origem('17'), idExterno: 'NFDEV-F17', ambiente: 'Homologacao', status: 'Autorizada', numero: '17' })
    // Fora do aviso: recusada comum (número livre), produção, fora da faixa e série diferente.
    await inserirDevolucao(tx, { ...base, notaId: await origem('19'), idExterno: 'NFDEV-F19', ambiente: 'Homologacao', status: 'Negada', numero: '19' })
    await inserirDevolucao(tx, { ...base, notaId: await origem('20'), idExterno: 'NFDEV-F20', ambiente: 'Producao', status: 'Autorizada', numero: '20' })
    await inserirDevolucao(tx, { ...base, notaId: await origem('30'), idExterno: 'NFDEV-F30', ambiente: 'Homologacao', status: 'Autorizada', numero: '30' })
    await inserirDevolucao(tx, { ...base, notaId: await origem('21'), idExterno: 'NFDEV-F21', ambiente: 'Homologacao', status: 'Autorizada', numero: '21', serie: '2' })
    // Devolução de outro grupo, mesmo número e ambiente: não aparece.
    // A venda da B já tem a nota viva semeada; uma segunda esbarraria no índice de uma nota viva por venda.
    await inserirDevolucao(tx, { notaId: b.nota, grupoId: b.conta.grupoId, vendaId: b.venda.id, vendaNumero: b.venda.numero, idExterno: 'NFDEV-F18B', ambiente: 'Homologacao', status: 'Autorizada', numero: '18', serie: '1' })

    const deps: DepsFaixa = { exec: tx, enviar: async () => {}, vercelEnv: undefined, config: mi.configDoAmbiente, empresa: async () => ({ serie: '1', uf: 'MG' }) }
    const r = await mf.conferirFaixa(a.conta.socio, a.conta.grupoId,
      { ambiente: 'Homologacao', numeroInicial: '16', numeroFinal: '24', justificativa: 'Quebra na sequência da numeração' }, deps)
    assert.ok(r.ok)
    assert.deepEqual(r.conflitos.numerosDeNotas, [17])
  })
})

test('colisão entre grupos da mesma Conta: a devolução do 1º grupo conta no próximo id escolhido pelo 2º (#628 item 7)', async () => {
  await emTransacaoDesfeita(async tx => {
    const { conta, venda, nota, entrada } = await semearParaDevolver(tx, 'C', '00000000230031', 'NFDEVCOL')
    const primeira = await bd.gravarDevolucao(tx, entrada())
    assert.equal(primeira.idExterno, `mova-dev-${venda.numero}-1`)
    const outro = await semearGrupo(tx, conta.contaId, { prefixo: 'NFDEV', nome: 'C grupo 2', cnpj: cnpjDeTeste() })
    // NF original do 2º grupo, sem venda: a viva única por venda não deixa uma 2ª autorizada na mesma venda.
    const [notaDoOutro] = await linhas(tx, sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, payload)
      values (null, ${venda.numero}, ${outro.grupoId}, 'NFDEV-ORIG-COL-2', 'Producao', 'Autorizada', '{}'::jsonb) returning id`)
    const escolha = await bd.escolherDevolucao(tx, { grupoId: outro.grupoId, vendaNumero: venda.numero, ambiente: 'Producao', notaOriginalId: notaDoOutro.id })
    assert.equal(escolha.idExterno, `mova-dev-${venda.numero}-2`)
  })
})

test('devolução de grupo da Conta B com o mesmo número não muda o próximo id da Conta A (#628)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearParaDevolver(tx, 'BA', cnpjDeTeste(), 'NFDEVBDA')
    const b = await semearConta(tx, 'BB', cnpjDeTeste())
    const vendaB = await semearVenda(tx, b, 'NFDEVBDB')
    const notaB = await semearNota(tx, vendaB, b.grupoId, 'NFDEV-ORIG-BDB', 'Autorizada')
    const escolher = () => bd.escolherDevolucao(tx, { grupoId: a.conta.grupoId, vendaNumero: a.venda.numero, ambiente: 'Producao', notaOriginalId: a.nota })

    const antes = await escolher()
    assert.equal(antes.idExterno, `mova-dev-${a.venda.numero}-1`)
    // Devolução da Conta B com o número da venda da A: o id é único no banco, e o histórico da A não pode vê-la.
    await inserirDevolucao(tx, {
      notaId: notaB, grupoId: b.grupoId, vendaId: null, vendaNumero: a.venda.numero,
      idExterno: `mova-dev-${a.venda.numero}-1`, ambiente: 'Producao', status: 'Autorizada',
    })
    assert.deepEqual(await escolher(), antes)
  })
})
