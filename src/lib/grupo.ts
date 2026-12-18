import { cache } from 'react'
import { cookies } from 'next/headers'
import { db } from '@/lib/db'
import { cnpjsGrupo, grupos, lojas } from '@/lib/db/schema'
import { eq, and, ne } from 'drizzle-orm'
import { transferenciaEntreGruposLigada } from '@/lib/transferencia-grupos'
import {
  aprovaEmGrupoExtra,
  aprovaPagamentoSensivelNoGrupo,
  socioAprovaNoGrupo,
  type UsuarioAprovador,
} from '@/lib/aprovacao-permissao'
import { grupoNoEscopo } from '@/lib/conta'
import { cnpjTem14Digitos, cnpjUnicoAtivo, escolherCnpjDoGrupo, somenteDigitos, unicoOuNada } from '@/lib/grupo-cnpj'
import { ehUuid } from '@/lib/uuid'
import { TIPO_CD } from '@/lib/loja-cd'
import { escolherGrupoPadrao, gruposVisiveis, podeVerGrupo, UsuarioSemGrupo, type UsuarioAcessoGrupo } from '@/lib/acesso-grupo'

// Usuário com o campo de acesso OBRIGATÓRIO (mesmo que null) — diferente de
// UsuarioAcessoGrupo (regra pura em @/lib/acesso-grupo, campo opcional de
// propósito, undefined vira lista vazia). Aqui, nas funções que orquestram
// banco+cookie e são chamadas por página/action com o usuário logado inteiro,
// a omissão do campo é sinal de bug: sem isto, um objeto montado à mão sem
// grupos_acesso compilava calado e a página podia resolver um grupo diferente
// do que o seletor mostra, sem erro nem log.
type UsuarioComAcessoObrigatorio = { papel: string; gruposAcesso: string[] | null; contaId: string | null }

// Conta obrigatória no tipo (mesmo que null): sem ela a regra recusa todo grupo, e
// esquecer o campo viraria "usuário sem acesso" calado em vez de erro de compilação.
type UsuarioComConta = { papel: string; lojaId: string | null; contaId: string | null } & Partial<UsuarioAcessoGrupo>
  & { origem?: { lojaId: string | null; contaId: string | null; gruposAcesso: string[]; gruposLiberados: { grupoId: string }[] } }

// Seletor e troca de grupo decidem pela identidade da própria Conta: na persona do
// admin_rede (#517) o usuário da requisição só vê o grupo liberado.
export function identidadeDeOrigem<U extends UsuarioComConta>(usuario: U): U {
  return usuario.origem ? { ...usuario, ...usuario.origem } : usuario
}

type UsuarioAprovadorComConta = UsuarioAprovador & { contaId: string | null; grupoLiberado?: string | null }

export type Grupo = typeof grupos.$inferSelect

type Leitor = Pick<typeof db, 'select'>

const ADMIN_PAPEIS = ['admin_geral', 'admin_socio']

// Grupo legado, criado na migração multi-grupo (0011) a partir dos dados que já existiam.
// Usado como padrão de fallback para não cair num grupo novo sem dados por ordem alfabética.
const GRUPO_PADRAO_ID = '00000000-0000-4000-8000-000000000001'

// Grupo "de casa" do usuário (o da loja fixa), buscado sem lançar erro: um
// lojaId órfão (dado inconsistente) não pode derrubar página nem action —
// mesmo espírito de fail-open do resto deste arquivo. Usado por getGrupoAtivo,
// listarGruposVisiveis e pela action de troca de grupo (todos precisam da
// mesma base para decidir posse).
export async function grupoIdDaPropriaLoja(lojaId: string | null, exec: Leitor = db): Promise<string | null> {
  const [lojaDoUsuario] = lojaId
    ? await exec.select({ grupoId: lojas.grupoId }).from(lojas).where(eq(lojas.id, lojaId)).limit(1)
    : []
  return lojaDoUsuario?.grupoId ?? null
}

// Checagem de posse pronta para usar com o usuário logado inteiro (banco
// incluso) — é o que a action de troca de grupo (porta principal do seletor)
// e qualquer outro ponto fora deste arquivo devem chamar, em vez de duplicar
// a resolução de grupoDaPropriaLoja.
export async function podeUsuarioVerGrupo(
  usuario: UsuarioComConta,
  grupoId: string,
  exec: Leitor = db,
): Promise<boolean> {
  usuario = identidadeDeOrigem(usuario)
  const [grupoDaPropriaLoja, [grupo]] = await Promise.all([
    grupoIdDaPropriaLoja(usuario.lojaId, exec),
    exec.select({ id: grupos.id, contaId: grupos.contaId }).from(grupos).where(eq(grupos.id, grupoId)).limit(1),
  ])
  return !!grupo && podeVerGrupo(usuario, grupoDaPropriaLoja, grupo)
}

export { UsuarioSemGrupo }

export async function getGrupoAtivo(
  usuario: UsuarioComConta,
): Promise<Grupo> {
  if (ADMIN_PAPEIS.includes(usuario.papel)) {
    const grupoDaPropriaLoja = await grupoIdDaPropriaLoja(usuario.lojaId)

    const cookieStore = await cookies()
    const grupoIdCookie = cookieStore.get('grupoAtivo')?.value

    // Além de existir e estar ativo, o grupo do cookie agora precisa ser
    // PERMITIDO (posse via grupos_acesso, ou ser o da própria loja, ou
    // admin_geral). Sem essa checagem, qualquer admin_socio trocava de tenant
    // só escrevendo outro id no seletor — era a falha que este módulo fecha.
    if (grupoIdCookie) {
      const [grupo] = await db
        .select()
        .from(grupos)
        .where(and(eq(grupos.id, grupoIdCookie), eq(grupos.ativo, true)))
        .limit(1)
      if (grupo && podeVerGrupo(usuario, grupoDaPropriaLoja, grupo)) return grupo
    }

    // Cookie ausente, de um grupo inexistente/inativo, ou de um grupo sem
    // posse: nunca lança erro por isso — um cookie velho não pode travar o
    // acesso de ninguém. Cai no grupo padrão do usuário: o da própria loja
    // primeiro, senão o primeiro grupo permitido (ordem alfabética).
    if (grupoDaPropriaLoja) {
      const [grupo] = await db
        .select()
        .from(grupos)
        .where(and(eq(grupos.id, grupoDaPropriaLoja), eq(grupos.ativo, true)))
        .limit(1)
      if (grupo) return grupo
    }

    const candidatos = await db
      .select()
      .from(grupos)
      .where(eq(grupos.ativo, true))
      .orderBy(grupos.nome)
    if (!candidatos.length) throw new UsuarioSemGrupo('Nenhum grupo ativo cadastrado')

    // FALHA FECHADO: a escolha é feita só entre os PERMITIDOS, nunca entre
    // "candidatos" (todos os grupos ativos). Existe admin_socio ativo, neste
    // banco, com loja_id NULL — se essa pessoa também não tiver grupos_acesso
    // cadastrado, ela não tem grupo nenhum para ver, e escolherGrupoPadrao
    // lança erro em vez de inventar um (era isto que a versão anterior fazia,
    // devolvendo o primeiro grupo de "candidatos" em silêncio — vazamento de
    // tenant). Ver src/lib/acesso-grupo.ts.
    const permitidos = candidatos.filter(g => podeVerGrupo(usuario, grupoDaPropriaLoja, g))
    return escolherGrupoPadrao(permitidos, GRUPO_PADRAO_ID)
  }

  if (!usuario.lojaId) throw new UsuarioSemGrupo('Usuário sem loja associada')

  const [loja] = await db
    .select({ grupoId: lojas.grupoId })
    .from(lojas)
    .where(eq(lojas.id, usuario.lojaId))
    .limit(1)
  if (!loja) throw new Error('Loja do usuário não encontrada')

  const [grupo] = await db.select().from(grupos).where(eq(grupos.id, loja.grupoId)).limit(1)
  if (!grupo) throw new Error('Grupo da loja não encontrado')
  return grupo
}

// Conta do grupo que o usuário está operando: é a dona dos clientes que ele vê e
// cadastra (ADR-0018).
export async function contaDoGrupoAtivo(usuario: UsuarioComConta): Promise<string> {
  return (await grupoAtivoDaRequisicao(usuario)).contaId
}

// Filtro de Conta das telas de admin: null = admin_geral, que vê todas as Contas.
export async function contaDoEditor(usuario: UsuarioComConta): Promise<string | null> {
  return usuario.papel === 'admin_geral' ? null : contaDoGrupoAtivo(usuario)
}

export async function getGrupoIdDaLoja(lojaId: string): Promise<string> {
  const [loja] = await db.select({ grupoId: lojas.grupoId }).from(lojas).where(eq(lojas.id, lojaId)).limit(1)
  if (!loja) throw new Error('Loja não encontrada')
  return loja.grupoId
}

export async function listarGruposAtivos(exec: Leitor = db): Promise<Grupo[]> {
  return exec.select().from(grupos).where(eq(grupos.ativo, true)).orderBy(grupos.nome)
}

// Para o seletor de empresa (GroupSwitcher): só os grupos que o usuário tem
// posse — nunca a lista inteira. É a mesma regra de podeVerGrupo em
// getGrupoAtivo, só que devolvendo a lista completa para montar o dropdown em
// vez de checar um id específico. Páginas que precisam do universo inteiro de
// grupos (ex.: /admin/usuarios editando a lista de outra pessoa) continuam
// usando listarGruposAtivos() direto — de propósito, não é o mesmo caso de uso.
//
// Grupos liberados de outras Contas ao admin_rede (#517) só entram com `comLiberados`, que é
// o caso do seletor. As demais telas (usuários, mensalidade, configurações) ficam no escopo
// da requisição: a própria Conta, ou só o grupo liberado na persona.
export async function listarGruposVisiveis(
  usuario: UsuarioComConta,
  opts?: { comLiberados?: boolean },
  exec: Leitor = db,
): Promise<Grupo[]> {
  usuario = opts?.comLiberados ? identidadeDeOrigem(usuario) : { ...usuario, gruposLiberados: [] }
  const [todos, grupoDaPropriaLoja] = await Promise.all([
    listarGruposAtivos(exec),
    grupoIdDaPropriaLoja(usuario.lojaId, exec),
  ])

  const idsVisiveis = new Set(gruposVisiveis(usuario, grupoDaPropriaLoja, todos))
  return todos.filter(g => idsVisiveis.has(g.id))
}

// Filtro e seletor de loja ficam sem o CD, que não recebe lançamento (ADR-0030); a tela em que ele aparece (estoque,
// transferência, entrada, montagem...) pede `comCd`. Total e permissão nunca saem desta lista sem `comCd`: o DRE a pede com `comCd`, e
// os totais e as permissões usam listarLojaIdsDoGrupoAtivo, que traz o CD.
export async function listarLojasDoGrupoAtivo(
  usuario: { papel: string; lojaId: string | null } & UsuarioComAcessoObrigatorio,
  opts?: { somenteAtivas?: boolean; comCd?: boolean },
): Promise<{ id: string; nome: string; endereco: string; grupoId: string; ativa: boolean; tipo: string }[]> {
  const grupo = await getGrupoAtivo(usuario)
  const somenteAtivas = opts?.somenteAtivas ?? true
  const comCd = opts?.comCd ?? false
  return db
    .select({ id: lojas.id, nome: lojas.nome, endereco: lojas.endereco, grupoId: lojas.grupoId, ativa: lojas.ativa, tipo: lojas.tipo })
    .from(lojas)
    .where(and(eq(lojas.grupoId, grupo.id), somenteAtivas ? eq(lojas.ativa, true) : undefined, comCd ? undefined : ne(lojas.tipo, TIPO_CD)))
    .orderBy(lojas.nome)
}

export async function listarLojaIdsDoGrupoAtivo(
  usuario: { papel: string; lojaId: string | null } & UsuarioComAcessoObrigatorio,
): Promise<string[]> {
  const grupo = await getGrupoAtivo(usuario)
  const rows = await db.select({ id: lojas.id }).from(lojas).where(eq(lojas.grupoId, grupo.id))
  return rows.map(r => r.id)
}

// ─── Transferência entre grupos ──────────────────────────────────────────────
// Chave da Conta do usuário, a mesma cujas lojas a tela lista (listarLojasAtivasDaConta),
// ligada só pelo admin_geral (#552). Só decide o que a tela mostra: a action confere
// a Conta da moto. Quem chama ainda restringe aos admins.
export async function podeTransferirEntreGrupos(usuario: { contaId: string | null }): Promise<boolean> {
  return transferenciaEntreGruposLigada(usuario.contaId)
}

// ─── Aprovação de pagamento sensível (financiamento/transferência) ────────────
// Não é permissão de papel: só aprova quem tem aprova_pagamento_sensivel marcado em
// /admin/usuarios. O admin_geral marcado aprova em todos os grupos; os demais, nos MESMOS
// grupos em que aprovam venda de baixo valor (grupo da loja fixa + grupos_aprovacao),
// nunca no grupo do cookie grupoAtivo.
// A regra pura fica em @/lib/aprovacao-permissao.
export async function podeAprovarPagamentoSensivelNaLoja(
  usuario: UsuarioAprovadorComConta,
  lojaIdVenda: string,
): Promise<boolean> {
  if (!usuario.aprovaPagamentoSensivel) return false

  const [grupoAlvo, grupoUsuario] = await Promise.all([
    getGrupoIdDaLoja(lojaIdVenda),
    usuario.lojaId ? getGrupoIdDaLoja(usuario.lojaId) : Promise.resolve(null),
  ])
  if (!(await aprovaNaContaDoGrupo(usuario, grupoAlvo))) return false
  return aprovaPagamentoSensivelNoGrupo(usuario, grupoAlvo, grupoUsuario)
}

// Variante para telas que listam o grupo ativo inteiro (/vendas, /estoque):
// o alvo é o grupo que o usuário está olhando, não uma loja específica.
export async function podeAprovarPagamentoSensivelNoGrupoAtivo(
  usuario: UsuarioAprovadorComConta & UsuarioComConta,
): Promise<boolean> {
  if (!usuario.aprovaPagamentoSensivel) return false

  const grupoAtivo = await getGrupoAtivo(usuario)
  if (!(await aprovaNaContaDoGrupo(usuario, grupoAtivo.id))) return false
  const grupoUsuario = usuario.lojaId ? await getGrupoIdDaLoja(usuario.lojaId) : null
  return aprovaPagamentoSensivelNoGrupo(usuario, grupoAtivo.id, grupoUsuario)
}

// Fora o admin_geral, aprovar (pelos grupos de aprovação ou como sócio) só vale em grupo
// da própria Conta (ADR-0018).
async function aprovaNaContaDoGrupo(usuario: UsuarioAprovadorComConta, grupoId: string): Promise<boolean> {
  return usuario.papel === 'admin_geral' || grupoNoEscopo(grupoId, usuario)
}

// ─── Aprovação de venda abaixo do valor mínimo ────────────────────────────────
// admin_geral aprova em qualquer grupo; admin_socio aprova no próprio grupo (o da loja fixa dele, usuarios.lojaId) mais os grupos
// liberados no cadastro (usuarios.grupos_aprovacao) — nunca pelo cookie
// grupoAtivo: a permissão de aprovar não deve depender de qual grupo o sócio
// está "olhando" no momento. A regra pura fica em @/lib/aprovacao-permissao
// (testável sem banco).
export async function podeAprovarVendaBaixoValor(
  usuario: UsuarioAprovadorComConta,
  lojaIdVenda: string,
): Promise<boolean> {
  if (usuario.papel === 'admin_geral') return true
  const grupoVenda = await getGrupoIdDaLoja(lojaIdVenda)
  if (!(await aprovaNaContaDoGrupo(usuario, grupoVenda))) return false
  // Grupo liberado no cadastro (grupos_aprovacao).
  if (aprovaEmGrupoExtra(usuario, grupoVenda)) return true

  if (usuario.papel !== 'admin_socio' || !usuario.lojaId) return false
  const grupoSocio = await getGrupoIdDaLoja(usuario.lojaId)
  return socioAprovaNoGrupo(usuario, grupoVenda, grupoSocio)
}

/**
 * O mesmo grupo ativo para toda a requisição: o layout (1º acesso, mensalidade) e a
 * barra de grupo leem uma vez só. A chave do cache é o objeto do usuário, que vem do
 * getUsuarioLogado (também em cache).
 */
export const grupoAtivoDaRequisicao = cache(getGrupoAtivo)

/**
 * Grupo ativo da sessão, ou null quando o usuário não tem grupo (login da fábrica, sócio sem loja nem grupos de
 * acesso). Outra falha estoura: não vira "sem grupo". Este é o ponto que converte UsuarioSemGrupo em null; as actions
 * de /admin/usuarios tratam a mesma classe na própria contaDoGestorLogado, porque null ali quer dizer admin_geral.
 */
export function grupoAtivoOuNulo(usuario: Parameters<typeof getGrupoAtivo>[0]) {
  return grupoAtivoDaRequisicao(usuario).catch(e => {
    if (e instanceof UsuarioSemGrupo) return null
    throw e
  })
}

/** Os grupos que o usuário enxerga, uma vez por requisição (layout e barra de grupo). */
export const gruposVisiveisDaRequisicao = cache(listarGruposVisiveis)

/** Os grupos do seletor de empresa, com os liberados de outras Contas (#517). */
export const gruposDoSeletorDaRequisicao = cache((usuario: UsuarioComConta) => listarGruposVisiveis(usuario, { comLiberados: true }))

// CNPJs do grupo (#626, ADR-0026). A Conta entra na consulta: grupo de outra Conta responde igual a inexistente.
export async function cnpjsDoGrupo(contaId: string, grupoId: string, exec: Leitor = db) {
  if (!ehUuid(grupoId)) return []
  return exec.select({ id: cnpjsGrupo.id, cnpj: cnpjsGrupo.cnpj, razaoSocial: cnpjsGrupo.razaoSocial, ativo: cnpjsGrupo.ativo })
    .from(cnpjsGrupo)
    .innerJoin(grupos, eq(grupos.id, cnpjsGrupo.grupoId))
    .where(and(eq(grupos.id, grupoId), eq(grupos.contaId, contaId)))
}

// O CNPJ de PIX e Despesas (#634): o único ativo do grupo, ou null. Um ponto só para o sync das duas, com a Conta na consulta.
export async function cnpjUnicoAtivoDoGrupo(contaId: string, grupoId: string, exec: Leitor = db) {
  return cnpjUnicoAtivo(await cnpjsDoGrupo(contaId, grupoId, exec))
}

// Todos os CNPJs da Conta, de todos os grupos e sem filtro de ativo: a lista que confere o titular do A1 (#628).
export async function cnpjsDaConta(contaId: string, exec: Leitor = db) {
  if (!ehUuid(contaId)) return []
  return exec.select({ id: cnpjsGrupo.id, cnpj: cnpjsGrupo.cnpj })
    .from(cnpjsGrupo)
    .innerJoin(grupos, eq(grupos.id, cnpjsGrupo.grupoId))
    .where(eq(grupos.contaId, contaId))
}

// O CNPJ que o pedido escolheu, ou o único do grupo (a regra está em grupo-cnpj.ts).
export async function cnpjDoGrupoEscolhido(contaId: string, grupoId: string, cnpjGrupoId: string | undefined, exec: Leitor = db) {
  return escolherCnpjDoGrupo(await cnpjsDoGrupo(contaId, grupoId, exec), cnpjGrupoId)
}

// Grupo e linha do CNPJ da loja, para gravar a moto no CNPJ que a comprou (ADR-0026). Loja de outra Conta,
// CD (sem CNPJ) e loja inexistente devolvem nada.
export async function cnpjGrupoDaLoja(contaId: string, lojaId: string, exec: Leitor = db) {
  if (!ehUuid(lojaId)) return null
  const [linha] = await exec.select({ grupoId: lojas.grupoId, cnpjGrupoId: lojas.cnpjGrupoId, cnpj: cnpjsGrupo.cnpj })
    .from(lojas)
    .innerJoin(grupos, eq(grupos.id, lojas.grupoId))
    .innerJoin(cnpjsGrupo, eq(cnpjsGrupo.id, lojas.cnpjGrupoId))
    .where(and(eq(lojas.id, lojaId), eq(grupos.contaId, contaId)))
    .limit(1)
  return linha && linha.cnpjGrupoId ? { grupoId: linha.grupoId, cnpjGrupoId: linha.cnpjGrupoId, cnpj: linha.cnpj } : null
}

// CNPJ, tipo e empresa (razão e sede de cnpjs_grupo) da loja (#626, ADR-0026; #627). Loja de outra Conta e loja
// inexistente devolvem o mesmo: nada. CD não tem CNPJ: cnpj e campos da empresa vêm nulos.
export async function cnpjDaLoja(contaId: string, lojaId: string, exec: Leitor = db) {
  if (!ehUuid(lojaId)) return null
  const [linha] = await exec.select({
    grupoId: lojas.grupoId, tipo: lojas.tipo, cnpj: cnpjsGrupo.cnpj, razaoSocial: cnpjsGrupo.razaoSocial,
    enderecoSede: cnpjsGrupo.enderecoSede, cidadeSede: cnpjsGrupo.cidadeSede, comarcaForo: cnpjsGrupo.comarcaForo,
  })
    .from(lojas)
    .innerJoin(grupos, eq(grupos.id, lojas.grupoId))
    .leftJoin(cnpjsGrupo, eq(cnpjsGrupo.id, lojas.cnpjGrupoId))
    .where(and(eq(lojas.id, lojaId), eq(grupos.contaId, contaId)))
    .limit(1)
  return linha ?? null
}

// Grupo ativo da Conta com este CNPJ (#626, ADR-0026). Com 13 ou 15 números, com dois grupos ativos iguais
// na Conta ou sem grupo, devolve nada: a busca nunca escolhe um por sorteio.
export async function grupoDoCnpjNaConta(contaId: string, cnpj: string, exec: Leitor = db) {
  if (!cnpjTem14Digitos(cnpj)) return null
  const linhas = await exec.select({ grupoId: grupos.id, cnpjGrupoId: cnpjsGrupo.id, cnpj: cnpjsGrupo.cnpj })
    .from(cnpjsGrupo)
    .innerJoin(grupos, eq(grupos.id, cnpjsGrupo.grupoId))
    .where(and(eq(grupos.contaId, contaId), eq(grupos.ativo, true), eq(cnpjsGrupo.cnpj, somenteDigitos(cnpj))))
    .limit(2)
  return unicoOuNada(linhas)
}
