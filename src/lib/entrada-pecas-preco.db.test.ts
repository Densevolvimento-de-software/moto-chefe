// Teste de banco: Postgres descartável, como src/lib/entrada-pecas-fiscal.db.test.ts.
// Preço de venda editável na peça existente e custo só na nota de compra (#993): remessa (CFOP 910 ou 949) soma saldo e não
// mexe no custo; preço só muda quando a linha o manda, e só quem tem o lápis (admin_geral, admin_socio, admin_rede) o manda;
// peça de outra Conta não se toca.
// As linhas saem do caminho da tela (leitor do XML → conferência → gravação), com notas sintéticas.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { semearContaBase, semearUsuario } from '@/test/semear-conta'
import { NOTA_PECAS_MISTA, NOTA_PECAS_REMESSA, NOTA_PECAS_SEM_CEST } from '@/test/nfe-pecas-sintetica'
import { extrairItensDePeca } from '@/lib/nfe-entrada'
import { linhaInicial, paraGravacao } from '@/lib/conferencia-pecas'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
let db: Db['db']
let entrada: typeof import('@/lib/entrada-pecas')
let catalogo: typeof import('@/lib/pecas-da-conta')
let saldos: typeof import('@/lib/estoque-pecas-loja')
let usuarioDaRede: typeof import('@/lib/grupos-liberados')['usuarioDaRede']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  entrada = await import('@/lib/entrada-pecas')
  catalogo = await import('@/lib/pecas-da-conta')
  saldos = await import('@/lib/estoque-pecas-loja')
  ;({ usuarioDaRede } = await import('@/lib/grupos-liberados'))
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
  const base = await semearContaBase(tx, { prefixo: 'EP993', nome, cnpj })
  const auxId = await semearUsuario(tx, base, { papel: 'aux_adm', rotulo: 'aux', nomeDoUsuario: 'Aux' })
  const peca = await catalogo.inserirPeca(tx, base.contaId, { nome: 'Peça da loja ' + nome, valor: 90 })
  const outra = await catalogo.inserirPeca(tx, base.contaId, { nome: 'Outra peça da loja ' + nome, valor: 60 })
  const usuario = { id: auxId, papel: 'aux_adm', lojaId: base.lojaId, gruposAcesso: null, contaId: base.contaId }
  // Quem tem o lápis (podeEditarLapis): o sócio, e o admin_rede como a sessão o entrega (usuarioDaRede o vira admin_socio).
  const socioId = await semearUsuario(tx, base, { papel: 'admin_socio', rotulo: 'socio', nomeDoUsuario: 'Sócio', semLoja: true, comGrupo: true })
  const redeId = await semearUsuario(tx, base, { papel: 'admin_rede', rotulo: 'rede', nomeDoUsuario: 'Rede', semLoja: true, comGrupo: true })
  const socio = { id: socioId, papel: 'admin_socio', lojaId: null, gruposAcesso: [base.grupoId], contaId: base.contaId }
  const rede = { id: redeId, ...usuarioDaRede({ papel: 'admin_rede', lojaId: null, contaId: base.contaId, gruposAcesso: [base.grupoId], gruposAprovacao: [] }, [], null) }
  return { contaId: base.contaId, lojaId: base.lojaId, usuario, socio, rede, pecaId: peca.id, outraId: outra.id }
}

let proximaChave = 0
const nota = () => ({ chaveAcesso: String(++proximaChave).padStart(44, '8'), numero: String(proximaChave), fornecedorCnpj: '12345678000199' })

type Conta = Awaited<ReturnType<typeof semearConta>>

/**
 * Como a tela monta: item do XML → linha da conferência (peça existente sugerida, com o preço atual dela) → linha de gravação.
 * `precoPeca` é o que a pessoa digitou no campo de preço; sem ele, a linha segue com o preço atual.
 */
function linhasDoXml(xml: string, pecaIds: string[], precoPeca: (string | undefined)[] = []) {
  const itens = extrairItensDePeca(xml)
  const pecas = [{ id: pecaIds[0], nome: 'A', valor: '90.00' }, { id: pecaIds[1], nome: 'B', valor: '60.00' }]
  return paraGravacao(itens.map((item, i) => ({ ...linhaInicial(item, pecaIds[i], pecas), ...(precoPeca[i] ? { precoPeca: precoPeca[i] } : {}) })))
}

// `quem`: o usuário que registra; sem ele, o aux_adm da Conta (quem opera a Entrada), que não tem o lápis.
type Quem = Parameters<typeof import('@/lib/entrada-pecas')['gravarEntradaPecas']>[1]['usuario']
const entrar = (tx: Tx, c: Conta, l: ReturnType<typeof linhasDoXml>, quem: Quem = c.usuario) =>
  entrada.gravarEntradaPecas(tx, { lojaId: c.lojaId, usuario: quem, nota: nota(), linhas: l })

const peca = async (tx: Tx, id: string) => {
  const [p] = await linhas(tx, sql`select valor, custo from pecas_catalogo where id = ${id}`)
  return { valor: Number(p.valor), custo: p.custo === null ? null : Number(p.custo) }
}

test('peça existente, quem tem o lápis: o preço digitado na entrada é gravado junto do custo da nota de compra, e o saldo soma', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    // P-300 (CFOP 6102, R$ 99,00 na nota) na peça de R$ 90; P-400 (R$ 16,80) na outra, sem mexer no preço de R$ 60.
    await entrar(tx, a, linhasDoXml(NOTA_PECAS_SEM_CEST, [a.pecaId, a.outraId], ['129.90']), a.socio)

    assert.deepEqual(await peca(tx, a.pecaId), { valor: 129.9, custo: 99 })
    assert.deepEqual(await peca(tx, a.outraId), { valor: 60, custo: 16.8 })
    assert.equal(await saldos.saldoNaLoja(tx, a.pecaId, a.lojaId), 1)
  })
})

test('linha sem `valor` não mexe no preço da peça, nem pisa um ajuste feito pelo lápis depois que a tela abriu', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const [linha] = linhasDoXml(NOTA_PECAS_SEM_CEST, [a.pecaId, a.outraId])
    assert.equal('valor' in linha, false)
    await tx.execute(sql`update pecas_catalogo set valor = 95 where id = ${a.pecaId}`) // lápis, entre a abertura e o Registrar
    await entrar(tx, a, [linha])

    assert.deepEqual(await peca(tx, a.pecaId), { valor: 95, custo: 99 })
  })
})

test('pedido forjado, de quem tem o lápis, com preço zero, negativo, não numérico ou infinito: recusa a nota inteira, sem gravar nada', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const [boa, outra] = linhasDoXml(NOTA_PECAS_SEM_CEST, [a.pecaId, a.outraId])
    for (const valor of [0, -1, NaN, Infinity, 'abc', '5', null]) {
      const chave = nota()
      await assert.rejects(
        tx.transaction(t => entrada.gravarEntradaPecas(t, {
          lojaId: a.lojaId, usuario: a.socio, nota: chave,
          linhas: [boa, { ...outra, valor } as unknown as typeof outra],
        })),
        (erro: unknown) => erro instanceof entrada.EntradaPecasRecusada && /preço de venda precisa ser maior que zero/.test(erro.message),
        `valor ${String(valor)}`,
      )
      assert.deepEqual(await linhas(tx, sql`select 1 from notas_entrada where chave_acesso = ${chave.chaveAcesso}`), [], `nota, valor ${String(valor)}`)
    }
    assert.deepEqual(await peca(tx, a.pecaId), { valor: 90, custo: null })
    assert.deepEqual(await peca(tx, a.outraId), { valor: 60, custo: null })
    assert.equal(await saldos.saldoNaLoja(tx, a.pecaId, a.lojaId), 0)
  })
})

test('pedido forjado: `valor` solto numa linha de peça nova não troca o preço dela, que fica o de `nova.valor`', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    for (const [i, valor] of [-5, 0, 70, 'abc'].entries()) {
      const nome = `Peça nova forjada ${i}`
      const forjada = {
        codigo: `NF-${i}`, nomeXml: `ITEM NOVO FORJADO ${i}`, quantidade: 2, custoUnitario: 10, cfop: '6102',
        nova: { nome, valor: 50 }, valor,
      } as unknown as ReturnType<typeof linhasDoXml>[number]
      await entrar(tx, a, [forjada])

      const [nova] = await linhas(tx, sql`select id, valor, custo from pecas_catalogo where conta_id = ${a.contaId} and nome = ${nome}`)
      assert.deepEqual([Number(nova.valor), Number(nova.custo)], [50, 10], `valor ${String(valor)}`)
      assert.equal(await saldos.saldoNaLoja(tx, nova.id, a.lojaId), 2, `saldo, valor ${String(valor)}`)
    }
  })
})

test('remessa (bonificação 6910 e garantia 6949): o saldo sobe, o custo da peça fica e o fiscal da nota é gravado', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    await tx.execute(sql`update pecas_catalogo set custo = 30 where id in (${a.pecaId}, ${a.outraId})`)
    await entrar(tx, a, linhasDoXml(NOTA_PECAS_REMESSA, [a.pecaId, a.outraId]))

    assert.deepEqual(await peca(tx, a.pecaId), { valor: 90, custo: 30 })
    assert.deepEqual(await peca(tx, a.outraId), { valor: 60, custo: 30 })
    assert.equal(await saldos.saldoNaLoja(tx, a.pecaId, a.lojaId), 1)
    assert.equal(await saldos.saldoNaLoja(tx, a.outraId, a.lojaId), 1)
    const [fiscal] = await linhas(tx, sql`select ncm, cest, origem from pecas_catalogo where id = ${a.pecaId}`)
    assert.deepEqual(fiscal, { ncm: '87141000', cest: '0107600', origem: '2' })
  })
})

test('remessa com preço alterado grava o preço e continua sem mexer no custo', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    await tx.execute(sql`update pecas_catalogo set custo = 30 where id = ${a.pecaId}`)
    await entrar(tx, a, linhasDoXml(NOTA_PECAS_REMESSA, [a.pecaId, a.outraId], ['150.00']), a.socio)

    assert.deepEqual(await peca(tx, a.pecaId), { valor: 150, custo: 30 })
    assert.deepEqual(await peca(tx, a.outraId), { valor: 60, custo: null })
  })
})

test('peça nova por remessa nasce com o preço digitado, sem custo, e com o saldo da nota', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const [item] = extrairItensDePeca(NOTA_PECAS_REMESSA)
    const [linha] = paraGravacao([{ ...linhaInicial(item, null, []), preco: '77.00' }])
    await entrar(tx, a, [linha])

    const [nova] = await linhas(tx, sql`select id, valor, custo from pecas_catalogo where conta_id = ${a.contaId} and nome = ${item.nomeLegivel}`)
    assert.deepEqual([Number(nova.valor), nova.custo], [77, null])
    assert.equal(await saldos.saldoNaLoja(tx, nova.id, a.lojaId), 1)
  })
})

test('nota mista: o custo muda só na peça do item de compra (6102), e as duas somam saldo', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    await tx.execute(sql`update pecas_catalogo set custo = 30 where id in (${a.pecaId}, ${a.outraId})`)
    await entrar(tx, a, linhasDoXml(NOTA_PECAS_MISTA, [a.pecaId, a.outraId]))

    assert.deepEqual(await peca(tx, a.pecaId), { valor: 90, custo: 120 })
    assert.deepEqual(await peca(tx, a.outraId), { valor: 60, custo: 30 })
    assert.equal(await saldos.saldoNaLoja(tx, a.pecaId, a.lojaId), 1)
    assert.equal(await saldos.saldoNaLoja(tx, a.outraId, a.lojaId), 1)
  })
})

test('CFOP vazio, ausente, desconhecido ou de venda fora da lista (6922): atualiza o custo como sempre e não recusa', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const [base] = linhasDoXml(NOTA_PECAS_REMESSA, [a.pecaId, a.outraId]) // custo 188,40
    const { cfop: _, ...semCfop } = base
    for (const [i, linha] of [{ ...base, cfop: '' }, { ...base, cfop: '1234' }, { ...base, cfop: '6922' }, semCfop].entries()) {
      await tx.execute(sql`update pecas_catalogo set custo = 30 where id = ${a.pecaId}`)
      await entrar(tx, a, [linha])
      assert.equal((await peca(tx, a.pecaId)).custo, 188.4, `caso ${i}`)
    }
  })
})

test('pedido forjado com CFOP que não é texto (número, objeto, lista, booleano): a nota entra e o custo atualiza, sem exceção', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const [base] = linhasDoXml(NOTA_PECAS_REMESSA, [a.pecaId, a.outraId]) // custo 188,40
    const forjados = [6910, { codigo: '6910' }, ['6910'], true]
    for (const [i, cfop] of forjados.entries()) {
      await tx.execute(sql`update pecas_catalogo set custo = 30 where id = ${a.pecaId}`)
      // `as unknown as string`: o tipo diz texto, o corpo do pedido (JSON do navegador) não garante.
      await entrar(tx, a, [{ ...base, cfop: cfop as unknown as string }])
      assert.equal((await peca(tx, a.pecaId)).custo, 188.4, `caso ${i}`)
    }
    assert.equal(await saldos.saldoNaLoja(tx, a.pecaId, a.lojaId), forjados.length)
  })
})

test('a planilha segue com o custo da planilha mesmo com um CFOP de remessa forjado, e grava o preço mexido', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const item = { codigo: 'PL-1', nomeXml: 'ITEM DA PLANILHA', quantidade: 3, custoUnitario: 20, cfop: '6910' }
    await entrada.gravarEntradaPlanilhaPecas(tx, {
      lojaId: a.lojaId, usuario: a.socio, fornecedorCnpj: null,
      linhas: [{ ...item, pecaId: a.pecaId, valor: 120 }, { ...item, codigo: 'PL-2', pecaId: a.outraId }],
    })

    assert.deepEqual(await peca(tx, a.pecaId), { valor: 120, custo: 20 })
    assert.deepEqual(await peca(tx, a.outraId), { valor: 60, custo: 20 })
    assert.equal(await saldos.saldoNaLoja(tx, a.pecaId, a.lojaId), 3)
  })
})

test('peça da Conta B com preço e campos a mais: "peça não encontrada", e a peça de B não muda', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const b = await semearConta(tx, 'B', '22222222000191')
    const [linha] = linhasDoXml(NOTA_PECAS_SEM_CEST, [b.pecaId, b.outraId], ['1.00'])
    const chave = nota()
    await assert.rejects(
      tx.transaction(t => entrada.gravarEntradaPecas(t, {
        lojaId: a.lojaId, usuario: a.socio, nota: chave, linhas: [{ ...linha, contaId: b.contaId } as unknown as typeof linha],
      })),
      (erro: unknown) => erro instanceof entrada.EntradaPecasRecusada && /peça não encontrada/.test(erro.message),
    )

    assert.deepEqual(await peca(tx, b.pecaId), { valor: 90, custo: null })
    assert.deepEqual(await linhas(tx, sql`select 1 from notas_entrada where chave_acesso = ${chave.chaveAcesso}`), [])
  })
})

// Preço de venda da peça existente é da administração (decisão do Luis, 22/12): quem só registra a entrada (aux_adm) manda
// a nota sem `valor`; com `valor` o servidor recusa a nota inteira, pela nota por XML e pela planilha.
const FRASE_SO_ADMIN = /só a administração muda o preço de venda/

const nadaMudou = async (tx: Tx, c: Conta, chave?: string) => {
  assert.deepEqual(await peca(tx, c.pecaId), { valor: 90, custo: null })
  assert.deepEqual(await peca(tx, c.outraId), { valor: 60, custo: null })
  assert.equal(await saldos.saldoNaLoja(tx, c.pecaId, c.lojaId), 0)
  assert.equal(await saldos.saldoNaLoja(tx, c.outraId, c.lojaId), 0)
  if (chave) assert.deepEqual(await linhas(tx, sql`select 1 from notas_entrada where chave_acesso = ${chave}`), [])
}

test('aux_adm com `valor` numa peça existente pela nota: recusa a nota inteira, e preço, custo e saldo ficam como estavam', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const [primeira, segunda] = linhasDoXml(NOTA_PECAS_SEM_CEST, [a.pecaId, a.outraId])
    // Preço novo, o mesmo preço da peça, e o que o JSON do navegador também carrega: nenhum passa.
    for (const valor of [129.9, 90, 0, -1, 'abc', null]) {
      const chave = nota()
      await assert.rejects(
        tx.transaction(t => entrada.gravarEntradaPecas(t, {
          lojaId: a.lojaId, usuario: a.usuario, nota: chave, linhas: [primeira, { ...segunda, valor } as unknown as typeof segunda],
        })),
        (erro: unknown) => erro instanceof entrada.EntradaPecasRecusada && FRASE_SO_ADMIN.test(erro.message) && erro.message.includes(segunda.nomeXml),
        `valor ${String(valor)}`,
      )
      await nadaMudou(tx, a, chave.chaveAcesso)
    }
  })
})

test('aux_adm com `valor` numa peça existente pela planilha: recusa a planilha inteira, sem gravar nada', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const item = { codigo: 'PL-1', nomeXml: 'ITEM DA PLANILHA', quantidade: 3, custoUnitario: 20, cfop: '' }
    for (const valor of [120, 90, null]) {
      await assert.rejects(
        tx.transaction(t => entrada.gravarEntradaPlanilhaPecas(t, {
          lojaId: a.lojaId, usuario: a.usuario, fornecedorCnpj: null,
          linhas: [{ ...item, codigo: 'PL-2', pecaId: a.outraId }, { ...item, pecaId: a.pecaId, valor } as unknown as typeof item & { pecaId: string }],
        })),
        (erro: unknown) => erro instanceof entrada.EntradaPecasRecusada && FRASE_SO_ADMIN.test(erro.message),
        `valor ${String(valor)}`,
      )
      await nadaMudou(tx, a)
      assert.deepEqual(await linhas(tx, sql`select 1 from notas_entrada where conta_id = ${a.contaId} and origem = 'planilha'`), [])
    }
  })
})

test('aux_adm sem `valor`: a nota entra, o custo da nota de compra e o saldo como sempre, e o preço da peça não muda', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    await entrar(tx, a, linhasDoXml(NOTA_PECAS_SEM_CEST, [a.pecaId, a.outraId]))

    assert.deepEqual(await peca(tx, a.pecaId), { valor: 90, custo: 99 })
    assert.deepEqual(await peca(tx, a.outraId), { valor: 60, custo: 16.8 })
    assert.equal(await saldos.saldoNaLoja(tx, a.pecaId, a.lojaId), 1)
    assert.equal(await saldos.saldoNaLoja(tx, a.outraId, a.lojaId), 1)
  })
})

test('aux_adm com peça nova e preço, junto de uma peça existente sem `valor`: a nota entra, e a nova nasce com o preço digitado', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const itens = extrairItensDePeca(NOTA_PECAS_SEM_CEST)
    const pecas = [{ id: a.pecaId, nome: 'A', valor: '90.00' }]
    const [existente, nova] = paraGravacao([
      linhaInicial(itens[0], a.pecaId, pecas),
      { ...linhaInicial(itens[1], null, []), preco: '77.00' },
    ])
    await entrar(tx, a, [existente, nova])

    assert.deepEqual(await peca(tx, a.pecaId), { valor: 90, custo: 99 })
    const [criada] = await linhas(tx, sql`select id, valor, custo from pecas_catalogo where conta_id = ${a.contaId} and nome = ${itens[1].nomeLegivel}`)
    assert.deepEqual([Number(criada.valor), Number(criada.custo)], [77, 16.8])
    assert.equal(await saldos.saldoNaLoja(tx, criada.id, a.lojaId), 1)
  })
})

test('admin_socio e admin_rede (como a sessão o entrega) gravam o `valor` da peça existente, pela nota e pela planilha', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    assert.equal(a.rede.papel, 'admin_socio') // usuarioDaRede: o admin_rede opera como admin_socio
    for (const [quem, preco] of [[a.socio, '101.00'], [a.rede, '102.00']] as const) {
      await entrar(tx, a, linhasDoXml(NOTA_PECAS_SEM_CEST, [a.pecaId, a.outraId], [preco]), quem)
      assert.equal((await peca(tx, a.pecaId)).valor, Number(preco), quem.papel)
    }
    for (const [quem, valor] of [[a.socio, 111], [a.rede, 112]] as const) {
      await entrada.gravarEntradaPlanilhaPecas(tx, {
        lojaId: a.lojaId, usuario: quem, fornecedorCnpj: null,
        linhas: [{ codigo: 'PL-1', nomeXml: 'ITEM DA PLANILHA', quantidade: 1, custoUnitario: 20, pecaId: a.outraId, valor }],
      })
      assert.equal((await peca(tx, a.outraId)).valor, valor, quem.papel)
    }
  })
})
