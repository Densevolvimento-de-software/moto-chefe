// Teste de banco da cópia assinada pela action de envio (#627): a empresa do contrato é a do CNPJ da loja.
// Só a fronteira de fora é simulada: sessão, cookies e o cache do Next (`acaoPorSessao`). Escopo, empresa e gravação rodam de verdade.
// Sem `enviarConviteEmail`: o convite não sai, e o documento e o link são gravados como qualquer envio.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { semearDoisCnpjs, semearUsuario, semearVenda } from '@/test/semear-conta'
import { acaoPorSessao } from '@/test/acao-por-sessao'
import { formatarCpfCnpj } from '@/lib/documento'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

const acao = acaoPorSessao()

type Db = typeof import('@/lib/db')
let db: Db['db']
let enviar: typeof import('./assinatura-actions')['enviarDocumentoAssinaturaAction']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ enviarDocumentoAssinaturaAction: enviar } = await import('./assinatura-actions'))
})
after(async () => {
  acao.restaurar()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})


const linhasDe = async (q: ReturnType<typeof sql>) => ((await db.execute(q)) as unknown as { rows: Record<string, unknown>[] }).rows

test('contrato enviado de loja do CNPJ A sai com a razão e o CNPJ de A, mesmo com moto de entrada no CNPJ B', async () => {
  const suf = randomUUID().slice(0, 8)
  const s = await semearDoisCnpjs(db, { prefixo: 'EMP627', nome: suf })
  const usuarioId = await semearUsuario(db, s, { papel: 'aux_adm', rotulo: 'aux', comConta: true })
  const vendaId = await semearVenda(db, s.lojaId, usuarioId, s.cnpjBId)
  await db.execute(sql`insert into contratos_grupo (grupo_id, categoria, versao, texto) values (${s.grupoId}, 'autopropelido', 1, 'CONTRATO {chassi}, VENDEDORA {loja_razao_social}, CNPJ {loja_cnpj}')`)
  acao.entrar({ id: usuarioId, email: 'aux@teste.invalid', papel: 'aux_adm', lojaId: s.lojaId, contaId: s.contaId, gruposAcesso: [s.grupoId] })

  const r = await enviar(vendaId, 'contrato_venda', false)
  assert.equal(r.ok, true, r.ok ? undefined : r.error)
  const [doc] = await linhasDe(sql`select html_snapshot, dados_json from documentos_assinatura
    where venda_id = ${vendaId} and tipo = 'contrato_venda' and status = 'pendente'`)
  const html = String(doc.html_snapshot)
  assert.ok(html.includes('EMPRESA A'))
  assert.equal(html.includes('EMPRESA B'), false)
  assert.equal(html.includes('EMPRESA GRUPO'), false)
  assert.equal(html.includes(formatarCpfCnpj(s.cnpjB)), false)
  const dados = doc.dados_json as { vendedoraRazaoSocial: string; vendedoraCnpj: string }
  assert.equal(dados.vendedoraRazaoSocial, 'EMPRESA A')
  assert.equal(dados.vendedoraCnpj, s.cnpjA)
})
