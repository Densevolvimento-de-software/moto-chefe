// Teste de banco: Postgres descartável, como src/lib/pecas-da-conta.db.test.ts.
// Maquininhas por grupo (#460): a loja da Conta B não lista nem grava maquininha da Conta A.
// Também cobre o CNPJ preenchido pela 0246 (#633), inclusive a FK composta.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, cnpjIdDoGrupo, idDoInsert, nomeDeTeste, recusado, recusadoPorNulo, semearContaBase, semearContaVazia, semearDoisCnpjs, semearGrupo, semearUsuario, type Executor } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
let db: Db['db']
let mod: typeof import('@/lib/maquininhas')
let aplicarVendaPeca: typeof import('@/lib/venda-peca')['aplicarVendaPeca']
let editarVendaPecaTx: typeof import('@/lib/editar-venda-peca')['editarVendaPecaTx']
let conferirMaquininhasDaOS: typeof import('@/lib/pagamento-os')['conferirMaquininhasDaOS']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  mod = await import('@/lib/maquininhas')
  ;({ aplicarVendaPeca } = await import('@/lib/venda-peca'))
  ;({ editarVendaPecaTx } = await import('@/lib/editar-venda-peca'))
  ;({ conferirMaquininhasDaOS } = await import('@/lib/pagamento-os'))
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

async function semearConta(tx: Tx, nome: string, cnpj: string, operadora: string | null) {
  const base = await semearContaBase(tx, { prefixo: 'MQ460', nome, cnpj })
  const vendId = await semearUsuario(tx, base, { papel: 'vendedor', rotulo: 'vend' })
  const [peca] = await linhas(tx, sql`insert into pecas_catalogo (nome, valor, conta_id) values (${'Retrovisor ' + nome}, 50, ${base.contaId}) returning id`)
  if (operadora) {
    await linhas(tx, sql`insert into maquininhas (grupo_id, nome, operadora) values (${base.grupoId}, 'Maq', ${operadora})`)
  }
  return { grupoId: base.grupoId, lojaId: base.lojaId, vendId, pecaId: peca.id as string }
}

const vendaCartao = (lojaId: string, pecaId: string, operadora?: string) => ({
  lojaId, itens: [{ pecaId, quantidade: 1 }],
  pagamentos: [{ tipo: 'cartao_credito', valor: 50, parcelas: 1, ...(operadora ? { operadora } : {}) }],
})

test('loja lista só as maquininhas ativas do próprio grupo (#460)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191', 'stone')
    const b = await semearConta(tx, 'B', '22222222000191', 'pagueveloz')
    await linhas(tx, sql`insert into maquininhas (grupo_id, nome, operadora, ativo) values (${b.grupoId}, 'Velha', 'infinitypay', false)`)

    assert.deepEqual((await mod.maquininhasDaLoja(tx, a.lojaId)).map(m => m.operadora), ['stone'])
    assert.deepEqual((await mod.maquininhasDaLoja(tx, b.lojaId)).map(m => m.operadora), ['pagueveloz'])
    const c = await semearConta(tx, 'C', '33333333000191', null)
    assert.deepEqual(await mod.maquininhasDaLoja(tx, c.lojaId), [])
  })
})

test('venda de peça na Conta B recusa maquininha só da Conta A, com a mesma frase de inexistente (#460)', async () => {
  await emTransacaoDesfeita(async tx => {
    await semearConta(tx, 'A', '11111111000191', 'stone')
    const b = await semearConta(tx, 'B', '22222222000191', 'pagueveloz')
    for (const op of ['stone', 'nao-existe']) {
      await assert.rejects(aplicarVendaPeca(tx, b.vendId, vendaCartao(b.lojaId, b.pecaId, op)), /Maquininha não encontrada/)
    }
    const [{ n }] = await linhas(tx, sql`select count(*)::int n from vendas_pecas where loja_id = ${b.lojaId}`)
    assert.equal(n, 0)

    await aplicarVendaPeca(tx, b.vendId, vendaCartao(b.lojaId, b.pecaId, 'pagueveloz'))
    await aplicarVendaPeca(tx, b.vendId, vendaCartao(b.lojaId, b.pecaId))
  })
})

test('edição de venda de peça mantém a operadora antiga, mas não troca para maquininha de outra Conta (#460)', async () => {
  await emTransacaoDesfeita(async tx => {
    await semearConta(tx, 'A', '11111111000191', 'stone')
    const b = await semearConta(tx, 'B', '22222222000191', 'pagueveloz')
    const { id: vendaId } = await aplicarVendaPeca(tx, b.vendId, vendaCartao(b.lojaId, b.pecaId, 'pagueveloz'))
    // Venda antiga com operadora que o grupo não tem mais.
    await linhas(tx, sql`update vendas_pecas set pagamentos = '[{"tipo":"cartao_credito","valor":50,"operadora":"infinitypay","parcelas":1}]'::jsonb where id = ${vendaId}`)
    const [{ grupo_id: grupoId }] = await linhas(tx, sql`select grupo_id from lojas where id = ${b.lojaId}`)
    const editar = (operadora: string) => editarVendaPecaTx(tx, {
      vendaId, grupoId, papel: 'admin_socio', usuarioId: b.vendId,
      itens: [{ pecaId: b.pecaId, quantidade: 1 }],
      pagamentos: [{ tipo: 'cartao_credito', valor: 50, parcelas: 1, operadora }],
    })

    await editar('infinitypay')
    await assert.rejects(editar('stone'), /Maquininha não encontrada/)
  })
})

test('conferirMaquininhas: Conta B recusa a da A; cartão sem operadora passa (#460)', async () => {
  await emTransacaoDesfeita(async tx => {
    await semearConta(tx, 'A', '11111111000191', 'stone')
    const b = await semearConta(tx, 'B', '22222222000191', 'pagueveloz')
    await assert.rejects(mod.conferirMaquininhas(tx, b.lojaId, [{ operadora: 'stone' }]), /Maquininha não encontrada/)
    await mod.conferirMaquininhas(tx, b.lojaId, [{ operadora: 'pagueveloz' }, { operadora: '' }, {}])
    await mod.conferirMaquininhas(tx, b.lojaId, [{ operadora: 'stone' }], ['stone'])
  })
})

test('pagamento de OS (fechamento ou aprovação) na Conta B recusa maquininha só da Conta A (#460)', async () => {
  await emTransacaoDesfeita(async tx => {
    await semearConta(tx, 'A', '11111111000191', 'stone')
    const b = await semearConta(tx, 'B', '22222222000191', 'pagueveloz')
    const [os] = await linhas(tx, sql`insert into ordens_servico (loja_id, aberta_por, descricao, pagamentos)
      values (${b.lojaId}, ${b.vendId}, 'OS MQ460', '[{"tipo":"cartao_credito","valor":50,"operadora":"infinitypay"}]'::jsonb) returning id`)
    const cartao = (operadora: string) => [{ tipo: 'cartao_credito', valor: 50, operadora }]

    await assert.rejects(conferirMaquininhasDaOS(tx, os.id, cartao('stone')), /Maquininha não encontrada/)
    await assert.rejects(conferirMaquininhasDaOS(tx, '00000000-0000-0000-0000-000000000000', cartao('pagueveloz')), /OS não encontrada/)
    await conferirMaquininhasDaOS(tx, os.id, cartao('pagueveloz'))
    await conferirMaquininhasDaOS(tx, os.id, cartao('infinitypay'))
  })
})

test('maquininha gravada sem CNPJ, num grupo de 1 CNPJ, recebe o CNPJ do grupo (#633)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191', null)
    const cnpjId = await cnpjIdDoGrupo(tx, a.grupoId)
    const [m] = await linhas(tx, sql`insert into maquininhas (grupo_id, nome, operadora) values (${a.grupoId}, 'Maq', 'stone') returning cnpj_grupo_id`)
    assert.equal(m.cnpj_grupo_id, cnpjId)
  })
})

test('linha de cartão gravada sem CNPJ, num grupo de 1 CNPJ, recebe o CNPJ do grupo (#633)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191', null)
    const cnpjId = await cnpjIdDoGrupo(tx, a.grupoId)
    const [c] = await linhas(tx, sql`insert into conciliacoes_cartao (grupo_id, operadora, data_transacao, valor_bruto)
      values (${a.grupoId}, 'stone', '2026-10-01', 10) returning cnpj_grupo_id`)
    assert.equal(c.cnpj_grupo_id, cnpjId)
  })
})

// O gatilho só preenche o CNPJ com 1 CNPJ no grupo; com 2 ou com nenhum o NOT NULL (0247) recusa, e o banco não escolhe.
test('maquininha e linha de cartão sem CNPJ são recusadas pelo banco, num grupo de 2 CNPJs e num grupo sem CNPJ (#633)', async () => {
  await emTransacaoDesfeita(async tx => {
    const dois = await semearDoisCnpjs(tx, { prefixo: 'MQ633', nome: 'Sem CNPJ, dois' })
    const contaId = await semearContaVazia(tx, { prefixo: 'MQ633', nome: 'Sem CNPJ, nenhum' })
    const nenhum = await idDoInsert(tx, sql`insert into grupos (nome, cnpj, conta_id) values (${nomeDeTeste('MQ633', 'Sem CNPJ, nenhum')}, null, ${contaId}) returning id`)
    for (const grupoId of [dois.grupoId, nenhum]) {
      await recusadoPorNulo(tx, sp => sp.execute(sql`insert into maquininhas (grupo_id, nome, operadora) values (${grupoId}, 'Maq', 'stone')`),
        { tabela: 'maquininhas', coluna: 'cnpj_grupo_id' })
      await recusadoPorNulo(tx, sp => sp.execute(sql`insert into conciliacoes_cartao (grupo_id, operadora, data_transacao, valor_bruto)
        values (${grupoId}, 'stone', '2026-10-01', 10)`), { tabela: 'conciliacoes_cartao', coluna: 'cnpj_grupo_id' })
    }
  })
})

// Depois da 0247 a única trava é a do CNPJ (índices da 0246): o mesmo valor em outro CNPJ do grupo entra.
test('a operadora da maquininha é única por CNPJ: repetir no mesmo CNPJ é recusado, em outro CNPJ do grupo entra (#633)', async () => {
  await emTransacaoDesfeita(async tx => {
    const g = await semearDoisCnpjs(tx, { prefixo: 'MQ633', nome: 'Operadora por CNPJ' })
    const gravar = (sp: Executor, cnpjId: string) => sp.execute(sql`insert into maquininhas (grupo_id, cnpj_grupo_id, nome, operadora)
      values (${g.grupoId}, ${cnpjId}, 'Maq', 'stone')`)
    await gravar(tx, g.cnpjAId)
    await recusado(tx, sp => gravar(sp, g.cnpjAId), { codigo: '23505', constraint: 'maquininhas_cnpj_grupo_operadora_key' })
    await gravar(tx, g.cnpjBId)
    assert.deepEqual(await linhas(tx, sql`select cnpj_grupo_id from maquininhas where grupo_id = ${g.grupoId} order by cnpj_grupo_id`),
      [g.cnpjAId, g.cnpjBId].sort().map(cnpj_grupo_id => ({ cnpj_grupo_id })))
  })
})

test('o NSU da linha de cartão é único por CNPJ: repetir no mesmo CNPJ é recusado, em outro CNPJ do grupo entra (#633)', async () => {
  await emTransacaoDesfeita(async tx => {
    const g = await semearDoisCnpjs(tx, { prefixo: 'MQ633', nome: 'NSU por CNPJ' })
    const gravar = (sp: Executor, cnpjId: string) => sp.execute(sql`insert into conciliacoes_cartao (grupo_id, cnpj_grupo_id, operadora, data_transacao, nsu, valor_bruto)
      values (${g.grupoId}, ${cnpjId}, 'stone', '2026-10-01', 'NSU-1', 10)`)
    await gravar(tx, g.cnpjAId)
    await recusado(tx, sp => gravar(sp, g.cnpjAId), { codigo: '23505', constraint: 'idx_conciliacoes_cartao_cnpj_nsu' })
    await gravar(tx, g.cnpjBId)
    assert.deepEqual(await linhas(tx, sql`select cnpj_grupo_id from conciliacoes_cartao where grupo_id = ${g.grupoId} order by cnpj_grupo_id`),
      [g.cnpjAId, g.cnpjBId].sort().map(cnpj_grupo_id => ({ cnpj_grupo_id })))
  })
})

test('maquininha com CNPJ de outro grupo, da mesma Conta ou de outra, é recusada pela FK composta (#633)', async () => {
  await emTransacaoDesfeita(async tx => {
    const base = await semearContaBase(tx, { prefixo: 'MQ633', nome: 'Alheio', cnpj: cnpjDeTeste() })
    const outro = await semearGrupo(tx, base.contaId, { prefixo: 'MQ633', nome: 'Outro', cnpj: cnpjDeTeste() })
    const outraConta = await semearContaBase(tx, { prefixo: 'MQ633', nome: 'Outra Conta', cnpj: cnpjDeTeste() })
    for (const grupoAlheio of [outro.grupoId, outraConta.grupoId]) {
      const cnpjAlheio = await cnpjIdDoGrupo(tx, grupoAlheio)
      await recusado(tx, sp => sp.execute(sql`insert into maquininhas (grupo_id, cnpj_grupo_id, nome, operadora)
        values (${base.grupoId}, ${cnpjAlheio}, 'Maq', 'stone')`), { codigo: '23503', constraint: 'maquininhas_cnpj_grupo_fkey' })
    }
  })
})

test('linha de cartão com CNPJ de outro grupo, da mesma Conta ou de outra, é recusada pela FK composta (#633)', async () => {
  await emTransacaoDesfeita(async tx => {
    const base = await semearContaBase(tx, { prefixo: 'MQ633', nome: 'Alheio', cnpj: cnpjDeTeste() })
    const outro = await semearGrupo(tx, base.contaId, { prefixo: 'MQ633', nome: 'Outro', cnpj: cnpjDeTeste() })
    const outraConta = await semearContaBase(tx, { prefixo: 'MQ633', nome: 'Outra Conta', cnpj: cnpjDeTeste() })
    for (const grupoAlheio of [outro.grupoId, outraConta.grupoId]) {
      const cnpjAlheio = await cnpjIdDoGrupo(tx, grupoAlheio)
      await recusado(tx, sp => sp.execute(sql`insert into conciliacoes_cartao (grupo_id, cnpj_grupo_id, operadora, data_transacao, valor_bruto)
        values (${base.grupoId}, ${cnpjAlheio}, 'stone', '2026-10-01', 10)`), { codigo: '23503', constraint: 'conciliacoes_cartao_cnpj_grupo_fkey' })
    }
  })
})

test('trava de grupo errado só enxerga terminal da própria Conta (#460)', async () => {
  const { gruposDoTerminalNaConta } = await import('@/lib/terminal-da-conta')
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191', 'stone')
    const b = await semearConta(tx, 'B', '22222222000191', 'stone')
    const [{ conta_id: contaB }] = await linhas(tx, sql`select conta_id from grupos where id = ${b.grupoId}`)
    const [outroB] = await linhas(tx, sql`insert into grupos (nome, cnpj, conta_id) values ('MQ460 B2', '33333333000191', ${contaB}) returning id`)
    const conc = (grupoId: string, serial: string) => linhas(tx, sql`insert into conciliacoes_cartao (grupo_id, operadora, data_transacao, valor_bruto, raw_data)
      values (${grupoId}, 'stone', '2026-10-01', 10, ${JSON.stringify({ serial })}::jsonb)`)
    await conc(a.grupoId, 'SERIAL-A')
    await conc(outroB.id, 'SERIAL-B2')

    assert.deepEqual(await gruposDoTerminalNaConta(tx, contaB, 'SERIAL-A'), [])
    assert.deepEqual(await gruposDoTerminalNaConta(tx, contaB, 'SERIAL-B2'), [outroB.id])
  })
})

test('num grupo de 2 CNPJs, cada loja lista só as maquininhas do próprio CNPJ (#633)', async () => {
  await emTransacaoDesfeita(async tx => {
    const g = await semearDoisCnpjs(tx, { prefixo: 'MQ633', nome: 'Listagem' })
    await linhas(tx, sql`insert into maquininhas (grupo_id, cnpj_grupo_id, nome, operadora) values (${g.grupoId}, ${g.cnpjAId}, 'Stone A', 'stone')`)
    await linhas(tx, sql`insert into maquininhas (grupo_id, cnpj_grupo_id, nome, operadora) values (${g.grupoId}, ${g.cnpjBId}, 'Pague B', 'pagueveloz')`)
    assert.deepEqual((await mod.maquininhasDaLoja(tx, g.lojaId)).map(m => m.operadora), ['stone'])
    assert.deepEqual((await mod.maquininhasDaLoja(tx, g.lojaBId)).map(m => m.operadora), ['pagueveloz'])
  })
})

test('num grupo de 2 CNPJs, a loja recusa operadora que só existe no outro CNPJ (#633)', async () => {
  await emTransacaoDesfeita(async tx => {
    const g = await semearDoisCnpjs(tx, { prefixo: 'MQ633', nome: 'Recusa' })
    await linhas(tx, sql`insert into maquininhas (grupo_id, cnpj_grupo_id, nome, operadora) values (${g.grupoId}, ${g.cnpjAId}, 'Stone A', 'stone')`)
    await linhas(tx, sql`insert into maquininhas (grupo_id, cnpj_grupo_id, nome, operadora) values (${g.grupoId}, ${g.cnpjBId}, 'Pague B', 'pagueveloz')`)
    await assert.rejects(mod.conferirMaquininhas(tx, g.lojaId, [{ operadora: 'pagueveloz' }]), /Maquininha não encontrada/)
    await assert.rejects(mod.conferirMaquininhas(tx, g.lojaBId, [{ operadora: 'stone' }]), /Maquininha não encontrada/)
    await mod.conferirMaquininhas(tx, g.lojaId, [{ operadora: 'stone' }])
    await mod.conferirMaquininhas(tx, g.lojaBId, [{ operadora: 'pagueveloz' }])
  })
})

test('num grupo de 2 CNPJs, edição de venda antiga mantém a operadora gravada e recusa a nova do outro CNPJ (#633)', async () => {
  await emTransacaoDesfeita(async tx => {
    const g = await semearDoisCnpjs(tx, { prefixo: 'MQ633', nome: 'Edicao' })
    await linhas(tx, sql`insert into maquininhas (grupo_id, cnpj_grupo_id, nome, operadora) values (${g.grupoId}, ${g.cnpjAId}, 'Stone A', 'stone')`)
    await linhas(tx, sql`insert into maquininhas (grupo_id, cnpj_grupo_id, nome, operadora) values (${g.grupoId}, ${g.cnpjBId}, 'Pague B', 'pagueveloz')`)
    await linhas(tx, sql`insert into maquininhas (grupo_id, cnpj_grupo_id, nome, operadora) values (${g.grupoId}, ${g.cnpjBId}, 'Infinity B', 'infinitypay')`)
    await mod.conferirMaquininhas(tx, g.lojaId, [{ operadora: 'pagueveloz' }], ['pagueveloz'])
    await assert.rejects(mod.conferirMaquininhas(tx, g.lojaId, [{ operadora: 'infinitypay' }], ['pagueveloz']), /Maquininha não encontrada/)
  })
})

test('CD (sem CNPJ) de grupo de 1 CNPJ não lista nem aceita maquininha do grupo (#633)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191', 'stone')
    const [cd] = await linhas(tx, sql`insert into lojas (nome, cidade, endereco, grupo_id, tipo) values ('CD MQ633', 'C', 'R', ${a.grupoId}, 'cd') returning id`)
    assert.deepEqual(await mod.maquininhasDaLoja(tx, cd.id), [])
    await assert.rejects(mod.conferirMaquininhas(tx, cd.id, [{ operadora: 'stone' }]), /Maquininha não encontrada/)
  })
})
