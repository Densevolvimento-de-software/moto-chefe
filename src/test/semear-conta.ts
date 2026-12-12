import { sql } from 'drizzle-orm'
import { randomInt } from 'node:crypto'
import assert from 'node:assert/strict'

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

/** CNPJ de 14 números, único na prática; o banco recusa grupo com CNPJ fora de 14 números (0227). */
export const cnpjDeTeste = (): string => String(randomInt(10 ** 13, 10 ** 14))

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

/**
 * 2º CNPJ do grupo (o 1º é o do cadastro). Insere direto: o espelho da 0227 (`grupos_espelha_cnpj_do_grupo`)
 * regrava todas as linhas de `cnpjs_grupo` com o CNPJ de `grupos` e colide com `cnpjs_grupo_grupo_cnpj_key`.
 * Por isso, no mesmo teste, não faça `update` em `grupos` depois de semear o 2º.
 */
export const semearSegundoCnpj = (tx: Executor, grupoId: string) =>
  idDoInsert(tx, sql`insert into cnpjs_grupo (grupo_id, cnpj) values (${grupoId}, ${cnpjDeTeste()}) returning id`)

/** O `Tx` do drizzle: serve de executor e abre savepoint. */
export type ExecutorComSavepoint = Executor & { transaction(fn: (sp: Executor) => Promise<unknown>): Promise<unknown> }

// Savepoint: a recusa do banco fica dentro dele e a transação externa segue usável.
export async function recusado(tx: ExecutorComSavepoint, fn: (sp: Executor) => Promise<unknown>, esperado: { codigo: string; constraint: string }) {
  await assert.rejects(tx.transaction(fn), (e: unknown) => {
    const causa = (e as { cause?: { code?: string; constraint?: string } }).cause
    return causa?.code === esperado.codigo && causa?.constraint === esperado.constraint
  })
}

export const semearContaVazia = (tx: Executor, { prefixo, nome }: { prefixo: string; nome: string }) =>
  idDoInsert(tx, sql`insert into contas (nome) values (${nomeDeTeste(prefixo, nome)}) returning id`)

export async function semearGrupo(tx: Executor, contaId: string, { prefixo, nome, cnpj }: { prefixo: string; nome: string; cnpj: string }) {
  const grupoId = await idDoInsert(tx, sql`insert into grupos (nome, cnpj, conta_id) values (${nomeDeTeste(prefixo, nome)}, ${cnpj}, ${contaId}) returning id`)
  return { grupoId, lojaId: await semearLoja(tx, grupoId, nomeDeTeste(prefixo, nome, 'Loja')) }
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
 */
export function semearAdesao(tx: Executor, base: Base, o: {
  taxa?: string | null; valorMensal?: string | null; email?: string | null; versao?: 1 | 2; statusContrato?: string
} = {}) {
  const email = o.email === undefined ? emailDeTeste(base.prefixo, base.nome, 'adesao') : o.email
  const taxa = o.taxa === undefined ? '399' : o.taxa
  const mensal = o.valorMensal === undefined ? '499' : o.valorMensal
  return idDoInsert(tx, sql`
    with a as (
      insert into adesoes_mova (loja, responsavel, celular, cnpj_arquivo_path, store_login, usuarios, grupo_id, taxa_implantacao, valor_mensal, email)
      values (${base.nome}, 'Resp', '35999999999', 'x', 'login', '[]'::jsonb, ${base.grupoId}, ${taxa}, ${mensal}, ${email}) returning id
    ), c as (
      insert into contratos_adesao (adesao_id, token, status, html_snapshot, snapshot_hash, email_destino, expira_em, versao_cobranca)
      select a.id, gen_random_uuid()::text, ${o.statusContrato ?? 'assinado'}, '<p>c</p>', 'h', coalesce(${email}, 'x@teste.invalid'), now() + interval '7 days', ${o.versao ?? 1}
      from a where ${o.versao !== undefined}
    )
    select id from a`)
}

/**
 * Apaga as Contas semeadas e o que os testes de Serviços e OS penduram nelas (itens e ordens de serviço,
 * serviços do catálogo, usuários do `prefixo`, taxas, lojas e grupos). Para teste que grava pelo `db`
 * global, fora de transação desfeita: sem isto a semente fica no banco e o arquivo não roda duas vezes.
 */
export async function apagarContasSemeadas(tx: Executor, { contaIds, prefixo }: { contaIds: string[]; prefixo: string }) {
  const contas = sql.param(contaIds)
  const grupos = sql`(select id from grupos where conta_id = any(${contas}::uuid[]))`
  const lojas = sql`(select id from lojas where grupo_id in ${grupos})`
  const ordens = sql`(select id from ordens_servico where loja_id in ${lojas})`
  await tx.execute(sql`delete from os_itens where os_id in ${ordens}`)
  await tx.execute(sql`delete from ordens_servico where loja_id in ${lojas}`)
  await tx.execute(sql`delete from servicos_catalogo where conta_id = any(${contas}::uuid[])`)
  await tx.execute(sql`delete from usuarios where email like ${`%-${prefixo.toLowerCase()}-%`}`)
  await tx.execute(sql`delete from configuracao_taxas where grupo_id in ${grupos}`)
  await tx.execute(sql`delete from lojas where grupo_id in ${grupos}`)
  await tx.execute(sql`delete from grupos where conta_id = any(${contas}::uuid[])`)
  await tx.execute(sql`delete from contas where id = any(${contas}::uuid[])`)
}
