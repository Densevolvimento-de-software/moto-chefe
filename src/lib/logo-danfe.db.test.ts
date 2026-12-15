// Teste de banco: roda contra o Postgres descartável do CI (job `banco` do ci.yml).
// Como montar local: `npm run test:db:local`. Cada caso grava numa transação desfeita no fim.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import { cnpjDeTeste, cnpjDoId, cnpjIdDoGrupo, idDoInsert, semearLoja, semearSegundoCnpj } from '@/test/semear-conta'
process.env.NOTAGATEWAY_TOKEN = 'token-de-teste-nao-real'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Logo = typeof import('@/lib/logo-danfe')
let db: Db['db']
let enviarLogoDanfe: Logo['enviarLogoDanfe']
let previaLogoDanfe: Logo['previaLogoDanfe']
let usuarioDaRede: typeof import('@/lib/grupos-liberados')['usuarioDaRede']
let configNotaGatewayDoCnpj: typeof import('@/lib/notagateway/client')['configNotaGatewayDoCnpj']
let png: Buffer

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ enviarLogoDanfe, previaLogoDanfe } = await import('@/lib/logo-danfe'))
  ;({ usuarioDaRede } = await import('@/lib/grupos-liberados'))
  ;({ configNotaGatewayDoCnpj } = await import('@/lib/notagateway/client'))
  const sharp = (await import('sharp')).default
  const desenho = await sharp({ create: { width: 100, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } } }).png().toBuffer()
  png = await sharp({ create: { width: 300, height: 300, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: desenho, gravity: 'center' }]).png().toBuffer()
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]

// CNPJ sorteado por execução: o índice de CNPJ de grupo é único no banco inteiro, e literal repetido colide entre arquivos.
const CNPJ_A = cnpjDeTeste()
const CNPJ_B = cnpjDeTeste()

async function cenario(tx: Tx) {
  const linha = async (q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: { id: string }[] }).rows[0]
  const contaA = await linha(sql`insert into contas (nome) values ('Conta A') returning id`)
  const contaB = await linha(sql`insert into contas (nome) values ('Conta B') returning id`)
  const grupoA = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Cuiabá', ${CNPJ_A}, ${contaA.id}) returning id`)
  const grupoB = await linha(sql`insert into grupos (nome, cnpj, conta_id) values ('Teresina', ${CNPJ_B}, ${contaB.id}) returning id`)
  await tx.execute(sql`insert into notagateway_config (grupo_id, token, empresa_id) values (${grupoA.id}, 'cifrado', 'empresa-a'), (${grupoB.id}, 'cifrado', 'empresa-b')`)
  // Cada usuário é da loja do grupo dele: é por ela que o sócio passa em `podeUsuarioVerGrupo`.
  const lojaA = await semearLoja(tx, grupoA.id, 'Loja A')
  const lojaB = await semearLoja(tx, grupoB.id, 'Loja B')
  const usuario = async (nome: string, papel: string, contaId: string, lojaId: string) => {
    const u = await linha(sql`insert into usuarios (id, nome, email, papel, conta_id, loja_id) values (gen_random_uuid(), ${nome}, ${nome + '@t.com'}, ${papel}, ${contaId}, ${lojaId}) returning id`)
    return { id: u.id, papel, contaId, lojaId, gruposAcesso: [] as string[] }
  }
  return {
    grupoA: grupoA.id, grupoB: grupoB.id, contaA: contaA.id, lojaA,
    socioA: await usuario('socioA', 'admin_socio', contaA.id, lojaA),
    // O grupo A está no `grupos_acesso` do sócio B: a recusa só pode vir da Conta, não da lista dele.
    socioB: { ...(await usuario('socioB', 'admin_socio', contaB.id, lojaB)), gruposAcesso: [grupoA.id] },
    auxA: await usuario('auxA', 'aux_adm', contaA.id, lojaA),
  }
}

/** O admin_geral não tem Conta nem loja; o `id` serve ao registro e ao log. */
const adminGeral = (c: { socioA: { id: string } }) => ({ id: c.socioA.id, papel: 'admin_geral', contaId: null, lojaId: null })

/** NG e Storage de mentira: anotam o que receberam. */
function dependencias(tx: Tx, opcoes: { storageFalha?: boolean; storageFalhaNaSegunda?: boolean; ngFalha?: boolean; configFalha?: boolean; dadosFalha?: boolean; cnpjNaNg?: string } = {}) {
  const ng: string[] = []
  const storage: string[] = []
  const consultas: string[] = []
  return {
    ng, storage, consultas,
    deps: {
      // Consultar Empresa de mentira: devolve o cadastro do emitente com o CNPJ do grupo A.
      dadosDaEmpresaNaNg: async (cfg: { empresaId: string }) => {
        consultas.push(cfg.empresaId)
        if (opcoes.dadosFalha) throw new Error('HTTP 503')
        return { razaoSocial: 'EMPRESA A LTDA', logradouro: 'Rua A', numero: '1', complemento: null, bairro: 'Centro', cep: '78000000', cidade: 'Cuiabá', uf: 'MT', cnpj: opcoes.cnpjNaNg ?? CNPJ_A, telefone: null, email: null }
      },
      configNg: async (cnpjGrupoId: string) => {
        if (opcoes.configFalha) throw new Error('connect ECONNREFUSED')
        return configNotaGatewayDoCnpj(cnpjGrupoId, tx)
      },
      vincularNaNg: async (cfg: { empresaId: string }) => {
        if (opcoes.ngFalha) throw new Error('fetch failed')
        ng.push(cfg.empresaId)
      },
      // Anota a pasta do bucket que recebeu a cópia: o id do CNPJ e, na dupla gravação, o do grupo.
      salvarCopia: async (pasta: string) => {
        if (opcoes.storageFalha || (opcoes.storageFalhaNaSegunda && storage.length > 0)) throw new Error('storage fora')
        storage.push(pasta)
      },
    },
  }
}

async function registroDoGrupo(tx: Tx, grupoId: string) {
  const r = (await tx.execute(sql`select logo_enviada_em, logo_enviada_por from notagateway_config where grupo_id = ${grupoId}`)) as unknown as { rows: { logo_enviada_em: Date | null; logo_enviada_por: string | null }[] }
  return r.rows[0]
}

async function logsDoTipo(tx: Tx, grupoId: string) {
  const r = (await tx.execute(sql`select usuario_id, detalhe from log_acoes where tipo = 'logo_danfe_enviada' and grupo_id = ${grupoId}`)) as unknown as { rows: { usuario_id: string; detalhe: Record<string, unknown> }[] }
  return r.rows
}

test('sócio envia a logo de grupo da Conta dele: vai para a empresa do grupo na NG, cópia, registro e log', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const d = dependencias(tx)
    const r = await enviarLogoDanfe(c.socioA, c.grupoA, undefined, png, '', d.deps, tx)
    assert.equal(r.ok, true)
    assert.deepEqual(d.ng, ['empresa-a'])
    assert.deepEqual(d.storage, [await cnpjIdDoGrupo(tx, c.grupoA), c.grupoA], 'grupo de 1 CNPJ: a pasta do CNPJ e, até o "sem volta", a do grupo')
    const reg = await registroDoGrupo(tx, c.grupoA)
    assert.ok(reg.logo_enviada_em)
    assert.equal(reg.logo_enviada_por, c.socioA.id)
    const logs = await logsDoTipo(tx, c.grupoA)
    assert.equal(logs.length, 1)
    assert.equal(logs[0].usuario_id, c.socioA.id)
    assert.ok(!JSON.stringify(logs[0].detalhe).includes('empresa-a'), 'log sem empresaId')
    throw new Desfazer()
  }), Desfazer)
})

test('sócio da Conta B não envia para grupo da Conta A e recebe a mesma frase de grupo inexistente', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const d = dependencias(tx)
    const deOutraConta = await enviarLogoDanfe(c.socioB, c.grupoA, undefined, png, '', d.deps, tx)
    const inexistente = await enviarLogoDanfe(c.socioB, '00000000-0000-0000-0000-000000000000', undefined, png, '', d.deps, tx)
    assert.deepEqual(deOutraConta, { ok: false, erro: 'Grupo não encontrado' })
    assert.deepEqual(inexistente, deOutraConta)
    assert.deepEqual(await enviarLogoDanfe(c.socioB, 'nao-e-uuid', undefined, png, '', d.deps, tx), deOutraConta)
    assert.deepEqual(d.ng, [])
    assert.deepEqual(d.storage, [])
    assert.equal((await registroDoGrupo(tx, c.grupoA)).logo_enviada_em, null)
    throw new Desfazer()
  }), Desfazer)
})

test('aux_adm é recusado mesmo no grupo da própria Conta', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const d = dependencias(tx)
    const r = await enviarLogoDanfe(c.auxA, c.grupoA, undefined, png, '', d.deps, tx)
    assert.deepEqual(r, { ok: false, erro: 'Acesso restrito a Admin Geral e Sócio' })
    assert.deepEqual(d.ng, [])
    throw new Desfazer()
  }), Desfazer)
})

test('NG aceitou e a cópia falhou: avisa que já vale e pede reenvio, sem marcar a cópia como salva', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const d = dependencias(tx, { storageFalha: true })
    const r = await enviarLogoDanfe(c.socioA, c.grupoA, undefined, png, '', d.deps, tx)
    assert.deepEqual(r, {
      ok: false,
      erro: 'A logo já vale nas próximas notas, mas a cópia do MOVA não foi salva. Envie de novo para ela aparecer aqui.',
    })
    assert.deepEqual(d.ng, ['empresa-a'])
    assert.equal((await registroDoGrupo(tx, c.grupoA)).logo_enviada_em, null)
    assert.equal((await logsDoTipo(tx, c.grupoA)).length, 1, 'a NG mudou: o envio fica no log')
    throw new Desfazer()
  }), Desfazer)
})

test('grupo sem a Nota Gateway configurada avisa e não envia', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    await tx.execute(sql`delete from notagateway_config where grupo_id = ${c.grupoA}`)
    const d = dependencias(tx)
    const r = await enviarLogoDanfe(c.socioA, c.grupoA, undefined, png, '', d.deps, tx)
    assert.deepEqual(r, { ok: false, erro: 'Configure a Nota Gateway deste CNPJ antes de enviar a logo.' })
    assert.deepEqual(d.ng, [])
    throw new Desfazer()
  }), Desfazer)
})

const FALHA_NG = 'Não deu para enviar a logo à Nota Gateway agora. Tente de novo em alguns minutos.'

test('NG recusa ou fora do ar: frase fixa em português, nada no Storage, no registro nem no log', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const d = dependencias(tx, { ngFalha: true })
    const r = await enviarLogoDanfe(c.socioA, c.grupoA, undefined, png, '', d.deps, tx)
    assert.deepEqual(r, { ok: false, erro: FALHA_NG })
    assert.deepEqual(d.storage, [])
    assert.equal((await registroDoGrupo(tx, c.grupoA)).logo_enviada_em, null)
    assert.equal((await logsDoTipo(tx, c.grupoA)).length, 0)
    throw new Desfazer()
  }), Desfazer)
})

test('falha ao ler a credencial da NG vira frase fixa, sem lançar', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const d = dependencias(tx, { configFalha: true })
    assert.deepEqual(await enviarLogoDanfe(c.socioA, c.grupoA, undefined, png, '', d.deps, tx), { ok: false, erro: 'Não deu para ler o cadastro da empresa na Nota Gateway agora. Tente de novo em alguns minutos.' })
    throw new Desfazer()
  }), Desfazer)
})

test('sem NOTAGATEWAY_TOKEN, a logo recebe a frase do servidor (não a de falha ao ler) e nada vai à NG nem ao Storage', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const d = dependencias(tx)
    const antes = process.env.NOTAGATEWAY_TOKEN
    delete process.env.NOTAGATEWAY_TOKEN
    let r: Awaited<ReturnType<typeof enviarLogoDanfe>>
    try {
      r = await enviarLogoDanfe(c.socioA, c.grupoA, undefined, png, '', { ...d.deps, configNg: id => configNotaGatewayDoCnpj(id, tx) }, tx)
    } finally {
      process.env.NOTAGATEWAY_TOKEN = antes
    }
    assert.deepEqual(r, { ok: false, erro: 'Não deu para falar com a Nota Gateway agora: a configuração do servidor está incompleta. Avise a equipe do MOVA.' })
    assert.deepEqual(d.consultas, [])
    assert.deepEqual(d.ng, [])
    assert.deepEqual(d.storage, [])
    throw new Desfazer()
  }), Desfazer)
})

async function siteDoGrupo(tx: Tx, grupoId: string) {
  const r = (await tx.execute(sql`select site_danfe from notagateway_config where grupo_id = ${grupoId}`)) as unknown as { rows: { site_danfe: string | null }[] }
  return r.rows[0]?.site_danfe ?? null
}

test('prévia de grupo de outra Conta: "Grupo não encontrado" e a NG não é consultada', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const d = dependencias(tx)
    assert.deepEqual(await previaLogoDanfe(c.socioB, c.grupoA, undefined, png, '', d.deps, tx), { ok: false, erro: 'Grupo não encontrado' })
    assert.deepEqual(d.consultas, [])
    throw new Desfazer()
  }), Desfazer)
})

test('prévia monta a imagem com o cadastro da NG quando o CNPJ confere', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const d = dependencias(tx)
    const r = await previaLogoDanfe(c.socioA, c.grupoA, undefined, png, 'www.a.com.br', d.deps, tx)
    assert.equal(r.ok, true)
    assert.deepEqual(d.consultas, ['empresa-a'])
    throw new Desfazer()
  }), Desfazer)
})

test('prévia com o CNPJ escolhido monta a imagem com a empresa dele, e CNPJ de outra Conta recebe a frase de CNPJ não encontrado sem consultar a NG', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const segundo = await semearSegundoCnpj(tx, c.grupoA)
    await configNoCnpj(tx, c.grupoA, segundo, 'empresa-a2')
    const d = dependencias(tx, { cnpjNaNg: await cnpjDoId(tx, segundo) })
    const r = await previaLogoDanfe(c.socioA, c.grupoA, segundo, png, '', d.deps, tx)
    assert.equal(r.ok, true)
    assert.deepEqual(d.consultas, ['empresa-a2'])
    const d2 = dependencias(tx)
    const cnpjDaContaB = await cnpjIdDoGrupo(tx, c.grupoB)
    assert.deepEqual(await previaLogoDanfe(c.socioA, c.grupoA, cnpjDaContaB, png, '', d2.deps, tx), RECUSA_CNPJ_NAO_ENCONTRADO)
    assert.deepEqual(d2.consultas, [])
    throw new Desfazer()
  }), Desfazer)
})

test('CNPJ da empresa na NG diferente do grupo recusa a prévia e não envia nada', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const d = dependencias(tx, { cnpjNaNg: '11222333000181' })
    const erro = { ok: false, erro: 'O CNPJ da empresa na Nota Gateway é diferente do CNPJ selecionado. Confira a credencial antes de enviar a logo.' }
    assert.deepEqual(await previaLogoDanfe(c.socioA, c.grupoA, undefined, png, '', d.deps, tx), erro)
    assert.deepEqual(await enviarLogoDanfe(c.socioA, c.grupoA, undefined, png, '', d.deps, tx), erro)
    assert.deepEqual(d.ng, [])
    throw new Desfazer()
  }), Desfazer)
})

test('Consultar Empresa fora do ar: prévia com frase fixa, sem gerar imagem', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const d = dependencias(tx, { dadosFalha: true })
    assert.deepEqual(await previaLogoDanfe(c.socioA, c.grupoA, undefined, png, '', d.deps, tx), { ok: false, erro: 'Não deu para ler o cadastro da empresa na Nota Gateway agora. Tente de novo em alguns minutos.' })
    throw new Desfazer()
  }), Desfazer)
})

test('envio grava o site do grupo; site vazio fica sem site', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const d = dependencias(tx)
    assert.equal((await enviarLogoDanfe(c.socioA, c.grupoA, undefined, png, ' www.a.com.br ', d.deps, tx)).ok, true)
    assert.equal(await siteDoGrupo(tx, c.grupoA), 'www.a.com.br')
    assert.equal((await enviarLogoDanfe(c.socioA, c.grupoA, undefined, png, '', d.deps, tx)).ok, true)
    assert.equal(await siteDoGrupo(tx, c.grupoA), null)
    throw new Desfazer()
  }), Desfazer)
})

// #126: nas falhas da NG (consulta e envio), o log da logo não leva a mensagem do erro, que pode trazer o token ou o
// empresaId.
test('falhas na Consultar Empresa e no envio: o log leva só o nome do erro', async t => {
  const log = t.mock.method(console, 'error', () => {})
  const segredo = 'tokenFicticioDaNg0123456789 empresa-a'
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const consulta = dependencias(tx)
    consulta.deps.dadosDaEmpresaNaNg = async () => { throw new TypeError(`falhou com ${segredo}`) }
    await previaLogoDanfe(c.socioA, c.grupoA, undefined, png, '', consulta.deps, tx)
    const envio = dependencias(tx)
    envio.deps.vincularNaNg = async () => { throw new Error(`HTTP 401 ${segredo}`) }
    await enviarLogoDanfe(c.socioA, c.grupoA, undefined, png, '', envio.deps, tx)
    throw new Desfazer()
  }), Desfazer)
  assert.deepEqual(log.mock.calls.map(c => c.arguments.map(String).join(' ')), [
    '[logo-danfe] Consultar Empresa falhou: TypeError',
    '[logo-danfe] envio à NG falhou: Error',
  ])
})

/** O admin_rede (de outra Conta) operando o grupo A que o admin_geral liberou para ele, como a sessão o monta (`usuarioDaRede`). */
async function personaDoAdminRede(tx: Tx, c: { contaA: string; grupoA: string }) {
  const contaDaRede = await idDoInsert(tx, sql`insert into contas (nome) values ('Conta da rede') returning id`)
  const id = await idDoInsert(tx, sql`insert into usuarios (id, nome, email, papel, conta_id) values (gen_random_uuid(), 'rede', 'rede@t.com', 'admin_rede', ${contaDaRede}) returning id`)
  const rede = { id, papel: 'admin_rede', lojaId: null, contaId: contaDaRede, gruposAcesso: [] as string[], gruposAprovacao: [] as string[] }
  return usuarioDaRede(rede, [{ grupoId: c.grupoA, contaId: c.contaA }], c.grupoA)
}

async function registroDoCnpj(tx: Tx, cnpjId: string) {
  const r = (await tx.execute(sql`select logo_enviada_em from notagateway_config where cnpj_grupo_id = ${cnpjId}`)) as unknown as { rows: { logo_enviada_em: Date | null }[] }
  return r.rows[0]?.logo_enviada_em ?? null
}

/** Move a única config do cenário para montar casos com o primeiro CNPJ sem configuração. */
async function configNoCnpj(tx: Tx, grupoId: string, cnpjId: string, empresa: string) {
  await tx.execute(sql`update notagateway_config set cnpj_grupo_id = ${cnpjId}, empresa_id = ${empresa} where grupo_id = ${grupoId}`)
}

const RECUSA_CNPJ_NAO_ENCONTRADO = { ok: false, erro: 'CNPJ não encontrado neste grupo.' }

test('grupo com dois CNPJs configurados: envia a logo à empresa escolhida, guarda a cópia na pasta dele e registra só nessa linha', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const primeiro = await cnpjIdDoGrupo(tx, c.grupoA)
    const segundo = await semearSegundoCnpj(tx, c.grupoA)
    await tx.execute(sql`insert into notagateway_config (grupo_id, cnpj_grupo_id, empresa_id)
      values (${c.grupoA}, ${segundo}, 'empresa-a2')`)
    const d = dependencias(tx, { cnpjNaNg: await cnpjDoId(tx, segundo) })
    const r = await enviarLogoDanfe(adminGeral(c), c.grupoA, segundo, png, '', d.deps, tx)
    assert.equal(r.ok, true)
    assert.deepEqual(d.ng, ['empresa-a2'])
    assert.deepEqual(d.storage, [segundo], 'a cópia vai só para a pasta do CNPJ escolhido: nem a do 1º CNPJ nem a do grupo é tocada')
    assert.equal(await registroDoCnpj(tx, primeiro), null)
    assert.ok(await registroDoCnpj(tx, segundo))
    throw new Desfazer()
  }), Desfazer)
})

test('CNPJ da NG diferente do CNPJ escolhido recusa a logo, mesmo que bata com o 1º CNPJ do grupo', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const segundo = await semearSegundoCnpj(tx, c.grupoA)
    await configNoCnpj(tx, c.grupoA, segundo, 'empresa-a2')
    const d = dependencias(tx, { cnpjNaNg: CNPJ_A })
    assert.deepEqual(await enviarLogoDanfe(c.socioA, c.grupoA, segundo, png, '', d.deps, tx), {
      ok: false,
      erro: 'O CNPJ da empresa na Nota Gateway é diferente do CNPJ selecionado. Confira a credencial antes de enviar a logo.',
    })
    assert.deepEqual(d.ng, [])
    assert.equal(await registroDoCnpj(tx, segundo), null)
    throw new Desfazer()
  }), Desfazer)
})

test('CNPJ de outra Conta ou de outro grupo da mesma Conta recebe a frase de CNPJ não encontrado, sem chamar a NG', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const outroGrupoDaA = await idDoInsert(tx, sql`insert into grupos (nome, cnpj, conta_id) values ('Outro da Conta A', ${cnpjDeTeste()}, ${c.socioA.contaId}) returning id`)
    const cnpjOutroGrupoDaA = await cnpjIdDoGrupo(tx, outroGrupoDaA)
    const cnpjDaContaB = await cnpjIdDoGrupo(tx, c.grupoB)
    const d = dependencias(tx)
    assert.deepEqual(await enviarLogoDanfe(c.socioA, c.grupoA, cnpjDaContaB, png, '', d.deps, tx), RECUSA_CNPJ_NAO_ENCONTRADO)
    assert.deepEqual(await enviarLogoDanfe(await personaDoAdminRede(tx, c), c.grupoA, cnpjOutroGrupoDaA, png, '', d.deps, tx), RECUSA_CNPJ_NAO_ENCONTRADO)
    assert.deepEqual(d.ng, [])
    assert.deepEqual(d.consultas, [])
    assert.equal((await registroDoGrupo(tx, c.grupoA)).logo_enviada_em, null)
    throw new Desfazer()
  }), Desfazer)
})

test('id de CNPJ inexistente ou que não é uuid recebe a mesma frase de CNPJ não encontrado', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const d = dependencias(tx)
    assert.deepEqual(await enviarLogoDanfe(c.socioA, c.grupoA, randomUUID(), png, '', d.deps, tx), RECUSA_CNPJ_NAO_ENCONTRADO)
    assert.deepEqual(await enviarLogoDanfe(c.socioA, c.grupoA, 'nao-e-uuid', png, '', d.deps, tx), RECUSA_CNPJ_NAO_ENCONTRADO)
    assert.deepEqual(d.ng, [])
    throw new Desfazer()
  }), Desfazer)
})

test('CNPJ escolhido sem a Nota Gateway configurada pede a configuração, mesmo com a do outro CNPJ do grupo', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const segundo = await semearSegundoCnpj(tx, c.grupoA)
    const d = dependencias(tx)
    assert.deepEqual(await enviarLogoDanfe(adminGeral(c), c.grupoA, segundo, png, '', d.deps, tx), {
      ok: false,
      erro: 'Configure a Nota Gateway deste CNPJ antes de enviar a logo.',
    })
    assert.deepEqual(d.ng, [])
    assert.deepEqual(d.consultas, [])
    assert.deepEqual(d.storage, [])
    assert.equal((await registroDoGrupo(tx, c.grupoA)).logo_enviada_em, null)
    throw new Desfazer()
  }), Desfazer)
})

test('grupo com 2 CNPJs e sem CNPJ escolhido pede para escolher o CNPJ da logo, sem enviar nada', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    await semearSegundoCnpj(tx, c.grupoA)
    const d = dependencias(tx)
    assert.deepEqual(await enviarLogoDanfe(c.socioA, c.grupoA, undefined, png, '', d.deps, tx), {
      ok: false,
      erro: 'Este grupo tem mais de um CNPJ. Escolha o CNPJ da logo.',
    })
    assert.deepEqual(d.consultas, [])
    assert.deepEqual(d.ng, [])
    assert.deepEqual(d.storage, [])
    assert.equal((await registroDoGrupo(tx, c.grupoA)).logo_enviada_em, null)
    throw new Desfazer()
  }), Desfazer)
})

test('log da logo leva o id do CNPJ no detalhe, sem o número do CNPJ nem o empresaId', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const cnpjId = await cnpjIdDoGrupo(tx, c.grupoA)
    const d = dependencias(tx)
    assert.equal((await enviarLogoDanfe(c.socioA, c.grupoA, cnpjId, png, '', d.deps, tx)).ok, true)
    const logs = await logsDoTipo(tx, c.grupoA)
    assert.equal(logs.length, 1)
    assert.equal(logs[0].detalhe.cnpjGrupoId, cnpjId)
    const detalhe = JSON.stringify(logs[0].detalhe)
    assert.ok(!detalhe.includes('empresa-a'), 'log sem empresaId')
    assert.ok(!detalhe.includes(CNPJ_A), 'log sem o número do CNPJ')
    throw new Desfazer()
  }), Desfazer)
})

async function siteDoCnpj(tx: Tx, cnpjId: string) {
  const r = (await tx.execute(sql`select site_danfe from notagateway_config where cnpj_grupo_id = ${cnpjId}`)) as unknown as { rows: { site_danfe: string | null }[] }
  return r.rows[0]?.site_danfe ?? null
}

test('envio com site grava o site na linha do CNPJ escolhido', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const segundo = await semearSegundoCnpj(tx, c.grupoA)
    await configNoCnpj(tx, c.grupoA, segundo, 'empresa-a2')
    const d = dependencias(tx, { cnpjNaNg: await cnpjDoId(tx, segundo) })
    assert.equal((await enviarLogoDanfe(adminGeral(c), c.grupoA, segundo, png, ' b.com.br ', d.deps, tx)).ok, true)
    assert.equal(await siteDoCnpj(tx, segundo), 'b.com.br')
    throw new Desfazer()
  }), Desfazer)
})

test('grupo com um CNPJ ativo e outro desativado já tem 2 CNPJs: a cópia vai só para a pasta do CNPJ, sem a do grupo', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const primeiro = await cnpjIdDoGrupo(tx, c.grupoA)
    const segundo = await semearSegundoCnpj(tx, c.grupoA)
    await tx.execute(sql`update cnpjs_grupo set ativo = false where id = ${segundo}`)
    const d = dependencias(tx)
    assert.equal((await enviarLogoDanfe(c.socioA, c.grupoA, primeiro, png, '', d.deps, tx)).ok, true)
    assert.deepEqual(d.storage, [primeiro])
    throw new Desfazer()
  }), Desfazer)
})

test('sócio com grupos_acesso restrito: grupo da Conta que ele não vê recebe "Grupo não encontrado" na prévia e no envio; com o acesso dado, envia', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const outro = await idDoInsert(tx, sql`insert into grupos (nome, cnpj, conta_id) values ('Segundo da Conta A', ${cnpjDeTeste()}, ${c.contaA}) returning id`)
    await tx.execute(sql`insert into notagateway_config (grupo_id, token, empresa_id) values (${outro}, 'cifrado', 'empresa-a3')`)
    const cnpjDoOutro = await cnpjIdDoGrupo(tx, outro)
    const d = dependencias(tx, { cnpjNaNg: await cnpjDoId(tx, cnpjDoOutro) })
    const NAO_VE = { ok: false, erro: 'Grupo não encontrado' }
    assert.deepEqual(await previaLogoDanfe(c.socioA, outro, undefined, png, '', d.deps, tx), NAO_VE)
    assert.deepEqual(await enviarLogoDanfe(c.socioA, outro, undefined, png, '', d.deps, tx), NAO_VE)
    assert.deepEqual([d.consultas, d.ng, d.storage], [[], [], []], 'recusado antes de falar com a NG e com o Storage')
    assert.equal(await registroDoCnpj(tx, cnpjDoOutro), null)
    const comAcesso = { ...c.socioA, gruposAcesso: [outro] }
    assert.equal((await enviarLogoDanfe(comAcesso, outro, undefined, png, '', d.deps, tx)).ok, true)
    assert.deepEqual(d.ng, ['empresa-a3'])
    throw new Desfazer()
  }), Desfazer)
})

test('admin_rede na persona do grupo liberado envia a logo dele e não a de outro grupo da Conta dona', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const naoLiberado = await idDoInsert(tx, sql`insert into grupos (nome, cnpj, conta_id) values ('Não liberado da Conta A', ${cnpjDeTeste()}, ${c.contaA}) returning id`)
    await tx.execute(sql`insert into notagateway_config (grupo_id, token, empresa_id) values (${naoLiberado}, 'cifrado', 'empresa-a4')`)
    const persona = await personaDoAdminRede(tx, c)
    const d = dependencias(tx)
    assert.deepEqual(await enviarLogoDanfe(persona, naoLiberado, undefined, png, '', d.deps, tx), { ok: false, erro: 'Grupo não encontrado' })
    assert.deepEqual(d.ng, [])
    assert.equal((await enviarLogoDanfe(persona, c.grupoA, undefined, png, '', d.deps, tx)).ok, true)
    assert.deepEqual(d.ng, ['empresa-a'])
    assert.equal((await registroDoGrupo(tx, c.grupoA)).logo_enviada_por, persona.id)
    throw new Desfazer()
  }), Desfazer)
})

test('grupo de 1 CNPJ: se só a cópia por grupo falha, avisa que a logo já vale e o registro não é marcado', async () => {
  await assert.rejects(db.transaction(async tx => {
    const c = await cenario(tx)
    const cnpjA = await cnpjIdDoGrupo(tx, c.grupoA)
    const d = dependencias(tx, { storageFalhaNaSegunda: true })
    assert.deepEqual(await enviarLogoDanfe(c.socioA, c.grupoA, undefined, png, '', d.deps, tx), {
      ok: false,
      erro: 'A logo já vale nas próximas notas, mas a cópia do MOVA não foi salva. Envie de novo para ela aparecer aqui.',
    })
    assert.deepEqual(d.storage, [cnpjA], 'a cópia do CNPJ ficou; a do grupo não')
    assert.equal((await registroDoGrupo(tx, c.grupoA)).logo_enviada_em, null)
    throw new Desfazer()
  }), Desfazer)
})
