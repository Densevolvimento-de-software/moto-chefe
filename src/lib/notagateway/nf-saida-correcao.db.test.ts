// Teste de banco: roda contra o Postgres descartável do CI (job `banco` do ci.yml).
// Como montar local: ver o cabeçalho de src/lib/pedido-venda.db.test.ts.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, cnpjIdDoGrupo, nomeDeTeste, semearContaBase, semearGrupo, semearLoja, semearSegundoCnpj, semearUsuario } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
let db: Db['db']
let vc: typeof import('@/lib/venda-comprador')
let gravarCorrecaoDaNfBruto: typeof import('@/lib/notagateway/correcao')['gravarCorrecaoDaNf']
let usuarioDaRede: typeof import('@/lib/grupos-liberados')['usuarioDaRede']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  vc = await import('@/lib/venda-comprador')
  ;({ gravarCorrecaoDaNf: gravarCorrecaoDaNfBruto } = await import('@/lib/notagateway/correcao'))
  ;({ usuarioDaRede } = await import('@/lib/grupos-liberados'))
})

type ArgsCorrecao = Parameters<typeof gravarCorrecaoDaNfBruto>
// Os casos destes testes são da administração (aux_adm, sócio, admin geral): gravam comprador e ficha.
// O vendedor, que não grava cadastro, tem o teste próprio com false.
const gravarCorrecaoDaNf = (tx: ArgsCorrecao[0], usuario: ArgsCorrecao[1], motoId: string, ambiente: ArgsCorrecao[3], correcao: ArgsCorrecao[4]) =>
  gravarCorrecaoDaNfBruto(tx, usuario, motoId, ambiente, correcao, true)

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}

async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await fn(tx); throw new Desfazer() }), Desfazer)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (tx: Tx, q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: any[] }).rows

const CNPJ = '11222333000181'

async function semearConta(tx: Tx, nome: string, cnpj: string) {
  const base = await semearContaBase(tx, { prefixo: 'CO347', nome, cnpj })
  const auxId = await semearUsuario(tx, base, { papel: 'aux_adm', rotulo: 'aux' })
  const [modelo] = await linhas(tx, sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max)
    values ('M', ${'CO347' + nome}, 'autopropelido', '1000', 'hub', '32') returning id`)
  // Cliente com o mesmo CNPJ em cada Conta: a IE gravada numa não pode chegar na outra.
  await linhas(tx, sql`insert into clientes (nome, tipo_pessoa, cpf_cnpj, conta_id, indicador_ie, inscricao_estadual)
    values ('Empresa', 'juridica', ${CNPJ}, ${base.contaId}, 'contribuinte', '111')`)
  return {
    contaId: base.contaId, grupoId: base.grupoId, lojaId: base.lojaId, auxId, modeloId: modelo.id as string,
    usuario: { papel: 'aux_adm', lojaId: base.lojaId, gruposAcesso: null, contaId: base.contaId },
  }
}

async function semearVenda(tx: Tx, c: Awaited<ReturnType<typeof semearConta>>, chassi: string, statusNota: string | null,
  motivo = '237 - Rejeição: CPF do destinatário inválido', documento = '529.982.247-25') {
  const [moto] = await linhas(tx, sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade)
    values (${chassi}, ${c.modeloId}, ${c.lojaId}, 'CINZA', '1', 'vendida', 'vendida') returning id`)
  await linhas(tx, sql`insert into motos_fiscal (moto_id, emitente_cnpj, ncm, cest, x_prod) values (${moto.id}, 'X', '87116000', null, 'MOTO LITERAL')`)
  const [pedido] = await linhas(tx, sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${moto.id}, ${c.lojaId}, ${c.auxId}) returning id`)
  const [venda] = await linhas(tx, sql`insert into vendas (pedido_venda_id, moto_id, loja_id, vendedor_id, efetivado_por, cliente_nome, cliente_cpf, cliente_celular, cliente_cidade, valor, forma_pagamento)
    values (${pedido.id}, ${moto.id}, ${c.lojaId}, ${c.auxId}, ${c.auxId}, 'Cliente', ${documento}, '35999990000', 'Cidade Velha', 1000, 'pix') returning id, numero`)
  if (statusNota) {
    await linhas(tx, sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, motivo_status, payload)
      values (${venda.id}, ${venda.numero}, ${c.grupoId}, ${`mova-${venda.numero}-1`}, 'Producao', ${statusNota}, ${motivo}, '{}'::jsonb)`)
  }
  return { id: venda.id as string, numero: venda.numero as number, motoId: moto.id as string }
}

const vendaDb = async (tx: Tx, id: string) => (await linhas(tx, sql`select * from vendas where id = ${id}`))[0]

test('a edição da venda (formulário inteiro) grava o comprador como antes: vazio apaga, IE vai ao cliente só da Conta (#347)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000234701')
    const b = await semearConta(tx, 'B', '00000000234702')
    const venda = await semearVenda(tx, a, 'CO347E', null)
    const dados = {
      clienteNome: 'Empresa Nova', clienteCpf: CNPJ, clienteCelular: null, clienteEmail: null, clienteCep: null,
      clienteLogradouro: 'Rua A', clienteNumero: '1', clienteComplemento: null, clienteBairro: 'B', clienteCidade: 'Cidade Nova', clienteEstado: 'MG',
      representanteNome: 'Rep', representanteCpf: '11144477735', clienteIndicadorIe: 'contribuinte', clienteInscricaoEstadual: '0012345',
    }
    await vc.gravarCompradorDaVenda(tx, { id: venda.id, lojaId: a.lojaId }, null, vc.conferirCompradorDaVenda(dados, '529.982.247-25'), true)

    const v = await vendaDb(tx, venda.id)
    assert.equal(v.cliente_nome, 'Empresa Nova')
    assert.equal(v.cliente_cpf, '11.222.333/0001-81')
    assert.equal(v.cliente_celular, null, 'campo vazio do formulário apaga')
    assert.equal(v.cliente_cidade, 'Cidade Nova')
    assert.equal(v.representante_cpf, '111.444.777-35')
    assert.equal(v.cliente_inscricao_estadual, '0012345')
    const ies = await linhas(tx, sql`select conta_id, inscricao_estadual from clientes where cpf_cnpj = ${CNPJ} and conta_id in (${a.contaId}, ${b.contaId})`)
    assert.equal(ies.find(r => r.conta_id === a.contaId)?.inscricao_estadual, '0012345')
    assert.equal(ies.find(r => r.conta_id === b.contaId)?.inscricao_estadual, '111', 'o cliente da Conta B não é tocado')
  })
})

test('a correção da NF grava comprador e ficha e não mexe no que não veio (#347)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000234703')
    const venda = await semearVenda(tx, a, 'CO347C', 'Negada')
    await gravarCorrecaoDaNf(tx, a.usuario, venda.motoId, 'Producao', {
      comprador: { clienteNome: 'Cliente', clienteCpf: '111.444.777-35', clienteCidade: 'Cidade Certa' },
      moto: { ncm: '8711.60.00', cest: '01.077.00' },
    })
    const v = await vendaDb(tx, venda.id)
    assert.equal(v.cliente_cpf, '111.444.777-35')
    assert.equal(v.cliente_cidade, 'Cidade Certa')
    assert.equal(v.cliente_celular, '35999990000', 'campo que a correção não mandou fica')
    const [f] = await linhas(tx, sql`select ncm, cest, x_prod from motos_fiscal where moto_id = ${venda.motoId}`)
    assert.deepEqual({ ...f }, { ncm: '87116000', cest: '0107700', x_prod: 'MOTO LITERAL' })
  })
})

test('correção sem gravar cadastro (o vendedor): NCM diferente não muda a ficha fiscal da moto (#535)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000234704')
    const venda = await semearVenda(tx, a, 'CO347F', 'Negada')
    await gravarCorrecaoDaNfBruto(tx, a.usuario, venda.motoId, 'Producao', { moto: { ncm: '22030000', cest: '' } }, false)
    const [f] = await linhas(tx, sql`select ncm from motos_fiscal where moto_id = ${venda.motoId}`)
    assert.equal(f.ncm, '87116000')
  })
})

test('CPF inválido barra a correção e nada é gravado (ADR-0015)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000234704')
    const venda = await semearVenda(tx, a, 'CO347I', 'Negada')
    await assert.rejects(gravarCorrecaoDaNf(tx, a.usuario, venda.motoId, 'Producao', {
      comprador: { clienteNome: 'Cliente', clienteCpf: '111.111.111-11' }, moto: { ncm: '87116000', cest: '0107700' },
    }))
    assert.equal((await vendaDb(tx, venda.id)).cliente_cpf, '529.982.247-25')
    const [f] = await linhas(tx, sql`select cest from motos_fiscal where moto_id = ${venda.motoId}`)
    assert.equal(f.cest, null)
  })
})

test('só corrige se a última tentativa foi recusada com reenvio pelo mesmo número (#347)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000234705')
    const autorizada = await semearVenda(tx, a, 'CO347AU', 'Autorizada')
    await assert.rejects(gravarCorrecaoDaNf(tx, a.usuario, autorizada.motoId, 'Producao', { moto: { ncm: '87116000', cest: '' } }), /não está recusada/)
  })
})

test('usuário da Conta B não corrige a venda da Conta A e o erro não revela que ela existe (#347)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000234706')
    const b = await semearConta(tx, 'B', '00000000234707')
    const venda = await semearVenda(tx, a, 'CO347X', 'Negada')
    await assert.rejects(gravarCorrecaoDaNf(tx, b.usuario, venda.motoId, 'Producao', {
      comprador: { clienteNome: 'Invasor', clienteCpf: '111.444.777-35' }, moto: { ncm: '11111111', cest: '' },
    }), /Venda não encontrada/)
    assert.equal((await vendaDb(tx, venda.id)).cliente_nome, 'Cliente')
    const [f] = await linhas(tx, sql`select ncm from motos_fiscal where moto_id = ${venda.motoId}`)
    assert.equal(f.ncm, '87116000')
  })
})

const CNPJ_FORMATADO = '11.222.333/0001-81'

test('denegada 302: corrige só a IE do comprador, na venda e no cliente da Conta (#347)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000234708')
    const b = await semearConta(tx, 'B', '00000000234709')
    const venda = await semearVenda(tx, a, 'CO347D', 'Negada', '302 - Uso Denegado: Irregularidade fiscal do destinatário', CNPJ_FORMATADO)
    await gravarCorrecaoDaNf(tx, a.usuario, venda.motoId, 'Producao', { ieComprador: { clienteIndicadorIe: 'isento', clienteInscricaoEstadual: null } })
    const v = await vendaDb(tx, venda.id)
    assert.equal(v.cliente_indicador_ie, 'isento')
    assert.equal(v.cliente_inscricao_estadual, null)
    assert.equal(v.cliente_nome, 'Cliente', 'o resto do comprador fica')
    const ies = await linhas(tx, sql`select conta_id, indicador_ie from clientes where cpf_cnpj = ${CNPJ} and conta_id in (${a.contaId}, ${b.contaId})`)
    assert.equal(ies.find(r => r.conta_id === a.contaId)?.indicador_ie, 'isento')
    assert.equal(ies.find(r => r.conta_id === b.contaId)?.indicador_ie, 'contribuinte', 'o cliente da Conta B não é tocado')
  })
})

test('denegada 302 não aceita outros campos; 301 não aceita nenhum (#347)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000234710')
    const d302 = await semearVenda(tx, a, 'CO347D2', 'Negada', '302 - Uso Denegado', CNPJ_FORMATADO)
    await assert.rejects(gravarCorrecaoDaNf(tx, a.usuario, d302.motoId, 'Producao', { moto: { ncm: '87116000', cest: '' } }), /Inscrição Estadual/)
    const d301 = await semearVenda(tx, a, 'CO347D1', 'Negada', '301 - Uso Denegado: Irregularidade fiscal do emitente', CNPJ_FORMATADO)
    await assert.rejects(gravarCorrecaoDaNf(tx, a.usuario, d301.motoId, 'Producao', { ieComprador: { clienteIndicadorIe: 'isento', clienteInscricaoEstadual: null } }), /não há o que corrigir/)
  })
})

test('edição que troca CNPJ por CPF apaga representante e IE da venda e não mexe na IE dos clientes com o CNPJ antigo (regressão #347)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000234710')
    const b = await semearConta(tx, 'B', '00000000234711')
    const venda = await semearVenda(tx, a, 'CO347PF', null, undefined, '11.222.333/0001-81')
    await tx.execute(sql`update vendas set representante_nome = 'Rep', representante_cpf = '111.444.777-35',
      cliente_indicador_ie = 'contribuinte', cliente_inscricao_estadual = '999' where id = ${venda.id}`)
    const dados = {
      clienteNome: 'Pessoa', clienteCpf: '111.444.777-35', clienteCelular: null, clienteEmail: null, clienteCep: null,
      clienteLogradouro: null, clienteNumero: null, clienteComplemento: null, clienteBairro: null, clienteCidade: null, clienteEstado: null,
    }
    await vc.gravarCompradorDaVenda(tx, { id: venda.id, lojaId: a.lojaId }, null, vc.conferirCompradorDaVenda(dados, '11.222.333/0001-81'), true)

    const v = await vendaDb(tx, venda.id)
    assert.equal(v.cliente_cpf, '111.444.777-35')
    assert.equal(v.representante_nome, null)
    assert.equal(v.representante_cpf, null)
    assert.equal(v.cliente_inscricao_estadual, null)
    const ies = await linhas(tx, sql`select conta_id, inscricao_estadual from clientes where cpf_cnpj = ${CNPJ} and conta_id in (${a.contaId}, ${b.contaId})`)
    assert.equal(ies.find(r => r.conta_id === a.contaId)?.inscricao_estadual, '111')
    assert.equal(ies.find(r => r.conta_id === b.contaId)?.inscricao_estadual, '111')
  })
})

test('edição na Conta B grava a IE só no cliente da B; o da Conta A, com o mesmo CNPJ, fica (regressão #347)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000234712')
    const b = await semearConta(tx, 'B', '00000000234713')
    const vendaB = await semearVenda(tx, b, 'CO347EB', null, undefined, '11.222.333/0001-81')
    const dados = { clienteNome: 'Empresa', clienteCpf: CNPJ, clienteIndicadorIe: 'contribuinte', clienteInscricaoEstadual: '0054321' }
    await vc.gravarCompradorDaVenda(tx, { id: vendaB.id, lojaId: b.lojaId }, null, vc.conferirCompradorDaVenda(dados, '11.222.333/0001-81'), true)

    const ies = await linhas(tx, sql`select conta_id, inscricao_estadual from clientes where cpf_cnpj = ${CNPJ} and conta_id in (${a.contaId}, ${b.contaId})`)
    assert.equal(ies.find(r => r.conta_id === b.contaId)?.inscricao_estadual, '0054321')
    assert.equal(ies.find(r => r.conta_id === a.contaId)?.inscricao_estadual, '111', 'o cliente da Conta A não é tocado')
  })
})

test('edição de venda antiga com documento que não passa na conferência de hoje grava, se o documento não mudou (regressão #347)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000234714')
    const venda = await semearVenda(tx, a, 'CO347LG', null, undefined, '111.111.111-11')
    const dados = { clienteNome: 'Nome Corrigido', clienteCpf: '111.111.111-11' }
    await vc.gravarCompradorDaVenda(tx, { id: venda.id, lojaId: a.lojaId }, null, vc.conferirCompradorDaVenda(dados, '111.111.111-11'), true)
    const v = await vendaDb(tx, venda.id)
    assert.equal(v.cliente_nome, 'Nome Corrigido')
    assert.equal(v.cliente_cpf, '111.111.111-11')
  })
})

test('persona do admin_rede (#517): a IE só vai para cliente do grupo liberado; o de outro grupo da Conta dona fica', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000234714')
    const venda = await semearVenda(tx, a, 'CO347RD', null, undefined, '11.222.333/0001-81')
    const dados = { clienteNome: 'Empresa', clienteCpf: CNPJ, clienteIndicadorIe: 'contribuinte', clienteInscricaoEstadual: '0054321' }
    const ie = async () => (await linhas(tx, sql`select inscricao_estadual from clientes where cpf_cnpj = ${CNPJ} and conta_id = ${a.contaId}`))[0].inscricao_estadual

    // Cliente sem movimento no grupo: para a persona, é de outro grupo da Conta dona.
    await vc.gravarCompradorDaVenda(tx, { id: venda.id, lojaId: a.lojaId }, a.grupoId, vc.conferirCompradorDaVenda(dados, '11.222.333/0001-81'), true)
    assert.equal(await ie(), '111', 'cadastro de fora intocado')
    assert.equal((await vendaDb(tx, venda.id)).cliente_inscricao_estadual, '0054321', 'a venda grava mesmo assim')

    await tx.execute(sql`update vendas set cliente_id = (select id from clientes where cpf_cnpj = ${CNPJ} and conta_id = ${a.contaId}) where id = ${venda.id}`)
    await vc.gravarCompradorDaVenda(tx, { id: venda.id, lojaId: a.lojaId }, a.grupoId, vc.conferirCompradorDaVenda(dados, '11.222.333/0001-81'), true)
    assert.equal(await ie(), '0054321', 'cliente que movimentou no grupo liberado recebe a IE')
  })
})

test('nota recusada que saiu pelo grupo de entrada (#552): a correção acha a nota e grava', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000055211')
    const [entrada] = await linhas(tx, sql`insert into grupos (nome, cnpj, conta_id) values ('CO347 A entrada', '00000000055212', ${a.contaId}) returning id`)
    await linhas(tx, sql`update contas set transferencia_entre_grupos = true where id = ${a.contaId}`)
    const venda = await semearVenda(tx, a, 'CO552E', 'Negada')
    await linhas(tx, sql`update motos set grupo_entrada_id = ${entrada.id}, cnpj_entrada_id = (select id from cnpjs_grupo where grupo_id = ${entrada.id}) where id = ${venda.motoId}`)
    const cnpjEntrada = await cnpjIdDoGrupo(tx, entrada.id)
    await linhas(tx, sql`update notas_fiscais_saida set grupo_id = ${entrada.id}, cnpj_grupo_id = ${cnpjEntrada} where venda_id = ${venda.id}`)
    await gravarCorrecaoDaNf(tx, a.usuario, venda.motoId, 'Producao', {
      comprador: { clienteNome: 'Cliente', clienteCpf: '111.444.777-35', clienteCidade: 'Cidade Certa' },
    })
    assert.equal((await vendaDb(tx, venda.id)).cliente_cidade, 'Cidade Certa')
  })
})

// Rede (#17): a Conta A com uma 2ª loja no grupo da base e um 2º grupo, com loja própria.
async function semearRede(tx: Tx, cnpj: string, cnpjOutroGrupo: string) {
  const a = await semearConta(tx, 'A', cnpj)
  const outraLoja = await semearLoja(tx, a.grupoId, nomeDeTeste('CO347', 'A', 'Loja 2'))
  const outroGrupo = await semearGrupo(tx, a.contaId, { prefixo: 'CO347', nome: 'A grupo 2', cnpj: cnpjOutroGrupo })
  const naOutraLoja = (chassi: string) => semearVenda(tx, { ...a, lojaId: outraLoja }, chassi, 'Negada')
  const noOutroGrupo = (chassi: string) => semearVenda(tx, { ...a, ...outroGrupo }, chassi, 'Negada')
  return { a, outroGrupo, naOutraLoja, noOutroGrupo }
}

const socioComLoja = (a: Awaited<ReturnType<typeof semearConta>>, gruposAcesso: string[] = []) =>
  ({ papel: 'admin_socio', lojaId: a.lojaId, gruposAcesso, contaId: a.contaId })

const CORRECAO = {
  comprador: { clienteNome: 'Cliente', clienteCpf: '111.444.777-35', clienteCidade: 'Cidade Certa' },
  moto: { ncm: '87116000', cest: '0107700' },
}

async function corrigida(tx: Tx, venda: { id: string; motoId: string }) {
  const [f] = await linhas(tx, sql`select cest from motos_fiscal where moto_id = ${venda.motoId}`)
  return { cidade: (await vendaDb(tx, venda.id)).cliente_cidade, cest: f.cest }
}

const GRAVADA = { cidade: 'Cidade Certa', cest: '0107700' }
const INTACTA = { cidade: 'Cidade Velha', cest: null }

test('sócio com loja no cadastro corrige a NF recusada de outra loja do grupo (#17)', async () => {
  await emTransacaoDesfeita(async tx => {
    const r = await semearRede(tx, '00000000001701', '00000000001702')
    const venda = await r.naOutraLoja('CO17S')
    await gravarCorrecaoDaNf(tx, socioComLoja(r.a), venda.motoId, 'Producao', CORRECAO)
    assert.deepEqual(await corrigida(tx, venda), GRAVADA)
  })
})

test('persona do admin_rede na própria Conta (opera como sócio, com loja) corrige a NF de outra loja (#17)', async () => {
  await emTransacaoDesfeita(async tx => {
    const r = await semearRede(tx, '00000000001703', '00000000001704')
    const venda = await r.naOutraLoja('CO17R')
    const rede = usuarioDaRede({ papel: 'admin_rede', lojaId: r.a.lojaId, contaId: r.a.contaId, gruposAcesso: [], gruposAprovacao: [] }, [], null)
    await gravarCorrecaoDaNf(tx, rede, venda.motoId, 'Producao', CORRECAO)
    assert.deepEqual(await corrigida(tx, venda), GRAVADA)
  })
})

test('aux_adm corrige a NF de outra loja do grupo, como já emite (#17, decisão do Luis)', async () => {
  await emTransacaoDesfeita(async tx => {
    const r = await semearRede(tx, '00000000001705', '00000000001706')
    const daPropria = await semearVenda(tx, r.a, 'CO17AP', 'Negada')
    const daOutra = await r.naOutraLoja('CO17AO')
    await gravarCorrecaoDaNf(tx, r.a.usuario, daPropria.motoId, 'Producao', CORRECAO)
    await gravarCorrecaoDaNf(tx, r.a.usuario, daOutra.motoId, 'Producao', CORRECAO)
    assert.deepEqual([await corrigida(tx, daPropria), await corrigida(tx, daOutra)], [GRAVADA, GRAVADA])
  })
})

test('sócio corrige a NF de outro grupo da Conta só se vê o grupo (grupos_acesso) (#17)', async () => {
  await emTransacaoDesfeita(async tx => {
    const r = await semearRede(tx, '00000000001707', '00000000001708')
    const semAcesso = await r.noOutroGrupo('CO17G1')
    await assert.rejects(gravarCorrecaoDaNf(tx, socioComLoja(r.a), semAcesso.motoId, 'Producao', CORRECAO), { message: 'Venda não encontrada' })
    assert.deepEqual(await corrigida(tx, semAcesso), INTACTA)

    const comAcesso = await r.noOutroGrupo('CO17G2')
    await gravarCorrecaoDaNf(tx, socioComLoja(r.a, [r.outroGrupo.grupoId]), comAcesso.motoId, 'Producao', CORRECAO)
    assert.deepEqual(await corrigida(tx, comAcesso), GRAVADA)
  })
})

test('aux_adm não corrige a NF de outro grupo da Conta: o limite da decisão do Luis é o grupo da própria loja (#17)', async () => {
  await emTransacaoDesfeita(async tx => {
    const r = await semearRede(tx, '00000000001717', '00000000001718')
    const venda = await r.noOutroGrupo('CO17AG')
    await assert.rejects(gravarCorrecaoDaNf(tx, r.a.usuario, venda.motoId, 'Producao', CORRECAO), { message: 'Venda não encontrada' })
    assert.deepEqual(await corrigida(tx, venda), INTACTA)
  })
})

test('grupo desativado: o sócio com loja ainda corrige a NF de outra loja dele, pelo prazo fiscal (#404, #17)', async () => {
  await emTransacaoDesfeita(async tx => {
    const r = await semearRede(tx, '00000000001709', '00000000001710')
    const venda = await r.naOutraLoja('CO17IN')
    await linhas(tx, sql`update grupos set ativo = false where id = ${r.a.grupoId}`)
    await gravarCorrecaoDaNf(tx, socioComLoja(r.a), venda.motoId, 'Producao', CORRECAO)
    assert.deepEqual(await corrigida(tx, venda), GRAVADA)
  })
})

test('Conta B (aux e sócio) recebe a mesma frase da moto inexistente e nada muda na Conta A (#17)', async () => {
  await emTransacaoDesfeita(async tx => {
    const r = await semearRede(tx, '00000000001711', '00000000001712')
    const b = await semearConta(tx, 'B', '00000000001713')
    const venda = await r.naOutraLoja('CO17B')
    // O sócio da B com o grupo da A marcado em grupos_acesso: marcação de outra Conta não vale (ADR-0018).
    for (const usuario of [b.usuario, socioComLoja(b, [r.a.grupoId])]) {
      await assert.rejects(gravarCorrecaoDaNf(tx, usuario, venda.motoId, 'Producao', CORRECAO), { message: 'Venda não encontrada' })
      await assert.rejects(gravarCorrecaoDaNf(tx, usuario, crypto.randomUUID(), 'Producao', CORRECAO), { message: 'Venda não encontrada' })
    }
    assert.deepEqual(await corrigida(tx, venda), INTACTA)
  })
})

test('persona do admin_rede no grupo liberado corrige ali e não alcança outro grupo da Conta dona (#17)', async () => {
  await emTransacaoDesfeita(async tx => {
    const r = await semearRede(tx, '00000000001714', '00000000001715')
    const b = await semearConta(tx, 'B', '00000000001716')
    const persona = usuarioDaRede(
      { papel: 'admin_rede', lojaId: b.lojaId, contaId: b.contaId, gruposAcesso: [], gruposAprovacao: [] },
      [{ grupoId: r.a.grupoId, contaId: r.a.contaId }], r.a.grupoId)
    const noLiberado = await r.naOutraLoja('CO17PL')
    const foraDoLiberado = await r.noOutroGrupo('CO17PF')
    await gravarCorrecaoDaNf(tx, persona, noLiberado.motoId, 'Producao', CORRECAO)
    await assert.rejects(gravarCorrecaoDaNf(tx, persona, foraDoLiberado.motoId, 'Producao', CORRECAO), { message: 'Venda não encontrada' })
    assert.deepEqual([await corrigida(tx, noLiberado), await corrigida(tx, foraDoLiberado)], [GRAVADA, INTACTA])
  })
})

test('NF recusada de A com a moto que emite pelo 2º CNPJ (B): a correção grava o cadastro, sem "não há o que corrigir" (#628 S41b)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', '00000000628041')
    const venda = await semearVenda(tx, a, 'CO628B', 'Negada')
    const cnpjB = await semearSegundoCnpj(tx, a.grupoId)
    await linhas(tx, sql`update motos set cnpj_entrada_id = ${cnpjB} where id = ${venda.motoId}`)
    await gravarCorrecaoDaNf(tx, a.usuario, venda.motoId, 'Producao', CORRECAO)
    assert.deepEqual(await corrigida(tx, venda), GRAVADA)
  })
})

test('NF recusada, mais nova, de grupo da Conta B não vira a última da venda: a correção da Conta A recusa e o cadastro fica (#628)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', cnpjDeTeste())
    const b = await semearConta(tx, 'B', cnpjDeTeste())
    const venda = await semearVenda(tx, a, 'CO628OB', 'Autorizada')
    // criado_em explícito: no mesmo tx, o default now() empataria as duas NFs.
    await tx.execute(sql`update notas_fiscais_saida set criado_em = '2026-12-01T10:00:00Z' where venda_id = ${venda.id}`)
    await tx.execute(sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, motivo_status, payload, criado_em)
      values (${venda.id}, ${venda.numero}, ${b.grupoId}, ${`mova-${venda.numero}-2`}, 'Producao', 'Negada', '237 - Rejeição: CPF do destinatário inválido', '{}'::jsonb, '2026-12-01T10:05:00Z')`)
    await assert.rejects(gravarCorrecaoDaNf(tx, a.usuario, venda.motoId, 'Producao', CORRECAO),
      { message: 'A última nota desta venda não está recusada: não há o que corrigir' })
    assert.deepEqual(await corrigida(tx, venda), INTACTA)
  })
})
