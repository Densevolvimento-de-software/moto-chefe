// Teste de banco: Postgres descartável, como src/lib/entrada-pecas.db.test.ts.
// Nota com motos e peças (#429, decisão do Luis de 27/10): entra inteira ou não entra.
// Nada é gravado na Conta errada, e o usuário de outra Conta não usa a loja.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { cnpjDoId, cnpjEntradaGravado, cnpjIdDoGrupo, semearContaBase, semearGrupo, semearSegundoCnpj, semearUsuario } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
let db: Db['db']
let nota: typeof import('@/lib/entrada-nota')
let catalogo: typeof import('@/lib/pecas-da-conta')
let saldos: typeof import('@/lib/estoque-pecas-loja')

before(async () => {
  ;({ db } = await import('@/lib/db'))
  nota = await import('@/lib/entrada-nota')
  catalogo = await import('@/lib/pecas-da-conta')
  saldos = await import('@/lib/estoque-pecas-loja')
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
  const base = await semearContaBase(tx, { prefixo: 'EN429', nome, cnpj })
  const auxId = await semearUsuario(tx, base, { papel: 'aux_adm', rotulo: 'aux' })
  const [modelo] = await linhas(tx, sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max, conta_id)
    values ('M', ${'EN429 ' + nome}, 'autopropelido', '1000', 'hub', '32', ${base.contaId}) returning id`)
  const peca = await catalogo.inserirPeca(tx, base.contaId, { nome: 'Capacete ' + nome, valor: 90 })
  const usuario = { id: auxId, papel: 'aux_adm', lojaId: base.lojaId, gruposAcesso: null, contaId: base.contaId, grupoLiberado: null }
  return { base, contaId: base.contaId, lojaId: base.lojaId, usuario, modeloId: modelo.id as string, pecaId: peca.id }
}

const NOTA = { chaveAcesso: '7'.repeat(44), numero: '50001', fornecedorCnpj: '12345678000199' }
// Destinatário padrão: o CNPJ do grupo da Conta A. Motos da Conta B passam o CNPJ dela.
const moto = (modeloId: string, chassi: string, destinatarioCnpj = '11111111000191') =>
  ({ chassi, cor: 'PRETO', motor: 'M1', modeloId, precoCompra: '5000', notaFiscal: NOTA.numero, destinatarioCnpj })
const capacete = (pecaId: string, quantidade = 3) => ({ codigo: '26302', nomeXml: 'CAPACETE AZUL', quantidade, custoUnitario: 32.61, pecaId })

const motosGravadas = (tx: Tx, chassis: string[]) =>
  linhas(tx, sql`select chassi from motos where chassi in (${sql.join(chassis.map(c => sql`${c}`), sql`, `)}) order by chassi`)

// Savepoint: a recusa desfaz só ela, e dá para conferir que nada ficou.
const tentar = (tx: Tx, e: Parameters<typeof nota.registrarNotaComPecas>[1]) =>
  tx.transaction(t => nota.registrarNotaComPecas(t, e)).then(() => null, (erro: unknown) => erro)

test('nota com motos e peças grava as duas na loja de destino', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    await nota.registrarNotaComPecas(tx, {
      usuario: a.usuario, lojaId: a.lojaId, status: 'caixa', nota: NOTA,
      motos: [moto(a.modeloId, 'EN429CHA1'), moto(a.modeloId, 'EN429CHA2')],
      pecas: [capacete(a.pecaId)],
    })
    assert.deepEqual(await motosGravadas(tx, ['EN429CHA1', 'EN429CHA2']), [{ chassi: 'EN429CHA1' }, { chassi: 'EN429CHA2' }])
    assert.equal(await saldos.saldoNaLoja(tx, a.pecaId, a.lojaId), 3)
  })
})

test('nota mista grava a ficha fiscal da moto com o xProd literal da nota (ADR-0008) e o tpPint', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const ficha = { codigo: 'MT-X12', descricao: 'X12 MOTO CHEFE &amp; CIA', ncm: '87116000', cest: '', cfopEntrada: '6102', unidade: 'UN',
      origem: '1', cstIcmsEntrada: '00', cstPis: '', cstCofins: '', classTribIbsCbs: '', tpPint: 'A', valorUnitario: '' }
    const emitente = { cnpj: NOTA.fornecedorCnpj, nome: 'FORNECEDOR', nfNumero: NOTA.numero, nfChave: NOTA.chaveAcesso }
    await nota.registrarNotaComPecas(tx, {
      usuario: a.usuario, lojaId: a.lojaId, status: 'caixa', nota: NOTA,
      motos: [moto(a.modeloId, 'EN429FICHA')], fiscais: [{ chassi: 'en429ficha', emitente, ficha }],
      pecas: [capacete(a.pecaId)],
    })
    const [f] = await linhas(tx, sql`select f.x_prod, f.tp_pint from motos_fiscal f join motos m on m.id = f.moto_id where m.chassi = 'EN429FICHA'`)
    assert.equal(f.x_prod, 'X12 MOTO CHEFE &amp; CIA')
    assert.equal(f.tp_pint, 'A')
  })
})

test('o total devolvido conta só as motos com chassi e as linhas de peça', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const total = await nota.registrarNotaComPecas(tx, {
      usuario: a.usuario, lojaId: a.lojaId, status: 'caixa', nota: NOTA,
      motos: [moto(a.modeloId, 'EN429T1'), moto(a.modeloId, '  ')],
      pecas: [capacete(a.pecaId)],
    })
    assert.deepEqual(total, { motos: 1, pecas: 1 })
  })
})

test('chassi que já existe recusa a nota inteira: as peças também não entram', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    await nota.registrarNotaComPecas(tx, { usuario: a.usuario, lojaId: a.lojaId, status: 'caixa', nota: NOTA, motos: [moto(a.modeloId, 'EN429DUP')], pecas: [capacete(a.pecaId, 1)] })

    const erro = await tentar(tx, {
      usuario: a.usuario, lojaId: a.lojaId, status: 'caixa', nota: NOTA,
      motos: [moto(a.modeloId, 'EN429NOVA'), moto(a.modeloId, 'EN429DUP')],
      pecas: [capacete(a.pecaId, 5)],
    })
    assert.ok(erro instanceof nota.NotaRecusada)
    assert.deepEqual(erro.erros, ['EN429DUP: chassi já existe no sistema'])
    assert.deepEqual(await motosGravadas(tx, ['EN429NOVA']), [])
    assert.equal(await saldos.saldoNaLoja(tx, a.pecaId, a.lojaId), 1)
  })
})

test('peça recusada recusa a nota, com os erros de moto e de peça na mesma lista, e nenhuma moto entra', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const erro = await tentar(tx, {
      usuario: a.usuario, lojaId: a.lojaId, status: 'caixa', nota: NOTA,
      motos: [moto(a.modeloId, 'EN429SOLO'), { ...moto(a.modeloId, 'EN429SEMPRECO'), precoCompra: '' }],
      pecas: [capacete(a.pecaId, 1.5)],
    })
    assert.ok(erro instanceof nota.NotaRecusada)
    assert.deepEqual(erro.erros, [
      'EN429SEMPRECO: informe o preço de compra',
      'CAPACETE AZUL: a quantidade precisa ser um número inteiro maior que zero',
    ])
    assert.deepEqual(await motosGravadas(tx, ['EN429SOLO']), [])
  })
})

test('aux_adm da Conta B não lança nota na loja da Conta A, e nada é gravado', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const b = await semearConta(tx, 'B', '22222222000191')
    const erro = await tentar(tx, {
      usuario: b.usuario, lojaId: a.lojaId, status: 'caixa', nota: NOTA,
      motos: [moto(b.modeloId, 'EN429INTRUSA')],
      pecas: [capacete(b.pecaId)],
    })
    assert.ok(erro instanceof nota.NotaRecusada)
    assert.deepEqual(erro.erros, ['Loja de destino não encontrada'])
    assert.deepEqual(await motosGravadas(tx, ['EN429INTRUSA']), [])
    assert.deepEqual(await linhas(tx, sql`select 1 from pecas_estoque_loja where loja_id = ${a.lojaId}`), [])
    assert.deepEqual(await linhas(tx, sql`select 1 from notas_entrada where loja_id = ${a.lojaId}`), [])
  })
})

test('modelo próprio da Conta B não serve para moto da nota na loja da Conta A', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const b = await semearConta(tx, 'B', '22222222000191')
    const erro = await tentar(tx, {
      usuario: a.usuario, lojaId: a.lojaId, status: 'caixa', nota: NOTA,
      motos: [moto(b.modeloId, 'EN429MODB')],
      pecas: [capacete(a.pecaId)],
    })
    assert.ok(erro instanceof nota.NotaRecusada)
    assert.deepEqual(erro.erros, ['EN429MODB: selecione o modelo antes de registrar'])
    assert.equal(await saldos.saldoNaLoja(tx, a.pecaId, a.lojaId), 0)
  })
})

test('chassi que só existe na Conta A recusa a nota da Conta B com frase neutra, e nada é gravado', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const b = await semearConta(tx, 'B', '22222222000191')
    await nota.registrarNotaComPecas(tx, { usuario: a.usuario, lojaId: a.lojaId, status: 'caixa', nota: NOTA, motos: [moto(a.modeloId, 'EN429DEA')], pecas: [capacete(a.pecaId, 1)] })

    const erro = await tentar(tx, {
      usuario: b.usuario, lojaId: b.lojaId, status: 'caixa', nota: NOTA,
      motos: [moto(b.modeloId, 'EN429NOVAB', '22222222000191'), moto(b.modeloId, 'EN429DEA', '22222222000191')],
      pecas: [capacete(b.pecaId, 2)],
    })
    assert.ok(erro instanceof nota.NotaRecusada)
    assert.deepEqual(erro.erros, ['EN429DEA: não deu para registrar este chassi. Confira o número.'])
    assert.deepEqual(await motosGravadas(tx, ['EN429NOVAB']), [])
    assert.equal(await saldos.saldoNaLoja(tx, b.pecaId, b.lojaId), 0)
  })
})

test('admin_rede na persona (#517, #691): nota com chassi do grupo irmão não liberado recusa com a frase neutra, sem dizer que existe', async () => {
  const { usuarioDaRede } = await import('@/lib/grupos-liberados')
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const b = await semearConta(tx, 'B', '22222222000191')
    const grupoA = a.base.grupoId
    const irmao = await semearGrupo(tx, a.contaId, { prefixo: 'EN429', nome: 'A irmao', cnpj: '33333333000191' })
    const { gravarLoteDeEntrada } = await import('@/lib/entrada-motos')
    await gravarLoteDeEntrada(tx, { lojaId: irmao.lojaId, usuarioId: a.usuario.id, motos: [moto(a.modeloId, 'EN429IRMAO')], fiscais: [] })
    const redeId = await semearUsuario(tx, b.base, { papel: 'admin_rede', rotulo: 'rede' })
    const rede = usuarioDaRede(
      { id: redeId, papel: 'admin_rede', lojaId: b.lojaId, gruposAcesso: [], gruposAprovacao: [], contaId: b.contaId },
      [{ grupoId: grupoA, contaId: a.contaId }], grupoA,
    )
    const erro = await tentar(tx, { usuario: rede, lojaId: a.lojaId, status: 'caixa', nota: NOTA, motos: [moto(a.modeloId, 'EN429IRMAO')], pecas: [capacete(a.pecaId)] })
    assert.ok(erro instanceof nota.NotaRecusada, String(erro))
    assert.deepEqual(erro.erros, ['EN429IRMAO: não deu para registrar este chassi. Confira o número.'])
  })
})

test('nota com moto de destinatário de outra Conta recusa a nota com a frase da Entrada, e nada é gravado', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    await semearConta(tx, 'B', '22222222000191')
    const erro = await tentar(tx, {
      usuario: a.usuario, lojaId: a.lojaId, status: 'caixa', nota: NOTA,
      motos: [moto(a.modeloId, 'EN429FORA', '22222222000191')],
      pecas: [capacete(a.pecaId, 2)],
    })
    assert.ok(erro instanceof nota.NotaRecusada, String(erro))
    assert.deepEqual(erro.erros, [
      'Nota emitida para o CNPJ 22.222.222/0001-91, que não é de loja deste grupo. Só entra moto de nota emitida para o CNPJ de uma loja do grupo. Se a compra foi de outro grupo da Rede, dê a entrada lá e transfira as motos para cá.',
    ])
    assert.deepEqual(await motosGravadas(tx, ['EN429FORA']), [])
    assert.equal(await saldos.saldoNaLoja(tx, a.pecaId, a.lojaId), 0)
  })
})

const fraseDaNotaDe = (cnpjFormatado: string) =>
  `Nota emitida para o CNPJ ${cnpjFormatado}, que não é de loja deste grupo. Só entra moto de nota emitida para o CNPJ de uma loja do grupo. Se a compra foi de outro grupo da Rede, dê a entrada lá e transfira as motos para cá.`

test('nota com motos de dois CNPJs de fora recusa com uma frase por CNPJ, e nada é gravado', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const erro = await tentar(tx, {
      usuario: a.usuario, lojaId: a.lojaId, status: 'caixa', nota: NOTA,
      motos: [moto(a.modeloId, 'EN429DOIS1', '22222222000191'), moto(a.modeloId, 'EN429DOIS2', '33333333000191')],
      pecas: [capacete(a.pecaId, 1)],
    })
    assert.ok(erro instanceof nota.NotaRecusada, String(erro))
    assert.deepEqual(erro.erros, [fraseDaNotaDe('22.222.222/0001-91'), fraseDaNotaDe('33.333.333/0001-91')])
    assert.deepEqual(await motosGravadas(tx, ['EN429DOIS1', 'EN429DOIS2']), [])
  })
})

test('nota com duas motos do mesmo CNPJ de fora recusa com uma frase só', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const erro = await tentar(tx, {
      usuario: a.usuario, lojaId: a.lojaId, status: 'caixa', nota: NOTA,
      motos: [moto(a.modeloId, 'EN429MESMO1', '22222222000191'), moto(a.modeloId, 'EN429MESMO2', '22222222000191')],
      pecas: [capacete(a.pecaId, 1)],
    })
    assert.ok(erro instanceof nota.NotaRecusada, String(erro))
    assert.deepEqual(erro.erros, [fraseDaNotaDe('22.222.222/0001-91')])
    assert.deepEqual(await motosGravadas(tx, ['EN429MESMO1', 'EN429MESMO2']), [])
  })
})

test('nota com moto de XML sem CNPJ do destinatário recusa a nota inteira: a moto e as peças não entram', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const erro = await tentar(tx, {
      usuario: a.usuario, lojaId: a.lojaId, status: 'caixa', nota: NOTA,
      motos: [{ ...moto(a.modeloId, 'EN429SEMDEST'), destinatarioCnpj: '' }],
      pecas: [capacete(a.pecaId, 1)],
    })
    assert.ok(erro instanceof nota.NotaRecusada, String(erro))
    assert.deepEqual(erro.erros, ['A nota não traz o CNPJ do destinatário. Só entra moto de nota emitida para o CNPJ de uma loja do grupo.'])
    assert.deepEqual(await motosGravadas(tx, ['EN429SEMDEST']), [])
    assert.equal(await saldos.saldoNaLoja(tx, a.pecaId, a.lojaId), 0)
  })
})

test('nota com peças: a moto de XML do grupo e a linha de planilha sem destinatário gravam as duas', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const total = await nota.registrarNotaComPecas(tx, {
      usuario: a.usuario, lojaId: a.lojaId, status: 'caixa', nota: NOTA,
      motos: [moto(a.modeloId, 'EN429XML'), { ...moto(a.modeloId, 'EN429PLAN'), destinatarioCnpj: undefined }],
      pecas: [capacete(a.pecaId, 1)],
    })
    assert.deepEqual(total, { motos: 2, pecas: 1 })
    assert.deepEqual(await motosGravadas(tx, ['EN429PLAN', 'EN429XML']), [{ chassi: 'EN429PLAN' }, { chassi: 'EN429XML' }])
  })
})

test('nota com destinatário do CNPJ do grupo da loja grava as motos e as peças', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const total = await nota.registrarNotaComPecas(tx, {
      usuario: a.usuario, lojaId: a.lojaId, status: 'caixa', nota: NOTA,
      motos: [moto(a.modeloId, 'EN429GRUPO')], pecas: [capacete(a.pecaId, 2)],
    })
    assert.deepEqual(total, { motos: 1, pecas: 1 })
    assert.deepEqual(await motosGravadas(tx, ['EN429GRUPO']), [{ chassi: 'EN429GRUPO' }])
    assert.equal(await saldos.saldoNaLoja(tx, a.pecaId, a.lojaId), 2)
  })
})

test('grupo com 2 CNPJs: moto de nota emitida para o 2º CNPJ grava esse CNPJ como de entrada', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const primeiro = await cnpjIdDoGrupo(tx, a.base.grupoId)
    const segundo = await semearSegundoCnpj(tx, a.base.grupoId)
    const cnpj = await cnpjDoId(tx, segundo)
    await tx.execute(sql`update lojas set cnpj_grupo_id = ${primeiro} where id = ${a.lojaId}`)
    await nota.registrarNotaComPecas(tx, {
      usuario: a.usuario, lojaId: a.lojaId, status: 'caixa', nota: NOTA,
      motos: [moto(a.modeloId, 'EN429SEGUNDO', cnpj)],
      pecas: [capacete(a.pecaId, 1)],
    })
    const gravado = await cnpjEntradaGravado(tx, 'EN429SEGUNDO')
    assert.equal(gravado, cnpj)
  })
})

test('grupo com 2 CNPJs: nota com planilha sem comprador recusa com a frase de escolher, e nada grava', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    await semearSegundoCnpj(tx, a.base.grupoId)
    const planilha = { chassi: 'EN429PLANILHA', cor: 'PRETO', motor: 'M1', modeloId: a.modeloId, precoCompra: '5000', notaFiscal: NOTA.numero }
    const erro = await tentar(tx, { usuario: a.usuario, lojaId: a.lojaId, status: 'caixa', nota: NOTA, motos: [planilha], pecas: [capacete(a.pecaId, 1)] })
    assert.ok(erro instanceof nota.NotaRecusada, String(erro))
    assert.deepEqual(erro.erros, ['Escolha o CNPJ comprador.'])
    assert.deepEqual(await motosGravadas(tx, ['EN429PLANILHA']), [])
  })
})

test('grupo com 2 CNPJs: nota com planilha e o comprador do 2º CNPJ grava a moto com esse CNPJ', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const segundo = await semearSegundoCnpj(tx, a.base.grupoId)
    const planilha = { chassi: 'EN429COMPRA', cor: 'PRETO', motor: 'M1', modeloId: a.modeloId, precoCompra: '5000', notaFiscal: NOTA.numero }
    await nota.registrarNotaComPecas(tx, { usuario: a.usuario, lojaId: a.lojaId, status: 'caixa', nota: NOTA, motos: [planilha], pecas: [capacete(a.pecaId, 1)], cnpjComprador: segundo })
    const [{ id }] = await linhas(tx, sql`select cnpj_entrada_id as id from motos where chassi = 'EN429COMPRA'`)
    assert.equal(id, segundo)
  })
})

test('chassi que já é moto da Conta mantém a frase de hoje, mesmo com destinatário de fora', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    await nota.registrarNotaComPecas(tx, { usuario: a.usuario, lojaId: a.lojaId, status: 'caixa', nota: NOTA, motos: [moto(a.modeloId, 'EN429JA')], pecas: [capacete(a.pecaId, 1)] })
    const erro = await tentar(tx, {
      usuario: a.usuario, lojaId: a.lojaId, status: 'caixa', nota: NOTA,
      motos: [moto(a.modeloId, 'EN429JA', '22222222000191')],
      pecas: [capacete(a.pecaId, 1)],
    })
    assert.ok(erro instanceof nota.NotaRecusada, String(erro))
    assert.deepEqual(erro.erros, ['EN429JA: chassi já existe no sistema'])
  })
})

// Preço de venda da peça existente só muda por quem tem o lápis (#993, decisão do Luis, 22/12): na nota com motos e peças,
// aux_adm com `valor` recusa a nota inteira (nenhuma moto, nenhum saldo); admin_socio grava as motos, o saldo e o preço.
test('aux_adm com `valor` numa peça existente da nota recusa a nota inteira: nenhuma moto entra e a peça fica como estava', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const erro = await tentar(tx, {
      usuario: a.usuario, lojaId: a.lojaId, status: 'caixa', nota: NOTA,
      motos: [moto(a.modeloId, 'EN429PRECO1')],
      pecas: [{ ...capacete(a.pecaId), valor: 120 }],
    })
    assert.ok(erro instanceof nota.NotaRecusada)
    assert.deepEqual(erro.erros, ['CAPACETE AZUL: só a administração muda o preço de venda'])
    assert.deepEqual(await motosGravadas(tx, ['EN429PRECO1']), [])
    assert.equal(await saldos.saldoNaLoja(tx, a.pecaId, a.lojaId), 0)
    assert.deepEqual(await linhas(tx, sql`select valor, custo from pecas_catalogo where id = ${a.pecaId}`), [{ valor: '90.00', custo: null }])
  })
})

test('admin_socio com `valor` numa peça existente da nota: as motos entram, o saldo soma e o preço da peça muda', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '11111111000191')
    const socioId = await semearUsuario(tx, a.base, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true })
    const socio = { id: socioId, papel: 'admin_socio', lojaId: null, gruposAcesso: [a.base.grupoId], contaId: a.contaId, grupoLiberado: null }
    await nota.registrarNotaComPecas(tx, {
      usuario: socio, lojaId: a.lojaId, status: 'caixa', nota: NOTA,
      motos: [moto(a.modeloId, 'EN429PRECO2')],
      pecas: [{ ...capacete(a.pecaId), valor: 120 }],
    })
    assert.deepEqual(await motosGravadas(tx, ['EN429PRECO2']), [{ chassi: 'EN429PRECO2' }])
    assert.equal(await saldos.saldoNaLoja(tx, a.pecaId, a.lojaId), 3)
    assert.deepEqual(await linhas(tx, sql`select valor, custo from pecas_catalogo where id = ${a.pecaId}`), [{ valor: '120.00', custo: '32.61' }])
  })
})
