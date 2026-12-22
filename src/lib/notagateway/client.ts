import { db } from '@/lib/db'
import { notagatewayConfig } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { ambienteDaNg, ambienteLiberado, ForaDaProducao } from './ambiente'
import type { EmitenteDanfe } from './emitente-danfe'
import { credencialCompleta } from './credencial-tela'
import { serieEUfDaEmpresa, ufDaEmpresaLida } from './inutilizacao'
import { FRASE_CADASTRO_NAO_LIDO, type RegimeDoIcms } from './avisos-cadastro'
import { emissaoParaGravar, FRASE_EMPRESA_COM_PRODUCAO, FRASE_NUMERACAO_MUDOU, FRASE_OUTRA_EMPRESA, FRASE_PRODUCAO_SO_NA_PRODUCAO, CHAVE_DO_AMBIENTE, mesmaNumeracao, numeracaoDaEmpresa, type Barreira, type Numeracao } from './numeracao'
import { somenteDigitos } from '@/lib/grupo-cnpj'
import { ehObjeto } from '@/lib/objeto'
import { codigoDocumentado, codigosDaRecusa } from './recusa'
import { mesmoIdDaEmpresaNg } from './id-empresa'
import { tokenDaNotaGateway } from './token'
import { RecusaUsuario } from '@/lib/resultado-action'

/**
 * Cliente HTTP da Nota Gateway (API v2). O token é um só, da conta do MOVA, na variável
 * `NOTAGATEWAY_TOKEN` (ADR-0010, "Situação em 2026-12-12"); de cada CNPJ são a empresa e o
 * ambiente, na linha de `notagateway_config`.
 *
 * A emissão é assíncrona: o POST devolve 200 sem corpo útil e a SEFAZ responde
 * segundos depois, lida pelo GET com o NOSSO id.
 */

const API = 'https://api.notagateway.com.br/v2'

export type ConfigNotaGateway = {
  token: string
  empresaId: string
  ambiente: 'Homologacao' | 'Producao'
}

type LinhaDaConfig = typeof notagatewayConfig.$inferSelect

function configDaLinha(cfg: LinhaDaConfig | undefined): ConfigNotaGateway | null {
  if (!cfg || !credencialCompleta(cfg)) return null
  return {
    token: tokenDaNotaGateway(),
    empresaId: cfg.empresaId!,
    ambiente: ambienteDaNg(cfg.ambiente),
  }
}

/**
 * Config do CNPJ que emite. O id tem de sair de registro lido no servidor (moto pelo join com a
 * Conta, ou NF lida com o filtro da Conta).
 */
export async function configNotaGatewayDoCnpj(cnpjGrupoId: string, exec: Pick<typeof db, 'select'> = db): Promise<ConfigNotaGateway | null> {
  const [cfg] = await exec.select().from(notagatewayConfig).where(eq(notagatewayConfig.cnpjGrupoId, cnpjGrupoId)).limit(1)
  return configDaLinha(cfg)
}

async function chamar(cfg: ConfigNotaGateway, method: 'GET' | 'POST' | 'DELETE', caminho: string, corpo?: unknown, signal?: AbortSignal) {
  if (!ambienteLiberado(cfg.ambiente, process.env.VERCEL_ENV)) {
    throw new ForaDaProducao()
  }
  const res = await fetch(`${API}${caminho}`, {
    method,
    headers: {
      Authorization: `Basic ${cfg.token}`,
      Accept: 'application/json',
      // A doc do cancelamento (DELETE) pede Content-Type mesmo sem corpo.
      ...(corpo || method === 'DELETE' ? { 'Content-Type': 'application/json' } : {}),
    },
    body: corpo ? JSON.stringify(corpo) : undefined,
    cache: 'no-store',
    signal,
  })
  const texto = await res.text()
  let json: unknown = null
  try { json = texto ? JSON.parse(texto) : null } catch { /* corpo não-JSON */ }
  return { status: res.status, json, texto }
}

/** Só a lista da API (`[{ codigo, mensagem }]`) chega à tela; outro corpo pode ecoar empresaId ou caminho (#607). */
function mensagensDaLista(json: unknown): string | undefined {
  if (!Array.isArray(json)) return undefined
  const msgs = json.map((e: { mensagem?: string }) => e?.mensagem).filter(Boolean)
  return msgs.length ? msgs.join('; ') : undefined
}

/**
 * A NG responde "não encontrada" com 400 e o código NFe0001, não com 404. Outro status com o
 * mesmo código não prova nada: o descarte liberaria o número de algo que pode existir lá.
 */
function naoEncontradaNaNg(r: { status: number; json: unknown }): boolean {
  return r.status === 400 && Array.isArray(r.json) && r.json.some((e: { codigo?: string }) => e?.codigo === 'NFe0001')
}

/** Só os códigos que a tela lê, como " (Código: GW7324)": o corpo pode ecoar outros ids, como o da empresa. */
const codigosQueATelaLe = (texto: string): string =>
  [...new Set(codigosDaRecusa(texto).filter(codigoDocumentado))].map(c => ` (Código: ${c})`).join('')

/** Motivo para a tela e para o que se grava: a lista, ou o status com os códigos que a tela lê (#607). */
const motivoDaNg = (json: unknown, status: number, texto: string): string =>
  mensagensDaLista(json) ?? `HTTP ${status}${codigosQueATelaLe(texto)}`

/** 5xx: a API não diz se a nota chegou; o status vai no título e a lista, se houver, depois. */
function erroInternoDaNg(status: number, json: unknown): string {
  const lista = mensagensDaLista(json)
  return `Nota Gateway com erro interno (${status})${lista ? `: ${lista}` : ''}`
}

/** 4xx: a API recusou e a nota não existe — pode tentar de novo com id novo. */
export class NfeRecusada extends Error {}

export async function enviarNfe(cfg: ConfigNotaGateway, payload: unknown): Promise<void> {
  const r = await chamar(cfg, 'POST', `/empresas/${cfg.empresaId}/nf-e`, payload)
  if (r.status >= 400 && r.status < 500) throw new NfeRecusada(`Nota Gateway recusou a nota: ${motivoDaNg(r.json, r.status, r.texto)}`)
  // 5xx não diz se a nota foi recebida: quem chama mantém "Enviando" e consulta.
  if (r.status >= 500) throw new Error(erroInternoDaNg(r.status, r.json))
}

/** 4xx no pedido de cancelamento: a API não aceitou. A consulta diz em que pé a nota ficou. */
export class CancelamentoRecusado extends Error {}

/**
 * Pede o cancelamento. Assíncrono como a emissão: 200 só diz que o pedido
 * entrou; Cancelada ou CancelamentoNegado chegam pela consulta. Pode ser
 * reenviado depois de recusa ou timeout (resposta da Nota Gateway, #66).
 */
export async function cancelarNfe(cfg: ConfigNotaGateway, idExterno: string): Promise<void> {
  const r = await chamar(cfg, 'DELETE', `/empresas/${cfg.empresaId}/nf-e/${encodeURIComponent(idExterno)}`)
  if (r.status >= 400 && r.status < 500) throw new CancelamentoRecusado(motivoDaNg(r.json, r.status, r.texto))
  if (r.status >= 500) throw new Error(erroInternoDaNg(r.status, r.json))
}

export type NfeConsultada = {
  status: string
  motivoStatus: string | null
  statusSefaz: string | null
  numero: string | null
  serie: string | null
  chave: string | null
  protocolo: string | null
  linkDanfe: string | null
  linkXml: string | null
  /** ISO; vazio na nota negada, inclusive depois do cancelamento lógico. */
  dataAutorizacao: string | null
  dataUltimaAlteracao: string | null
}

// A doc traz ISO com Z; formato que não vira data conta como ausente, para não
// derrubar a gravação do resto do retorno.
function dataIso(valor: unknown): string | null {
  return typeof valor === 'string' && !Number.isNaN(Date.parse(valor)) ? valor : null
}

/**
 * null = a API ainda não conhece esse id (acabou de ser enviado). No modo
 * estrito, só o "não encontrada" da Nota Gateway conta: para descartar uma
 * tentativa (#88), um 404 sem o código não prova que a nota não existe.
 */
export async function consultarNfe(cfg: ConfigNotaGateway, idExterno: string, { estrito = false }: { estrito?: boolean } = {}): Promise<NfeConsultada | null> {
  const r = await chamar(cfg, 'GET', `/empresas/${cfg.empresaId}/nf-e/${encodeURIComponent(idExterno)}`)
  if (naoEncontradaNaNg(r) || (r.status === 404 && !estrito)) return null
  if (r.status >= 400) throw new Error(`Falha ao consultar a nota: ${motivoDaNg(r.json, r.status, r.texto)}`)
  const n = r.json as Record<string, any>
  return {
    status: String(n?.status ?? 'Processando'),
    motivoStatus: n?.motivoStatus ?? null,
    statusSefaz: n?.statusSefaz ?? null,
    numero: n?.numero != null ? String(n.numero) : null,
    serie: n?.serie != null ? String(n.serie) : null,
    chave: n?.chaveAcesso ?? null,
    protocolo: n?.protocolo?.numero ?? null,
    linkDanfe: n?.linkDanfe || null,
    linkXml: n?.linkDownloadXml || null,
    dataAutorizacao: dataIso(n?.dataAutorizacao),
    dataUltimaAlteracao: dataIso(n?.dataUltimaAlteracao),
  }
}

/**
 * Consultar Empresa: a única leitura do cadastro do emitente (https://docs.notagateway.com.br/v2/reference/consultar-empresa).
 * Erro só com o status: a resposta traz o empresaId.
 */
async function consultarEmpresa(cfg: ConfigNotaGateway, signal?: AbortSignal): Promise<unknown> {
  const r = await chamar(cfg, 'GET', `/empresas/${encodeURIComponent(cfg.empresaId)}`, undefined, signal)
  if (r.status >= 400) throw new Error(`Consultar Empresa respondeu HTTP ${r.status}`)
  return r.json
}

/** `optanteSimplesNacional` como a NG o disse: campo ausente ou de outro tipo vira null (a doc não diz se ele pode faltar). */
const optanteLido = (empresa: { optanteSimplesNacional?: unknown } | null): boolean | null =>
  typeof empresa?.optanteSimplesNacional === 'boolean' ? empresa.optanteSimplesNacional : null

/**
 * UF do emitente como a API tem cadastrada (decide operação interna x interestadual) e o regime dela, na mesma consulta.
 * O regime só diz CST ou CSOSN quando a NG diz se a empresa é do Simples: sem a resposta, `regime` é null e a tela não avisa (#843).
 */
export async function ufERegimeDaEmpresa(cfg: ConfigNotaGateway): Promise<{ uf: string; regime: RegimeDoIcms | null }> {
  const empresa = (await consultarEmpresa(cfg)) as ({ endereco?: { uf?: unknown } } & { optanteSimplesNacional?: unknown }) | null
  const uf = empresa?.endereco?.uf
  if (!uf) throw new RecusaUsuario('A empresa na Nota Gateway está sem UF no endereço')
  const optante = optanteLido(empresa)
  return { uf: String(uf), regime: optante === null ? null : optante ? 'simples' : 'normal' }
}

/** UF do emitente como a API tem cadastrada — decide operação interna x interestadual. */
export const ufDaEmpresa = async (cfg: ConfigNotaGateway): Promise<string> => (await ufERegimeDaEmpresa(cfg)).uf

/** Série de NF-e do ambiente da credencial e UF do emitente (#655), numa só consulta. */
export async function serieEUfDaEmpresaNaNg(cfg: ConfigNotaGateway): Promise<{ serie: string; uf: string }> {
  const dados = serieEUfDaEmpresa(await consultarEmpresa(cfg), cfg.ambiente)
  if (!dados) throw new Error('Consultar Empresa sem a série de NF-e do ambiente ou sem UF')
  return dados
}

/** Campo ausente ou de outro tipo vira null: a doc não diz se os campos podem faltar. */
export type CadastroDaEmpresaNg = {
  cnpj: string
  status: string | null
  dadosObrigatoriosPreenchidos: boolean | null
  optanteSimplesNacional: boolean | null
  /** Série e próximo número de cada ambiente; null = "não configurada" (ver `numeracaoDaEmpresa`). */
  numeracao: Record<ConfigNotaGateway['ambiente'], Numeracao | null>
}

/**
 * Leitura do painel do CNPJ, ao abrir, e dos salvares de credencial e de regra: CNPJ, situação, regime e numeração da NF-e saem da mesma consulta.
 * Com tempo limite (`TEMPO_LIMITE_DA_CONSULTA_MS`): sem resposta, lança `TimeoutError`.
 * DANFE e carta usam `dadosDaEmpresaNaNg`. Erro só com o status: a resposta traz o empresaId.
 * https://docs.notagateway.com.br/v2/reference/consultar-empresa
 */
export async function cadastroDaEmpresaNaNg(cfg: ConfigNotaGateway, tempoLimiteMs = TEMPO_LIMITE_DA_CONSULTA_MS): Promise<CadastroDaEmpresaNg> {
  const j = ((await consultarEmpresa(cfg, AbortSignal.timeout(tempoLimiteMs))) ?? {}) as Record<string, unknown>
  if (typeof j.cnpj !== 'string' || !j.cnpj) throw new Error('Consultar Empresa sem CNPJ na resposta')
  return {
    cnpj: j.cnpj,
    status: typeof j.status === 'string' ? j.status : null,
    dadosObrigatoriosPreenchidos: typeof j.dadosObrigatoriosPreenchidos === 'boolean' ? j.dadosObrigatoriosPreenchidos : null,
    optanteSimplesNacional: optanteLido(j),
    numeracao: numeracaoDaEmpresa(j),
  }
}

/**
 * Cadastro do emitente na NG (Consultar Empresa, #428): vai desenhado na imagem da logo.
 * Erro só com o status: a resposta traz o empresaId.
 * https://docs.notagateway.com.br/v2/reference/consultar-empresa
 */
export async function dadosDaEmpresaNaNg(cfg: ConfigNotaGateway): Promise<Omit<EmitenteDanfe, 'site'> & { inscricaoEstadual: string | null }> {
  const j = ((await consultarEmpresa(cfg)) ?? {}) as Record<string, any>
  const e = (j.endereco ?? {}) as Record<string, any>
  const texto = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  if (!texto(j.cnpj) || !texto(j.razaoSocial)) throw new Error('Consultar Empresa sem CNPJ ou razão social')
  return {
    razaoSocial: texto(j.razaoSocial)!, cnpj: texto(j.cnpj)!,
    logradouro: texto(e.logradouro), numero: texto(e.numero), complemento: texto(e.complemento),
    bairro: texto(e.bairro), cep: texto(e.cep), cidade: texto(e.cidade), uf: texto(e.uf),
    telefone: texto(j.telefoneComercial), email: texto(j.email), inscricaoEstadual: texto(j.inscricaoEstadual),
  }
}

/** 4xx no envio da carta de correção: a API não aceitou e a carta não existe lá. */
export class CartaRecusada extends Error {}

/**
 * Envia a carta de correção (#187). A doc devolve 200 com `{}`: o resultado da
 * SEFAZ chega pela consulta, como na emissão. Quem chama garante que o ambiente
 * do grupo é o da nota.
 */
export async function enviarCartaCorrecao(
  cfg: ConfigNotaGateway,
  carta: { idExterno: string; numero: number; correcao: string; chaveNfe: string },
): Promise<void> {
  const r = await chamar(cfg, 'POST', `/empresas/${cfg.empresaId}/nf-e/cartaCorrecao`, {
    id: carta.idExterno,
    ambienteEmissao: cfg.ambiente,
    numero: carta.numero,
    correcao: carta.correcao,
    nfe: { chaveAcesso: carta.chaveNfe },
  })
  if (r.status >= 400 && r.status < 500) throw new CartaRecusada(motivoDaNg(r.json, r.status, r.texto))
  if (r.status >= 500) throw new Error(erroInternoDaNg(r.status, r.json))
}

export type CartaConsultada = {
  status: string
  motivoStatus: string | null
  protocolo: string | null
  /** Texto legal que a NG devolve na consulta; o PDF da carta (#396) o imprime. */
  condicoesUso: string | null
  chaveAcesso: string | null
  dataCriacao: string | null
}

/** null = a API ainda não conhece esse id. */
export async function consultarCartaCorrecao(cfg: ConfigNotaGateway, idExterno: string): Promise<CartaConsultada | null> {
  const r = await chamar(cfg, 'GET', `/empresas/${cfg.empresaId}/nf-e/cartaCorrecao/${encodeURIComponent(idExterno)}`)
  if (naoEncontradaNaNg(r)) return null
  if (r.status >= 400) throw new Error(`Falha ao consultar a carta de correção: ${motivoDaNg(r.json, r.status, r.texto)}`)
  const c = r.json as Record<string, any>
  return {
    status: String(c?.status ?? 'Processando'),
    motivoStatus: c?.motivoStatus ?? null,
    protocolo: c?.protocoloAutorizacao ?? null,
    condicoesUso: typeof c?.condicoesUso === 'string' && c.condicoesUso.trim() ? c.condicoesUso : null,
    chaveAcesso: typeof c?.nfe?.chaveAcesso === 'string' && c.nfe.chaveAcesso.trim() ? c.nfe.chaveAcesso : null,
    dataCriacao: dataIso(c?.dataCriacao),
  }
}

/** XML do evento registrado na SEFAZ; a API não dá link público nem PDF da carta. */
export async function xmlCartaCorrecao(cfg: ConfigNotaGateway, idExterno: string): Promise<string> {
  const r = await chamar(cfg, 'GET', `/empresas/${cfg.empresaId}/nf-e/cartaCorrecao/${encodeURIComponent(idExterno)}/xml`)
  if (r.status >= 400) throw new Error(`Falha ao baixar o XML da carta de correção: ${motivoDaNg(r.json, r.status, r.texto)}`)
  return r.texto
}

export class InutilizacaoRecusada extends Error {}

/**
 * Só as mensagens de uma lista no formato documentado `[{ codigo, mensagem }]`, com teto;
 * sem lista, só o status. Vai para motivo_status, tela e log (#597): o corpo cru de um 4xx
 * fora da doc pode ecoar o caminho com o empresaId.
 */
function mensagensDocumentadas(json: unknown, status: number): string {
  const mensagens = Array.isArray(json)
    ? json.map((e: { mensagem?: unknown }) => e?.mensagem).filter((m): m is string => typeof m === 'string' && m.trim() !== '')
    : []
  return mensagens.length ? mensagens.join('; ').slice(0, 300) : `HTTP ${status}`
}

/** 5xx: a NG não disse se criou o pedido. Só o status sai daqui; o corpo não vai para log nem tela (#597). */
export class NotaGatewayIndisponivel extends Error {
  constructor(readonly status: number) {
    super(`Nota Gateway com erro interno (${status})`)
  }
}

/**
 * Pede a inutilização da faixa (#504). Como na emissão, o 200 só confirma o
 * pedido: o resultado da SEFAZ chega pela consulta. Quem chama garante que o
 * ambiente do grupo é o da nota.
 */
export async function pedirInutilizacao(
  cfg: ConfigNotaGateway,
  p: { idExterno: string; serie: string; numeroInicial: number; numeroFinal: number; justificativa: string },
): Promise<void> {
  const r = await chamar(cfg, 'POST', `/empresas/${cfg.empresaId}/nf-e/inutilizacao`, {
    id: p.idExterno,
    ambienteEmissao: cfg.ambiente,
    serie: p.serie,
    numeroInicial: p.numeroInicial,
    numeroFinal: p.numeroFinal,
    justificativa: p.justificativa,
  })
  if (r.status >= 400 && r.status < 500) throw new InutilizacaoRecusada(mensagensDocumentadas(r.json, r.status))
  if (r.status >= 500) throw new NotaGatewayIndisponivel(r.status)
}

export type InutilizacaoConsultada = { status: string; motivoStatus: string | null; protocolo: string | null }

/**
 * Tempo limite das chamadas que desistem: a consulta da inutilização, da qual a rotina de hora em hora (#67) depende para não ficar presa
 * até o fim da função; a do cadastro da empresa, que o painel do CNPJ dispara ao abrir e que, sem limite, seguraria o "Salvar" seguinte na
 * fila de Server Actions do Next; e, na gravação da numeração (`gravarNumeracaoNaNg`), o GET, o POST do cadastro e a releitura. Desistir e
 * consultar de novo é seguro: o GET não muda nada na NG. O POST da numeração também desiste, porque ali a releitura decide se a NG gravou
 * (sem certeza, o resultado é `sem_resposta`). Os outros POST e DELETE não têm (sem resposta, não se sabe se a NG recebeu), nem as leituras
 * da empresa da emissão e do DANFE: a emissão segue como estava.
 */
const TEMPO_LIMITE_DA_CONSULTA_MS = 15_000

/**
 * null = a API ainda não conhece esse id. Só o "não encontrada" da Nota Gateway (400 com NFe0001, como na carta) conta: a doc
 * da consulta não lista 404, e tomar um 404 qualquer por "pedido que a NG não conhece" gravaria negada e liberaria o número
 * de uma inutilização que pode existir lá. Sem resposta no tempo limite, lança `TimeoutError`.
 */
export async function consultarInutilizacaoNaNg(
  cfg: ConfigNotaGateway, idExterno: string, tempoLimiteMs = TEMPO_LIMITE_DA_CONSULTA_MS,
): Promise<InutilizacaoConsultada | null> {
  const caminho = `/empresas/${cfg.empresaId}/nf-e/inutilizacao/${encodeURIComponent(idExterno)}`
  const r = await chamar(cfg, 'GET', caminho, undefined, AbortSignal.timeout(tempoLimiteMs))
  if (naoEncontradaNaNg(r)) return null
  if (r.status >= 400) throw new Error(`Falha ao consultar a inutilização: ${mensagensDocumentadas(r.json, r.status)}`)
  const c = r.json as Record<string, any>
  return {
    status: String(c?.status ?? 'Processando'),
    motivoStatus: c?.motivoStatus ?? null,
    protocolo: c?.protocoloAutorizacao ?? null,
  }
}

/** O que a gravação pede ao client: o CNPJ do grupo (só dígitos, que a NG tem de repetir), o ambiente e a numeração nova, e a que a tela mostrou. */
export type PedidoDeNumeracao = {
  cnpj: string
  ambiente: ConfigNotaGateway['ambiente']
  serie: string
  proximoNumero: number
  esperado: Numeracao | null
}

/** O que o banco confere depois do GET e antes do POST: devolve a recusa ou as frases a confirmar, ou null para seguir. Erro lançado aqui sai sem POST. */
export type AntesDeEnviar = (lido: { atual: Numeracao | null; uf: string | null }) => Promise<Barreira | null>

export type GravacaoNaNg =
  | { tipo: 'barrada'; barreira: Barreira }
  /** A NG já tinha esta numeração: nada a gravar, nem log. */
  | { tipo: 'igual'; numeracao: Numeracao }
  /** Relido = pedido. */
  | { tipo: 'gravada'; numeracao: Numeracao }
  /** POST 4xx, menos o 408: a NG não aceitou e não mudou nada. */
  | { tipo: 'recusada_pela_ng' }
  /** Não se sabe se a NG gravou: o POST pode chegar depois. */
  | { tipo: 'sem_resposta' }

const barrada = (barreira: Barreira): GravacaoNaNg => ({ tipo: 'barrada', barreira })

/**
 * Grava série e próximo número de UM ambiente da empresa na NG: GET, troca só aquele ambiente, POST do objeto inteiro e releitura.
 * Encerra tudo o que toca o objeto da empresa: nada dele sai daqui, nem em retorno, nem em erro, nem em log.
 * https://docs.notagateway.com.br/v2/reference/incluiralterar-empresa
 *
 * A trava de ambiente fica aqui dentro, e não em quem chama, para nenhum chamador contorná-la: staging e preview usam o mesmo token da
 * produção, e o corpo leva os DOIS ambientes, então uma credencial em homologação reescreveria o contador de produção.
 */
export async function gravarNumeracaoNaNg(cfg: ConfigNotaGateway, p: PedidoDeNumeracao, antesDeEnviar: AntesDeEnviar, tempoLimiteMs = TEMPO_LIMITE_DA_CONSULTA_MS): Promise<GravacaoNaNg> {
  const vercelEnv = process.env.VERCEL_ENV
  if (!ambienteLiberado(p.ambiente, vercelEnv)) return barrada({ erro: FRASE_PRODUCAO_SO_NA_PRODUCAO })

  let empresa: Record<string, unknown>
  try {
    const lida = await consultarEmpresa(cfg, AbortSignal.timeout(tempoLimiteMs))
    if (!ehObjeto(lida)) throw new Error('Consultar Empresa sem objeto')
    empresa = lida
  } catch (e) {
    if (e instanceof ForaDaProducao) throw e
    console.error('[numeracao] Consultar Empresa falhou:', e instanceof Error ? e.name : 'erro desconhecido')
    return barrada({ erro: FRASE_CADASTRO_NAO_LIDO })
  }
  // `id` presente e igual ao da credencial: sem ele o POST poderia criar outra empresa, em vez de alterar esta.
  const daEmpresa = typeof empresa.cnpj === 'string' && somenteDigitos(empresa.cnpj) === somenteDigitos(p.cnpj) && mesmoIdDaEmpresaNg(empresa.id, cfg.empresaId)
  if (!daEmpresa) return barrada({ erro: FRASE_OUTRA_EMPRESA })
  const emissao = emissaoParaGravar(empresa, p.ambiente)
  if (!emissao) return barrada({ erro: FRASE_CADASTRO_NAO_LIDO })
  if (!ambienteLiberado('Producao', vercelEnv) && emissao.temProducao) return barrada({ erro: FRASE_EMPRESA_COM_PRODUCAO })
  if (!mesmaNumeracao(p.esperado, emissao.atual)) return barrada({ erro: FRASE_NUMERACAO_MUDOU, atual: emissao.atual })
  const pedida = { serie: p.serie, proximoNumero: p.proximoNumero }
  if (mesmaNumeracao(pedida, emissao.atual)) return { tipo: 'igual', numeracao: pedida }
  const barreira = await antesDeEnviar({ atual: emissao.atual, uf: ufDaEmpresaLida(empresa) })
  if (barreira) return barrada(barreira)

  const chave = CHAVE_DO_AMBIENTE[p.ambiente]
  const corpo = { ...empresa, emissaoNFeProduto: { ...emissao.bloco, [chave]: { ...(emissao.bloco[chave] as object | undefined), serieNFe: p.serie, sequencialNFe: p.proximoNumero } } }
  // Um POST só, nunca repetido sozinho. A resposta (traz o `empresaId`) não é lida: o que vale é a releitura.
  let status: number | null = null
  try {
    status = (await chamar(cfg, 'POST', '/empresas', corpo, AbortSignal.timeout(tempoLimiteMs))).status
  } catch (e) {
    console.error('[numeracao] POST da empresa sem resposta:', e instanceof Error ? e.name : 'erro desconhecido')
  }
  // 408 é tempo esgotado no caminho (um proxy, por exemplo): não prova que a NG deixou de receber o POST, e a releitura decide, como no 5xx.
  if (status !== null && status >= 400 && status < 500 && status !== 408) return { tipo: 'recusada_pela_ng' }

  let relida: Numeracao | null = null
  try {
    relida = numeracaoDaEmpresa(await consultarEmpresa(cfg, AbortSignal.timeout(tempoLimiteMs)))[p.ambiente]
  } catch (e) {
    console.error('[numeracao] releitura da empresa falhou:', e instanceof Error ? e.name : 'erro desconhecido')
  }
  return mesmaNumeracao(pedida, relida) ? { tipo: 'gravada', numeracao: pedida } : { tipo: 'sem_resposta' }
}
