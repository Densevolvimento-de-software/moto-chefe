import { and, asc, count, eq, gte, inArray, lt, lte, notInArray, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { cnpjsGrupo, grupos, lojas, notagatewayConfig, notasFiscaisDevolucao, notasFiscaisSaida, notasFiscaisSaidaInutilizacoes } from '@/lib/db/schema'
import { podeVerGrupo } from '@/lib/acesso-grupo'
import { registrarAcaoSensivelSemFalhar } from '@/lib/log-acoes'
import { semZerosAEsquerda } from '@/lib/texto'
import { RecusaUsuario } from '@/lib/resultado-action'
import { configNotaGatewayDoCnpj, type ConfigNotaGateway, consultarInutilizacaoNaNg, InutilizacaoRecusada, NotaGatewayIndisponivel, pedirInutilizacao, type InutilizacaoConsultada } from './client'
import { ambienteLiberado, divergenciaDeAmbiente, FORA_DA_PRODUCAO } from './ambiente'
import { credencialCompleta } from './credencial-tela'
import {
  ACAO_INUTILIZAR, type ContextoInutilizacao, contextoVazio, decidirInutilizacao, ERRO_JA_PEDIDA, ERRO_SEM_CONFIGURACAO, pedidoSemRespostaVenceu,
  podePedirInutilizacao, situacaoInutilizacao, type SituacaoInutilizacao,
  STATUS_NAO_ENVIADA, STATUS_SEM_CONFIGURACAO, validarJustificativa,
} from './inutilizacao'
import { devolucoesDoCnpj } from './devolucao-banco'
import { grupoDaMesmaConta } from './nf-viva'
import { SEM_CNPJ_GRAVADO } from './emissor-da-nota'
import { STATUS_MORTOS } from './status'

type Executor = Pick<typeof db, 'select' | 'insert' | 'update'>

export type UsuarioInutilizacao = {
  id: string
  papel: string
  lojaId: string | null
  gruposAcesso?: readonly string[] | null
  contaId: string | null
}

export type Resultado<T> = { ok: true } & T | { ok: false; erro: string }

// Mesma frase para nota de outra Conta e id inexistente: não revela que o registro existe.
const NAO_ENCONTRADA = 'NF não encontrada'

/** Quem pode pedir (podePedirInutilizacao), no grupo da nota. */
export async function grupoVisivel(tx: Executor, usuario: UsuarioInutilizacao, grupoId: string): Promise<boolean> {
  if (!podePedirInutilizacao(usuario.papel)) return false
  const [grupo] = await tx.select({ id: grupos.id, contaId: grupos.contaId }).from(grupos)
    .where(and(eq(grupos.id, grupoId), usuario.papel === 'admin_geral' ? undefined : eq(grupos.contaId, usuario.contaId ?? '')))
    .limit(1)
  if (!grupo) return false
  const [propria] = usuario.lojaId
    ? await tx.select({ grupoId: lojas.grupoId }).from(lojas).where(eq(lojas.id, usuario.lojaId)).limit(1)
    : []
  return podeVerGrupo({ papel: usuario.papel, gruposAcesso: usuario.gruposAcesso ? [...usuario.gruposAcesso] : null, contaId: usuario.contaId }, propria?.grupoId ?? null, grupo)
}

export type PedidoInutilizacao = {
  inutilizacaoId: string; grupoId: string; cnpjGrupoId: string; idExterno: string; ambiente: string
  serie: string; numeroInicial: number; numeroFinal: number; justificativa: string
  /** Só no pedido de uma NF; o de faixa (#655) não tem nota nem venda. */
  notaId?: string; numeroVenda?: number
}

/** CNPJ (cnpjs_grupo) de onde a nota sai; nulo só fora do escopo (nota sem CNPJ, decidida sem consulta). */
export type EscopoInutilizacao = { cnpjGrupoId: string | null; ambiente: string }

type NotaDaDecisao = ContextoInutilizacao['nota']

/**
 * Contexto da decisão (decidirInutilizacao) para notas do mesmo CNPJ e ambiente, numa ida só ao
 * banco: o pedido passa uma nota, a lista passa as recusadas visíveis, uma ida por CNPJ. O CNPJ
 * vai no where das consultas; sem CNPJ não há escopo e a decisão recusa antes de usar o contexto.
 * O `ltrim` do SQL só pré-filtra candidatos; a comparação que vale é a da regra pura, com
 * semZerosAEsquerda. Da credencial da NG sai só o ambiente, e só se ela está completa (a condição
 * de configNotaGatewayDoCnpj); o token não é decifrado.
 */
export async function contextoDeInutilizacao(
  tx: Pick<typeof db, 'select'>, escopo: EscopoInutilizacao, notas: NotaDaDecisao[],
): Promise<Map<string, ContextoInutilizacao>> {
  if (notas.length === 0) return new Map()
  const cnpjGrupoId = escopo.cnpjGrupoId
  if (cnpjGrupoId === null) return new Map(notas.map(n => [n.id, contextoVazio(n)]))
  const numeros = [...new Set(notas.map(n => semZerosAEsquerda(n.numero)).filter(Boolean))]
  const inteiros = numeros.map(Number).filter(Number.isInteger)
  const vendas = [...new Set(notas.flatMap(n => (n.vendaId ? [n.vendaId] : [])))]
  const doEscopo = and(eq(notasFiscaisSaida.cnpjGrupoId, cnpjGrupoId), eq(notasFiscaisSaida.ambiente, escopo.ambiente))

  const comMesmoNumero = numeros.length === 0 ? [] : await tx.select({
    id: notasFiscaisSaida.id, numero: notasFiscaisSaida.numero, serie: notasFiscaisSaida.serie,
    status: notasFiscaisSaida.status, motivoStatus: notasFiscaisSaida.motivoStatus,
  }).from(notasFiscaisSaida).where(and(doEscopo, inArray(sql`ltrim(${notasFiscaisSaida.numero}, '0')`, numeros)))
  // A NF de devolução é nota de entrada na mesma série do emitente: o número dela também ocupa (#706).
  const devolucoesComMesmoNumero = numeros.length === 0 ? [] : await devolucoesDoCnpj(tx, cnpjGrupoId, escopo.ambiente,
    inArray(sql`ltrim(${notasFiscaisDevolucao.numero}, '0')`, numeros))
  // A venda é uma só e as NFs dela podem estar em CNPJs diferentes: a outra NF viva é da Conta do grupo do CNPJ da nota,
  // sem o CNPJ no where (#628, como ultimaNfDaVenda).
  const [doCnpj] = vendas.length === 0 ? [] : await tx.select({ grupoId: cnpjsGrupo.grupoId }).from(cnpjsGrupo).where(eq(cnpjsGrupo.id, cnpjGrupoId)).limit(1)
  const vivasDasVendas = !doCnpj ? [] : await tx.select({
    id: notasFiscaisSaida.id, vendaId: notasFiscaisSaida.vendaId, numero: notasFiscaisSaida.numero, cnpjGrupoId: notasFiscaisSaida.cnpjGrupoId,
  }).from(notasFiscaisSaida).where(and(inArray(notasFiscaisSaida.vendaId, vendas), eq(notasFiscaisSaida.ambiente, escopo.ambiente),
    notInArray(notasFiscaisSaida.status, STATUS_MORTOS), grupoDaMesmaConta(notasFiscaisSaida.grupoId, doCnpj.grupoId)))
  // Pedido de faixa cobre vários números: traz o que cruza o intervalo das notas, e a regra pura escolhe.
  const pedidos = inteiros.length === 0 ? [] : await tx.select({
    situacao: notasFiscaisSaidaInutilizacoes.situacao, motivoStatus: notasFiscaisSaidaInutilizacoes.motivoStatus, serie: notasFiscaisSaidaInutilizacoes.serie,
    numeroInicial: notasFiscaisSaidaInutilizacoes.numeroInicial, numeroFinal: notasFiscaisSaidaInutilizacoes.numeroFinal, criadoEm: notasFiscaisSaidaInutilizacoes.criadoEm,
  }).from(notasFiscaisSaidaInutilizacoes).where(and(
    eq(notasFiscaisSaidaInutilizacoes.cnpjGrupoId, cnpjGrupoId), eq(notasFiscaisSaidaInutilizacoes.ambiente, escopo.ambiente),
    lte(notasFiscaisSaidaInutilizacoes.numeroInicial, Math.max(...inteiros)), gte(notasFiscaisSaidaInutilizacoes.numeroFinal, Math.min(...inteiros)),
  ))

  const [config] = await tx.select({ ambiente: notagatewayConfig.ambiente, empresaId: notagatewayConfig.empresaId })
    .from(notagatewayConfig).where(eq(notagatewayConfig.cnpjGrupoId, cnpjGrupoId)).limit(1)
  const ambienteDoCnpj = config && credencialCompleta(config) ? config.ambiente : null

  return new Map(notas.map(n => [n.id, {
    nota: n,
    outraNotaVivaDaVenda: vivasDasVendas.find(v => v.vendaId === n.vendaId && v.id !== n.id) ?? null,
    outrasNotas: [...comMesmoNumero, ...devolucoesComMesmoNumero],
    pedidos,
    ambienteDoCnpj,
  }]))
}

/** Confere permissão e a decisão (a mesma da lista) e grava o pedido como pendente, antes de chamar a NG. */
export async function prepararInutilizacao(
  tx: Executor, usuario: UsuarioInutilizacao, notaId: string, justificativaBruta: string,
): Promise<Resultado<{ pedido: PedidoInutilizacao }>> {
  const filtroConta = usuario.papel === 'admin_geral' ? undefined : eq(grupos.contaId, usuario.contaId ?? '')
  const [nota] = await tx.select({
    id: notasFiscaisSaida.id, grupoId: notasFiscaisSaida.grupoId, cnpjGrupoId: notasFiscaisSaida.cnpjGrupoId, vendaId: notasFiscaisSaida.vendaId,
    vendaNumero: notasFiscaisSaida.vendaNumero, idExterno: notasFiscaisSaida.idExterno, ambiente: notasFiscaisSaida.ambiente, status: notasFiscaisSaida.status,
    motivoStatus: notasFiscaisSaida.motivoStatus, numero: notasFiscaisSaida.numero, serie: notasFiscaisSaida.serie,
  }).from(notasFiscaisSaida).innerJoin(grupos, eq(grupos.id, notasFiscaisSaida.grupoId))
    .where(and(eq(notasFiscaisSaida.id, notaId), filtroConta)).limit(1)
  if (!nota || !(await grupoVisivel(tx, usuario, nota.grupoId))) return { ok: false, erro: NAO_ENCONTRADA }
  // O escopo vem do registro, nunca da tela: o CNPJ e o ambiente da própria nota. Sem CNPJ, o contexto sai vazio e a
  // decisão recusa antes, pela mesma ordem da lista.
  const decisao = decidirInutilizacao((await contextoDeInutilizacao(tx, { cnpjGrupoId: nota.cnpjGrupoId, ambiente: nota.ambiente }, [nota])).get(nota.id)!)
  if (decisao.tipo !== 'pode') return { ok: false, erro: decisao.erro }
  // Só 'pode' chega com CNPJ (decidirInutilizacao recusa a nota sem ele): este if estreita o tipo para o pedido.
  const cnpjGrupoId = nota.cnpjGrupoId
  if (!cnpjGrupoId) return { ok: false, erro: SEM_CNPJ_GRAVADO }
  const j = validarJustificativa(justificativaBruta)
  if (!j.ok) return { ok: false, erro: j.erro }

  const [{ n }] = await tx.select({ n: count() }).from(notasFiscaisSaidaInutilizacoes).where(eq(notasFiscaisSaidaInutilizacoes.notaId, nota.id))
  const idExterno = `${nota.idExterno}-inut-${n + 1}`
  // Duas abas pedindo o mesmo número ao mesmo tempo: o índice único parcial barra a segunda.
  const [linha] = await tx.insert(notasFiscaisSaidaInutilizacoes).values({
    notaId: nota.id, grupoId: nota.grupoId, cnpjGrupoId, idExterno, ambiente: nota.ambiente, serie: decisao.serie,
    numeroInicial: decisao.numero, numeroFinal: decisao.numero, justificativa: j.justificativa, pedidaPor: usuario.id,
  }).onConflictDoNothing().returning({ id: notasFiscaisSaidaInutilizacoes.id })
  if (!linha) return { ok: false, erro: ERRO_JA_PEDIDA }
  return { ok: true, pedido: {
    inutilizacaoId: linha.id, grupoId: nota.grupoId, cnpjGrupoId, idExterno, ambiente: nota.ambiente, serie: decisao.serie,
    numeroInicial: decisao.numero, numeroFinal: decisao.numero, justificativa: j.justificativa, notaId: nota.id, numeroVenda: nota.vendaNumero,
  } }
}

/**
 * Grava o que a NG respondeu (recusa do envio ou consulta), sempre com o grupo no where. Só muda a
 * linha ainda pendente: clique e aviso da NG consultam juntos, e a resposta que chega depois não
 * desfaz o resultado já gravado.
 */
export async function gravarResultadoDaInutilizacao(
  tx: Executor, inutilizacao: { id: string; grupoId: string }, r: InutilizacaoConsultada,
): Promise<void> {
  await tx.update(notasFiscaisSaidaInutilizacoes).set({
    status: r.status, situacao: situacaoInutilizacao(r.status), motivoStatus: r.motivoStatus, protocolo: r.protocolo,
    atualizadoEm: sql`now()` as unknown as Date,
  }).where(and(eq(notasFiscaisSaidaInutilizacoes.id, inutilizacao.id), eq(notasFiscaisSaidaInutilizacoes.grupoId, inutilizacao.grupoId),
    eq(notasFiscaisSaidaInutilizacoes.situacao, 'pendente')))
}

/** O que a consulta do resultado lê da linha. */
const COLUNAS_DA_CONSULTA = {
  id: notasFiscaisSaidaInutilizacoes.id, grupoId: notasFiscaisSaidaInutilizacoes.grupoId, cnpjGrupoId: notasFiscaisSaidaInutilizacoes.cnpjGrupoId,
  idExterno: notasFiscaisSaidaInutilizacoes.idExterno,
  ambiente: notasFiscaisSaidaInutilizacoes.ambiente, situacao: notasFiscaisSaidaInutilizacoes.situacao, status: notasFiscaisSaidaInutilizacoes.status,
  motivoStatus: notasFiscaisSaidaInutilizacoes.motivoStatus, protocolo: notasFiscaisSaidaInutilizacoes.protocolo,
  criadoEm: notasFiscaisSaidaInutilizacoes.criadoEm,
}

export type InutilizacaoParaConsultar = Pick<typeof notasFiscaisSaidaInutilizacoes.$inferSelect, keyof typeof COLUNAS_DA_CONSULTA>

/**
 * Linha pelo id externo, sem usuário: só o aviso da NG usa. O grupo e a credencial saem da linha
 * achada, nunca do corpo do aviso (#58); o id externo é UNIQUE (migração 0159).
 */
export async function inutilizacaoPeloIdExterno(tx: Pick<typeof db, 'select'>, idExterno: string) {
  const [linha] = await tx.select(COLUNAS_DA_CONSULTA).from(notasFiscaisSaidaInutilizacoes)
    .where(eq(notasFiscaisSaidaInutilizacoes.idExterno, idExterno)).limit(1)
  return linha ?? null
}

export async function inutilizacaoDoUsuario(tx: Executor, usuario: UsuarioInutilizacao, inutilizacaoId: string) {
  const filtroConta = usuario.papel === 'admin_geral' ? undefined : eq(grupos.contaId, usuario.contaId ?? '')
  const [linha] = await tx.select(COLUNAS_DA_CONSULTA).from(notasFiscaisSaidaInutilizacoes).innerJoin(grupos, eq(grupos.id, notasFiscaisSaidaInutilizacoes.grupoId))
    .where(and(eq(notasFiscaisSaidaInutilizacoes.id, inutilizacaoId), filtroConta)).limit(1)
  if (!linha || !(await grupoVisivel(tx, usuario, linha.grupoId))) return null
  return linha
}

/** Credencial do CNPJ para o ambiente da nota; o teste de banco passa a transação. */
export async function configDoAmbiente(
  cnpjGrupoId: string, ambiente: string, exec: Pick<typeof db, 'select'> = db,
): Promise<{ cfg: ConfigNotaGateway } | { erro: string }> {
  const cfg = await configNotaGatewayDoCnpj(cnpjGrupoId, exec)
  if (!cfg) return { erro: ERRO_SEM_CONFIGURACAO }
  const divergencia = divergenciaDeAmbiente(ambiente, cfg.ambiente, ACAO_INUTILIZAR)
  if (divergencia) return { erro: divergencia }
  return { cfg }
}

/** O que a casca pede de fora; o teste de banco troca a NG, a configuração e a transação. */
export type DependenciasInutilizacao = {
  exec: Pick<typeof db, 'select' | 'insert' | 'update' | 'delete'>
  config: (cnpjGrupoId: string, ambiente: string, exec: DependenciasInutilizacao['exec']) => Promise<{ cfg: ConfigNotaGateway } | { erro: string }>
  enviar: typeof pedirInutilizacao
  vercelEnv: string | undefined
}

const DEPENDENCIAS: DependenciasInutilizacao = { exec: db, config: configDoAmbiente, enviar: pedirInutilizacao, vercelEnv: process.env.VERCEL_ENV }

export const AVISO_SEM_RESPOSTA = 'A Nota Gateway não respondeu. O pedido ficou pendente: confira o resultado mais tarde.'

type ResultadoDoEnvio = 'enviado' | 'sem_resposta' | 'recusado'
type DepsDoEnvio = Pick<DependenciasInutilizacao, 'exec' | 'enviar'>

/**
 * Todo pedido vai ao log com o resultado (C7): só o que o pedido tem, nunca token nem
 * empresaId. A linha do pedido já está gravada quando o log roda: erro no log não desfaz
 * a resposta, vira só console.error.
 */
function registrarPedido(
  exec: DependenciasInutilizacao['exec'], usuarioId: string, pedido: PedidoInutilizacao, resultado: ResultadoDoEnvio, motivo?: string,
): Promise<void> {
  return registrarAcaoSensivelSemFalhar({
    tipo: 'nf_emitida', usuarioId, grupoId: pedido.grupoId,
    detalhe: {
      origem: 'mova', etapa: 'inutilizacao', resultado, ...(motivo ? { motivo } : {}), inutilizacaoId: pedido.inutilizacaoId,
      ...(pedido.notaId ? { notaId: pedido.notaId, numeroVenda: pedido.numeroVenda } : {}),
      ambiente: pedido.ambiente, serie: pedido.serie, numero: pedido.numeroInicial, numeroInicial: pedido.numeroInicial, numeroFinal: pedido.numeroFinal,
    },
  }, exec)
}

/** Pedido gravado que não chegou à NG: fica negado (libera o número ou a faixa) e vai ao log como recusado. */
export async function recusarPedido(
  exec: DependenciasInutilizacao['exec'], usuarioId: string, pedido: PedidoInutilizacao, status: string, motivo: string,
) {
  await gravarResultadoDaInutilizacao(exec, { id: pedido.inutilizacaoId, grupoId: pedido.grupoId }, { status, motivoStatus: motivo, protocolo: null })
  await registrarPedido(exec, usuarioId, pedido, 'recusado', motivo)
  return { ok: false as const, erro: motivo }
}

/** Manda o pedido já gravado à NG; o resultado chega depois, por consultarInutilizacao. Serve à nota e à faixa. */
export async function enviarPedido(
  deps: DepsDoEnvio, usuario: UsuarioInutilizacao, pedido: PedidoInutilizacao, cfg: ConfigNotaGateway,
): Promise<Resultado<{ inutilizacaoId: string; aviso: string | null }>> {
  try {
    await deps.enviar(cfg, pedido)
  } catch (e) {
    // 4xx: a NG não criou o pedido, então o número fica livre para outro. 5xx ou rede: pode ter criado; segue pendente e a consulta decide.
    if (e instanceof InutilizacaoRecusada) return recusarPedido(deps.exec, usuario.id, pedido, 'InutilizacaoNegada', `A Nota Gateway recusou o pedido: ${e.message}`)
    // Só o status HTTP ou o nome do erro, nunca a mensagem (C7).
    console.error(`[inutilizacao] Nota Gateway sem resposta (${e instanceof NotaGatewayIndisponivel ? `HTTP ${e.status}` : e instanceof Error ? e.name : 'erro'})`)
    await registrarPedido(deps.exec, usuario.id, pedido, 'sem_resposta')
    return { ok: true, inutilizacaoId: pedido.inutilizacaoId, aviso: AVISO_SEM_RESPOSTA }
  }
  await registrarPedido(deps.exec, usuario.id, pedido, 'enviado')
  return { ok: true, inutilizacaoId: pedido.inutilizacaoId, aviso: null }
}

/**
 * A falha ao ler a configuração vira recusa, e não pedido pendente sem ter ido à NG (C6). Sem a
 * variável do token, a recusa traz a frase do servidor; nos outros erros (banco), a frase de falha ao ler.
 */
export async function lerConfigDoAmbiente(
  deps: Pick<DependenciasInutilizacao, 'config' | 'exec'>, cnpjGrupoId: string, ambiente: string,
): Promise<{ cfg: ConfigNotaGateway } | { erro: string }> {
  try {
    return await deps.config(cnpjGrupoId, ambiente, deps.exec)
  } catch (e) {
    // A frase da RecusaUsuario é do servidor (variável ausente), não falha de leitura: tentar de novo não resolve.
    if (e instanceof RecusaUsuario) return { erro: e.message }
    console.error('[inutilizacao] falha ao ler a configuração da Nota Gateway:', e instanceof Error ? e.message : e)
    return { erro: 'Não deu para ler a configuração da Nota Gateway desta empresa. Tente de novo.' }
  }
}

/** Pede a inutilização à NG; o resultado chega depois, por consultarInutilizacao. */
export async function inutilizarNumeroDaNota(
  usuario: UsuarioInutilizacao, notaId: string, justificativa: string, deps: DependenciasInutilizacao = DEPENDENCIAS,
): Promise<Resultado<{ inutilizacaoId: string; aviso: string | null }>> {
  const { exec } = deps
  const preparo = await prepararInutilizacao(exec, usuario, notaId, justificativa)
  if (!preparo.ok) return preparo
  const { pedido } = preparo
  const recusar = (status: string, motivo: string) => recusarPedido(exec, usuario.id, pedido, status, motivo)

  const c = await lerConfigDoAmbiente(deps, pedido.cnpjGrupoId, pedido.ambiente)
  if ('erro' in c) return recusar(STATUS_SEM_CONFIGURACAO, c.erro)
  // O cliente da NG também barra produção fora do deploy de produção, mas lançando; aqui vira recusa e o número fica livre (C6).
  if (!ambienteLiberado(c.cfg.ambiente, deps.vercelEnv)) {
    return recusar(STATUS_NAO_ENVIADA, `${FORA_DA_PRODUCAO}. O número continua livre.`)
  }
  return enviarPedido(deps, usuario, pedido, c.cfg)
}

/** O que a consulta do resultado pede de fora; o teste de banco troca a NG, a transação e o relógio. */
export type DependenciasConsulta = Pick<DependenciasInutilizacao, 'exec' | 'config'> & {
  consultar: typeof consultarInutilizacaoNaNg
  agora: () => Date
}

export const DEPENDENCIAS_CONSULTA: DependenciasConsulta = { exec: db, config: configDoAmbiente, consultar: consultarInutilizacaoNaNg, agora: () => new Date() }

export type ResultadoDaConsulta = Resultado<{ situacao: SituacaoInutilizacao; motivoStatus: string | null; protocolo: string | null }>

/**
 * Consulta na NG a inutilização já achada e grava status, motivo e protocolo. Só a pendente
 * vai à NG; a credencial é a do CNPJ da linha. Não confere usuário nem Conta: a linha tem de vir
 * do banco, lida com a Conta (clique) ou pelo id externo (aviso da NG), nunca de entrada do usuário.
 */
export async function consultarResultadoDaLinha(
  linha: InutilizacaoParaConsultar, deps: DependenciasConsulta = DEPENDENCIAS_CONSULTA,
): Promise<ResultadoDaConsulta> {
  if (linha.situacao !== 'pendente') return { ok: true, situacao: linha.situacao, motivoStatus: linha.motivoStatus, protocolo: linha.protocolo }
  if (!linha.cnpjGrupoId) return { ok: false, erro: SEM_CNPJ_GRAVADO }
  const c = await deps.config(linha.cnpjGrupoId, linha.ambiente, deps.exec)
  if ('erro' in c) return { ok: false, erro: c.erro }
  const r = await deps.consultar(c.cfg, linha.idExterno)
  if (!r) {
    if (!pedidoSemRespostaVenceu(linha.criadoEm, deps.agora())) return { ok: true, situacao: 'pendente', motivoStatus: null, protocolo: null }
    const motivo = 'O pedido não chegou à Nota Gateway. Peça a inutilização de novo.'
    await gravarResultadoDaInutilizacao(deps.exec, linha, { status: STATUS_NAO_ENVIADA, motivoStatus: motivo, protocolo: null })
    return { ok: true, situacao: 'negada', motivoStatus: motivo, protocolo: null }
  }
  await gravarResultadoDaInutilizacao(deps.exec, linha, r)
  return { ok: true, situacao: situacaoInutilizacao(r.status), motivoStatus: r.motivoStatus, protocolo: r.protocolo }
}

/** Clique "Consultar resultado": acha a linha com a Conta do usuário e consulta. */
export async function consultarInutilizacao(
  usuario: UsuarioInutilizacao, inutilizacaoId: string, deps: DependenciasConsulta = DEPENDENCIAS_CONSULTA,
): Promise<ResultadoDaConsulta> {
  const linha = await inutilizacaoDoUsuario(deps.exec, usuario, inutilizacaoId)
  if (!linha) return { ok: false, erro: 'Inutilização não encontrada' }
  return consultarResultadoDaLinha(linha, deps)
}

/**
 * Pendentes pedidas antes do limite, de todos os grupos, da mais velha para a mais nova: só a rotina horária
 * (#67) usa, sem usuário. Nada sai daqui para tela; cada linha vai à consulta com a credencial do próprio CNPJ.
 */
export function inutilizacoesPendentesAntesDe(tx: Pick<typeof db, 'select'>, limite: Date): Promise<InutilizacaoParaConsultar[]> {
  return tx.select(COLUNAS_DA_CONSULTA).from(notasFiscaisSaidaInutilizacoes)
    .where(and(eq(notasFiscaisSaidaInutilizacoes.situacao, 'pendente'), lt(notasFiscaisSaidaInutilizacoes.criadoEm, limite)))
    .orderBy(asc(notasFiscaisSaidaInutilizacoes.criadoEm))
}
