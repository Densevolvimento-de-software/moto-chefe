// Teste de banco: Postgres descartável, como src/lib/contratos-grupo.db.test.ts.
// Local: `npm run test:db:local`. Cada caso grava numa transação desfeita no fim.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import {
  cnpjDeTeste, semearContaVazia, semearDoisCnpjs, semearGrupo, semearLoja, semearUsuario, semearVenda,
} from '@/test/semear-conta'
import { formatarCpfCnpj } from '@/lib/documento'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
let db: Db['db']
let mod: typeof import('@/lib/empresa-da-venda')
let contratos: typeof import('@/lib/contratos-grupo')
let documento: typeof import('@/lib/assinatura/documento')

before(async () => {
  ;({ db } = await import('@/lib/db'))
  mod = await import('@/lib/empresa-da-venda')
  contratos = await import('@/lib/contratos-grupo')
  documento = await import('@/lib/assinatura/documento')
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

const LOGO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

/** Cadastro completo da empresa (sede, foro, logo): o que o contrato precisa dela. */
async function cadastrar(tx: Tx, grupoId: string, nome: string, logo: string | null) {
  await linhas(tx, sql`update grupos set razao_social = ${nome}, endereco_sede = ${'Sede ' + nome},
    cidade_sede = ${'Cidade ' + nome}, comarca_foro = ${'Comarca ' + nome}, logo_contrato = ${logo}
    where id = ${grupoId}`)
}

async function semearContas(tx: Tx) {
  const contaA = await semearContaVazia(tx, { prefixo: 'EV750', nome: 'A' })
  const contaB = await semearContaVazia(tx, { prefixo: 'EV750', nome: 'B' })
  const g1 = await semearGrupo(tx, contaA, { prefixo: 'EV750', nome: 'A1', cnpj: cnpj() })
  const cnpjA2 = cnpj()
  const g2 = await semearGrupo(tx, contaA, { prefixo: 'EV750', nome: 'A2', cnpj: cnpjA2 })
  const g3 = await semearGrupo(tx, contaB, { prefixo: 'EV750', nome: 'B1', cnpj: cnpj() })
  await cadastrar(tx, g1.grupoId, 'EMPRESA A1', null)
  await cadastrar(tx, g2.grupoId, 'EMPRESA A2', LOGO)
  await cadastrar(tx, g3.grupoId, 'EMPRESA B1', LOGO)
  const base = { prefixo: 'EV750', nome: 'A', contaId: contaA, grupoId: g1.grupoId, lojaId: g1.lojaId }
  const usuarioId = await semearUsuario(tx, base, { papel: 'aux_adm', rotulo: 'aux', comConta: true })
  return { contaA, contaB, g1, g2, g3, usuarioId, cnpjA2 }
}

const cnpj = () => String(Math.floor(10 ** 13 + Math.random() * 9 * 10 ** 13))

async function marcar(tx: Tx, lojaId: string, grupoContratoId: string | null) {
  await linhas(tx, sql`update lojas set grupo_contrato_id = ${grupoContratoId} where id = ${lojaId}`)
}

const DADOS_BASE = {
  vendaId: 'x', clienteNome: 'Cliente', clienteCpf: '52998224725', clienteEmail: 'c@teste.invalid',
  clienteEndereco: 'Rua', lojaNome: 'Loja', lojaCidade: 'Cidade', marca: 'M', modelo: 'X11', chassi: 'CHASSI1',
  cor: 'Azul', motor: '', valor: '1.000,00', formaPagamento: 'pix', pagamentos: [], dataVenda: '29/10/2026',
  vendedoraRazaoSocial: '', vendedoraCnpj: '', vendedoraEndereco: '', cidadeSede: '', comarcaForo: '',
}

test('loja marcada com grupo da mesma Conta: contrato sai com razão, CNPJ, sede, foro e logo desse grupo', async () => {
  await emTransacaoDesfeita(async tx => {
    const s = await semearContas(tx)
    const v = await semearVenda(tx, s.g1.lojaId, s.usuarioId)
    await marcar(tx, s.g1.lojaId, s.g2.grupoId)
    const e = await mod.empresaDaVenda(v, tx)
    assert.equal(e?.grupoDaLojaId, s.g1.grupoId)
    assert.equal(e?.empresa.grupoId, s.g2.grupoId)
    assert.equal(e?.empresa.razaoSocial, 'EMPRESA A2')
    assert.equal(e?.empresa.cidadeSede, 'Cidade EMPRESA A2')
    const campos = mod.vendedoraDoDocumento(e!.empresa)
    assert.equal(campos.vendedoraCnpj, s.cnpjA2)
    assert.equal(campos.vendedoraEndereco, 'Sede EMPRESA A2')
    assert.equal(campos.comarcaForo, 'Comarca EMPRESA A2')
    const html = documento.montarHtmlDocumento('contrato_venda', { ...DADOS_BASE, ...campos })
    assert.ok(html.includes('EMPRESA A2'))
    assert.ok(html.includes(`<img src="${LOGO}"`))
  })
})

test('loja sem marca: a empresa é o grupo da loja, e o contrato sai sem logo', async () => {
  await emTransacaoDesfeita(async tx => {
    const s = await semearContas(tx)
    const v = await semearVenda(tx, s.g1.lojaId, s.usuarioId)
    const e = await mod.empresaDaVenda(v, tx)
    assert.equal(e?.empresa.grupoId, s.g1.grupoId)
    assert.equal(e?.empresa.razaoSocial, 'EMPRESA A1')
    const html = documento.montarHtmlDocumento('contrato_venda', { ...DADOS_BASE, ...mod.vendedoraDoDocumento(e!.empresa) })
    assert.equal(html.includes('<img'), false)
  })
})

test('marca de grupo de outra Conta é ignorada: a empresa segue a da loja', async () => {
  await emTransacaoDesfeita(async tx => {
    const s = await semearContas(tx)
    const v = await semearVenda(tx, s.g1.lojaId, s.usuarioId)
    await marcar(tx, s.g1.lojaId, s.g3.grupoId)
    const e = await mod.empresaDaVenda(v, tx)
    assert.equal(e?.empresa.grupoId, s.g1.grupoId)
    assert.equal(e?.empresa.razaoSocial, 'EMPRESA A1')
    assert.equal(e?.empresa.logoContrato, null)
  })
})

test('modelo do contrato continua o do grupo da loja, mesmo com empresa marcada', async () => {
  await emTransacaoDesfeita(async tx => {
    const s = await semearContas(tx)
    const v = await semearVenda(tx, s.g1.lojaId, s.usuarioId)
    await marcar(tx, s.g1.lojaId, s.g2.grupoId)
    const [do1] = await linhas(tx, sql`insert into contratos_grupo (grupo_id, categoria, versao, texto)
      values (${s.g1.grupoId}, 'autopropelido', 1, 'MODELO DO GRUPO UM {chassi}') returning id`)
    await linhas(tx, sql`insert into contratos_grupo (grupo_id, categoria, versao, texto)
      values (${s.g2.grupoId}, 'autopropelido', 1, 'MODELO DO GRUPO DOIS {chassi}')`)
    const e = await mod.empresaDaVenda(v, tx)
    const escolha = await contratos.escolherContrato(v, e!.grupoDaLojaId, tx)
    assert.equal(escolha.ok && escolha.contratoGrupo?.id, do1.id)
    assert.equal(escolha.ok && escolha.contratoGrupo?.texto, 'MODELO DO GRUPO UM {chassi}')
  })
})

test('modelo do grupo da loja com empresa marcada: a logo da marcada sai antes do texto; sem logo na marcada, sem <img>', async () => {
  await emTransacaoDesfeita(async tx => {
    const s = await semearContas(tx)
    const v = await semearVenda(tx, s.g1.lojaId, s.usuarioId)
    await marcar(tx, s.g1.lojaId, s.g2.grupoId)
    const [do1] = await linhas(tx, sql`insert into contratos_grupo (grupo_id, categoria, versao, texto)
      values (${s.g1.grupoId}, 'autopropelido', 1, 'MODELO DO GRUPO UM {chassi}') returning id`)
    const gerar = async () => {
      const e = await mod.empresaDaVenda(v, tx)
      return contratos.contratoDaVenda(v, e!.grupoDaLojaId, { ...DADOS_BASE, ...mod.vendedoraDoDocumento(e!.empresa) }, tx)
    }

    const comLogo = await gerar()
    assert.ok(comLogo.ok)
    if (!comLogo.ok) return
    assert.equal(comLogo.contratoGrupoId, do1.id)
    const posLogo = comLogo.html.indexOf(`<img src="${LOGO}"`)
    assert.ok(posLogo > -1)
    assert.ok(posLogo < comLogo.html.indexOf('MODELO DO GRUPO UM'))

    await linhas(tx, sql`update grupos set logo_contrato = null where id = ${s.g2.grupoId}`)
    const semLogo = await gerar()
    assert.ok(semLogo.ok)
    if (!semLogo.ok) return
    assert.ok(semLogo.html.includes('MODELO DO GRUPO UM'))
    assert.equal(semLogo.html.includes('<img'), false)
  })
})

test('grupo marcado sem sede e foro: o aviso de cadastro incompleto aparece (dados vazios)', async () => {
  await emTransacaoDesfeita(async tx => {
    const s = await semearContas(tx)
    await linhas(tx, sql`update grupos set endereco_sede = null, comarca_foro = null where id = ${s.g2.grupoId}`)
    const v = await semearVenda(tx, s.g1.lojaId, s.usuarioId)
    await marcar(tx, s.g1.lojaId, s.g2.grupoId)
    const e = await mod.empresaDaVenda(v, tx)
    assert.equal(e?.empresa.grupoId, s.g2.grupoId)
    const dados = { ...DADOS_BASE, ...mod.vendedoraDoDocumento(e!.empresa) }
    assert.equal(documento.dadosVendedoraCompletos(dados), false)
  })
})

test('venda que não existe: nada devolvido, sem erro', async () => {
  await emTransacaoDesfeita(async tx => {
    assert.equal(await mod.empresaDaVenda(randomUUID(), tx), null)
  })
})

test('loja do CNPJ A com moto de entrada no CNPJ B: a empresa e o contrato saem com a razão e o CNPJ de A', async () => {
  await emTransacaoDesfeita(async tx => {
    const s = await semearDoisCnpjs(tx, { prefixo: 'EV750', nome: 'Dois' })
    const usuarioId = await semearUsuario(tx, s, { papel: 'aux_adm', rotulo: 'dois', comConta: true })
    const v = await semearVenda(tx, s.lojaId, usuarioId, s.cnpjBId)
    const e = await mod.empresaDaVenda(v, tx)
    assert.equal(e?.empresa.razaoSocial, 'EMPRESA A')
    const campos = mod.vendedoraDoDocumento(e!.empresa)
    assert.equal(campos.vendedoraCnpj, s.cnpjA)
    const html = documento.montarHtmlDocumento('contrato_venda', { ...DADOS_BASE, ...campos })
    assert.ok(html.includes('EMPRESA A'))
    assert.equal(html.includes('EMPRESA B'), false)
    assert.equal(html.includes('EMPRESA GRUPO'), false)
    assert.equal(html.includes(formatarCpfCnpj(s.cnpjB)), false)
  })
})

test('loja do CNPJ B: a empresa e o contrato saem com a razão e o CNPJ de B, não os do grupo', async () => {
  await emTransacaoDesfeita(async tx => {
    const s = await semearDoisCnpjs(tx, { prefixo: 'EV750', nome: 'Dois' })
    const usuarioId = await semearUsuario(tx, s, { papel: 'aux_adm', rotulo: 'dois', comConta: true })
    const v = await semearVenda(tx, s.lojaBId, usuarioId, s.cnpjBId)
    const e = await mod.empresaDaVenda(v, tx)
    assert.equal(e?.empresa.razaoSocial, 'EMPRESA B')
    assert.equal(mod.vendedoraDoDocumento(e!.empresa).vendedoraCnpj, s.cnpjB)
  })
})

test('loja marcada com grupo da mesma Conta vence o CNPJ da loja de 2 CNPJs', async () => {
  await emTransacaoDesfeita(async tx => {
    const s = await semearDoisCnpjs(tx, { prefixo: 'EV750', nome: 'Dois' })
    const usuarioId = await semearUsuario(tx, s, { papel: 'aux_adm', rotulo: 'dois', comConta: true })
    const voe = await semearGrupo(tx, s.contaId, { prefixo: 'EV750', nome: 'Voe', cnpj: cnpjDeTeste() })
    await cadastrar(tx, voe.grupoId, 'EMPRESA VOE', null)
    const v = await semearVenda(tx, s.lojaId, usuarioId, s.cnpjAId)
    await marcar(tx, s.lojaId, voe.grupoId)
    const e = await mod.empresaDaVenda(v, tx)
    assert.equal(e?.empresa.grupoId, voe.grupoId)
    assert.equal(e?.empresa.razaoSocial, 'EMPRESA VOE')
  })
})

test('loja de CD: a empresa sai sem razão nem CNPJ, e o cadastro conta como incompleto', async () => {
  await emTransacaoDesfeita(async tx => {
    const s = await semearContas(tx)
    // Venda que já estava na loja quando ela virou CD: o gatilho da 0260 (#631) não deixa gravar venda direto num CD, mas a antiga segue legível.
    const lojaId = await semearLoja(tx, s.g1.grupoId, 'Loja que vira CD')
    const v = await semearVenda(tx, lojaId, s.usuarioId)
    await tx.execute(sql`update lojas set tipo = 'cd', cnpj_grupo_id = null where id = ${lojaId}`)
    const e = await mod.empresaDaVenda(v, tx)
    assert.equal(e?.empresa.cnpj, null)
    assert.equal(e?.empresa.razaoSocial, null)
    assert.equal(documento.dadosVendedoraCompletos({ ...DADOS_BASE, ...mod.vendedoraDoDocumento(e!.empresa) }), false)
  })
})
