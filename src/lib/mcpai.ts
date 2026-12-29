import { setTimeout as esperar } from 'node:timers/promises'
import { agruparEmFaturas, type Fatura, type FaturaBruta, type LancamentoBruto } from './cartao-fatura'
import { soDigitosDoc } from './documento'
import { acharCnpjNaLista } from './grupo-cnpj'
import { credencialMcpPeloGrupoId } from './mcpai-credencial'
import { contaEntraNoPix, type LiberacaoPix } from './pix-contas-liberadas'
import { FALHA_AO_ROTULAR, montarRotulos, type ContaDaChave, type RotuloConta } from './rotulos-contas-mcp'
import { idsContasLiberadas, saidaEntraNaDespesa, type ContaLiberadaDespesa } from './despesa-contas-liberadas'
import { lerTodasAsPaginas, vaziaSuspeita, type BuscaPagina } from './paginacao-mcpai'

// Saldo "não tempo real" é o da última sincronização da API clássica do Open Finance:
// o provedor o marca com realtime: false e diz quando foi atualizado.
type SaldoConta =
  | { valor: string; tempoReal: true; atualizadoEm: null }
  | { valor: string; tempoReal: false; atualizadoEm: string }

export type ContaBancaria = {
  id: string
  banco: string
  tipo: 'corrente'
  // O número como o banco manda; no fluxo por conta (#634, PR7) só "final 1234", nunca o número inteiro.
  numero: string
  // null = saldo indisponível no momento. NUNCA usamos o balance do
  // list_accounts como fallback: para o Sicoob ele oscila para um valor lixo
  // negativo (líquido de aplicação automática), então preferimos "indisponível"
  // a mostrar um número errado.
  saldo: SaldoConta | null
}

// Conta de outro titular que a tela mostra fora do total: a de outro CNPJ cadastrada no grupo (#577) ou, no fluxo por conta (#634, PR7), qualquer
// uma da URL do grupo. O list_accounts não traz o nome do titular, só o documento (CNPJ ou CPF de sócio), e nem sempre: null = o banco não informou o titular (#918).
export type ContaDeOutroTitular = ContaBancaria & { titularDocumento: string | null }

type ResultadoSaldos =
  | { ok: true; contas: ContaBancaria[]; contasDeOutroCnpj: ContaDeOutroTitular[] }
  | { ok: false; erro: string }

/**
 * Cada CNPJ conectado é um "item" próprio no mcp.ai, e o list_accounts devolve
 * TODOS eles de uma vez — as contas da BH vêm junto com as do Sul de Minas.
 * Comparar por dígitos porque o cadastro do grupo pode vir sem pontuação
 * enquanto o mcp.ai devolve formatado.
 */
export function mesmoCnpj(a: string | null | undefined, b: string | null | undefined): boolean {
  const so = (v: string | null | undefined) => (v ?? '').replace(/\D/g, '')
  const x = so(a)
  return x.length > 0 && x === so(b)
}

/**
 * A conta da URL é lida pelo sync de PIX ou de Despesas? Poupança nunca. Do CNPJ do grupo (o ÚNICO ativo, `cnpjUnico`, vazio com
 * 0 ou 2 ou mais, #634), sempre; de outro CNPJ, só com id liberado E chave própria (`contaEntraNoPix`). Em Despesas o id liberado
 * vale só como id da CONTA: sem `itemId`, a via da credencial do PIX (todas as correntes da conexão) não se aplica.
 * Quais dessas contas interessam a cada módulo é decisão dele depois: ver bancoEntraNoPix() e saidaEntraNaDespesa().
 */
export function contaLidaNoSync(
  c: { id: string; item_id?: string; subtype?: string; taxNumber?: string },
  o: { origem: 'pix' | 'despesas'; cnpjUnico: string; liberacao: LiberacaoPix },
): boolean {
  return c.subtype !== 'SAVINGS_ACCOUNT'
    && contaEntraNoPix(
      { id: c.id, itemId: o.origem === 'pix' ? c.item_id : undefined, subtype: c.subtype, doCnpjDoGrupo: mesmoCnpj(c.taxNumber, o.cnpjUnico) },
      o.liberacao,
    )
}

// Bancos e Cartões (#634): a conta é do grupo se o titular é qualquer CNPJ ATIVO dele em `cnpjs_grupo` (ADR-0026). PIX e
// Despesas comparam com `mesmoCnpj(..., grupo.cnpj)` de propósito, e o `cnpj` que chega é o ÚNICO CNPJ ativo do grupo (vazio com
// 0 ou 2 ou mais): com vários CNPJs só entra a conta escolhida por id; trocar por esta lista faria toda conta de CNPJ do grupo
// entrar sozinha neles.
type CnpjDoGrupo = { cnpj: string; ativo: boolean }
type GrupoDaTela = { id: string; cnpjs: readonly CnpjDoGrupo[] }
function titularDoGrupo(taxNumber: string | null | undefined, cnpjs: readonly CnpjDoGrupo[]): boolean {
  return acharCnpjNaLista(cnpjs.filter(c => c.ativo), taxNumber) !== null
}

type RespostaMcp = {
  json: { result?: unknown; error?: { message?: string } }
  sessionId: string | null
  bytes: number
}

// Diagnóstico de lentidão (#126): uma linha de log por etapa, escrita assim que a etapa termina.
// Tem de ser por etapa, não um resumo no fim: se a função estoura o limite da Vercel (300 s) o fim
// nunca roda, e o log parcial é justamente o que mostra onde travou. Sem valores, nomes nem ids.
const agora = () => performance.now()
const decorrido = (desde: number) => Math.round(agora() - desde)
function logTempo(campos: Record<string, string | number | boolean>) {
  console.log('[mcpai-tempo]', Object.entries(campos).map(([k, v]) => `${k}=${v}`).join(' '))
}

// Tempos limite só da tela Bancos (#586): sem eles, uma chamada presa travava a página inteira.
// Medidas do [mcpai-tempo] em 05/12: initialize ~0,2 s, list_accounts ~1,8 s, force_sync até ~48 s.
// `saldo` é um prazo só para todas as contas juntas: a espera da vez, o initialize e o get_account_balance
// de cada uma (medido em 29/12: 1 a 1,5 s por conta, então 15 s é folga até umas 25 contas). O force_sync
// roda depois da resposta, então não entra no tempo da tela; o limite dele cobre o maior tempo visto.
const TEMPO_LIMITE_BANCOS = {
  initialize: 5_000,
  listarContas: 10_000,
  saldo: 15_000,
  forcarSync: 50_000,
} as const

// O mcp.ai aceita 2 chamadas por segundo por app da Pluggy (https://banco.mcp.ai/docs, "429 rate limit").
// A doc diz que o estouro vem em `warning`, sem mostrar o formato: por isso é procurado no texto, não num campo só.
const INTERVALO_ENTRE_LEITURAS_DE_SALDO_MS = 500
const AVISO_DE_LIMITE = /\b429\b|rate limit/i

function parseSse(res: Response, texto: string, chamada: string): RespostaMcp['json'] {
  const linha = texto.split('\n').find(l => l.startsWith('data:'))
  if (!linha) {
    // Sem o corpo nem a URL, que é a credencial: só o bastante para saber que tipo de resposta veio.
    const tipo = res.headers.get('content-type')?.split(';')[0] ?? 'ausente'
    logTempo({ etapa: 'sem_sse', chamada, status: res.status, content_type: tipo, bytes: texto.length })
    throw new Error('Resposta do mcp.ai sem payload SSE')
  }
  return JSON.parse(linha.slice('data:'.length).trim())
}

type CorpoMcp = { jsonrpc: '2.0'; id: number; method: string; params?: { name?: string; [campo: string]: unknown } }

/** Número: o limite desta chamada. AbortSignal: um prazo que mais de uma chamada divide. */
type Prazo = number | AbortSignal

// A URL vem de fora, resolvida uma vez por operação a partir do id do grupo
// (`credencialMcpPeloGrupoId`, em mcpai-credencial.ts). Antes era lida da env aqui
// dentro: com uma conta do mcp.ai por empresa, deixar a origem da credencial
// escondida no fundo do módulo faria toda chamada falar com a conta do primeiro
// lojista, independentemente de qual grupo a tela está mostrando.
async function chamarMcp(url: string, sessionId: string | null, body: CorpoMcp, prazo?: Prazo): Promise<RespostaMcp> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Accept': 'application/json, text/event-stream',
  }
  if (sessionId) headers['Mcp-Session-Id'] = sessionId

  const signal = typeof prazo === 'number' ? AbortSignal.timeout(prazo) : prazo
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal })
  const texto = await res.text()
  const json = parseSse(res, texto, body.params?.name ?? body.method)
  return { json, sessionId: res.headers.get('mcp-session-id'), bytes: texto.length }
}

type SessaoMcp = { ok: true; sessionId: string } | { ok: false; erro: string }

/**
 * Abre a sessão MCP (initialize). Devolve a frase de erro pronta para quem chama repassar.
 * A mensagem que o mcp.ai devolve pode trazer a própria URL (a credencial): ela não sai daqui.
 */
async function abrirSessaoMcp(url: string, prazo?: Prazo): Promise<SessaoMcp> {
  const init = await chamarMcp(url, null, {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'moto-chefe', version: '1.0' },
    },
  }, prazo)
  if (init.json.error) return { ok: false, erro: 'Erro ao iniciar sessão com mcp.ai' }
  if (!init.sessionId) return { ok: false, erro: 'mcp.ai não retornou identificador de sessão' }
  return { ok: true, sessionId: init.sessionId }
}

/** `openfinance_list_accounts` de um tipo, cru: quem trata o erro e o formato é listarContasDaUrl. */
function listarContasMcp(url: string, sessionId: string, tipo: 'BANK' | 'CREDIT', tempoLimiteMs?: number): Promise<RespostaMcp> {
  return chamarMcp(url, sessionId, {
    jsonrpc: '2.0',
    id: tipo === 'BANK' ? 2 : 3,
    method: 'tools/call',
    params: { name: 'openfinance_list_accounts', arguments: { type: tipo } },
  }, tempoLimiteMs)
}

type TipoConta = 'BANK' | 'CREDIT'

// Campos do openfinance_list_accounts como os leitores já os liam. Ausente fica ausente (nada é inventado).
type ContaDoMcp = {
  id?: string
  account_id?: string
  item_id?: string
  subtype?: string
  bank?: string | null
  name?: string | null
  marketingName?: string | null
  number: string
  taxNumber?: string
  creditData?: { creditLimit?: string | null; usedAmount?: string | null }
}

/** Conta da URL, sem filtro e sem rótulo: `id` é o da BANK ou o `account_id` do CREDIT. Quem lê decide o resto. */
export type ContaDaUrl = ContaDoMcp & { id: string; tipo: TipoConta }

type FalhaContas =
  | { motivo: 'sessao'; erro: string }
  | { motivo: 'recusa'; tipo: TipoConta; erro: string }
  | { motivo: 'sem_conteudo'; tipo: TipoConta }
  | { motivo: 'json_invalido'; tipo: TipoConta; causa: unknown }

export type ResultadoContasDaUrl = { ok: true; sessionId: string; contas: ContaDaUrl[] } | ({ ok: false } & FalhaContas)

// Uma lista de cada vez, na ordem pedida, e para na primeira falha: respostas simultâneas na mesma sessão chegam
// cruzadas (ver buscarFaturasCartao). A exceção (rede, tempo limite, SSE) sobe; cada leitor tem o próprio catch.
export async function listarContasDaUrl(
  url: string,
  tipos: TipoConta[],
  opcoes: { tempo?: { initialize?: number; lista?: number }; origem?: 'bancos' | 'pix' | 'despesas' } = {},
): Promise<ResultadoContasDaUrl> {
  const { origem, tempo } = opcoes
  const tInit = agora()
  const sessao = await abrirSessaoMcp(url, tempo?.initialize)
  if (origem) logTempo({ origem, etapa: 'initialize', ms: decorrido(tInit) })
  if (!sessao.ok) return { ok: false, motivo: 'sessao', erro: sessao.erro }

  const contas: ContaDaUrl[] = []
  for (const tipo of tipos) {
    const tLista = agora()
    const chamada = await listarContasMcp(url, sessao.sessionId, tipo, tempo?.lista)
    if (origem) logTempo({ origem, etapa: 'listar_contas', ms: decorrido(tLista), bytes: chamada.bytes })
    if (chamada.json.error) {
      return { ok: false, motivo: 'recusa', tipo, erro: 'Erro ao buscar contas no mcp.ai' }
    }
    const texto = (chamada.json.result as { content?: { text?: string }[] } | undefined)?.content?.[0]?.text
    if (!texto) return { ok: false, motivo: 'sem_conteudo', tipo }
    let contasDoTipo: ContaDoMcp[]
    try {
      // `null` lança no acesso a `results` (o `!` é de propósito) e vira json_invalido; PIX e Bancos mostram esse TypeError.
      contasDoTipo = (JSON.parse(texto) as { results?: ContaDoMcp[] } | null)!.results ?? []
    } catch (causa) {
      return { ok: false, motivo: 'json_invalido', tipo, causa }
    }
    for (const c of contasDoTipo) {
      contas.push({ ...c, id: (tipo === 'BANK' ? c.id : c.account_id) ?? '', tipo })
    }
  }
  return { ok: true, sessionId: sessao.sessionId, contas }
}

async function forcarSyncContas(url: string, sessionId: string, ids: string[]): Promise<void> {
  await Promise.all(ids.map(id =>
    chamarMcp(url, sessionId, {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'openfinance_force_sync', arguments: { account_id: id } },
    }, TEMPO_LIMITE_BANCOS.forcarSync).catch(() => {}),
  ))
}

// O aviso de limite é procurado fora de `results`: lá um 429 é saldo, desta ou de outra conta.
function foraDosSaldos(conteudo: string): string {
  try {
    return JSON.stringify(JSON.parse(conteudo), (chave, valor: unknown) => chave === 'results' ? undefined : valor)
  } catch {
    return conteudo
  }
}

type BalanceDaConta = {
  account_id: string
  balance?: { balance?: string | null } | string | null
  realtime?: boolean
  updatedAt?: string | null
}

// Dois formatos: objeto com balance (Open Finance normal) e texto (API clássica).
// Texto só vale com realtime: false explícito, e precisa dizer quando foi atualizado;
// sem isso não há como mostrar a data do aviso, então fica indisponível.
function lerSaldo(r: BalanceDaConta): SaldoConta | null {
  if (typeof r.balance === 'string' && r.realtime !== false) return null
  const valor = typeof r.balance === 'string' ? r.balance : r.balance?.balance
  if (valor == null || valor.trim() === '' || !Number.isFinite(Number(valor))) return null

  if (r.realtime !== false) return { valor, tempoReal: true, atualizadoEm: null }
  if (!r.updatedAt || Number.isNaN(Date.parse(r.updatedAt))) return null
  return { valor, tempoReal: false, atualizadoEm: r.updatedAt }
}

/** `sessaoSemSaldo`: onde vai o force_sync da conta. Só quando o mcp.ai respondeu sem saldo legível e sem aviso de limite. */
type LeituraDeSaldo = { id: string; saldo: SaldoConta | null; sessaoSemSaldo?: string }

async function buscarSaldoDaConta(url: string, conta: ContaDaUrl, prazo: AbortSignal): Promise<LeituraDeSaldo> {
  const t0 = agora()
  const { id } = conta
  // O que o mcp.ai disse ao pedido do saldo, fora os saldos. Só para reconhecer o limite: nunca vai para o log.
  let textoDaResposta = ''
  const semSaldo = (motivo: string, sessaoSemSaldo?: string): LeituraDeSaldo => {
    // No limite, o force_sync só gastaria mais chamadas: a conta sai sem a sessão em que ele iria.
    const noLimite = AVISO_DE_LIMITE.test(textoDaResposta)
    // O nome do rótulo por conta, sem o marketingName: em alguns bancos ele é a agência e a conta.
    logTempo({ origem: 'bancos', etapa: 'saldo_conta', banco: rotuloPorConta(conta).banco, ms: decorrido(t0), motivo: noLimite ? 'limite' : motivo })
    return { id, saldo: null, sessaoSemSaldo: noLimite ? undefined : sessaoSemSaldo }
  }

  try {
    // Sessão própria: respostas simultâneas na mesma sessão chegam trocadas (ver buscarFaturasCartao).
    const sessao = await abrirSessaoMcp(url, prazo)
    if (!sessao.ok) return semSaldo('sessao')

    const chamada = await chamarMcp(url, sessao.sessionId, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'openfinance_get_account_balance',
        arguments: { account_ids: [id] },
      },
    }, prazo)
    const result = chamada.json.result as { content?: { text?: string }[] } | undefined
    const conteudo = result?.content?.[0]?.text
    textoDaResposta = chamada.json.error?.message ?? foraDosSaldos(conteudo ?? '')
    if (chamada.json.error) return semSaldo('recusa', sessao.sessionId)

    const payload = conteudo ? JSON.parse(conteudo) as { results?: BalanceDaConta[] } : undefined
    const daConta = payload?.results?.find(r => r.account_id === id)
    const saldo = daConta ? lerSaldo(daConta) : null
    return saldo ? { id, saldo } : semSaldo('sem_saldo', sessao.sessionId)
  } catch (e) {
    return semSaldo(e instanceof Error ? e.name : 'desconhecido')
  }
}

// Busca o saldo ao vivo (openfinance_get_account_balance), única fonte confiável do saldo, uma conta
// por chamada: pedidas num get_account_balance só, o mcp.ai só responde quando todas terminam, e uma conta
// travada deixava todas sem saldo (#1098). Cada leitura começa na sua vez sem esperar as anteriores
// terminarem. Conta sem saldo fica de fora do Map (→ saldo "indisponível" na UI, nunca o valor lixo do
// list_accounts).
// O force_sync das que responderam sem saldo vai para depois da resposta (`agendar`), e a releitura
// só acontece na próxima carga. Se a própria leitura estoura ou cai, não há force_sync:
// o provedor está lento, e a conta não está faltando. No aviso de limite também não.
async function buscarSaldosAoVivo(url: string, contas: ContaDaUrl[], agendar: Agendar): Promise<Map<string, SaldoConta>> {
  // Um prazo só: o pior caso da tela não cresce com o número de contas nem com a espera da vez.
  const prazo = AbortSignal.timeout(TEMPO_LIMITE_BANCOS.saldo)
  const leituras = await Promise.all(contas.map(async (conta, i) => {
    // Estourado o prazo, a espera acaba e a leitura falha na hora, sem sair pedido.
    if (i > 0) await esperar(i * INTERVALO_ENTRE_LEITURAS_DE_SALDO_MS, undefined, { signal: prazo }).catch(() => {})
    return buscarSaldoDaConta(url, conta, prazo)
  }))

  const faltando = leituras.flatMap(l => l.sessaoSemSaldo ? [{ id: l.id, sessionId: l.sessaoSemSaldo }] : [])
  if (faltando.length > 0) {
    agendar(async () => {
      const tSync = agora()
      await Promise.all(faltando.map(f => forcarSyncContas(url, f.sessionId, [f.id])))
      logTempo({ origem: 'bancos', etapa: 'force_sync', ms: decorrido(tSync), contas: faltando.length })
    })
  }

  return new Map(leituras.flatMap(l => l.saldo ? [[l.id, l.saldo] as const] : []))
}


/// Formato da descrição da transação muda por banco E por tipo de crédito
// dentro do mesmo banco (serve tanto pra crédito quanto pra saídas em geral):
// - Sicoob, PIX de outra instituição: pseudo-CSV separado por "|@", ex. "PIX
//   RECEBIDO - OUTRA IF - Recebimento Pix|@GISELLE BOTELHO VILAS BOAS|@***.206.316-**|@"
//   — nome é o segmento [1].
// - Sicoob, PIX entre contas Sicoob: "TRANSF.RECEBIDA - PIX SICOOB - REM.:
//   <NOME>|@Transferência Pix|@<NOME>|@<DOC>|@" — o [1] aqui é o rótulo
//   "Transferência Pix", NÃO o nome. Ler o [1] às cegas gravava a palavra
//   "Transferência Pix" como pagador em 50 recebimentos.
// - Sicoob, TED recebida: "CRÉD.TED-STR - <NOME>|@<CPF>|@CODIGO TED: T…" — o
//   nome vem ANTES do primeiro "|@" e o [1] é o CPF.
// - Sicredi: "RECEBIMENTO PIX <documento sem pontuação> <NOME>" — nome é
//   tudo depois do documento (que costuma vir truncado/abreviado quando
//   comparado ao paymentData, por isso só usamos como fallback).
export function extrairContraparteDaDescricao(descricao: string | null | undefined): string | null {
  if (!descricao) return null

  const ted = descricao.match(/^CR[ÉE]D\.TED-STR\s*-\s*([^|]+)/i)
  if (ted) return ted[1].trim() || null

  if (/^TRANSF\.RECEBIDA/i.test(descricao)) {
    const segmentos = descricao.split('|@')
    // O segmento [2] é o nome completo; o "REM.:" do [0] vem cortado em ~34
    // caracteres ("CENTRO FORMACAO DE CONDUTORES AROU"). Só caímos nele quando
    // o Sicoob não manda os segmentos — e quando nem isso vem, é null: 19
    // desses recebimentos não têm remetente nenhum no Open Finance, e chutar
    // um nome errado é pior que deixar a conciliação manual.
    const doSegmento = segmentos[2]?.trim()
    if (doSegmento) return doSegmento
    const rem = segmentos[0].match(/REM\.:\s*(.+)$/i)
    return rem?.[1]?.trim() || null
  }

  if (descricao.includes('|@')) {
    const nome = descricao.split('|@')[1]?.trim()
    return nome || null
  }

  // Stone/InfinitePay: "Transferência | Pix | NOME", "Transferência | TED | NOME"
  // — tipo no meio, contraparte sempre no último segmento.
  if (descricao.includes(' | ')) {
    const ultimo = descricao.split(' | ').pop()?.trim()
    return ultimo || null
  }
  const match = descricao.match(/^(?:RECEBIMENTO|PAGAMENTO)\s+\S+\s+\S+\s+(.+)$/i)
  return match?.[1]?.trim() || null
}

type TransacaoBruta = {
  contaId: string
  banco: string
  transacaoId: string
  data: string
  valor: string
  tipo: string
  operationType: string
  descricao: string | null
  categoria: string | null
  /** O titular da conta é o CNPJ do grupo. Falso = conta de outro CNPJ, lida porque foi liberada por id. */
  doCnpjDoGrupo: boolean
  paymentData?: { payer?: string; recipient?: string }
}

type TxMcp = {
  id: string
  date: string
  amount: string
  type: string
  operationType: string
  description: string
  category?: string | null
  paymentData?: { payer?: string; recipient?: string }
}

const PAGE_SIZE = 500 // máximo aceito pelo mcp.ai (tools/list, 14/10/2026)
// 60 páginas = 30 mil linhas, ~1 min nas medições (~1 s por página); acima disso o sync falha em vez de arriscar os 300 s.
const MAX_PAGINAS = 60
// O fuso e a inclusividade de from/to não estão documentados: abro um dia para cada lado e deixo o
// filtro por data exata (mais abaixo) fazer o corte certo.
const dataIso = (d: Date, dias = 0) => new Date(d.getTime() + dias * 86_400_000).toISOString().slice(0, 10)

type ResultadoTransacoesBrutas =
  | { ok: true; transacoes: TransacaoBruta[]; contasPuladas: string[] }
  | { ok: false; erro: string }

/**
 * PIX pelas respostas por conta (#634, PR5a). `url`: a URL PRÓPRIA do grupo, lida por quem chama uma vez só; aqui ela não é relida pelo grupo, porque a releitura
 * (`credencialMcpPeloGrupoId`) cai na URL global, de outra empresa, se a do grupo sumir no meio. `escolher`: quem chama vê a lista ao vivo e devolve as contas a ler,
 * cada uma com o início da sua janela (a chave é o id da conta no mcp.ai); a ordem do mapa é a da leitura. `aoLer`: recebe o que veio de cada conta assim que ela é
 * lida inteira, antes de a próxima começar (a conta pulada não chega aqui). As duas vêm de fora porque dependem do banco do MOVA; aqui as contas são lidas uma por
 * vez e o filtro por CNPJ e ids não vale. Erro delas derruba o sync com a mensagem dele, que chega à tela: quem as passa deve devolver erro sem detalhe do banco.
 */
export type LeituraPorConta<T> = {
  url: string
  escolher: (contas: readonly ContaDaUrl[]) => Promise<ReadonlyMap<string, Date>>
  aoLer: (contaMcpai: string, transacoes: T[]) => Promise<void>
}

// Busca TODAS as transações (crédito e débito) das contas do grupo no
// período — usada tanto por buscarPixRecebidos (filtra crédito/PIX) quanto
// por buscarSaidasOpenFinance (filtra débito), pra não bater duas vezes na
// API do mcp.ai pra cada sincronização.
// `idsDespesa`: contas de outro CNPJ liberadas por id em Despesas (#400); só valem na origem 'despesas'.
async function listarTransacoesBrutas(dataInicio: Date, dataFim: Date, grupo: { id: string; cnpj: string }, origem: 'pix' | 'despesas', idsDespesa: string[] = [], porConta?: LeituraPorConta<TransacaoBruta>): Promise<ResultadoTransacoesBrutas> {
  const t0 = agora()
  logTempo({ origem, etapa: 'inicio' })
  try {
    // Com a leitura por conta a credencial é a que quem chama já leu (a própria do grupo): reler pelo grupo poderia cair na URL global, de outra empresa.
    const { url, chavePropria, contasPixIds } = porConta ? { url: porConta.url, chavePropria: true, contasPixIds: [] } : await credencialMcpPeloGrupoId(grupo.id)
    // Conta de outro CNPJ: ids do PIX (#236) ou, em Despesas, ids por conta (#400). Nos dois, só com chave própria.
    const liberacao = { chavePropria, ids: origem === 'pix' ? contasPixIds : idsDespesa }
    const lista = await listarContasDaUrl(url, ['BANK'], { origem })
    if (!lista.ok) {
      if (lista.motivo === 'json_invalido') throw lista.causa
      if (lista.motivo === 'sem_conteudo') return { ok: false, erro: 'Resposta inesperada do mcp.ai ao listar contas' }
      return { ok: false, erro: lista.erro }
    }
    const { sessionId } = lista
    // Cada CNPJ conectado aparece como um "item" próprio no mcp.ai — filtramos
    // pelo CNPJ do grupo ativo pra não misturar contas de grupos diferentes
    // (ex: Sicredi do Sul de Minas vs Sicredi da BH, ambas com o mesmo nome de
    // banco). Quais dessas contas interessam é decisão de CADA módulo, não
    // daqui: ver bancoEntraNoPix() e saidaEntraNaDespesa(). Filtrar banco neste
    // ponto foi o que sumiu com a Sicredi do Sul de Minas das despesas.
    // O CNPJ do grupo aqui é o único ativo (`grupo.cnpj`), não a lista de `titularDoGrupo` (#634).
    const janelas = porConta ? await porConta.escolher(lista.contas) : null
    const contas = lista.contas
      .filter(c => janelas ? janelas.has(c.id) : contaLidaNoSync(c, { origem, cnpjUnico: grupo.cnpj, liberacao }))
      .map(c => ({ ...c, bank: nomeDaConta(c), doCnpjDoGrupo: mesmoCnpj(c.taxNumber, grupo.cnpj) }))
    // Quem escolheu as contas decide quem é lida primeiro: a ordem do mapa de janelas, não a da lista do mcp.ai.
    if (janelas) {
      const ordem = [...janelas.keys()]
      contas.sort((a, b) => ordem.indexOf(a.id) - ordem.indexOf(b.id))
    }

    const fimMs = dataFim.getTime()
    const transacoes: TransacaoBruta[] = []
    // Contas que o mcp.ai não respondeu na página 1. O chamador decide o que fazer: o sync de Despesas
    // não avança a data do último sync e avisa na tela, para a lacuna não virar perda silenciosa.
    const contasPuladas: string[] = []

    logTempo({ origem, etapa: 'contas_do_grupo', contas: contas.length })
    // Contas em paralelo: o tempo do sync passa a ser o da conta mais lenta, não a soma. Cada conta faz
    // force_sync + leitura em sequência (a leitura precisa do sync anterior). Falha em qualquer conta
    // depois da página 1 derruba o sync inteiro (ver lerTodasAsPaginas). O resultado volta na ordem das contas.
    const processarConta = async (conta: (typeof contas)[number]): Promise<TransacaoBruta[]> => {
      // Cada conta tem a sua janela quando a escolha vem de fora; a de hoje vale para todas.
      const inicio = janelas?.get(conta.id) ?? dataInicio
      const inicioMs = inicio.getTime()
      const tForce = agora()
      // O mcp.ai não atualiza a conta em tempo real sozinho — sem forçar o
      // sync, transações recebidas/enviadas nas últimas horas não aparecem ainda.
      await chamarMcp(url, sessionId, {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'openfinance_force_sync',
          arguments: { account_id: conta.id },
        },
      }).catch(() => {})
      const forceMs = decorrido(tForce)

      const tLista = agora()
      let bytesTotais = 0
      // Paginação manual (page_size 500): sem ela o mcp.ai corta em 5000 e perde os mais antigos em
      // silêncio (a Sicoob tem 5689). Ver paginacao-mcpai.ts.
      const buscarPagina: BuscaPagina<TxMcp> = async pagina => {
        const chamada = await chamarMcp(url, sessionId, {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'openfinance_list_transactions',
            arguments: { account_id: conta.id, from: dataIso(inicio, -1), to: dataIso(dataFim, 1), page_size: PAGE_SIZE, page: pagina },
          },
        })
        bytesTotais += chamada.bytes
        if (chamada.json.error) return 'erro'
        const resultado = chamada.json.result as { content?: { text?: string }[] } | undefined
        const conteudo = resultado?.content?.[0]?.text
        if (!conteudo) return 'erro'
        const payload = JSON.parse(conteudo) as { total?: number; totalPages?: number; results?: TxMcp[]; warning?: unknown }
        // Resposta sem total/totalPages (ex.: bloco de incidente do provedor) não vale como "0 linhas":
        // seria gravada como sync feito sem ter lido nada.
        if (typeof payload.total !== 'number' || typeof payload.totalPages !== 'number' || !Array.isArray(payload.results)) return 'erro'
        if (vaziaSuspeita(payload, chamada.bytes)) {
          // Só os nomes dos campos, nunca os valores: mostra o que o mcp.ai manda nesse caso.
          logTempo({ origem, etapa: 'resposta_vazia_suspeita', banco: conta.bank, pagina, bytes: chamada.bytes, chaves: Object.keys(payload).join(',') })
          // Só a página 1 vira conta pulada. Nas seguintes o total 0 segue para as conferências de
          // lerTodasAsPaginas, que relê (até 3 vezes) antes de desistir.
          if (pagina === 1) return 'erro'
        }
        return { linhas: payload.results, total: payload.total, totalPages: payload.totalPages }
      }
      const leitura = await lerTodasAsPaginas(buscarPagina, tx => tx.id, {
        maxPaginas: MAX_PAGINAS,
        maxTentativas: 3,
        aoRejeitar: r => logTempo({ origem, etapa: 'leitura_rejeitada', banco: conta.bank, ...r }),
      })
      const listaMs = decorrido(tLista)
      if (!leitura.ok) {
        logTempo({ origem, etapa: 'conta', banco: conta.bank, force_sync_ms: forceMs, lista_ms: listaMs, bytes: bytesTotais, erro: true })
        throw new Error(leitura.erro)
      }
      if (leitura.ignorada) {
        contasPuladas.push(conta.bank)
        logTempo({ origem, etapa: 'conta', banco: conta.bank, force_sync_ms: forceMs, lista_ms: listaMs, bytes: bytesTotais, erro: true })
        return []
      }

      const daConta: TransacaoBruta[] = []
      for (const tx of leitura.linhas) {
        const dataMs = new Date(tx.date).getTime()
        if (dataMs < inicioMs || dataMs > fimMs) continue

        daConta.push({
          contaId: conta.id,
          banco: conta.bank,
          transacaoId: tx.id,
          data: tx.date,
          valor: tx.amount,
          tipo: tx.type,
          operationType: tx.operationType,
          descricao: tx.description ?? null,
          categoria: tx.category ?? null,
          doCnpjDoGrupo: conta.doCnpjDoGrupo,
          paymentData: tx.paymentData,
        })
      }
      logTempo({
        origem, etapa: 'conta', banco: conta.bank, force_sync_ms: forceMs, lista_ms: listaMs,
        bytes: bytesTotais, paginas: leitura.paginas, tentativas: leitura.tentativas, total_informado: leitura.total,
        baixadas: leitura.linhas.length, no_periodo: daConta.length,
        mais_antiga: leitura.linhas.reduce((min, t) => (t.date < min ? t.date : min), '9999').slice(0, 10),
      })
      // Só a conta lida inteira chega aqui: a pulada saiu antes e uma falha derrubou o sync.
      await porConta?.aoLer(conta.id, daConta)
      return daConta
    }

    if (janelas) {
      // Uma conta por vez: leituras simultâneas na mesma sessão chegam com o extrato trocado de conta (ver buscarFaturasCartao), e com a marca
      // por conta o extrato trocado deixaria de ser relido, perdendo o que for mais velho que a margem.
      for (const conta of contas) transacoes.push(...await processarConta(conta))
    } else {
      // allSettled, não all: com all, a primeira falha encerra a função enquanto as outras contas seguem em
      // segundo plano, e a instância pode ser suspensa com chamadas ao mcp.ai ainda em voo.
      const porConta = await Promise.allSettled(contas.map(processarConta))
      for (const r of porConta) {
        if (r.status === 'rejected') throw r.reason
        transacoes.push(...r.value)
      }
    }

    logTempo({ origem, etapa: 'fim', total_ms: decorrido(t0), transacoes: transacoes.length, contas_puladas: contasPuladas.length })
    return { ok: true, transacoes, contasPuladas }
  } catch (e) {
    logTempo({ origem, etapa: 'falhou', total_ms: decorrido(t0), erro: e instanceof Error ? e.message.slice(0, 120) : 'desconhecido' })
    return { ok: false, erro: e instanceof Error ? e.message : 'Erro ao conectar com o mcp.ai' }
  }
}

// Contas que NÃO entram na conciliação de PIX, por grupo. A Sicredi do Sul de
// Minas está aqui porque não é a conta usada pra receber pagamento de venda
// (só a Sicoob é) — decisão do Cesar, não limitação técnica. Nada a ver com a
// lista de despesa abaixo: a mesma conta pode valer pra um módulo e não pro
// outro, e foi justamente misturar as duas que escondeu a Sicredi do
// Importar do Banco por quase dois meses.
export const BANCOS_FORA_DO_PIX_POR_CNPJ: Record<string, string[]> = {
  '57.113.017/0001-72': ['Sicredi Empresas'],
}

export function bancoEntraNoPix(banco: string, cnpjGrupo: string): boolean {
  // Pelos dígitos dos dois lados: o CNPJ do grupo chega com ou sem máscara (o Editar Grupo o grava só com dígitos).
  const fora = Object.entries(BANCOS_FORA_DO_PIX_POR_CNPJ).find(([cnpj]) => mesmoCnpj(cnpj, cnpjGrupo))?.[1] ?? []
  return !fora.includes(banco)
}

type TransacaoPix = {
  contaId: string
  banco: string
  transacaoId: string
  data: string
  valor: string
  pagadorNome: string | null
  descricao: string | null
  /** 'PIX' ou 'TED' — a tela mostra pra não confundir os dois na conciliação. */
  tipoOperacao: string
}

type ResultadoPix =
  | { ok: true; transacoes: TransacaoPix[]; contasPuladas: string[] }
  | { ok: false; erro: string }

// Créditos que entram na conciliação de /pix-mcp. TED entrou em 29/08/2026 a
// pedido do Cesar: cliente que paga moto por TED caía fora da tela e sobrava
// pra conferência manual.
const OPERACOES_CONCILIAVEIS = ['PIX', 'TED']

// Transferência entre contas correntes do mesmo banco — no Sicoob vem como
// operationType OUTROS e descrição "CRED.TRANSF.CONTAS INTERCREDIS". Ficou fora
// da tela até 31/08/2026 porque não traz o nome do remetente, mas é dinheiro de
// cliente que entrou: a venda da NF 2284 recebeu R$ 4.490 assim e a linha nunca
// apareceu pra conciliar. Entra sem remetente mesmo — a conferência é pelo valor.
//
// O que continua fora, de propósito, é o resto do INTERCREDIS: "CRÉD.TRANSF.
// POUPANÇA" é resgate da aplicação da própria empresa e "DEP.DINHEIRO" é depósito
// em espécie no caixa — nenhum dos dois é pagamento a conciliar.
export function ehTransferenciaEntreContas(descricao: string | null | undefined): boolean {
  return /TRANSF\.CONTAS/i.test(descricao ?? '')
}

/** Rótulo mostrado na coluna "tipo" de /pix-mcp para esses créditos. */
const TIPO_TRANSFERENCIA_CONTAS = 'TRANSF'

// A conta de Londrina (#861) manda o PIX recebido com operationType vazio e o "PIX" só na
// categoria. A categoria só vale quando o banco não informa a operação: no Sicoob, por exemplo,
// "OUTROS" é resgate ou depósito e não pode entrar por causa da categoria.
const CATEGORIA_PIX = 'Transfer - PIX'

/** Rótulo do crédito na conciliação de /pix-mcp ('PIX', 'TED', 'TRANSF'), ou null se não entra. */
export function tipoDoCreditoConciliavel(t: {
  tipo: string
  operationType?: string | null
  descricao?: string | null
  categoria?: string | null
}): string | null {
  if (t.tipo !== 'CREDIT') return null
  if (t.operationType && OPERACOES_CONCILIAVEIS.includes(t.operationType)) return t.operationType
  if (ehTransferenciaEntreContas(t.descricao)) return TIPO_TRANSFERENCIA_CONTAS
  if (!t.operationType && t.categoria === CATEGORIA_PIX) return 'PIX'
  return null
}

/** O nome da conta sem `bank` nem `name`. A leitura guarda este texto na conta que só tem `marketingName`, que ela tira de propósito. */
export const BANCO_NAO_INFORMADO = 'Banco não informado'

// Nem todo banco preenche "bank" no Open Finance (Londrina, #861, só tem marketingName/name).
// Quem tem "bank" segue com ele: as listas por CNPJ acima comparam esse nome. O name vem antes do
// marketingName porque em Londrina o marketingName é "Agência: … | Conta: …", que iria para a tela e o log.
export function nomeDaConta(c: { bank?: string | null; marketingName?: string | null; name?: string | null }): string {
  return c.bank || c.name || c.marketingName || BANCO_NAO_INFORMADO
}

/** Os 4 últimos dígitos do número da conta ou do cartão: o número inteiro nunca sai do servidor. */
export const finalDe = (numero: string | undefined): string | null => soDigitosDoc(numero).slice(-4) || null

/** Banco e final como Bancos e Cartões mostram no fluxo por conta (#634, PR7): nunca o `marketingName`, que em alguns bancos é "Agência: … | Conta: …". */
const rotuloPorConta = (c: ContaDoMcp) => ({ banco: nomeDaConta({ bank: c.bank, name: c.name }), final: finalDe(c.number) ?? '—' })

// Os créditos de PIX que a conciliação lê, de uma conta ou do grupo todo (o mesmo filtro nos dois caminhos).
const creditosDoPix = (brutas: TransacaoBruta[], cnpjDoGrupo: string): TransacaoPix[] => brutas.flatMap(t => {
  const tipoOperacao = tipoDoCreditoConciliavel(t)
  if (!tipoOperacao || !bancoEntraNoPix(t.banco, cnpjDoGrupo)) return []
  return [{
    contaId: t.contaId,
    banco: t.banco,
    transacaoId: t.transacaoId,
    data: t.data,
    valor: t.valor,
    pagadorNome: t.paymentData?.payer?.trim() || extrairContraparteDaDescricao(t.descricao),
    descricao: t.descricao,
    tipoOperacao,
  }]
})

// `porConta` liga o caminho do PIX pelas respostas por conta (#634, PR5a): o `cnpj` do grupo vai vazio, porque a lista fixa de bancos fora do PIX é do jeito de hoje
// (a conversão já a virou "Não" na resposta da conta). Nele o PIX de cada conta sai também por `aoLer`, na hora em que a conta termina.
export async function buscarPixRecebidos(dataInicio: Date, dataFim: Date, grupo: { id: string; cnpj: string }, porConta?: LeituraPorConta<TransacaoPix>): Promise<ResultadoPix> {
  const bruto = await listarTransacoesBrutas(dataInicio, dataFim, grupo, 'pix', [], porConta && {
    url: porConta.url,
    escolher: porConta.escolher,
    aoLer: (contaMcpai, brutas) => porConta.aoLer(contaMcpai, creditosDoPix(brutas, grupo.cnpj)),
  })
  if (!bruto.ok) return bruto

  // Só interessa a conta pulada que a PIX usaria: banco fora do filtro não muda o que ela mostra.
  return { ok: true, transacoes: creditosDoPix(bruto.transacoes, grupo.cnpj), contasPuladas: bruto.contasPuladas.filter(b => bancoEntraNoPix(b, grupo.cnpj)) }
}

export type TransacaoSaida = {
  contaId: string
  banco: string
  transacaoId: string
  data: string
  valor: string
  favorecidoNome: string | null
  descricao: string | null
  tipoOperacao: string
}

type ResultadoSaidas =
  | { ok: true; transacoes: TransacaoSaida[]; contasPuladas: string[] }
  | { ok: false; erro: string }

// As saídas (débitos) como Despesas as grava, de uma conta ou do grupo todo (o mesmo mapeamento nos dois caminhos).
const comoSaida = (t: TransacaoBruta): TransacaoSaida => ({
  contaId: t.contaId,
  banco: t.banco,
  transacaoId: t.transacaoId,
  data: t.data,
  valor: t.valor,
  favorecidoNome: t.paymentData?.recipient?.trim() || t.paymentData?.payer?.trim() || extrairContraparteDaDescricao(t.descricao),
  descricao: t.descricao,
  tipoOperacao: t.operationType,
})

// `porConta` liga o caminho de Despesas pelas respostas por conta (#634, PR6a). Nele quem chama escolhe as contas, e a regra de qual saída entra (o "Desde" de cada
// conta) é dele, em `aoLer`: aqui só saem os débitos de cada conta, assim que ela termina. As `liberadas` do jeito de hoje não valem.
export async function buscarSaidasOpenFinance(dataInicio: Date, dataFim: Date, grupo: { id: string; cnpj: string }, liberadas: ContaLiberadaDespesa[], porConta?: LeituraPorConta<TransacaoSaida>): Promise<ResultadoSaidas> {
  const bruto = await listarTransacoesBrutas(dataInicio, dataFim, grupo, 'despesas', idsContasLiberadas(liberadas), porConta && {
    url: porConta.url,
    escolher: porConta.escolher,
    aoLer: (contaMcpai, brutas) => porConta.aoLer(contaMcpai, brutas.filter(t => t.tipo === 'DEBIT').map(comoSaida)),
  })
  if (!bruto.ok) return bruto

  const debitos = bruto.transacoes.filter(t => t.tipo === 'DEBIT')
  const entram = porConta ? debitos : debitos.filter(t => saidaEntraNaDespesa({ banco: t.banco, contaId: t.contaId, doCnpjDoGrupo: t.doCnpjDoGrupo, data: new Date(t.data) }, liberadas))
  return { ok: true, transacoes: entram.map(comoSaida), contasPuladas: bruto.contasPuladas }
}

/**
 * Saldo das contas correntes do grupo.
 *
 * O filtro por CNPJ não é detalhe: o list_accounts devolve as contas de todos os CNPJs conectados, e sem ele a
 * conta de outro grupo entraria no total deste. Entra no total a conta de qualquer CNPJ ativo do grupo (#634).
 *
 * `comOutroCnpj` (#577): a tela manda o resultado da Liberação gradual `bancos_conta_outro_cnpj`. Ligada, entra
 * em `contasDeOutroCnpj` a conta corrente de outro CNPJ cujo item_id está em `mcpai_contas_pix_ids` do grupo; a
 * credencial só devolve essa lista com chave própria. Nunca entra no total.
 */
// Quem chama numa requisição passa o `after` do Next; fora dela ele lança.
type Agendar = (tarefa: () => Promise<void>) => void

/**
 * Bancos e Cartões do grupo no fluxo por conta (#634, PR7): a URL PRÓPRIA do grupo, lida por quem decidiu (a releitura pelo grupo cairia na URL global, de outra empresa, se a do
 * grupo sumisse no meio), e quem esconder da lista ao vivo. Todo o resto da lista aparece; o que esconder depende do banco do MOVA, que `mcpai.ts` não conhece, e por isso vem de fora.
 * Erro do `ocultar` derruba a busca com a mensagem dele, que chega à tela: quem o passa deve devolver erro sem detalhe do banco.
 */
export type TelaPorConta = { url: string; ocultar: (contas: readonly ContaDaUrl[]) => Promise<ReadonlySet<string>> }
/** Decide dentro do `try` da busca: URL gravada que não abre lança e dá a mesma frase de erro de hoje. null = o grupo não está no fluxo por conta e a tela fica como era. */
export type DecidirTelaPorConta = () => Promise<TelaPorConta | null>

// O grupo vem por id e pela lista de CNPJs: a credencial sai do id (o CNPJ se repete entre Contas) e a lista separa as contas próprias.
export async function buscarSaldosBancarios(grupo: GrupoDaTela, agendar: Agendar, comOutroCnpj = false, decidirPorConta?: DecidirTelaPorConta): Promise<ResultadoSaldos> {
  const t0 = agora()
  logTempo({ origem: 'bancos', etapa: 'inicio' })
  try {
    const porConta = await decidirPorConta?.() ?? null
    // No fluxo por conta a chave antiga (ids do PIX) não vale, como `despesas_conta_outro_cnpj` no de Despesas.
    const { url, contasPixIds }: { url: string; contasPixIds: string[] } = porConta ? { url: porConta.url, contasPixIds: [] } : await credencialMcpPeloGrupoId(grupo.id)
    const lista = await listarContasDaUrl(url, ['BANK'], {
      tempo: { initialize: TEMPO_LIMITE_BANCOS.initialize, lista: TEMPO_LIMITE_BANCOS.listarContas },
      origem: 'bancos',
    })
    if (!lista.ok) {
      if (lista.motivo === 'json_invalido') throw lista.causa
      if (lista.motivo === 'sem_conteudo') return { ok: false, erro: 'Resposta inesperada do mcp.ai' }
      return { ok: false, erro: lista.erro }
    }

    // Fluxo por conta: toda corrente da URL aparece, menos a que o MOVA esconde. Do grupo, no total; de qualquer outro titular (ou sem titular), à parte.
    const ocultas = await porConta?.ocultar(lista.contas) ?? new Set<string>()
    const todas = lista.contas.filter(r => !ocultas.has(r.id))
    const resultados = todas.filter(
      r => r.subtype !== 'SAVINGS_ACCOUNT' && titularDoGrupo(r.taxNumber, grupo.cnpjs),
    )
    const deOutroCnpj = porConta
      ? todas.filter(r => r.subtype !== 'SAVINGS_ACCOUNT' && !titularDoGrupo(r.taxNumber, grupo.cnpjs))
      : comOutroCnpj
        ? todas.filter(r => r.subtype === 'CHECKING_ACCOUNT'
          && !titularDoGrupo(r.taxNumber, grupo.cnpjs)
          && r.item_id !== undefined
          && contasPixIds.includes(r.item_id))
        : []

    const tSaldo = agora()
    const saldosAoVivo = await buscarSaldosAoVivo(url, [...resultados, ...deOutroCnpj], agendar)
    logTempo({ origem: 'bancos', etapa: 'saldo_ao_vivo', ms: decorrido(tSaldo), contas: resultados.length + deOutroCnpj.length, com_saldo: saldosAoVivo.size })

    const rotulo = (r: ContaDaUrl) => {
      if (!porConta) return { banco: nomeDaConta(r), numero: r.number }
      const { banco, final } = rotuloPorConta(r)
      return { banco, numero: `final ${final}` }
    }
    const contas: ContaBancaria[] = resultados.map(r => ({
      id: r.id,
      ...rotulo(r),
      tipo: 'corrente',
      // Só o saldo que o provedor deu — sem fallback pro balance do list_accounts (lixo no Sicoob)
      saldo: saldosAoVivo.get(r.id) ?? null,
    }))
    const contasDeOutroCnpjLidas: ContaDeOutroTitular[] = deOutroCnpj.map(r => ({
      id: r.id,
      ...rotulo(r),
      tipo: 'corrente',
      saldo: saldosAoVivo.get(r.id) ?? null,
      titularDocumento: r.taxNumber?.trim() || null,
    }))

    logTempo({ origem: 'bancos', etapa: 'fim', total_ms: decorrido(t0), contas: contas.length, outro_cnpj: contasDeOutroCnpjLidas.length })
    return { ok: true, contas, contasDeOutroCnpj: contasDeOutroCnpjLidas }
  } catch (e) {
    logTempo({ origem: 'bancos', etapa: 'falhou', total_ms: decorrido(t0), erro: e instanceof Error ? e.name : 'desconhecido' })
    if (e instanceof Error && e.name === 'TimeoutError') {
      return { ok: false, erro: 'O mcp.ai não respondeu a tempo. Tente recarregar a tela.' }
    }
    return { ok: false, erro: e instanceof Error ? e.message : 'Erro ao conectar com o mcp.ai' }
  }
}


// ─── Cartão de crédito ───────────────────────────────────────────────────────

export type CartaoDoGrupo = {
  accountId: string
  banco: string
  /** O nome que o banco manda, como hoje; null no fluxo por conta (#634, PR7), em que a tela mostra só "Cartão final 1234". */
  nome: string | null
  /** Final do cartão titular da conta. */
  final: string
  limite: number | null
  usado: number | null
  faturas: Fatura[]
}

/** Cartão de outro titular, só no fluxo por conta: o documento do titular da conexão (CNPJ ou CPF), ou null se a conexão não tem conta bancária que o diga (#918). */
export type CartaoDeOutroTitular = CartaoDoGrupo & { titularDocumento: string | null }

type ResultadoCartoes =
  | { ok: true; cartoes: CartaoDoGrupo[]; cartoesDeOutroTitular: CartaoDeOutroTitular[] }
  | { ok: false; erro: string }

/** Extrai o payload de um tools/call, ou null quando a chamada não deu certo. */
function payloadDe(resposta: RespostaMcp): Record<string, unknown> | null {
  if (resposta.json.error) return null
  const result = resposta.json.result as { content?: { text?: string }[] } | undefined
  const texto = result?.content?.[0]?.text
  if (!texto) return null
  try {
    return JSON.parse(texto) as Record<string, unknown>
  } catch {
    return null
  }
}

/**
 * Todos os lançamentos de um cartão.
 *
 * Pagina até o fim porque `from`/`to` da ferramenta não filtram nada (mesma
 * pegadinha do PIX): o corte por período é sempre no código. O teto de páginas
 * existe só para uma conta com histórico absurdo não travar a tela — em
 * 04/09/2026 o cartão do Sicoob tinha 616 lançamentos, duas páginas.
 */
async function buscarLancamentosCartao(url: string, sessionId: string, accountId: string): Promise<LancamentoBruto[]> {
  const MAX_PAGINAS = 6
  const todos: LancamentoBruto[] = []

  for (let pagina = 1; pagina <= MAX_PAGINAS; pagina++) {
    const resposta = await chamarMcp(url, sessionId, {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'openfinance_list_transactions',
        arguments: { account_id: accountId, detail: 'rich', page_size: 500, page: pagina },
      },
    })
    const payload = payloadDe(resposta) as { results?: LancamentoBruto[]; totalPages?: number } | null
    const linhas = payload?.results ?? []
    todos.push(...linhas)
    if (linhas.length === 0 || pagina >= (payload?.totalPages ?? 1)) break
  }

  return todos
}

/**
 * Faturas dos cartões de crédito do grupo, com os lançamentos separados por
 * cartão.
 *
 * O vínculo com o CNPJ é indireto de propósito: a conta CREDIT não traz
 * `taxNumber` (só a BANK traz), então o de-para sai do `item_id`, que é a
 * conexão — o mesmo item que responde pela conta corrente responde pelo cartão.
 * Sem esse filtro a tela do Sul de Minas mostraria o cartão da BH, que foi
 * exatamente o que aconteceu com os saldos em 20/08/2026.
 */
export async function buscarFaturasCartao(grupo: GrupoDaTela, decidirPorConta?: DecidirTelaPorConta): Promise<ResultadoCartoes> {
  try {
    const porConta = await decidirPorConta?.() ?? null
    const { url } = porConta ?? await credencialMcpPeloGrupoId(grupo.id)
    const lista = await listarContasDaUrl(url, ['BANK', 'CREDIT'])
    if (!lista.ok) {
      if (lista.motivo === 'sessao') return { ok: false, erro: lista.erro }
      return { ok: false, erro: lista.tipo === 'BANK' ? 'Não foi possível identificar as conexões do grupo' : 'Erro ao buscar os cartões no mcp.ai' }
    }
    const { sessionId } = lista

    const cnpjPorItem = new Map<string, string>()
    for (const c of lista.contas) {
      if (c.tipo === 'BANK' && c.item_id && c.taxNumber) cnpjPorItem.set(c.item_id, c.taxNumber)
    }

    const doGrupo = (c: ContaDaUrl) => titularDoGrupo(cnpjPorItem.get(c.item_id ?? ''), grupo.cnpjs)
    // Fluxo por conta: todo cartão da URL aparece, menos o que o MOVA esconde; o de titular que não é do grupo, em bloco à parte. Hoje: só o do grupo.
    const ocultos = await porConta?.ocultar(lista.contas) ?? new Set<string>()
    const aparecem = lista.contas.filter(c => c.tipo === 'CREDIT' && !ocultos.has(c.id) && (porConta || doGrupo(c)))

    // Um cartão de cada vez, e NÃO em Promise.all.
    //
    // Duas chamadas simultâneas da mesma ferramenta na mesma sessão MCP têm as
    // respostas cruzadas: com Sicoob e Sicredi em paralelo, o Sicoob recebeu a
    // lista de faturas VAZIA do Sicredi e a tela mostrou todas as faturas dele
    // como "em aberto", sem total. São dois ou três cartões por grupo — não vale
    // o risco de paralelizar.
    const cartoes: CartaoDoGrupo[] = []
    const cartoesDeOutroTitular: CartaoDeOutroTitular[] = []
    for (const c of aparecem) {
      const faturasPayload = payloadDe(await chamarMcp(url, sessionId, {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'openfinance_list_credit_card_bills',
          arguments: { account_id: c.id, include_open_bill: true, page_size: 12 },
        },
      })) as { results?: FaturaBruta[] } | null
      const lancamentos = await buscarLancamentosCartao(url, sessionId, c.id)

      const numero = (v: string | null | undefined) => (v == null || v === '' ? null : Number(v))
      // Sem `??`: a tela mostra o valor como veio (ausente aparece como texto), como sempre foi.
      const cartao: CartaoDoGrupo = {
        accountId: c.id,
        ...(porConta ? { ...rotuloPorConta(c), nome: null } : { banco: c.bank as string, nome: c.name as string, final: c.number }),
        limite: numero(c.creditData?.creditLimit),
        usado: numero(c.creditData?.usedAmount),
        faturas: agruparEmFaturas(lancamentos, faturasPayload?.results ?? []),
      }
      if (porConta && !doGrupo(c)) cartoesDeOutroTitular.push({ ...cartao, titularDocumento: cnpjPorItem.get(c.item_id ?? '')?.trim() || null })
      else cartoes.push(cartao)
    }

    return { ok: true, cartoes, cartoesDeOutroTitular }
  } catch (e) {
    return { ok: false, erro: e instanceof Error ? e.message : 'Erro ao conectar com o mcp.ai' }
  }
}

type ResultadoRotulos = { ok: true; rotulos: RotuloConta[] } | { ok: false; erro: string }

/** Só o que o rótulo usa: o resto da conta (número, agência, CNPJ) fica para trás já aqui, na fronteira. */
const paraContaDaChave = (c: ContaDaUrl): ContaDaChave[] => {
  // Sem o marketingName: em Londrina ele é "Agência: … | Conta: …" e iria para a tela.
  return c.id ? [{ id: c.id, itemId: c.item_id, subtype: c.subtype ?? '', banco: nomeDaConta({ bank: c.bank, name: c.name }), lista: c.tipo }] : []
}

/**
 * O que a chave do mcp.ai enxerga, em rótulos para a tela de Editar Grupo (#253). Ler BANK e CREDIT em
 * sequência, nunca juntas: respostas simultâneas na mesma sessão chegam cruzadas (ver buscarFaturasCartao).
 * Qualquer falha vira a frase genérica: a URL da chave carrega o segredo e o erro do mcp.ai não sobe para a tela.
 */
export async function rotulosDasContasDaChave(url: string): Promise<ResultadoRotulos> {
  try {
    const lista = await listarContasDaUrl(url, ['BANK', 'CREDIT'])
    if (!lista.ok) return { ok: false, erro: FALHA_AO_ROTULAR }
    return { ok: true, rotulos: montarRotulos(lista.contas.flatMap(paraContaDaChave)) }
  } catch {
    return { ok: false, erro: FALHA_AO_ROTULAR }
  }
}
