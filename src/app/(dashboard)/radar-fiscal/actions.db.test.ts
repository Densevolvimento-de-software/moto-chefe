// Teste de banco da action "Atualizar" do Radar (#629), chamada direto como o navegador faria: o clique de um CNPJ leva o id dele, e o
// servidor decide (CNPJ do grupo, certificado, ativo). Fronteiras simuladas: sessão e cookies (`paginaPorConta`), a revalidação da
// página e o HTTPS da SEFAZ (`sefazHttpsFalsa`). Grupo, Conta, certificado e leitura rodam de verdade no Postgres descartável.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { paginaPorConta } from '@/test/pagina-por-conta'
import { sefazHttpsFalsa } from '@/test/sefaz-https-falsa'
import { createTestPfx } from '@/test/certificado-pfx'
import { cnpjDeTeste, cnpjIdDoGrupo, semearUsuario, type Base } from '@/test/semear-conta'
import { formatarCpfCnpj } from '@/lib/documento'
import { FRASE_CNPJ_NAO_ENCONTRADO } from '@/lib/grupo-cnpj'
import { FRASE_CNPJ_INATIVO } from '@/lib/sefaz/frases-leitura'

process.env.CERT_MASTER_KEY = 'b'.repeat(64)
const pagina = paginaPorConta('RAD629A')
const sefaz = sefazHttpsFalsa()
const mocks = [mock.module('next/cache', { namedExports: { revalidatePath: () => {} } })]
after(() => { sefaz.restaurar(); for (const m of mocks) m.restore() })

let atualizar: typeof import('./actions')['atualizarLeituraSefaz']
let salvarCertificado: typeof import('@/lib/sefaz/certificado')['salvarCertificado']
before(async () => {
  ;({ atualizarLeituraSefaz: atualizar } = await import('./actions'))
  ;({ salvarCertificado } = await import('@/lib/sefaz/certificado'))
})

const nome = () => randomUUID().slice(0, 8)
const CHAVE = '8'.repeat(44)
const comA1 = async (grupoId: string, cnpjGrupoId: string, cnpj: string) =>
  assert.equal((await salvarCertificado(grupoId, cnpjGrupoId, createTestPfx(cnpj), 'senha-a1', 'MG')).ok, true)
// Quem clica é o admin_geral da Conta, com o grupo no seletor.
async function entrarComo(base: Base) {
  const id = await semearUsuario(pagina.db(), base, { papel: 'admin_geral', rotulo: 'admin', semLoja: true, comGrupo: true })
  pagina.entrar({ id, papel: 'admin_geral', lojaId: null, gruposAcesso: [base.grupoId], contaId: base.contaId, grupoLiberado: null, papeisExtras: [] }, base.grupoId)
}
const linhas = async (tabela: 'nfe_dfe_sync' | 'nfe_recebidas', grupoId: string) =>
  ((await pagina.db().execute(sql`select * from ${sql.raw(tabela)} where grupo_id = ${grupoId} order by 1`)) as unknown as { rows: unknown[] }).rows
const comoEstava = async (grupoId: string) => ({ estado: await linhas('nfe_dfe_sync', grupoId), notas: await linhas('nfe_recebidas', grupoId) })

// O id do CNPJ vem do navegador. De outra Conta ou inexistente, a resposta é a mesma, sem pedido à SEFAZ e sem mexer em nenhum estado.
test('id de CNPJ de outra Conta recebe a mesma recusa que id inexistente, sem pedido à SEFAZ e sem mexer no estado de nenhuma Conta', async () => {
  const [cnpjA, cnpjB] = [cnpjDeTeste(), cnpjDeTeste()]
  const [a, b] = [await pagina.conta(nome(), cnpjA), await pagina.conta(nome(), cnpjB)]
  const [idA, idB] = [await cnpjIdDoGrupo(pagina.db(), a.grupoId), await cnpjIdDoGrupo(pagina.db(), b.grupoId)]
  await comA1(a.grupoId, idA, cnpjA)
  await comA1(b.grupoId, idB, cnpjB)
  await pagina.db().execute(sql`insert into nfe_dfe_sync (grupo_id, cnpj_grupo_id, ult_nsu, max_nsu) values (${a.grupoId}, ${idA}, '4', '8')`)
  await entrarComo(b)
  const antes = { a: await comoEstava(a.grupoId), b: await comoEstava(b.grupoId) }
  sefaz.requests.length = 0
  const inexistente = await atualizar(false, randomUUID())
  assert.deepEqual(inexistente, { ok: false, mensagem: FRASE_CNPJ_NAO_ENCONTRADO, janelaIntacta: true })
  assert.deepEqual(await atualizar(false, idA), inexistente)
  assert.equal(sefaz.requests.length, 0, 'pedido à SEFAZ com id de CNPJ que a Conta não tem')
  assert.deepEqual({ a: await comoEstava(a.grupoId), b: await comoEstava(b.grupoId) }, antes)
})

test('grupo de 2 CNPJs: o clique do B consulta o B, com o A1 dele, e a nota fica no B', async () => {
  const s = await pagina.doisCnpjs(nome())
  await comA1(s.grupoId, s.cnpjBId, s.cnpjB)
  sefaz.documents.clear()
  sefaz.documents.set(s.cnpjB, CHAVE)
  sefaz.requests.length = 0
  await entrarComo(s)
  assert.deepEqual(await atualizar(false, s.cnpjBId), { ok: true, mensagem: '1 documento lido da SEFAZ.' })
  assert.equal(sefaz.requests.length, 1)
  assert.match(sefaz.requests[0].body, new RegExp(`<CNPJ>${s.cnpjB}</CNPJ>`))
  assert.deepEqual((await linhas('nfe_recebidas', s.grupoId)).map(n => (n as { chave: string; cnpj_grupo_id: string }).cnpj_grupo_id), [s.cnpjBId])
})

// A frase é a mesma da tela (frases-leitura.ts): com 1 CNPJ a de sempre; com 2 ou mais, a do CNPJ clicado. Um grupo por caso: o clique
// sem certificado gasta a janela de 1 hora do CNPJ (já era assim), então um 2º clique no mesmo CNPJ cairia em "esperando".
test('CNPJ sem certificado, 1 CNPJ no grupo: a frase de sempre', async () => {
  sefaz.requests.length = 0
  await entrarComo(await pagina.conta(nome(), cnpjDeTeste()))
  assert.deepEqual(await atualizar(false), { ok: false, mensagem: 'Este grupo não tem certificado digital cadastrado. Envie em /admin/notas-fiscais, no painel do CNPJ.' })
  assert.equal(sefaz.requests.length, 0)
})

for (const comOutroA1 of [true, false]) {
  test(`CNPJ sem certificado, 2 CNPJs no grupo ${comOutroA1 ? 'e o A1 do outro' : 'e nenhum A1 no grupo'}: a frase do CNPJ clicado`, async () => {
    sefaz.requests.length = 0
    const s = await pagina.doisCnpjs(nome())
    if (comOutroA1) await comA1(s.grupoId, s.cnpjBId, s.cnpjB)
    await entrarComo(s)
    const [a, b] = [formatarCpfCnpj(s.cnpjA), formatarCpfCnpj(s.cnpjB)]
    const esperada = comOutroA1
      ? `O CNPJ ${a} não tem certificado digital. O grupo tem o de ${b}, que não serve para ler as notas deste. Envie o certificado dele em /admin/notas-fiscais, no painel do CNPJ.`
      : `O CNPJ ${a} não tem certificado digital cadastrado. Envie em /admin/notas-fiscais, no painel do CNPJ.`
    assert.deepEqual(await atualizar(false, s.cnpjAId), { ok: false, mensagem: esperada })
    assert.equal(sefaz.requests.length, 0)
  })
}

test('CNPJ inativo, com A1 válido: a resposta é a frase do inativo, sem pedido à SEFAZ', async () => {
  const s = await pagina.doisCnpjs(nome())
  await comA1(s.grupoId, s.cnpjBId, s.cnpjB)
  await pagina.db().execute(sql`update cnpjs_grupo set ativo = false where id = ${s.cnpjBId}`)
  sefaz.documents.set(s.cnpjB, CHAVE)
  sefaz.requests.length = 0
  await entrarComo(s)
  assert.deepEqual(await atualizar(false, s.cnpjBId), { ok: false, mensagem: FRASE_CNPJ_INATIVO, janelaIntacta: true })
  assert.equal(sefaz.requests.length, 0)
})
