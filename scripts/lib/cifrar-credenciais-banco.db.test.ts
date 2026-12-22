// Teste de banco do scripts/cifrar-credenciais.ts (#1041): a leitura, o plano e a gravação rodam de verdade num Postgres descartável.
// As colunas reais só são conferidas contra o schema (leitura): o `test:db` roda os arquivos em paralelo no mesmo banco, e converter
// as tabelas reais pisaria nas linhas dos outros. A gravação roda em tabelas de um schema só deste arquivo, com a mesma forma
// (chave uuid ou texto, coluna text). Valores fictícios.
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import postgres from 'postgres'
import { cifrar, decifrar, pacoteCifrado } from '../../src/lib/cripto'
import { cifradoPorOutraChave } from '../../src/test/cifrado-por-outra-chave'
import { COLUNAS_CREDENCIAL, linhasDoStatus, planejarAplicar, type ColunaCredencial } from './cifrar-credenciais'
import { converter, gravarPassos, statusDoBanco } from './cifrar-credenciais-banco'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
const CHAVE = 'a'.repeat(64)
process.env.CERT_MASTER_KEY = CHAVE

const sql = postgres(url, { max: 1, prepare: false, connect_timeout: 15 })
const esquema = `cred1041_${randomBytes(4).toString('hex')}`
const COLUNAS: ColunaCredencial[] = [
  { tabela: `${esquema}.a_cifrar`, coluna: 'segredo', chave: 'id', acao: 'cifrar', reverte: true },
  { tabela: `${esquema}.a_cifrar`, coluna: 'outro', chave: 'id', acao: 'cifrar', reverte: true },
  { tabela: `${esquema}.a_apagar`, coluna: 'token', chave: 'id', acao: 'apagar', reverte: false },
  // Como lojas.fabrica_senha: já havia valor cifrado antes do script e o código antigo o lê; o --reverter não a toca.
  { tabela: `${esquema}.a_cifrar`, coluna: 'fixa', chave: 'id', acao: 'cifrar', reverte: false },
]

before(async () => {
  await sql.unsafe(`create schema ${esquema}`)
  await sql.unsafe(`create table ${esquema}.a_cifrar (id uuid primary key default gen_random_uuid(), segredo text, outro text, fixa text)`)
  await sql.unsafe(`create table ${esquema}.a_apagar (id text primary key, token text)`)
})
beforeEach(async () => {
  process.env.CERT_MASTER_KEY = CHAVE
  await sql.unsafe(`truncate ${esquema}.a_cifrar, ${esquema}.a_apagar`)
})
after(async () => {
  await sql.unsafe(`drop schema ${esquema} cascade`)
  await sql.end()
})

const CIFRADO_ANTES = 'ja-cifrado-1041'
const SEGREDOS = { puroA: 'segredo-puro-a-1041', puroB: 'segredo-puro-b-1041', outroA: 'outro-puro-a-1041', outroB: 'outro-puro-b-1041' }
const FIXA_PURA = 'fixa-pura-1041'
const TOKENS = { a: 'token-a-1041', b: 'token-b-1041' }

/** Por coluna de cifrar: 2 de texto puro, 1 cifrado, 1 nulo (a `fixa`: 1 puro, 1 cifrado); na de apagar: 2 com valor e 1 nulo. */
async function semear(): Promise<{ pacoteAntes: string }> {
  const pacoteAntes = cifrar(CIFRADO_ANTES)
  await sql`insert into ${sql(`${esquema}.a_cifrar`)} (segredo, outro, fixa) values
    (${SEGREDOS.puroA}, ${SEGREDOS.outroA}, ${FIXA_PURA}), (${SEGREDOS.puroB}, ${SEGREDOS.outroB}, null),
    (${pacoteAntes}, ${pacoteAntes}, ${pacoteAntes}), (null, null, null)`
  await sql`insert into ${sql(`${esquema}.a_apagar`)} (id, token) values ('1', ${TOKENS.a}), ('2', ${TOKENS.b}), ('3', null)`
  return { pacoteAntes }
}

const lerCifrar = () => sql<{ segredo: string | null; outro: string | null; fixa: string | null }[]>`
  select segredo, outro, fixa from ${sql(`${esquema}.a_cifrar`)} order by segredo nulls last, outro nulls last`
const lerApagar = () => sql<{ id: string; token: string | null }[]>`select id, token from ${sql(`${esquema}.a_apagar`)} order by id`
const fotografia = async () => JSON.stringify([await lerCifrar(), await lerApagar()])

test('as colunas da lista existem no schema real: chave e coluna, esta como text', async () => {
  for (const c of COLUNAS_CREDENCIAL) {
    const achadas = await sql<{ column_name: string; data_type: string }[]>`
      select column_name, data_type from information_schema.columns
       where table_schema = 'public' and table_name = ${c.tabela} and column_name in (${c.coluna}, ${c.chave})`
    assert.equal(achadas.length, 2, `${c.tabela}.${c.coluna} ou a chave ${c.chave} não existe`)
    assert.equal(achadas.find(a => a.column_name === c.coluna)?.data_type, 'text', `${c.tabela}.${c.coluna}`)
  }
})

test('--status conta texto puro, cifrado e vazio por coluna, e a saída não leva valor nenhum', async () => {
  await semear()
  const status = await statusDoBanco(sql, COLUNAS)
  assert.deepEqual(status.map(s => s.contagem), [
    { total: 4, comValor: 3, textoPuro: 2, cifradoAbre: 1, cifradoNaoAbre: 0 },
    { total: 4, comValor: 3, textoPuro: 2, cifradoAbre: 1, cifradoNaoAbre: 0 },
    { total: 3, comValor: 2, textoPuro: 2, cifradoAbre: 0, cifradoNaoAbre: 0 },
    { total: 4, comValor: 2, textoPuro: 1, cifradoAbre: 1, cifradoNaoAbre: 0 },
  ])
  const saida = linhasDoStatus(status).join('\n')
  for (const valor of [...Object.values(SEGREDOS), ...Object.values(TOKENS), FIXA_PURA, CIFRADO_ANTES]) assert.equal(saida.includes(valor), false, valor)
})

test('--status separa o cifrado que não abre (chave de outra instalação)', async () => {
  await sql`insert into ${sql(`${esquema}.a_cifrar`)} (segredo) values (${cifradoPorOutraChave('x-1041')}), (${cifrar('y-1041')})`
  const [segredo] = await statusDoBanco(sql, COLUNAS)
  assert.equal(segredo.contagem.cifradoNaoAbre, 1)
  assert.equal(segredo.contagem.cifradoAbre, 1)
})

test('--aplicar cifra só o texto puro, apaga a coluna de apagar e rodar de novo não grava nada', async () => {
  const { pacoteAntes } = await semear()
  const resultado = await converter(sql, 'aplicar', COLUNAS)
  assert.deepEqual(resultado.map(r => [r.gravados, r.mudaram]), [[2, 0], [2, 0], [2, 0], [1, 0]])

  const depois = await lerCifrar()
  const abertos = depois.map(l => decifrarOuNull(l.segredo))
  assert.deepEqual(abertos.filter(Boolean).sort(), [CIFRADO_ANTES, SEGREDOS.puroA, SEGREDOS.puroB].sort())
  assert.deepEqual(depois.map(l => decifrarOuNull(l.outro)).filter(Boolean).sort(), [CIFRADO_ANTES, SEGREDOS.outroA, SEGREDOS.outroB].sort())
  assert.ok(depois.every(l => l.segredo === null || pacoteCifrado(l.segredo)))
  assert.ok(depois.some(l => l.segredo === pacoteAntes), 'o que já estava cifrado não é regravado')
  assert.deepEqual((await lerApagar()).map(l => l.token), [null, null, null])

  const fotoDepois = await fotografia()
  const segunda = await converter(sql, 'aplicar', COLUNAS)
  assert.deepEqual(segunda.map(r => [r.gravados, r.mudaram]), [[0, 0], [0, 0], [0, 0], [0, 0]])
  assert.equal(await fotografia(), fotoDepois)
  assert.deepEqual((await statusDoBanco(sql, COLUNAS)).map(s => s.contagem.textoPuro), [0, 0, 0, 0])
})

function decifrarOuNull(valor: string | null): string | null {
  return valor && pacoteCifrado(valor) ? decifrar(valor).toString('utf8') : null
}

test('linha trocada enquanto o script roda fica como está: o update confere o valor antigo', async () => {
  await sql`insert into ${sql(`${esquema}.a_cifrar`)} (id, segredo) values ('00000000-0000-0000-0000-0000000000a1', 'valor-lido-1041')`
  const [coluna] = COLUNAS
  const passos = planejarAplicar(coluna, [{ id: '00000000-0000-0000-0000-0000000000a1', valor: 'valor-lido-1041' }])
  await sql`update ${sql(`${esquema}.a_cifrar`)} set segredo = 'valor-trocado-na-tela-1041' where id = '00000000-0000-0000-0000-0000000000a1'`
  assert.deepEqual(await gravarPassos(sql, coluna, passos), { gravados: 0, mudaram: 1 })
  const [linha] = await sql`select segredo from ${sql(`${esquema}.a_cifrar`)}`
  assert.equal(linha.segredo, 'valor-trocado-na-tela-1041')
})

test('chave errada: pacote que não abre faz o --aplicar recusar sem gravar nada, nem na coluna de apagar', async () => {
  await semear()
  await sql`insert into ${sql(`${esquema}.a_cifrar`)} (segredo) values (${cifradoPorOutraChave('de-outro-ambiente-1041')})`
  const antes = await fotografia()
  await assert.rejects(converter(sql, 'aplicar', COLUNAS), /não abre[\s\S]*nada foi gravado/)
  assert.equal(await fotografia(), antes)
  await assert.rejects(converter(sql, 'reverter', COLUNAS), /não abre[\s\S]*nada foi gravado/)
  assert.equal(await fotografia(), antes)
})

test('sem a chave mestra o script falha com o nome da variável e não grava nem lê o status', async () => {
  await semear()
  const antes = await fotografia()
  delete process.env.CERT_MASTER_KEY
  await assert.rejects(converter(sql, 'aplicar', COLUNAS), /CERT_MASTER_KEY/)
  await assert.rejects(statusDoBanco(sql, COLUNAS), /CERT_MASTER_KEY/)
  process.env.CERT_MASTER_KEY = 'curta'
  await assert.rejects(converter(sql, 'aplicar', COLUNAS), /CERT_MASTER_KEY/)
  process.env.CERT_MASTER_KEY = CHAVE
  assert.equal(await fotografia(), antes)
})

test('--reverter devolve o texto puro original das colunas que reverte, não traz de volta o apagado e rodar de novo não grava nada', async () => {
  await semear()
  await converter(sql, 'aplicar', COLUNAS)
  const resultado = await converter(sql, 'reverter', COLUNAS)
  assert.deepEqual(resultado.map(r => [r.coluna.coluna, r.gravados, r.mudaram]), [['segredo', 3, 0], ['outro', 3, 0]])
  const linhas = await lerCifrar()
  assert.deepEqual(linhas.map(l => l.segredo).filter(Boolean).sort(), [CIFRADO_ANTES, SEGREDOS.puroA, SEGREDOS.puroB].sort())
  assert.deepEqual(linhas.map(l => l.outro).filter(Boolean).sort(), [CIFRADO_ANTES, SEGREDOS.outroA, SEGREDOS.outroB].sort())
  assert.deepEqual((await lerApagar()).map(l => l.token), [null, null, null])

  const foto = await fotografia()
  assert.deepEqual((await converter(sql, 'reverter', COLUNAS)).map(r => r.gravados), [0, 0])
  assert.equal(await fotografia(), foto)
})

test('--reverter deixa cifrada a coluna que já era cifrada antes do script (a senha da fábrica), mesmo a que o --aplicar cifrou', async () => {
  await semear()
  await converter(sql, 'aplicar', COLUNAS)
  const fixaCifrada = (await lerCifrar()).map(l => l.fixa).filter(Boolean).sort()
  assert.equal(fixaCifrada.length, 2)
  assert.ok(fixaCifrada.every(v => pacoteCifrado(v as string)))

  await converter(sql, 'reverter', COLUNAS)
  assert.deepEqual((await lerCifrar()).map(l => l.fixa).filter(Boolean).sort(), fixaCifrada)
  assert.deepEqual(fixaCifrada.map(v => decifrar(v as string).toString('utf8')).sort(), [CIFRADO_ANTES, FIXA_PURA].sort())
})

test('pacote que não abre numa coluna que o --reverter não toca não trava o rollback, mas segue travando o --aplicar', async () => {
  await sql`insert into ${sql(`${esquema}.a_cifrar`)} (segredo, fixa) values (${cifrar('segredo-1041')}, ${cifradoPorOutraChave('fixa-de-outro-ambiente-1041')})`
  const antes = await fotografia()
  await assert.rejects(converter(sql, 'aplicar', COLUNAS), /a_cifrar\.fixa \(1\)/)
  assert.equal(await fotografia(), antes)
  assert.deepEqual((await converter(sql, 'reverter', COLUNAS)).map(r => [r.coluna.coluna, r.gravados]), [['segredo', 1], ['outro', 0]])
  assert.equal((await lerCifrar())[0].fixa, JSON.parse(antes)[0][0].fixa)
})
