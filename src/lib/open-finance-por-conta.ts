// Open Finance por conta (#634, ADR-0028): regras puras, sem banco, sem rede e sem data atual. A casca lê
// open_finance_contas e passa a linha com as travas e a outra Rede já calculadas; a data entra por parâmetro.
import type { openFinanceContas } from '@/lib/db/schema'
import { custoPixDoCampo, finalDaConta } from './custo-pix'
import { diaValido, hojeBrt } from './data-venda'
import { desdeDoSync, HISTORICO_DESDE, MARGEM_SYNC_DIAS } from './sync-incremental'

type LinhaDaConta = typeof openFinanceContas.$inferSelect

/** O que a casca calcula no banco: conta de titular de loja de outra Rede, e "Sim" da mesma conta em outro grupo, por pergunta. */
export type SituacaoDaConta = { titularDeOutraRede: boolean; travadaPix: boolean; travadaDespesa: boolean }

export type ContaDoGrupo = Pick<LinhaDaConta, 'banco' | 'final' | 'tipo' | 'pix' | 'despesa' | 'despesaDesde' | 'respondidoEm' | 'ausenteDesde'> & SituacaoDaConta

export type EstadoDaConta = 'titular_outra_rede' | 'sem_perguntas' | 'sumiu' | 'respondida' | 'travada_outro_grupo' | 'nova_sem_resposta'

/**
 * Um estado por conta, pela ordem abaixo (o primeiro que vale ganha). Titular de outra Rede vem antes de tudo: a loja
 * não vê essa conta, nem o nome dela. Sem perguntas antes de sumiu: "os PIX dela pararam de chegar" seria falso para
 * poupança e cartão. Sumiu antes de respondida: a página mostra a conta apagada, com as respostas guardadas. Travada
 * antes de nova: conta de outro grupo não gera aviso de conta nova.
 */
export function estadoDaConta(c: ContaDoGrupo): EstadoDaConta {
  if (c.titularDeOutraRede) return 'titular_outra_rede'
  // A tabela só aceita corrente, poupanca e cartao; fora de corrente, a conta fica sem perguntas (nunca entra no PIX).
  if (c.tipo !== 'corrente') return 'sem_perguntas'
  if (c.ausenteDesde !== null) return 'sumiu'
  if (c.respondidoEm !== null) return 'respondida'
  if (c.travadaPix || c.travadaDespesa) return 'travada_outro_grupo'
  return 'nova_sem_resposta'
}

/**
 * A conta que não veio na última leitura só aceita "Não", com ou sem "Sim" guardado e tenha ou não sido respondida (L2): ler de novo não adianta se ela não voltou. Quem decide é esta
 * função só: `respostaDoPedido` recusa o "Sim" e a tela oferece o Sim/Não com o "Sim" desabilitado, as duas pela mesma regra.
 */
export function soAceitaNao(c: ContaDoGrupo): boolean {
  return estadoDaConta(c) === 'sumiu'
}

/**
 * Entra no PIX: "Sim" numa conta respondida e presente. A trava de outro grupo não entra aqui: a conta que já está
 * em dois grupos segue como hoje até a junção (#637), e a trava só barra resposta nova.
 */
export function contaEntraNoPix(c: ContaDoGrupo): boolean {
  return estadoDaConta(c) === 'respondida' && c.pix
}

/** Despesas lê a conta: "Sim" numa conta respondida e presente, de qualquer dia (o dia de cada saída é decidido por `contaEntraEmDespesas`). */
export function contaLidaEmDespesas(c: ContaDoGrupo): boolean {
  return estadoDaConta(c) === 'respondida' && c.despesa
}

/**
 * Entra em Despesas: "Sim" e a data do lançamento a partir de `despesa_desde` (nulo = desde o começo). `data` e
 * `despesaDesde` são YYYY-MM-DD: texto nessa forma compara em ordem de data, sem fuso.
 */
export function contaEntraEmDespesas(c: ContaDoGrupo, data: string): boolean {
  return contaLidaEmDespesas(c) && (c.despesaDesde === null || data >= c.despesaDesde)
}

/**
 * O dia (YYYY-MM-DD) de uma saída do extrato, para `contaEntraEmDespesas`. A data do mcp.ai pode vir só com o dia ("2026-12-10") ou com hora e fuso: o dia sem hora
 * já é o dia (passar por `new Date` o levaria à meia-noite UTC, 21h do dia anterior em Brasília); com hora vale o dia de Brasília.
 */
export function diaDaSaida(data: string): string {
  return diaValido(data) ? data : hojeBrt(new Date(data))
}

/** A conta guardada do grupo mais o id dela no mcp.ai. */
export type ContaDoSync = ContaDoGrupo & { contaMcpai: string }

/** A linha guardada como o PIX a lê: a conta do grupo mais o id dela no mcp.ai e até quando o PIX já a leu (`pix_lido_em`, nulo = nunca). */
export type ContaDoPix = ContaDoSync & { pixLidoEm: Date | null }

/** A linha guardada como Despesas a lê: a conta do grupo mais o id dela no mcp.ai e até quando Despesas já a leu (`despesa_lida_em`, nulo = nunca). */
export type ContaDeDespesas = ContaDoSync & { despesaLidaEm: Date | null }

/**
 * As contas que um sync por conta lê num grupo convertido (#634, PR5a) e desde quando, por id do mcp.ai: as da leitura ao vivo que a página já guardou e que
 * `entra` aceita. Quem decide se a conta é corrente, está presente e foi respondida é o `entra` de quem chama (`contaEntraNoPix` no PIX, `contaLidaEmDespesas` em
 * Despesas); por esta função ficam fora só a poupança ao vivo e a conta ao vivo sem linha guardada (linha guardada que não veio ao vivo não tem o que ler).
 * A janela é a da margem sobre a marca da conta (`marca`), como no sync de hoje; sem marca, o histórico. `piso` é o dia a partir do qual a conta não tem o que ler
 * (o "Desde" de Despesas): só avança a janela, nunca a recua.
 * A ordem do mapa é a da leitura: da marca mais antiga para a mais nova e, por último, a sem marca, que lê o histórico e demora mais. Assim, se um corte por
 * tempo interromper o sync, as contas que só precisam da janela curta já estão gravadas e marcadas, e a próxima atualização começa pelas que ficaram para trás.
 */
export function janelasPorConta<C extends ContaDoSync>(
  vivas: readonly { id: string; subtype?: string }[],
  guardadas: readonly C[],
  { entra, marca, piso }: { entra: (c: C) => boolean; marca: (c: C) => Date | null; piso?: (c: C) => Date | null },
): Map<string, Date> {
  const porId = new Map(guardadas.map(g => [g.contaMcpai, g]))
  const lidas: C[] = []
  for (const viva of vivas) {
    const guardada = porId.get(viva.id)
    if (guardada && viva.subtype !== 'SAVINGS_ACCOUNT' && entra(guardada)) lidas.push(guardada)
  }
  // Sem marca vale como "mais nova" só para a ordem; a janela dela continua sendo o histórico.
  const quando = (c: C) => marca(c)?.getTime() ?? Number.MAX_SAFE_INTEGER
  lidas.sort((a, b) => quando(a) - quando(b))
  const janela = (c: C) => {
    const dePorMarca = desdeDoSync(marca(c), MARGEM_SYNC_DIAS, HISTORICO_DESDE)
    const pisoDaConta = piso?.(c)
    return pisoDaConta && pisoDaConta > dePorMarca ? pisoDaConta : dePorMarca
  }
  return new Map(lidas.map(c => [c.contaMcpai, janela(c)]))
}

/** As contas que o PIX lê e a janela de cada uma: "Sim" no PIX numa conta respondida e presente, desde a marca `pix_lido_em`. */
export const janelasDoPix = (vivas: readonly { id: string; subtype?: string }[], guardadas: readonly ContaDoPix[]) =>
  janelasPorConta(vivas, guardadas, { entra: contaEntraNoPix, marca: c => c.pixLidoEm })

/**
 * As contas que Despesas lê e a janela de cada uma: "Sim" em Despesas numa conta respondida e presente, desde a marca `despesa_lida_em` e nunca antes do "Desde".
 * O piso é a meia-noite UTC do dia do "Desde", 3h antes do dia de Brasília: o extrato com a data só com o dia vira meia-noite UTC no corte da leitura, e um piso mais
 * tarde a deixaria de fora; a saída das 21h à meia-noite do dia anterior que sobra aqui é recusada pelo dia dela (`contaEntraEmDespesas`). `completo` ignora as marcas.
 */
export const janelasDeDespesas = (vivas: readonly { id: string; subtype?: string }[], guardadas: readonly ContaDeDespesas[], completo = false) =>
  janelasPorConta(vivas, guardadas, {
    entra: contaLidaEmDespesas,
    marca: c => (completo ? null : c.despesaLidaEm),
    piso: c => (c.despesaDesde === null ? null : new Date(`${c.despesaDesde}T00:00:00.000Z`)),
  })

/**
 * O Salvar zera a marca de Despesas quando a conta passa a ler o que a marca já deu por lido: de "Não" para "Sim", ou "Desde" mais cedo (vazio = desde o começo).
 * "Sim" que continua "Sim" com o mesmo "Desde" (só o custo do PIX mudou) ou com um "Desde" mais tarde mantém a marca: o que já entrou antes dele fica.
 */
export function despesaPedeLerDeNovo(antes: Pick<RespostaDaConta, 'despesa' | 'despesaDesde'>, depois: Pick<RespostaDaConta, 'despesa' | 'despesaDesde'>): boolean {
  if (!depois.despesa) return false
  if (!antes.despesa) return true
  if (depois.despesaDesde === null) return antes.despesaDesde !== null
  return antes.despesaDesde !== null && depois.despesaDesde < antes.despesaDesde
}

// Teto da conta, e não o de custoPixDoCampo (99,99%): um "20" digitado no lugar de "0,20" ficaria gravado em cada PIX.
export const TETO_CUSTO_DA_CONTA = 0.1

/** Frase da tela quando o custo da conta sai da faixa (texto do protótipo aprovado). */
export const CUSTO_DA_CONTA_FORA_DA_FAIXA = 'O custo do PIX vai de 0% a 10%.'

/** Custo da conta vindo do campo da tela, em fração (0,20 vira 0.002): de 0 a 10%; vazio vale 0; fora disso ou ilegível, null. */
export function custoDaContaDoCampo(texto: string): number | null {
  const taxa = custoPixDoCampo(texto)
  return taxa !== null && taxa <= TETO_CUSTO_DA_CONTA ? taxa : null
}

export const FRASE_DESDE_QUANDO = 'Informe desde quando esta conta entra em Despesas.'
// A conta que não veio na última leitura só aceita "Não" (L2): ler de novo não adianta se ela não voltou. A tela mostra a frase na linha; o servidor a devolve ao "Sim" forjado.
export const FRASE_CONTA_SO_NAO = 'Esta conta não veio na última leitura. Por enquanto, só dá para responder Não.'
// Pedido que a tela não monta (pedido forjado, tela aberta antes de uma versão, conta que não aceita resposta). Frase única: o Editar grupo (grupos/actions.ts) importa daqui.
export const FRASE_PEDIDO_INCOMPLETO = 'O pedido está incompleto ou desatualizado. Recarregue a página e tente de novo.'
// Grupo ainda sem conversão: o servidor recusa o Salvar com esta frase, e a tela a mostra ao Admin Geral antes de ele tentar.
export const FRASE_NAO_CONVERTIDO = 'Converta este grupo antes de responder.'
/** O Editar grupo recusa URL, remoção ou IDs do PIX num grupo que lê o Open Finance por conta (#634, PR10a): tudo isso é da página do Open Finance do grupo. */
export const FRASE_URL_E_IDS_NA_PAGINA = 'A URL e os IDs deste grupo ficam na página do Open Finance. Recarregue a página e tente de novo.'

/** Recusa da pergunta que outro grupo já tem em "Sim" para a mesma conta (a do protótipo, no PIX; o espelho, em Despesas). */
export function fraseDaTrava(pergunta: 'pix' | 'despesa', grupo: string): string {
  return `Não salvo: esta conta já entra ${pergunta === 'pix' ? 'no PIX' : 'em Despesas'} de ${grupo}. Responda Não lá antes.`
}

/** Nome do outro grupo que já tem "Sim" na mesma conta, por pergunta; null quando nenhum tem. */
export type GrupoComSim = { pix: string | null; despesa: string | null }

/** O outro grupo que já tem "Sim" na conta e a Rede dele. Só os dois nomes: nunca a loja, o CNPJ nem o titular dele. */
export type OutroGrupoComSim = { grupo: string; rede: string }

/** O que a página do Admin Geral sabe de cada linha: o outro grupo com "Sim" em cada pergunta; null quando nenhum tem. */
export type TravasDaConta = { pix: OutroGrupoComSim | null; despesa: OutroGrupoComSim | null }

/** O que o Salvar grava. Sem `pixCustoTaxa`, o custo guardado fica como está (PIX "Não" guarda o custo, P4). */
export type RespostaDaConta = { despesa: boolean; despesaDesde: string | null; pix: boolean; pixCustoTaxa?: string }

export type ResultadoDoPedido = { ok: true; resposta: RespostaDaConta } | { ok: false; erro: string }

/** A conta como a casca a leu; a trava de outro grupo vem à parte, pelo nome do grupo. */
export type ContaParaResponder = Omit<ContaDoGrupo, 'travadaPix' | 'travadaDespesa'>

/**
 * Lê o pedido do Salvar campo a campo e decide o que gravar. Nada do que vem do navegador vale sem conferir o tipo; campo a mais
 * nunca entra. O servidor decide por esta função; a tela só manda o que mostra. `conta` é a linha como estava guardada: a data só pode ficar nula
 * se já era nula, e só se responde conta corrente e de titular da própria Rede; a que não veio na última leitura só aceita "Não" (`soAceitaNao`), que grava nas duas perguntas mesmo travadas. "Não" apaga a data e guarda o custo; na conta presente, a pergunta travada
 * por outro grupo mantém o que está guardado.
 */
export function respostaDoPedido(pedido: unknown, conta: ContaParaResponder, grupoComSim: GrupoComSim): ResultadoDoPedido {
  const recusa = (erro: string): ResultadoDoPedido => ({ ok: false, erro })
  const situacao: ContaDoGrupo = { ...conta, travadaPix: grupoComSim.pix !== null, travadaDespesa: grupoComSim.despesa !== null }
  const estado = estadoDaConta(situacao)
  if (estado === 'titular_outra_rede' || estado === 'sem_perguntas') return recusa(FRASE_PEDIDO_INCOMPLETO)

  if (typeof pedido !== 'object' || pedido === null) return recusa(FRASE_PEDIDO_INCOMPLETO)
  const { despesa, despesaDesde, pix, custo } = pedido as Record<string, unknown>
  if (typeof despesa !== 'boolean' || typeof pix !== 'boolean') return recusa(FRASE_PEDIDO_INCOMPLETO)
  const soNao = soAceitaNao(situacao)
  if (soNao && (despesa || pix)) return recusa(FRASE_CONTA_SO_NAO)

  let desde: string | null = null
  if (despesa) {
    if (grupoComSim.despesa !== null) return recusa(fraseDaTrava('despesa', grupoComSim.despesa))
    const informada = despesaDesde !== undefined && despesaDesde !== null && despesaDesde !== ''
    if (informada) {
      if (typeof despesaDesde !== 'string' || !diaValido(despesaDesde)) return recusa(FRASE_DESDE_QUANDO)
      desde = despesaDesde
    } else if (!(conta.despesa && conta.despesaDesde === null)) {
      return recusa(FRASE_DESDE_QUANDO)
    }
  }

  // Pergunta travada por outro grupo, na conta presente: o "Não" que a tela manda nela é só enchimento (ela não mostra Sim/Não), e gravá-lo apagaria o "Sim" guardado da linha
  // legado (a conta que já estava nos dois grupos). O "Sim" pedido nela já foi recusado: aqui só sobra manter o que está guardado. Na conta que não veio o "Não" é uma escolha (a tela
  // o oferece nas duas perguntas) e grava: a trava só barra o "Sim" duplicado, e manter o guardado deixaria o "Sim" sem como sair.
  const travadaPix = !soNao && grupoComSim.pix !== null
  const travadaDespesa = !soNao && grupoComSim.despesa !== null
  const resposta: RespostaDaConta = {
    despesa: travadaDespesa ? conta.despesa : despesa,
    despesaDesde: travadaDespesa ? conta.despesaDesde : desde,
    pix: travadaPix ? conta.pix : pix,
  }
  if (pix) {
    if (grupoComSim.pix !== null) return recusa(fraseDaTrava('pix', grupoComSim.pix))
    const taxa = typeof custo === 'string' ? custoDaContaDoCampo(custo) : null
    if (taxa === null) return recusa(CUSTO_DA_CONTA_FORA_DA_FAIXA)
    resposta.pixCustoTaxa = String(taxa)
  }
  return { ok: true, resposta }
}

/** Tela da loja que mostra o aviso: PIX, ou Importar do Banco (Despesas). */
export type TelaDaLoja = 'pix' | 'despesas'

const FRASE_DA_NOVA: Record<TelaDaLoja, string> = {
  pix: 'Os PIX dela não aparecem aqui.',
  despesas: 'As saídas dela não aparecem aqui.',
}

const FRASE_DA_SUMIDA: Record<TelaDaLoja, string> = {
  pix: 'Os PIX dela pararam de chegar.',
  despesas: 'As saídas dela pararam de chegar.',
}

// Conta sem final (nula ou vazia): o aviso sai só com o banco, sem inventar o pedaço que falta.
function bancoDoAviso(c: ContaDoGrupo): string {
  return [c.banco, finalDaConta(c)].filter(Boolean).join(', ')
}

const SEM_SITUACAO: SituacaoDaConta = { titularDeOutraRede: false, travadaPix: false, travadaDespesa: false }

/** A conta como a linha guardada a traz, antes de a casca saber o titular e as travas dela. */
export type ContaSemSituacao = Omit<ContaDoGrupo, keyof SituacaoDaConta>

// A conta nova aparece nas duas telas (está fora delas até a resposta). A que sumiu só aparece onde tinha "Sim": "pararam de chegar" seria falso na outra.
function tipoDoAviso(tela: TelaDaLoja, c: ContaDoGrupo): 'nova' | 'sumida' | null {
  const estado = estadoDaConta(c)
  if (estado === 'nova_sem_resposta') return 'nova'
  if (estado === 'sumiu' && (tela === 'pix' ? c.pix : c.despesa)) return 'sumida'
  return null
}

/**
 * A conta pode gerar aviso nesta tela, sem olhar o titular nem as travas: é a regra de `avisosDaLoja` até onde a linha guardada alcança. A casca filtra por aqui antes de pedir ao
 * banco o titular e as travas, que só tiram aviso (titular de outra Rede, trava de outro grupo): nunca criam.
 */
export function podeAvisar(tela: TelaDaLoja, c: ContaSemSituacao): boolean {
  return tipoDoAviso(tela, { ...c, ...SEM_SITUACAO }) !== null
}

/**
 * Avisos do topo da tela da loja, na ordem: contas novas e, depois, as que sumiram (`tipoDoAviso`). Titular de outra Rede e conta sem perguntas nunca geram aviso.
 */
export function avisosDaLoja(tela: TelaDaLoja, contas: ContaDoGrupo[]): string[] {
  const novas = contas.filter((c) => tipoDoAviso(tela, c) === 'nova')
  const sumidas = contas.filter((c) => tipoDoAviso(tela, c) === 'sumida')
  return [
    ...novas.map((c) => `Conta nova no Open Finance, ainda sem resposta: ${bancoDoAviso(c)}. ${FRASE_DA_NOVA[tela]}`),
    ...sumidas.map((c) => `Conta do Open Finance que não veio mais: ${bancoDoAviso(c)}. ${FRASE_DA_SUMIDA[tela]}`),
  ]
}

