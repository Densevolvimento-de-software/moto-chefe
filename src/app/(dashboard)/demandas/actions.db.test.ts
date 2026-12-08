// Teste de banco: Postgres descartável. Comprovantes do sinal da demanda: marcar e criar com sinal exigem os
// arquivos, conferidos antes de subir; o caminho sai do grupo da loja da demanda; a Conta B não marca sinal nem
// abre comprovante da Conta A (mesma frase de id inexistente); falha depois do upload remove o que subiu.
// Fronteira mockada: sessão do Supabase, Next e o Storage.
import { after, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { semearContaBase, semearUsuario, type Base } from '@/test/semear-conta'
import { falharInsertQuando, MENSAGEM_DA_FALHA } from '@/test/falhar-insert'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

let idDaSessao = ''
const linksPedidos: string[] = []
const subidos: string[] = []
const apagados: string[] = []
// Efeito colateral do upload, para forçar a falha da gravação depois que o arquivo subiu.
let aoSubir: (() => Promise<void>) | null = null
// Número da chamada de upload (1, 2, ...) que o Storage recusa; null = nenhuma.
let uploadFalhaNa: number | null = null
let chamadasDeUpload = 0
const mocks = [
  mock.module('@/lib/supabase/server', { namedExports: { createClient: async () => ({ auth: {
    getClaims: async () => ({ data: { claims: { sub: idDaSessao, app_metadata: {} } } }),
  } }) } }),
  mock.module('next/headers', { namedExports: { headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) } }),
  mock.module('next/navigation', { namedExports: { redirect: (d: string) => { throw new Error(`redirect ${d}`) }, notFound: () => { throw new Error('notFound') } } }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => {} } }),
  mock.module('@/lib/supabase/admin', { namedExports: { clienteSupabaseAdmin: () => ({ storage: { from: () => ({
    createSignedUrl: async (caminho: string) => { linksPedidos.push(caminho); return { data: { signedUrl: `https://teste.invalid/${caminho}` }, error: null } },
    upload: async (caminho: string) => {
      chamadasDeUpload++
      if (chamadasDeUpload === uploadFalhaNa) return { error: { message: 'x' } }
      subidos.push(caminho)
      if (aoSubir) await aoSubir()
      return { error: null }
    },
    remove: async (caminhos: string[]) => { apagados.push(...caminhos); return { error: null } },
  }) } }) } }),
]

type Db = typeof import('@/lib/db')
let db: Db['db']
let demandas: typeof import('@/app/(dashboard)/demandas/actions')

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (q: ReturnType<typeof sql>) => ((await db.execute(q)) as unknown as { rows: any[] }).rows

type Conta = { base: Base; socio: string; vendedor: string }
async function semearConta(nome: string): Promise<Conta> {
  const base = await semearContaBase(db, { prefixo: 'DSINAL', nome: `${nome}-${randomUUID()}`, cnpj: randomUUID() })
  const socio = await semearUsuario(db, base, { papel: 'admin_socio', rotulo: `socio-${randomUUID()}`, semLoja: true, comGrupo: true, comConta: true })
  const vendedor = await semearUsuario(db, base, { papel: 'vendedor', rotulo: `vend-${randomUUID()}`, comConta: true })
  return { base, socio, vendedor }
}

async function demandaSemSinal(c: Conta): Promise<string> {
  const [r] = await linhas(sql`insert into demandas (modelo, cor, loja_id, solicitante_id)
    values ('DSINAL modelo', 'PRETA', ${c.base.lojaId}, ${c.vendedor}) returning id`)
  return r.id as string
}

const estado = async (id: string) =>
  (await linhas(sql`select sinal_recebido as s, comprovantes_sinal as c from demandas where id = ${id}`))[0] ?? null

const sinal = {
  clienteNome: 'Cliente sintético', clienteCpf: '52998224725', clienteCelular: '35999990000', clienteEmail: '',
  clienteCep: '', clienteLogradouro: '', clienteNumero: '', clienteComplemento: '', clienteBairro: '', clienteCidade: '', clienteEstado: '',
  valorSinal: 100, pagamentos: [{ tipo: 'pix', valor: 100 }],
}

const pdfs = (n: number) => {
  const fd = new FormData()
  for (let i = 0; i < n; i++) fd.append('file', new File([`%PDF-1.4 teste ${i}`], `recibo-${i}.pdf`, { type: 'application/pdf' }))
  return fd
}

before(async () => {
  ;({ db } = await import('@/lib/db'))
  demandas = await import('@/app/(dashboard)/demandas/actions')
})

beforeEach(() => {
  subidos.length = 0
  apagados.length = 0
  linksPedidos.length = 0
  aoSubir = null
  uploadFalhaNa = null
  chamadasDeUpload = 0
})

after(async () => {
  for (const m of mocks) m.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

test('marcar sinal sem arquivo: recusa, nada sobe e a demanda continua sem sinal', async () => {
  const a = await semearConta('A')
  const id = await demandaSemSinal(a)
  idDaSessao = a.vendedor
  await assert.rejects(demandas.marcarSinalDemandaAction(id, sinal), /Anexe o comprovante do pagamento do sinal/)
  await assert.rejects(demandas.marcarSinalDemandaAction(id, sinal, new FormData()), /Anexe o comprovante do pagamento do sinal/)
  assert.deepEqual(subidos, [])
  assert.deepEqual(await estado(id), { s: false, c: null })
})

test('marcar sinal com 2 PDFs: a coluna guarda os 2 caminhos na pasta do grupo da loja', async () => {
  const a = await semearConta('A')
  const id = await demandaSemSinal(a)
  idDaSessao = a.vendedor
  await demandas.marcarSinalDemandaAction(id, sinal, pdfs(2))
  assert.equal(subidos.length, 2)
  for (const c of subidos) assert.ok(c.startsWith(`demandas/${a.base.grupoId}/`) && c.endsWith('.pdf'), c)
  assert.deepEqual(await estado(id), { s: true, c: subidos })
  assert.deepEqual(apagados, [])
})

test('Conta B marcando sinal em demanda da Conta A: "Demanda não encontrada", nada sobe e nada muda', async () => {
  const a = await semearConta('A')
  const b = await semearConta('B')
  const id = await demandaSemSinal(a)
  for (const quem of [b.socio, b.vendedor]) {
    idDaSessao = quem
    await assert.rejects(demandas.marcarSinalDemandaAction(id, sinal, pdfs(1)), /^Error: Demanda não encontrada$/)
    await assert.rejects(demandas.marcarSinalDemandaAction(randomUUID(), sinal, pdfs(1)), /^Error: Demanda não encontrada$/)
  }
  assert.deepEqual(subidos, [])
  assert.deepEqual(await estado(id), { s: false, c: null })
})

// Falha determinística depois do upload: o upload mockado apaga a demanda (como uma baixa concorrente entre a
// leitura e o update). O update não acha a linha, a action recusa e os caminhos subidos são removidos.
test('se o update não grava depois do upload, os caminhos subidos são removidos', async () => {
  const a = await semearConta('A')
  const id = await demandaSemSinal(a)
  idDaSessao = a.vendedor
  aoSubir = async () => { await linhas(sql`delete from demandas where id = ${id}`) }
  await assert.rejects(demandas.marcarSinalDemandaAction(id, sinal, pdfs(2)), /Demanda não encontrada/)
  assert.equal(subidos.length, 2, 'os arquivos chegaram a subir')
  assert.deepEqual([...apagados].sort(), [...subidos].sort())
  assert.equal(await estado(id), null)
})

test('link do comprovante: B em demanda de A e id aleatório têm a mesma frase; A abre o 2º; índice fora recusa', async () => {
  const a = await semearConta('A')
  const b = await semearConta('B')
  const id = await demandaSemSinal(a)
  idDaSessao = a.vendedor
  await demandas.marcarSinalDemandaAction(id, sinal, pdfs(2))
  const caminhos = (await estado(id)).c as string[]

  for (const quem of [b.socio, b.vendedor]) {
    idDaSessao = quem
    await assert.rejects(demandas.linkComprovanteSinalAction(id, 0), /^Error: Demanda não encontrada$/)
    await assert.rejects(demandas.linkComprovanteSinalAction(randomUUID(), 0), /^Error: Demanda não encontrada$/)
  }
  assert.deepEqual(linksPedidos, [])

  idDaSessao = a.vendedor
  assert.equal(await demandas.linkComprovanteSinalAction(id, 1), `https://teste.invalid/${caminhos[1]}`)
  for (const fora of [2, -1, 0.5, Number.NaN]) {
    await assert.rejects(demandas.linkComprovanteSinalAction(id, fora), /Comprovante não encontrado/, String(fora))
  }
  assert.deepEqual(linksPedidos, [caminhos[1]])
})

test('desmarcar e marcar de novo: a coluna fica só com os caminhos novos', async () => {
  const a = await semearConta('A')
  const id = await demandaSemSinal(a)
  idDaSessao = a.vendedor
  await demandas.marcarSinalDemandaAction(id, sinal, pdfs(2))
  const antigos = [...subidos]
  idDaSessao = a.socio
  await demandas.desmarcarSinalDemandaAction(id)
  assert.deepEqual(await estado(id), { s: false, c: null })
  subidos.length = 0
  idDaSessao = a.vendedor
  await demandas.marcarSinalDemandaAction(id, sinal, pdfs(1))
  assert.equal(subidos.length, 1)
  assert.ok(!antigos.includes(subidos[0]))
  assert.deepEqual(await estado(id), { s: true, c: subidos })
})

test('marcar sinal em demanda atendida: recusa antes de subir e a demanda não muda', async () => {
  const a = await semearConta('A')
  const b = await semearConta('B')
  const id = await demandaSemSinal(a)
  await linhas(sql`update demandas set status = 'atendida' where id = ${id}`)
  idDaSessao = a.vendedor
  await assert.rejects(demandas.marcarSinalDemandaAction(id, sinal, pdfs(1)), /^Error: Esta demanda não está mais aberta$/)
  // Outra Conta não descobre que a demanda existe nem que está encerrada.
  idDaSessao = b.vendedor
  await assert.rejects(demandas.marcarSinalDemandaAction(id, sinal, pdfs(1)), /^Error: Demanda não encontrada$/)
  assert.deepEqual(subidos, [])
  assert.deepEqual(await estado(id), { s: false, c: null })
})

test('demanda encerrada entre a leitura e o update: nada grava e os caminhos subidos são removidos', async () => {
  const a = await semearConta('A')
  const id = await demandaSemSinal(a)
  idDaSessao = a.vendedor
  aoSubir = async () => { await linhas(sql`update demandas set status = 'atendida' where id = ${id}`) }
  await assert.rejects(demandas.marcarSinalDemandaAction(id, sinal, pdfs(2)), /^Error: Demanda não encontrada$/)
  assert.equal(subidos.length, 2, 'os arquivos chegaram a subir')
  assert.deepEqual([...apagados].sort(), [...subidos].sort())
  assert.deepEqual(await estado(id), { s: false, c: null })
})

test('marcar de novo uma demanda que já tem sinal: recusa e os comprovantes e valores ficam os de antes', async () => {
  const a = await semearConta('A')
  const id = await demandaSemSinal(a)
  idDaSessao = a.vendedor
  await demandas.marcarSinalDemandaAction(id, sinal, pdfs(2))
  const antes = (await linhas(sql`select comprovantes_sinal as c, valor_sinal as v, numero as n from demandas where id = ${id}`))[0]
  subidos.length = 0
  for (const quem of [a.vendedor, a.socio]) {
    idDaSessao = quem
    await assert.rejects(
      demandas.marcarSinalDemandaAction(id, { ...sinal, valorSinal: 50, pagamentos: [{ tipo: 'pix', valor: 50 }] }, pdfs(1)),
      /^Error: Esta demanda já tem sinal registrado$/,
    )
  }
  assert.deepEqual(subidos, [])
  assert.deepEqual((await linhas(sql`select comprovantes_sinal as c, valor_sinal as v, numero as n from demandas where id = ${id}`))[0], antes)
})

test('sinal registrado entre a leitura e o update: o update não sobrescreve e os caminhos subidos são removidos', async () => {
  const a = await semearConta('A')
  const id = await demandaSemSinal(a)
  idDaSessao = a.vendedor
  aoSubir = async () => { await linhas(sql`update demandas set sinal_recebido = true where id = ${id}`) }
  await assert.rejects(demandas.marcarSinalDemandaAction(id, sinal, pdfs(1)), /^Error: Demanda não encontrada$/)
  assert.equal(subidos.length, 1)
  assert.deepEqual(apagados, subidos)
  assert.deepEqual(await estado(id), { s: true, c: null })
})

const novaDemanda = (c: Conta) => ({ modelo: 'DSINAL modelo', modeloId: null, cor: 'PRETA', lojaId: c.base.lojaId })
const demandasDaLoja = async (c: Conta) =>
  linhas(sql`select sinal_recebido as s, comprovantes_sinal as cs from demandas where loja_id = ${c.base.lojaId}`)

test('criar demanda com sinal sem arquivo: recusa, nada sobe e nenhuma demanda nasce', async () => {
  const a = await semearConta('A')
  idDaSessao = a.vendedor
  await assert.rejects(demandas.criarDemandaAction({ ...novaDemanda(a), sinal }), /Anexe o comprovante do pagamento do sinal/)
  assert.deepEqual(subidos, [])
  assert.deepEqual(await demandasDaLoja(a), [])
})

test('criar demanda com sinal e comprovante: o caminho na pasta do grupo vai para a coluna', async () => {
  const a = await semearConta('A')
  idDaSessao = a.vendedor
  const { id } = await demandas.criarDemandaAction({ ...novaDemanda(a), sinal }, pdfs(1))
  assert.equal(subidos.length, 1)
  assert.ok(subidos[0].startsWith(`demandas/${a.base.grupoId}/`))
  assert.deepEqual(await estado(id), { s: true, c: subidos })
})

test('criar demanda sem sinal ignora o FormData: nada sobe e a coluna fica nula', async () => {
  const a = await semearConta('A')
  idDaSessao = a.vendedor
  const { id } = await demandas.criarDemandaAction(novaDemanda(a), pdfs(1))
  assert.deepEqual(subidos, [])
  assert.deepEqual(await estado(id), { s: false, c: null })
})

test('criar demanda com sinal na loja de outra Conta: recusa antes de subir', async () => {
  const a = await semearConta('A')
  const b = await semearConta('B')
  idDaSessao = b.socio
  await assert.rejects(demandas.criarDemandaAction({ ...novaDemanda(a), sinal }, pdfs(1)), /Sem permissão para esta loja/)
  assert.deepEqual(subidos, [])
  assert.deepEqual(await demandasDaLoja(a), [])
})

test('recusa que não é de permissão nem de arquivo também vem antes do upload', async () => {
  const a = await semearConta('A')
  const id = await demandaSemSinal(a)
  idDaSessao = a.vendedor
  const naoFecha = { ...sinal, pagamentos: [{ tipo: 'pix', valor: 60 }] }
  await assert.rejects(demandas.marcarSinalDemandaAction(id, naoFecha, pdfs(1)), /^Error: A soma das formas de pagamento \(60\.00\) não bate com o sinal \(100\.00\)$/)
  const cpfErrado = { ...sinal, clienteCpf: '52998224700' }
  await assert.rejects(demandas.criarDemandaAction({ ...novaDemanda(a), sinal: cpfErrado }, pdfs(1)), /^Error: CPF inválido\. Confira os números\.$/)
  await assert.rejects(demandas.marcarSinalDemandaAction(id, cpfErrado, pdfs(1)), /^Error: CPF inválido\. Confira os números\.$/)
  assert.deepEqual(subidos, [])
  assert.deepEqual(await estado(id), { s: false, c: null })
  assert.deepEqual(await demandasDaLoja(a), [{ s: false, cs: null }])
})

test('o 2º upload falha: recusa com "Erro no upload" (sem o detalhe do Storage) e o 1º caminho é removido', async () => {
  const a = await semearConta('A')
  const id = await demandaSemSinal(a)
  idDaSessao = a.vendedor
  uploadFalhaNa = 2
  // O detalhe do Storage vai só para o log do servidor: silenciado aqui e conferido.
  const log = mock.method(console, 'error', () => {})
  try {
    await assert.rejects(demandas.marcarSinalDemandaAction(id, sinal, pdfs(3)), /^Error: Erro no upload$/)
  } finally {
    log.mock.restore()
  }
  assert.equal(log.mock.callCount(), 1)
  assert.equal(log.mock.calls[0].arguments[0], '[demandas] upload do comprovante do sinal falhou')
  assert.equal(subidos.length, 1)
  assert.deepEqual(apagados, subidos)
  assert.deepEqual(await estado(id), { s: false, c: null })
})

// Falha real do banco no insert do criar: trigger before insert só para a cor única deste teste (falhar-insert.ts).
test('criar com sinal: se o insert falha, os caminhos subidos são removidos', async () => {
  const a = await semearConta('A')
  idDaSessao = a.vendedor
  const cor = `FALHA-${randomUUID()}`
  const desfazer = await falharInsertQuando(db, 'demandas', `new.cor = '${cor}'`)
  try {
    await assert.rejects(demandas.criarDemandaAction({ ...novaDemanda(a), cor, sinal }, pdfs(2)), (e: Error) => e.message.includes(MENSAGEM_DA_FALHA) || String((e as { cause?: unknown }).cause).includes(MENSAGEM_DA_FALHA))
  } finally {
    await desfazer()
  }
  assert.equal(subidos.length, 2, 'os arquivos chegaram a subir')
  assert.deepEqual([...apagados].sort(), [...subidos].sort())
  assert.deepEqual(await demandasDaLoja(a), [])
})
