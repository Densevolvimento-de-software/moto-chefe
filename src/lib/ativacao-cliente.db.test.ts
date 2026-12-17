// Teste de banco: roda contra o Postgres descartável do CI (job `banco` do ci.yml).
// Como montar local: ver o cabeçalho de src/lib/pedido-venda.db.test.ts.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import forge from 'node-forge'
import { semearPrecoPadrao } from '@/test/semear-preco-padrao'
import { cnpjDeTeste, cnpjDoId, cnpjIdDoGrupo, semearMoto, semearSegundoCnpj } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY = 'b'.repeat(64)

type Db = typeof import('@/lib/db')
type Mod = typeof import('@/lib/ativacao-cliente')
let db: Db['db']
let aplicarCertificadoDaAdesao: Mod['aplicarCertificadoDaAdesao']
let aplicarPortalDaAdesao: Mod['aplicarPortalDaAdesao']
let dadosDaAtivacao: Mod['dadosDaAtivacao']
let criarLojaDaAdesao: Mod['criarLojaDaAdesao']
let cifrar: typeof import('@/lib/cripto')['cifrar']
let lerSenhaFabrica: typeof import('@/lib/fabrica-senha')['lerSenhaFabrica']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ aplicarCertificadoDaAdesao, aplicarPortalDaAdesao, dadosDaAtivacao, criarLojaDaAdesao } = await import('@/lib/ativacao-cliente'))
  ;({ cifrar } = await import('@/lib/cripto'))
  ;({ lerSenhaFabrica } = await import('@/lib/fabrica-senha'))
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}
const USUARIO = '00000000-0000-4000-8000-000000000001'
const CNPJ = '12345678000195'

// A1 de teste: CN no formato da ICP-Brasil ("RAZAO:CNPJ"), que é o que lerDadosDoPfx lê.
function pfxDeTeste(cnpj: string, senha: string): Buffer {
  const chaves = forge.pki.rsa.generateKeyPair(1024)
  const cert = forge.pki.createCertificate()
  cert.publicKey = chaves.publicKey
  cert.serialNumber = '01'
  cert.validity.notBefore = new Date()
  cert.validity.notAfter = new Date(Date.now() + 365 * 86400000)
  const subject = [{ name: 'commonName', value: `EMPRESA TESTE:${cnpj}` }]
  cert.setSubject(subject)
  cert.setIssuer(subject)
  cert.sign(chaves.privateKey)
  const p12 = forge.pkcs12.toPkcs12Asn1(chaves.privateKey, cert, senha, { algorithm: '3des' })
  return Buffer.from(forge.asn1.toDer(p12).getBytes(), 'binary')
}

type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
const rows = async <T>(tx: Tx, q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: T[] }).rows

async function cenario(tx: Tx, cnpjDoCertificado = CNPJ) {
  const [conta] = await rows<{ id: string }>(tx, sql`insert into contas (nome) values ('Cliente') returning id`)
  const [grupo] = await rows<{ id: string }>(tx, sql`insert into grupos (nome, cnpj, conta_id) values ('Cliente', ${CNPJ}, ${conta.id}) returning id`)
  const [outro] = await rows<{ id: string }>(tx, sql`insert into grupos (nome, cnpj, conta_id) values ('Outro', '00000000000191', ${conta.id}) returning id`)
  const [loja] = await rows<{ id: string }>(tx, sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('Centro', 'r', 'c', ${grupo.id}) returning id`)
  const [lojaOutro] = await rows<{ id: string }>(tx, sql`insert into lojas (nome, endereco, cidade, grupo_id) values ('Fora', 'r', 'c', ${outro.id}) returning id`)
  const [adesao] = await rows<{ id: string }>(tx, sql`
    insert into adesoes_mova (loja, responsavel, celular, cnpj, cnpj_arquivo_path, cert_arquivo, cert_senha, store_login, store_senha, usuarios, grupo_id)
    values ('Cliente', 'Resp', '65999990000', ${CNPJ}, 'x.pdf', ${cifrar(pfxDeTeste(cnpjDoCertificado, 'senha-a1'))}, ${cifrar('senha-a1')},
      'loja@cliente.com', ${cifrar('senha-portal')}, '[]'::jsonb, ${grupo.id})
    returning id`)
  return { grupo: grupo.id, loja: loja.id, lojaOutro: lojaOutro.id, adesao: adesao.id }
}

// Grupo com 2 CNPJs: o 1º é o do cadastro (o do `cenario`); o 2º vem da semente. Devolve ids e números dos dois.
async function doisCnpjs(tx: Tx, grupo: string) {
  const id1 = await cnpjIdDoGrupo(tx, grupo)
  const id2 = await semearSegundoCnpj(tx, grupo)
  return { id1, id2, cnpj1: await cnpjDoId(tx, id1), cnpj2: await cnpjDoId(tx, id2) }
}

const a1NoCnpj = (tx: Tx, grupo: string, id: string, cnpj: string, valido: boolean) => tx.execute(sql`
  insert into certificados_digitais (grupo_id, cnpj_grupo_id, arquivo, senha, cnpj, titular, uf, valido_ate)
  values (${grupo}, ${id}, 'x', 'x', ${cnpj}, 'EMPRESA TESTE', 'MT', ${valido ? sql`now() + interval '30 days'` : sql`now() - interval '1 day'`})`)

const ngNoCnpj = (tx: Tx, grupo: string, id: string, empresa: string | null) => tx.execute(sql`
  insert into notagateway_config (grupo_id, token, empresa_id, cnpj_grupo_id) values (${grupo}, 'x', ${empresa}, ${id})`)

const regraNoCnpj = (tx: Tx, grupo: string, id: string) => tx.execute(sql`
  insert into regras_fiscais_saida (grupo_id, cnpj_grupo_id, natureza_operacao, cfop_interno, cst_icms_interno,
    cfop_interestadual, cst_icms_interestadual, cst_pis, cst_cofins, class_trib_ibscbs)
  values (${grupo}, ${id}, 'Venda', '5102', '00', '6102', '00', '49', '49', '000001')`)

const FRASE_SEM_CNPJ = 'A adesão está sem o CNPJ do contrato. Preencha o CNPJ nos dados do contrato antes de ativar.'
const FRASE_FORA_DO_GRUPO = 'O CNPJ do contrato desta adesão não é um dos CNPJs do grupo. Vincule a adesão ao grupo certo ou corrija o CNPJ do grupo.'
const geoSemCoordenadas = async (cep: string | null) => ({ cep, latitude: null, longitude: null })

test('certificado da adesão vai para o grupo e sai da adesão', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const r = await aplicarCertificadoDaAdesao({ adesaoId: c.adesao, uf: 'MT', usuarioId: USUARIO }, tx)
    assert.deepEqual(r, { ok: true, titular: 'EMPRESA TESTE' })

    const [cert] = await rows<{ cnpj: string; uf: string }>(tx, sql`select cnpj, uf from certificados_digitais where grupo_id = ${c.grupo}`)
    assert.deepEqual(cert, { cnpj: CNPJ, uf: 'MT' })
    const [a] = await rows<{ arquivo: string | null; senha: string | null; aplicado: boolean }>(tx,
      sql`select cert_arquivo arquivo, cert_senha senha, certificado_aplicado_em is not null aplicado from adesoes_mova where id = ${c.adesao}`)
    assert.deepEqual(a, { arquivo: null, senha: null, aplicado: true }, 'segredo apagado da adesão')
    const [log] = await rows<{ n: number }>(tx, sql`select count(*)::int n from log_acoes where tipo = 'certificado_aplicado' and grupo_id = ${c.grupo}`)
    assert.equal(log.n, 1)

    const dados = await dadosDaAtivacao(c.adesao, tx)
    assert.equal(dados?.temCertificadoNaAdesao, false)
    assert.equal(dados?.resumo.certificado?.titular, 'EMPRESA TESTE', 'resumo mostra o certificado do grupo')
    assert.deepEqual(dados?.lojas.map(l => l.nome), ['Centro'], 'só as lojas do grupo da adesão')
    assert.equal(dados?.resumo.portal, false)

    const deNovo = await aplicarCertificadoDaAdesao({ adesaoId: c.adesao, uf: 'MT', usuarioId: USUARIO }, tx)
    assert.equal(deNovo.ok, false, 'segunda vez não tem o que aplicar')
    throw new Desfazer()
  }), Desfazer)
})

test('grupo com 2 CNPJs e o contrato no 2º: o A1 vai para o 2º', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const { id2, cnpj2 } = await doisCnpjs(tx, c.grupo)
    await tx.execute(sql`update adesoes_mova set cnpj = ${cnpj2}, cert_arquivo = ${cifrar(pfxDeTeste(cnpj2, 'senha-a1'))} where id = ${c.adesao}`)
    const r = await aplicarCertificadoDaAdesao({ adesaoId: c.adesao, uf: 'MT', usuarioId: USUARIO }, tx)
    assert.deepEqual(r, { ok: true, titular: 'EMPRESA TESTE' })
    const [cert] = await rows<{ cnpj: string; cnpjGrupoId: string }>(tx, sql`select cnpj, cnpj_grupo_id "cnpjGrupoId" from certificados_digitais where grupo_id = ${c.grupo}`)
    assert.deepEqual(cert, { cnpj: cnpj2, cnpjGrupoId: id2 })
    const [a] = await rows<{ arquivo: string | null }>(tx, sql`select cert_arquivo arquivo from adesoes_mova where id = ${c.adesao}`)
    assert.equal(a.arquivo, null, 'segredo apagado da adesão')
    const [log] = await rows<{ n: number }>(tx, sql`select count(*)::int n from log_acoes where tipo = 'certificado_aplicado' and grupo_id = ${c.grupo}`)
    assert.equal(log.n, 1)
    throw new Desfazer()
  }), Desfazer)
})

test('certificado de outro CNPJ é recusado e nada muda', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx, '99999999000191')
    const r = await aplicarCertificadoDaAdesao({ adesaoId: c.adesao, uf: 'MT', usuarioId: USUARIO }, tx)
    assert.equal(r.ok, false)
    const [n] = await rows<{ n: number }>(tx, sql`select count(*)::int n from certificados_digitais where grupo_id = ${c.grupo}`)
    assert.equal(n.n, 0)
    const [a] = await rows<{ tem: boolean }>(tx, sql`select cert_arquivo is not null tem from adesoes_mova where id = ${c.adesao}`)
    assert.equal(a.tem, true, 'adesão continua com o certificado')
    throw new Desfazer()
  }), Desfazer)
})

test('portal: login recusado não grava; aceito grava cifrado na loja e apaga da adesão', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const recusa = async () => { throw new Error('A fábrica recusou o login: E-mail ou senha inválidos') }
    const r1 = await aplicarPortalDaAdesao({ adesaoId: c.adesao, lojaId: c.loja, email: 'marlon', usuarioId: USUARIO }, tx, recusa)
    assert.deepEqual(r1, { ok: false, erro: 'A fábrica recusou o login: E-mail ou senha inválidos' })
    const [antes] = await rows<{ email: string | null }>(tx, sql`select fabrica_email email from lojas where id = ${c.loja}`)
    assert.equal(antes.email, null)

    const fora = await aplicarPortalDaAdesao({ adesaoId: c.adesao, lojaId: c.lojaOutro, email: 'loja@cliente.com', usuarioId: USUARIO }, tx, async () => ({}))
    assert.equal(fora.ok, false, 'loja de outro grupo é recusada')

    let usada: { email: string; senha: string } | null = null
    const aceita = async (cred: { email: string; senha: string }) => { usada = cred; return {} }
    const r2 = await aplicarPortalDaAdesao({ adesaoId: c.adesao, lojaId: c.loja, email: ' loja@cliente.com ', usuarioId: USUARIO }, tx, aceita)
    assert.deepEqual(r2, { ok: true })
    assert.deepEqual(usada, { email: 'loja@cliente.com', senha: 'senha-portal' }, 'sem senha nova, testa com a da adesão')

    const [loja] = await rows<{ email: string; senha: string }>(tx, sql`select fabrica_email email, fabrica_senha senha from lojas where id = ${c.loja}`)
    assert.equal(loja.email, 'loja@cliente.com')
    assert.notEqual(loja.senha, 'senha-portal', 'não fica em texto puro')
    assert.equal(lerSenhaFabrica(loja.senha), 'senha-portal')
    const [a] = await rows<{ senha: string | null; aplicado: boolean }>(tx, sql`select store_senha senha, portal_aplicado_em is not null aplicado from adesoes_mova where id = ${c.adesao}`)
    assert.deepEqual(a, { senha: null, aplicado: true })
    const [log] = await rows<{ n: number }>(tx, sql`select count(*)::int n from log_acoes where tipo = 'portal_aplicado' and grupo_id = ${c.grupo}`)
    assert.equal(log.n, 1)
    throw new Desfazer()
  }), Desfazer)
})

test('se o log falhar, nada do passo fica gravado (certificado e portal)', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    // Trigger só desta transação de teste: some no rollback do fim.
    await tx.execute(sql`create function falha_log() returns trigger language plpgsql as $$ begin raise exception 'log fora do ar'; end $$`)
    await tx.execute(sql`create trigger falha_log before insert on log_acoes for each row execute function falha_log()`)

    await assert.rejects(aplicarCertificadoDaAdesao({ adesaoId: c.adesao, uf: 'MT', usuarioId: USUARIO }, tx), /log_acoes/)
    const [cert] = await rows<{ n: number }>(tx, sql`select count(*)::int n from certificados_digitais where grupo_id = ${c.grupo}`)
    assert.equal(cert.n, 0, 'certificado não ficou no grupo')
    const [a1] = await rows<{ tem: boolean; marcado: boolean }>(tx,
      sql`select cert_arquivo is not null tem, certificado_aplicado_em is not null marcado from adesoes_mova where id = ${c.adesao}`)
    assert.deepEqual(a1, { tem: true, marcado: false }, 'adesão continua com o certificado, sem marca de aplicado')

    await assert.rejects(aplicarPortalDaAdesao({ adesaoId: c.adesao, lojaId: c.loja, email: 'loja@cliente.com', usuarioId: USUARIO }, tx, async () => ({})), /log_acoes/)
    const [loja] = await rows<{ email: string | null; senha: string | null }>(tx, sql`select fabrica_email email, fabrica_senha senha from lojas where id = ${c.loja}`)
    assert.deepEqual(loja, { email: null, senha: null }, 'loja sem credencial')
    const [a2] = await rows<{ tem: boolean; marcado: boolean }>(tx,
      sql`select store_senha is not null tem, portal_aplicado_em is not null marcado from adesoes_mova where id = ${c.adesao}`)
    assert.deepEqual(a2, { tem: true, marcado: false }, 'adesão continua com a senha do portal')
    throw new Desfazer()
  }), Desfazer)
})

test('loja criada no grupo da adesão; grupo que já tem loja recusa a segunda', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const geo = async (cep: string | null) => ({ cep, latitude: cep ? '-15.6' : null, longitude: cep ? '-56.1' : null })

    const jaTem = await criarLojaDaAdesao({ adesaoId: c.adesao, nome: 'Nova', cidade: 'Cuiabá', endereco: 'Av. B', cep: '' }, tx, geo)
    assert.deepEqual(jaTem, { ok: false, erro: 'O grupo já tem a loja Centro. Outras lojas: /admin/lojas.' })

    await tx.execute(sql`delete from lojas where id = ${c.loja}`)
    const vazio = await criarLojaDaAdesao({ adesaoId: c.adesao, nome: 'Nova', cidade: '', endereco: 'Rua A', cep: '' }, tx, geo)
    assert.deepEqual(vazio, { ok: false, erro: 'Preencha nome, cidade e endereço da loja' }, 'sem cidade, não cria e diz o que falta')

    const r = await criarLojaDaAdesao({ adesaoId: c.adesao, nome: ' Nova ', cidade: 'Cuiabá', endereco: 'Av. B, 707', cep: '78010-400' }, tx, geo)
    assert.ok(r.ok && r.geocodificado)
    const [loja] = await rows<{ nome: string; grupo: string; cep: string; lat: string }>(tx,
      sql`select nome, grupo_id grupo, cep, latitude::text lat from lojas where id = ${r.ok ? r.lojaId : ''}`)
    assert.deepEqual(loja, { nome: 'Nova', grupo: c.grupo, cep: '78010-400', lat: '-15.600000' })

    const dados = await dadosDaAtivacao(c.adesao, tx)
    assert.deepEqual(dados?.lojas.map(l => l.nome), ['Nova'], 'o passo do portal passa a oferecer a loja nova')

    const deNovo = await criarLojaDaAdesao({ adesaoId: c.adesao, nome: 'Outra', cidade: 'Cuiabá', endereco: 'Av. C', cep: '' }, tx, geo)
    assert.equal(deNovo.ok, false, 'clique de novo ou outra aba não cria a segunda')
    throw new Desfazer()
  }), Desfazer)
})

// #882: a loja da ativação é a 1ª do grupo (o grupo recusa a segunda), então não há loja irmã de onde copiar: nasce sem taxas e com o
// preço padrão das marcas da Conta, e a criação não dá erro.
test('a loja criada na ativação nasce sem linha de taxa e com o preço padrão das marcas da Conta', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const [{ conta_id: contaId }] = await rows<{ conta_id: string }>(tx, sql`select conta_id from grupos where id = ${c.grupo}`)
    const padrao = await semearPrecoPadrao(tx, contaId, '8800.00')
    await tx.execute(sql`delete from lojas where id = ${c.loja}`)
    const r = await criarLojaDaAdesao({ adesaoId: c.adesao, nome: 'Nova', cidade: 'Cuiabá', endereco: 'Av. B', cep: '' }, tx, geoSemCoordenadas)
    assert.ok(r.ok)
    const [{ taxas }] = await rows<{ taxas: number }>(tx, sql`select count(*)::int as taxas from configuracao_taxas_loja where loja_id = ${r.lojaId}`)
    const precos = await rows<{ nome: string; valor_minimo: string }>(tx, sql`select nome, valor_minimo from precificacao_loja where loja_id = ${r.lojaId}`)
    assert.equal(taxas, 0)
    assert.deepEqual(precos, [{ nome: padrao.nome, valor_minimo: '8800.00' }])
    throw new Desfazer()
  }), Desfazer)
})

test('a loja criada na ativação fica ligada à ficha, sem data de ligação (é a 1ª loja do grupo: a cobrança conta do 1º acesso)', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const ficha = () => rows<{ loja_id: string | null; loja_ligada_em: string | null }>(tx, sql`select loja_id, loja_ligada_em::text from adesoes_mova where id = ${c.adesao}`)
    // Recusada (o grupo já tem a loja Centro): a ficha segue sem loja.
    const recusada = await criarLojaDaAdesao({ adesaoId: c.adesao, nome: 'Nova', cidade: 'Cuiabá', endereco: 'Av. B', cep: '' }, tx, geoSemCoordenadas)
    assert.equal(recusada.ok, false)
    assert.deepEqual(await ficha(), [{ loja_id: null, loja_ligada_em: null }])

    await tx.execute(sql`delete from lojas where id = ${c.loja}`)
    const r = await criarLojaDaAdesao({ adesaoId: c.adesao, nome: 'Nova', cidade: 'Cuiabá', endereco: 'Av. B', cep: '' }, tx, geoSemCoordenadas)
    assert.ok(r.ok)
    assert.deepEqual(await ficha(), [{ loja_id: r.lojaId, loja_ligada_em: null }])
    throw new Desfazer()
  }), Desfazer)
})

test('loja sem CEP é criada, mas volta como não localizada (a tela avisa)', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    await tx.execute(sql`delete from lojas where id = ${c.loja}`)
    const geo = async (cep: string | null) => ({ cep, latitude: null, longitude: null })
    const r = await criarLojaDaAdesao({ adesaoId: c.adesao, nome: 'Nova', cidade: 'Cuiabá', endereco: 'Av. B', cep: '' }, tx, geo)
    assert.ok(r.ok && !r.geocodificado)
    throw new Desfazer()
  }), Desfazer)
})

test('com o endereço da sede em campos, a loja e a UF vêm deles, não da leitura do texto', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    await tx.execute(sql`update adesoes_mova set endereco_sede = 'texto qualquer – SP', sede_cep = '78010-400',
      sede_logradouro = 'Av. A', sede_numero = '7', sede_bairro = 'Areão', sede_cidade = 'Cuiabá', sede_uf = 'MT' where id = ${c.adesao}`)
    const d = await dadosDaAtivacao(c.adesao, tx)
    assert.equal(d?.ufSugerida, 'MT')
    assert.deepEqual(d?.lojaSugerida, { nome: 'Cliente', cidade: 'Cuiabá', endereco: 'Av. A, 7, Areão', cep: '78010-400' })
    throw new Desfazer()
  }), Desfazer)
})

test('checklist: o A1, a Nota Gateway e a regra do 1º CNPJ não contam para a adesão no 2º', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const { id1, cnpj1, cnpj2 } = await doisCnpjs(tx, c.grupo)
    await tx.execute(sql`update adesoes_mova set cnpj = ${cnpj2} where id = ${c.adesao}`)
    await a1NoCnpj(tx, c.grupo, id1, cnpj1, true)
    await ngNoCnpj(tx, c.grupo, id1, 'emp-1')
    await regraNoCnpj(tx, c.grupo, id1)
    const d = await dadosDaAtivacao(c.adesao, tx)
    assert.deepEqual(
      { certificado: d?.resumo.certificado, notaGateway: d?.resumo.notaGateway, regraFiscal: d?.resumo.regraFiscal, contrato: d?.resumo.cnpjDoContrato },
      { certificado: null, notaGateway: false, regraFiscal: false, contrato: 'ok' },
    )
    throw new Desfazer()
  }), Desfazer)
})

test('checklist: A1 vencido volta no resumo como não válido', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    await a1NoCnpj(tx, c.grupo, await cnpjIdDoGrupo(tx, c.grupo), CNPJ, false)
    const d = await dadosDaAtivacao(c.adesao, tx)
    assert.equal(d?.resumo.certificado?.valido, false)
    throw new Desfazer()
  }), Desfazer)
})

test('checklist: Nota Gateway sem empresa volta no resumo em falta', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    await ngNoCnpj(tx, c.grupo, await cnpjIdDoGrupo(tx, c.grupo), null)
    const d = await dadosDaAtivacao(c.adesao, tx)
    assert.equal(d?.resumo.notaGateway, false)
    throw new Desfazer()
  }), Desfazer)
})

test('checklist: com A1 válido, Nota Gateway com empresa e regra, o resumo traz os três prontos', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const id = await cnpjIdDoGrupo(tx, c.grupo)
    await a1NoCnpj(tx, c.grupo, id, CNPJ, true)
    await ngNoCnpj(tx, c.grupo, id, 'emp-1')
    await regraNoCnpj(tx, c.grupo, id)
    const d = await dadosDaAtivacao(c.adesao, tx)
    assert.equal(d?.resumo.certificado?.titular, 'EMPRESA TESTE')
    assert.equal(d?.resumo.certificado?.valido, true)
    assert.equal(d?.resumo.notaGateway, true)
    assert.equal(d?.resumo.regraFiscal, true)
    throw new Desfazer()
  }), Desfazer)
})

test('checklist: regra gravada sem a classificação do IBS/CBS não conta como regra fiscal pronta', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const id = await cnpjIdDoGrupo(tx, c.grupo)
    await regraNoCnpj(tx, c.grupo, id)
    await tx.execute(sql`update regras_fiscais_saida set class_trib_ibscbs = null where grupo_id = ${c.grupo}`)
    assert.equal((await dadosDaAtivacao(c.adesao, tx))?.resumo.regraFiscal, false)
    await tx.execute(sql`update regras_fiscais_saida set class_trib_ibscbs = '000001' where grupo_id = ${c.grupo}`)
    assert.equal((await dadosDaAtivacao(c.adesao, tx))?.resumo.regraFiscal, true)
    throw new Desfazer()
  }), Desfazer)
})

test('checklist: contrato sem CNPJ ou fora do grupo: o A1, a Nota Gateway e a regra voltam no resumo em falta', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const id = await cnpjIdDoGrupo(tx, c.grupo)
    await a1NoCnpj(tx, c.grupo, id, CNPJ, true)
    await ngNoCnpj(tx, c.grupo, id, 'emp-1')
    await regraNoCnpj(tx, c.grupo, id)

    await tx.execute(sql`update adesoes_mova set cnpj = null where id = ${c.adesao}`)
    const semCnpj = await dadosDaAtivacao(c.adesao, tx)
    assert.deepEqual(
      { certificado: semCnpj?.resumo.certificado, notaGateway: semCnpj?.resumo.notaGateway, regraFiscal: semCnpj?.resumo.regraFiscal, contrato: semCnpj?.resumo.cnpjDoContrato },
      { certificado: null, notaGateway: false, regraFiscal: false, contrato: 'sem_cnpj' },
    )

    await tx.execute(sql`update adesoes_mova set cnpj = ${cnpjDeTeste()} where id = ${c.adesao}`)
    const fora = await dadosDaAtivacao(c.adesao, tx)
    assert.deepEqual(
      { certificado: fora?.resumo.certificado, notaGateway: fora?.resumo.notaGateway, regraFiscal: fora?.resumo.regraFiscal, contrato: fora?.resumo.cnpjDoContrato },
      { certificado: null, notaGateway: false, regraFiscal: false, contrato: 'fora_do_grupo' },
    )
    throw new Desfazer()
  }), Desfazer)
})

test('checklist: portal e motos seguem por grupo, mesmo com o contrato no 2º CNPJ', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const { id1, cnpj2 } = await doisCnpjs(tx, c.grupo)
    await tx.execute(sql`update adesoes_mova set cnpj = ${cnpj2} where id = ${c.adesao}`)
    await tx.execute(sql`update lojas set fabrica_email = 'loja@cliente.com', fabrica_senha = 'x' where id = ${c.loja}`)
    await semearMoto(tx, c.loja, id1)
    const d = await dadosDaAtivacao(c.adesao, tx)
    assert.equal(d?.resumo.portal, true)
    assert.equal(d?.resumo.motos, 1)
    assert.deepEqual(d?.lojas.map(l => l.nome), ['Centro'])
    throw new Desfazer()
  }), Desfazer)
})

test('criar loja com o contrato no 2º CNPJ: a loja grava esse CNPJ', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const { id2, cnpj2 } = await doisCnpjs(tx, c.grupo)
    await tx.execute(sql`update adesoes_mova set cnpj = ${cnpj2} where id = ${c.adesao}`)
    await tx.execute(sql`delete from lojas where id = ${c.loja}`)
    const r = await criarLojaDaAdesao({ adesaoId: c.adesao, nome: 'Nova', cidade: 'Cuiabá', endereco: 'Av. B', cep: '' }, tx, geoSemCoordenadas)
    assert.ok(r.ok)
    const [loja] = await rows<{ cnpjGrupoId: string | null }>(tx, sql`select cnpj_grupo_id "cnpjGrupoId" from lojas where id = ${r.ok ? r.lojaId : ''}`)
    assert.equal(loja.cnpjGrupoId, id2)
    throw new Desfazer()
  }), Desfazer)
})

test('criar loja com 1 CNPJ: a loja fica nele', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const id = await cnpjIdDoGrupo(tx, c.grupo)
    await tx.execute(sql`delete from lojas where id = ${c.loja}`)
    const r = await criarLojaDaAdesao({ adesaoId: c.adesao, nome: 'Nova', cidade: 'Cuiabá', endereco: 'Av. B', cep: '' }, tx, geoSemCoordenadas)
    assert.ok(r.ok)
    const [loja] = await rows<{ cnpjGrupoId: string | null }>(tx, sql`select cnpj_grupo_id "cnpjGrupoId" from lojas where id = ${r.ok ? r.lojaId : ''}`)
    assert.equal(loja.cnpjGrupoId, id)
    throw new Desfazer()
  }), Desfazer)
})

test('certificado de outro CNPJ do grupo: recusa com a frase do contrato, e nada é gravado', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const { cnpj2 } = await doisCnpjs(tx, c.grupo)
    await tx.execute(sql`update adesoes_mova set cnpj = ${cnpj2} where id = ${c.adesao}`)
    const r = await aplicarCertificadoDaAdesao({ adesaoId: c.adesao, uf: 'MT', usuarioId: USUARIO }, tx)
    assert.deepEqual(r, { ok: false, erro: `O certificado da adesão é de EMPRESA TESTE (CNPJ ${CNPJ}), e o contrato é do CNPJ ${cnpj2}.` })
    const [n] = await rows<{ n: number }>(tx, sql`select count(*)::int n from certificados_digitais where grupo_id = ${c.grupo}`)
    assert.equal(n.n, 0)
    const [a] = await rows<{ tem: boolean }>(tx, sql`select cert_arquivo is not null tem from adesoes_mova where id = ${c.adesao}`)
    assert.equal(a.tem, true, 'adesão continua com o certificado')
    const [log] = await rows<{ n: number }>(tx, sql`select count(*)::int n from log_acoes where tipo = 'certificado_aplicado' and grupo_id = ${c.grupo}`)
    assert.equal(log.n, 0)
    throw new Desfazer()
  }), Desfazer)
})

test('grupo com o A1 do 1º CNPJ e contrato no 2º: o A1 da adesão grava no 2º CNPJ, e o A1 do 1º fica como estava', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const { id1, id2, cnpj1, cnpj2 } = await doisCnpjs(tx, c.grupo)
    await a1NoCnpj(tx, c.grupo, id1, cnpj1, true)
    await tx.execute(sql`update adesoes_mova set cnpj = ${cnpj2}, cert_arquivo = ${cifrar(pfxDeTeste(cnpj2, 'senha-a1'))} where id = ${c.adesao}`)
    const doPrimeiro = () => rows<{ cnpj: string; arquivo: string; titular: string; validoAte: string; criadoEm: string }>(tx,
      sql`select cnpj, arquivo, titular, valido_ate::text "validoAte", criado_em::text "criadoEm" from certificados_digitais where grupo_id = ${c.grupo} and cnpj_grupo_id = ${id1}`)
    const antes = await doPrimeiro()
    const r = await aplicarCertificadoDaAdesao({ adesaoId: c.adesao, uf: 'MT', usuarioId: USUARIO }, tx)
    assert.deepEqual(r, { ok: true, titular: 'EMPRESA TESTE' })
    assert.deepEqual(await doPrimeiro(), antes, 'o A1 do 1º CNPJ fica como estava')
    const todos = await rows<{ cnpjGrupoId: string; cnpj: string }>(tx,
      sql`select cnpj_grupo_id "cnpjGrupoId", cnpj from certificados_digitais where grupo_id = ${c.grupo} order by cnpj`)
    assert.deepEqual(todos, [{ cnpjGrupoId: id1, cnpj: cnpj1 }, { cnpjGrupoId: id2, cnpj: cnpj2 }].sort((a, b) => a.cnpj.localeCompare(b.cnpj)))
    const [a] = await rows<{ arquivo: string | null; aplicado: boolean }>(tx, sql`select cert_arquivo arquivo, certificado_aplicado_em is not null aplicado from adesoes_mova where id = ${c.adesao}`)
    assert.deepEqual(a, { arquivo: null, aplicado: true }, 'segredo apagado da adesão')
    const [log] = await rows<{ n: number }>(tx, sql`select count(*)::int n from log_acoes where tipo = 'certificado_aplicado' and grupo_id = ${c.grupo}`)
    assert.equal(log.n, 1)
    throw new Desfazer()
  }), Desfazer)
})

test('adesão sem CNPJ do contrato: a ativação recusa, e nada é gravado', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    await tx.execute(sql`update adesoes_mova set cnpj = null where id = ${c.adesao}`)
    const r = await aplicarCertificadoDaAdesao({ adesaoId: c.adesao, uf: 'MT', usuarioId: USUARIO }, tx)
    assert.deepEqual(r, { ok: false, erro: FRASE_SEM_CNPJ })
    const [n] = await rows<{ n: number }>(tx, sql`select count(*)::int n from certificados_digitais where grupo_id = ${c.grupo}`)
    assert.equal(n.n, 0)
    const [a] = await rows<{ tem: boolean }>(tx, sql`select cert_arquivo is not null tem from adesoes_mova where id = ${c.adesao}`)
    assert.equal(a.tem, true, 'adesão continua com o certificado')
    const [log] = await rows<{ n: number }>(tx, sql`select count(*)::int n from log_acoes where tipo = 'certificado_aplicado' and grupo_id = ${c.grupo}`)
    assert.equal(log.n, 0)
    const d = await dadosDaAtivacao(c.adesao, tx)
    assert.equal(d?.resumo.cnpjDoContrato, 'sem_cnpj')
    throw new Desfazer()
  }), Desfazer)
})

test('CNPJ do contrato fora do grupo: recusa com a frase do grupo, e nada é gravado', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    await tx.execute(sql`update adesoes_mova set cnpj = ${cnpjDeTeste()} where id = ${c.adesao}`)
    const r = await aplicarCertificadoDaAdesao({ adesaoId: c.adesao, uf: 'MT', usuarioId: USUARIO }, tx)
    assert.deepEqual(r, { ok: false, erro: FRASE_FORA_DO_GRUPO })
    const [n] = await rows<{ n: number }>(tx, sql`select count(*)::int n from certificados_digitais where grupo_id = ${c.grupo}`)
    assert.equal(n.n, 0)
    const [a] = await rows<{ tem: boolean }>(tx, sql`select cert_arquivo is not null tem from adesoes_mova where id = ${c.adesao}`)
    assert.equal(a.tem, true, 'adesão continua com o certificado')
    const [log] = await rows<{ n: number }>(tx, sql`select count(*)::int n from log_acoes where tipo = 'certificado_aplicado' and grupo_id = ${c.grupo}`)
    assert.equal(log.n, 0)
    const d = await dadosDaAtivacao(c.adesao, tx)
    assert.equal(d?.resumo.cnpjDoContrato, 'fora_do_grupo')
    throw new Desfazer()
  }), Desfazer)
})

test('CNPJ do contrato de um grupo de outra Conta: recusa com a frase do grupo, e nada é gravado nas duas Contas', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const cnpjOutro = cnpjDeTeste()
    const [outraConta] = await rows<{ id: string }>(tx, sql`insert into contas (nome) values ('Outra Conta') returning id`)
    const [outroGrupo] = await rows<{ id: string }>(tx, sql`insert into grupos (nome, cnpj, conta_id) values ('Outro grupo', ${cnpjOutro}, ${outraConta.id}) returning id`)
    await tx.execute(sql`update adesoes_mova set cnpj = ${cnpjOutro} where id = ${c.adesao}`)
    const r = await aplicarCertificadoDaAdesao({ adesaoId: c.adesao, uf: 'MT', usuarioId: USUARIO }, tx)
    assert.deepEqual(r, { ok: false, erro: FRASE_FORA_DO_GRUPO })
    const [n] = await rows<{ n: number }>(tx, sql`select count(*)::int n from certificados_digitais where grupo_id = ${outroGrupo.id}`)
    assert.equal(n.n, 0, 'nada gravado na outra Conta')
    const [meu] = await rows<{ n: number }>(tx, sql`select count(*)::int n from certificados_digitais where grupo_id = ${c.grupo}`)
    assert.equal(meu.n, 0, 'nada gravado no grupo da adesão')
    const [a] = await rows<{ tem: boolean }>(tx, sql`select cert_arquivo is not null tem from adesoes_mova where id = ${c.adesao}`)
    assert.equal(a.tem, true, 'adesão continua com o certificado')
    const [log] = await rows<{ n: number }>(tx, sql`select count(*)::int n from log_acoes where tipo = 'certificado_aplicado' and (grupo_id = ${c.grupo} or grupo_id = ${outroGrupo.id})`)
    assert.equal(log.n, 0, 'nenhuma linha de certificado_aplicado nas duas Contas')
    throw new Desfazer()
  }), Desfazer)
})

test('CNPJ do contrato de outro grupo da mesma Conta: recusa com a frase do grupo, e nada é gravado nos dois grupos', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const [origem] = await rows<{ contaId: string }>(tx, sql`select conta_id "contaId" from grupos where id = ${c.grupo}`)
    const cnpjIrmao = cnpjDeTeste()
    const [irmao] = await rows<{ id: string }>(tx, sql`insert into grupos (nome, cnpj, conta_id) values ('Irmão', ${cnpjIrmao}, ${origem.contaId}) returning id`)
    await tx.execute(sql`update adesoes_mova set cnpj = ${cnpjIrmao}, cert_arquivo = ${cifrar(pfxDeTeste(cnpjIrmao, 'senha-a1'))} where id = ${c.adesao}`)
    const r = await aplicarCertificadoDaAdesao({ adesaoId: c.adesao, uf: 'MT', usuarioId: USUARIO }, tx)
    assert.deepEqual(r, { ok: false, erro: FRASE_FORA_DO_GRUPO })
    const [n] = await rows<{ n: number }>(tx, sql`select count(*)::int n from certificados_digitais where grupo_id = ${c.grupo} or grupo_id = ${irmao.id}`)
    assert.equal(n.n, 0, 'nenhum certificado nos dois grupos')
    const [a] = await rows<{ tem: boolean }>(tx, sql`select cert_arquivo is not null tem from adesoes_mova where id = ${c.adesao}`)
    assert.equal(a.tem, true, 'adesão continua com o certificado')
    const [log] = await rows<{ n: number }>(tx, sql`select count(*)::int n from log_acoes where tipo = 'certificado_aplicado' and (grupo_id = ${c.grupo} or grupo_id = ${irmao.id})`)
    assert.equal(log.n, 0, 'nenhuma linha de certificado_aplicado nos dois grupos')
    const d = await dadosDaAtivacao(c.adesao, tx)
    assert.equal(d?.resumo.cnpjDoContrato, 'fora_do_grupo')
    throw new Desfazer()
  }), Desfazer)
})

test('criar loja com o CNPJ do contrato fora do grupo: recusa, e nenhuma loja é gravada', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    await tx.execute(sql`delete from lojas where id = ${c.loja}`)
    await tx.execute(sql`update adesoes_mova set cnpj = ${cnpjDeTeste()} where id = ${c.adesao}`)
    const r = await criarLojaDaAdesao({ adesaoId: c.adesao, nome: 'Nova', cidade: 'Cuiabá', endereco: 'Av. B', cep: '' }, tx, geoSemCoordenadas)
    assert.deepEqual(r, { ok: false, erro: FRASE_FORA_DO_GRUPO })
    const [n] = await rows<{ n: number }>(tx, sql`select count(*)::int n from lojas where grupo_id = ${c.grupo}`)
    assert.equal(n.n, 0)
    throw new Desfazer()
  }), Desfazer)
})

test('criar loja sem CNPJ do contrato: recusa, e nenhuma loja é gravada', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    await tx.execute(sql`delete from lojas where id = ${c.loja}`)
    await tx.execute(sql`update adesoes_mova set cnpj = null where id = ${c.adesao}`)
    const r = await criarLojaDaAdesao({ adesaoId: c.adesao, nome: 'Nova', cidade: 'Cuiabá', endereco: 'Av. B', cep: '' }, tx, geoSemCoordenadas)
    assert.deepEqual(r, { ok: false, erro: FRASE_SEM_CNPJ })
    const [n] = await rows<{ n: number }>(tx, sql`select count(*)::int n from lojas where grupo_id = ${c.grupo}`)
    assert.equal(n.n, 0)
    throw new Desfazer()
  }), Desfazer)
})
