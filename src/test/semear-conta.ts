import { sql } from 'drizzle-orm'
import { randomInt } from 'node:crypto'
import assert from 'node:assert/strict'
import { cnpjValido } from '@/lib/documento'

/**
 * Parte comum da semente dos testes de banco: Conta, grupo, loja e usuários.
 * Cada arquivo passa o seu `prefixo` e o helper o põe em todo nome e e-mail. Ele tem que ser único
 * entre os `*.db.test.ts` (o teste em `semear-conta.test.ts` confere): os arquivos rodam em paralelo
 * no mesmo banco e `usuarios.email` é UNIQUE.
 *
 * Não importa `@/lib/db`: a URL do banco só vale depois do `before` de cada teste. Por isso `tx` é
 * tipado pelo que o helper usa (`execute`), que serve ao `Tx` de qualquer arquivo.
 */
export type Executor = { execute(q: ReturnType<typeof sql>): Promise<unknown> }

/**
 * CNPJ de 14 números com dígito verificador válido, único na prática: só 1 sorteio em cerca de 100 passa no `cnpjValido`, e
 * ainda sobram uns 10^12 números. O banco recusa grupo com CNPJ fora de 14 números (0227) e a criação de loja recusa o
 * dígito errado (#632).
 */
export const cnpjDeTeste = (): string => {
  for (;;) {
    const candidato = String(randomInt(10 ** 13, 10 ** 14))
    if (cnpjValido(candidato)) return candidato
  }
}

export type Base = { prefixo: string; nome: string; contaId: string; grupoId: string; lojaId: string }

function exigirPrefixo(prefixo: string) {
  if (!prefixo.trim()) throw new Error('prefixo da semente é obrigatório (nomes e e-mails ficam únicos por arquivo)')
}

export function nomeDeTeste(prefixo: string, nome: string, rotulo?: string): string {
  exigirPrefixo(prefixo)
  return [rotulo, prefixo, nome].filter(Boolean).join(' ')
}

// O hífen entre as partes impede que prefixos que começam igual (CG, CG449) colidam.
export function emailDeTeste(prefixo: string, nome: string, rotulo: string): string {
  exigirPrefixo(prefixo)
  return `${rotulo}-${prefixo}-${nome}@teste.invalid`.toLowerCase()
}

/** Id da linha do `insert ... returning id`. */
export const idDoInsert = async (tx: Executor, q: ReturnType<typeof sql>) =>
  ((await tx.execute(q)) as unknown as { rows: { id: string }[] }).rows[0].id

/** Modelo de moto para os testes de banco; o `rotulo` vira o nome do modelo. */
export const semearModelo = (tx: Executor, rotulo: string) =>
  idDoInsert(tx, sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max)
    values ('M', ${rotulo}, 'autopropelido', '1000', 'hub', '32') returning id`)

/** Com 2 CNPJs no grupo, passe o `cnpjGrupoId` da loja: sem ele o trigger deixa nulo e o CHECK recusa. */
export const semearLoja = (tx: Executor, grupoId: string, nome: string, cnpjGrupoId: string | null = null) =>
  idDoInsert(tx, sql`insert into lojas (nome, cidade, endereco, grupo_id, cnpj_grupo_id) values (${nome}, 'C', 'R', ${grupoId}, ${cnpjGrupoId}) returning id`)

/** CD do grupo: loja do tipo 'cd', sem CNPJ (o CHECK `lojas_cnpj_por_tipo_check` exige `cnpj_grupo_id` nulo). Criar CD pelo app é do #632. */
export const semearCd = (tx: Executor, grupoId: string, nome: string) =>
  idDoInsert(tx, sql`insert into lojas (nome, cidade, endereco, grupo_id, tipo) values (${nome}, 'C', 'R', ${grupoId}, 'cd') returning id`)

/** Id do CNPJ de grupo de 1 CNPJ (o único de `cnpjs_grupo`). Lança se o grupo tiver outro número de linhas. */
export const cnpjIdDoGrupo = async (tx: Executor, grupoId: string) => {
  const { rows } = (await tx.execute(sql`select id from cnpjs_grupo where grupo_id = ${grupoId}`)) as unknown as { rows: { id: string }[] }
  if (rows.length !== 1) throw new Error(`cnpjIdDoGrupo: ${rows.length} linhas em cnpjs_grupo; o helper só serve a grupo de 1 CNPJ`)
  return rows[0].id
}

/** CNPJ gravado numa linha de `cnpjs_grupo`, pelo id. */
export const cnpjDoId = async (tx: Executor, id: string): Promise<string> => {
  const { rows } = (await tx.execute(sql`select cnpj from cnpjs_grupo where id = ${id}`)) as unknown as { rows: { cnpj: string }[] }
  return rows[0].cnpj
}

/** CNPJ gravado como de entrada na moto, pelo chassi. */
export const cnpjEntradaGravado = async (tx: Executor, chassi: string): Promise<string | undefined> => {
  const { rows } = (await tx.execute(sql`select c.cnpj from motos m join cnpjs_grupo c on c.id = m.cnpj_entrada_id where m.chassi = ${chassi}`)) as unknown as { rows: { cnpj: string }[] }
  return rows[0]?.cnpj
}

/**
 * 2º CNPJ do grupo (o 1º é o do cadastro). Insere direto em `cnpjs_grupo`. Com 2 linhas, o espelho da 0227
 * (`grupos_espelha_cnpj_do_grupo`) não mexe em nenhuma: `update` em `grupos` depois de semear o 2º só grava em `grupos`
 * (antes da 0253 ele regravava as 2 linhas com o mesmo CNPJ e colidia com `cnpjs_grupo_grupo_cnpj_key`).
 */
export const semearSegundoCnpj = (tx: Executor, grupoId: string) =>
  idDoInsert(tx, sql`insert into cnpjs_grupo (grupo_id, cnpj) values (${grupoId}, ${cnpjDeTeste()}) returning id`)

/** O `Tx` do drizzle: serve de executor e abre savepoint. */
export type ExecutorComSavepoint = Executor & { transaction(fn: (sp: Executor) => Promise<unknown>): Promise<unknown> }

// Savepoint: a recusa do banco fica dentro dele e a transação externa segue usável. Além do código, confere o que
// `esperado` citar: a constraint, a coluna (NOT NULL) ou a mensagem (gatilho que levanta com `raise exception`).
export async function recusado(tx: ExecutorComSavepoint, fn: (sp: Executor) => Promise<unknown>,
  esperado: { codigo: string; constraint?: string; coluna?: string; mensagem?: string }) {
  await assert.rejects(tx.transaction(fn), (e: unknown) => {
    const causa = (e as { cause?: { code?: string; constraint?: string; column?: string; message?: string } }).cause
    return causa?.code === esperado.codigo
      && (esperado.constraint === undefined || causa.constraint === esperado.constraint)
      && (esperado.coluna === undefined || causa.column === esperado.coluna)
      && (esperado.mensagem === undefined || causa.message === esperado.mensagem)
  })
}

// Como `recusado`, para o NOT NULL: ele não tem constraint com nome, então o Postgres aponta a tabela e a coluna.
export async function recusadoPorNulo(tx: ExecutorComSavepoint, fn: (sp: Executor) => Promise<unknown>, esperado: { tabela: string; coluna: string }) {
  await assert.rejects(tx.transaction(fn), (e: unknown) => {
    const causa = (e as { cause?: { code?: string; table?: string; column?: string } }).cause
    return causa?.code === '23502' && causa.table === esperado.tabela && causa.column === esperado.coluna
  }, `${esperado.tabela}.${esperado.coluna}`)
}

export const semearContaVazia = (tx: Executor, { prefixo, nome }: { prefixo: string; nome: string }) =>
  idDoInsert(tx, sql`insert into contas (nome) values (${nomeDeTeste(prefixo, nome)}) returning id`)

/** Grupo sem nenhuma loja: onde o admin_geral vincula a ficha de adesão antes de a loja existir (#704). Devolve o id do grupo. */
export const semearGrupoSemLoja = (tx: Executor, contaId: string, { prefixo, nome, cnpj }: { prefixo: string; nome: string; cnpj: string }) =>
  idDoInsert(tx, sql`insert into grupos (nome, cnpj, conta_id) values (${nomeDeTeste(prefixo, nome)}, ${cnpj}, ${contaId}) returning id`)

export async function semearGrupo(tx: Executor, contaId: string, o: { prefixo: string; nome: string; cnpj: string }) {
  const grupoId = await semearGrupoSemLoja(tx, contaId, o)
  return { grupoId, lojaId: await semearLoja(tx, grupoId, nomeDeTeste(o.prefixo, o.nome, 'Loja')) }
}

export async function semearContaBase(tx: Executor, { prefixo, nome, cnpj }: { prefixo: string; nome: string; cnpj: string }): Promise<Base> {
  const contaId = await semearContaVazia(tx, { prefixo, nome })
  return { prefixo, nome, contaId, ...(await semearGrupo(tx, contaId, { prefixo, nome, cnpj })) }
}

type OpcoesDeUsuario = {
  papel: string
  /** Nome e parte do e-mail; precisa mudar quando a mesma Conta tem 2 usuários do mesmo papel. */
  rotulo?: string
  /** Nome gravado em `usuarios.nome`; padrão: o rótulo. */
  nomeDoUsuario?: string
  /** Sem loja (sócio e admin). */
  semLoja?: boolean
  /** Acesso ao grupo da base (`grupos_acesso`). */
  comGrupo?: boolean
  /** Vinculado direto à Conta (`conta_id`). */
  comConta?: boolean
}

export function semearUsuario(tx: Executor, base: Base, { papel, rotulo = papel, nomeDoUsuario = rotulo, semLoja = false, comGrupo = false, comConta = false }: OpcoesDeUsuario) {
  return idDoInsert(tx, sql`insert into usuarios (id, nome, email, papel, loja_id, grupos_acesso, conta_id)
    values (gen_random_uuid(), ${nomeDoUsuario}, ${emailDeTeste(base.prefixo, base.nome, rotulo)}, ${papel},
      ${semLoja ? null : base.lojaId}, ${comGrupo ? sql`array[${base.grupoId}]::uuid[]` : sql`'{}'::uuid[]`}, ${comConta ? base.contaId : null})
    returning id`)
}

/**
 * Ficha de adesão ligada ao grupo da `base` e, com `versao`, o contrato de adesão nessa versão da
 * cobrança (2 = adesão no 1º acesso, #802). Padrões: taxa 399, mensal 499, contrato assinado.
 * Só a ficha com `lojaId` cobra uma loja (#704): sem ele fica como a de antes da 0256, e quem testa a
 * cobrança passa a loja (a da `base`, no grupo de uma loja). Sem `lojaId` o insert nem cita a coluna, para
 * servir também ao espelho "de antes" do teste da migração.
 */
export function semearAdesao(tx: Executor, base: Pick<Base, 'prefixo' | 'nome' | 'grupoId'>, o: {
  taxa?: string | null; valorMensal?: string | null; email?: string | null; versao?: 1 | 2; statusContrato?: string; lojaId?: string
} = {}) {
  const email = o.email === undefined ? emailDeTeste(base.prefixo, base.nome, 'adesao') : o.email
  const taxa = o.taxa === undefined ? '399' : o.taxa
  const mensal = o.valorMensal === undefined ? '499' : o.valorMensal
  const colunaLoja = o.lojaId ? sql`, loja_id` : sql``
  const valorLoja = o.lojaId ? sql`, ${o.lojaId}` : sql``
  return idDoInsert(tx, sql`
    with a as (
      insert into adesoes_mova (loja, responsavel, celular, cnpj_arquivo_path, store_login, usuarios, grupo_id, taxa_implantacao, valor_mensal, email${colunaLoja})
      values (${base.nome}, 'Resp', '35999999999', 'x', 'login', '[]'::jsonb, ${base.grupoId}, ${taxa}, ${mensal}, ${email}${valorLoja}) returning id
    ), c as (
      insert into contratos_adesao (adesao_id, token, status, html_snapshot, snapshot_hash, email_destino, expira_em, versao_cobranca)
      select a.id, gen_random_uuid()::text, ${o.statusContrato ?? 'assinado'}, '<p>c</p>', 'h', coalesce(${email}, 'x@teste.invalid'), now() + interval '7 days', ${o.versao ?? 1}
      from a where ${o.versao !== undefined}
    )
    select id from a`)
}

/**
 * Apaga as Contas semeadas e o que os testes penduram nelas (itens e ordens de serviço, garantias, vendas de peças
 * e motos das lojas, serviços do catálogo, usuários do `prefixo`, taxas, maquininhas, linhas de cartão, lojas e grupos).
 * Para teste que grava pelo `db` global, fora de transação desfeita: sem isto a semente fica no banco e o arquivo não roda
 * duas vezes.
 */
export async function apagarContasSemeadas(tx: Executor, { contaIds, prefixo }: { contaIds: string[]; prefixo: string }) {
  const contas = sql.param(contaIds)
  const grupos = sql`(select id from grupos where conta_id = any(${contas}::uuid[]))`
  const lojas = sql`(select id from lojas where grupo_id in ${grupos})`
  const ordens = sql`(select id from ordens_servico where loja_id in ${lojas})`
  await tx.execute(sql`delete from os_itens where os_id in ${ordens}`)
  await tx.execute(sql`delete from ordens_servico where loja_id in ${lojas}`)
  await tx.execute(sql`delete from garantias where loja_id in ${lojas}`)
  await tx.execute(sql`delete from vendas_pecas where loja_id in ${lojas}`)
  await tx.execute(sql`delete from motos where loja_id in ${lojas}`)
  await tx.execute(sql`delete from servicos_catalogo where conta_id = any(${contas}::uuid[])`)
  await tx.execute(sql`delete from usuarios where email like ${`%-${prefixo.toLowerCase()}-%`}`)
  await tx.execute(sql`delete from configuracao_taxas where grupo_id in ${grupos}`)
  await tx.execute(sql`delete from conciliacoes_cartao where grupo_id in ${grupos}`)
  await tx.execute(sql`delete from maquininhas where grupo_id in ${grupos}`)
  await tx.execute(sql`delete from lojas where grupo_id in ${grupos}`)
  await tx.execute(sql`delete from grupos where conta_id = any(${contas}::uuid[])`)
  await tx.execute(sql`delete from contas where id = any(${contas}::uuid[])`)
}

/**
 * Moto vendida na loja. Com 2 CNPJs no grupo, `cnpjEntradaId` é obrigatório: o banco recusa entrada sem CNPJ;
 * com 1, o trigger põe o do grupo. Sem `modeloExistente`, a moto ganha um modelo só dela. Devolve o id da moto.
 */
export async function semearMoto(tx: Executor, lojaId: string, cnpjEntradaId: string | null = null, modeloExistente: string | null = null): Promise<string> {
  const chassi = `VND${randomInt(10 ** 9)}`
  const modeloId = modeloExistente ?? await semearModelo(tx, `VND ${chassi}`)
  return idDoInsert(tx, sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, cnpj_entrada_id)
    values (${chassi}, ${modeloId}, ${lojaId}, 'AZUL', '1', 'vendida', ${cnpjEntradaId}) returning id`)
}

/** Venda efetivada da moto da loja, com cliente de CPF e e-mail válidos. Devolve o id da venda. */
export async function semearVenda(tx: Executor, lojaId: string, usuarioId: string, cnpjEntradaId: string | null = null, modeloId: string | null = null): Promise<string> {
  const motoId = await semearMoto(tx, lojaId, cnpjEntradaId, modeloId)
  const pedidoId = await idDoInsert(tx, sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id, status)
    values (${motoId}, ${lojaId}, ${usuarioId}, 'efetivado') returning id`)
  return idDoInsert(tx, sql`insert into vendas (pedido_venda_id, moto_id, loja_id, vendedor_id, efetivado_por, cliente_nome, cliente_cpf, cliente_email, valor, forma_pagamento)
    values (${pedidoId}, ${motoId}, ${lojaId}, ${usuarioId}, ${usuarioId}, 'Cliente', '52998224725', 'c@teste.invalid', 1000, 'pix') returning id`)
}

/**
 * Grupo com 2 CNPJs, cada um com razão, sede, cidade e foro próprios (A, B). O grupo tem cadastro completo ("EMPRESA GRUPO"),
 * que só sai onde hoje o documento lê o grupo: o teste fica vermelho por razão errada, não por cadastro vazio.
 * A loja da `base` fica no CNPJ A; `lojaBId` fica no B. Não faz `update grupos` depois do 2º CNPJ.
 */
export async function semearDoisCnpjs(tx: Executor, { prefixo, nome }: { prefixo: string; nome: string }) {
  const base = await semearContaBase(tx, { prefixo, nome, cnpj: cnpjDeTeste() })
  await tx.execute(sql`update grupos set razao_social = 'EMPRESA GRUPO', endereco_sede = 'Sede GRUPO',
    cidade_sede = 'Cidade GRUPO', comarca_foro = 'Comarca GRUPO' where id = ${base.grupoId}`)
  const cnpjAId = await cnpjIdDoGrupo(tx, base.grupoId)
  const cnpjBId = await semearSegundoCnpj(tx, base.grupoId)
  await tx.execute(sql`update cnpjs_grupo set razao_social = 'EMPRESA A', endereco_sede = 'Sede A',
    cidade_sede = 'Cidade A', comarca_foro = 'Comarca A' where id = ${cnpjAId}`)
  await tx.execute(sql`update cnpjs_grupo set razao_social = 'EMPRESA B', endereco_sede = 'Sede B',
    cidade_sede = 'Cidade B', comarca_foro = 'Comarca B' where id = ${cnpjBId}`)
  const lojaBId = await semearLoja(tx, base.grupoId, nomeDeTeste(prefixo, nome, 'Loja B'), cnpjBId)
  return { ...base, cnpjAId, cnpjBId, lojaBId, cnpjA: await cnpjDoId(tx, cnpjAId), cnpjB: await cnpjDoId(tx, cnpjBId) }
}
