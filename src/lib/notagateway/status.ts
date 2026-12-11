/**
 * Classificação dos status da NF de saída: os da Nota Gateway e os nossos
 * (Enviando, Processando, Descartada). Trava, consulta e tela decidem pela mesma lista.
 * Status oficiais: https://docs.notagateway.com.br/v2/docs/status-da-nota-fiscal
 *
 * A nota denegada também volta "Negada" da API; o que a distingue é o código no
 * motivo (ehDenegada). 'Denegada' fica na lista só por garantia (#347).
 */

/**
 * Só estes liberam nova emissão. A trava (índice de nota única, na migração mais
 * recente que o cria, e checagem antes de emitir) é por exclusão de propósito: status intermediário, ou que a API passe
 * a ter depois, segura a venda em vez de deixar sair uma segunda nota (#80).
 */
export const STATUS_MORTOS = ['Negada', 'Denegada', 'Cancelada', 'Descartada']

const STATUS_FINAIS = [...STATUS_MORTOS, 'Autorizada', 'CancelamentoNegado']

/** Vale na SEFAZ e não está em cancelamento: a frase da devolução no cartão (#706) e a NF que a devolução libera (#713). */
export const STATUS_QUE_VALEM_NA_SEFAZ = ['Autorizada', 'CancelamentoNegado']

/** Devolução viva (fora de STATUS_MORTOS, inclusive Enviando e Processando): trava o cancelamento da NF de venda (índice 0230, mesma lista). */
export function ehDevolucaoViva(status: string): boolean {
  return !STATUS_MORTOS.includes(status)
}

export function temDevolucaoViva(devolucoes: { status: string }[]): boolean {
  return devolucoes.some(d => ehDevolucaoViva(d.status))
}

/** Frase da recusa do cancelamento da NF de venda com devolução viva (servidor e tela). */
export const MENSAGEM_CANCELAMENTO_COM_DEVOLUCAO = 'Esta NF tem NF de devolução: não dá para cancelar'

/** O cartão troca os botões de cancelar pela frase só na NF que ofereceria cancelar (#706). */
export function mostraFraseDaDevolucao(nota: { status: string; devolucaoViva: boolean }): boolean {
  return nota.devolucaoViva && STATUS_QUE_VALEM_NA_SEFAZ.includes(nota.status)
}

/** Final: a nota não muda mais sozinha. Nos demais a tela oferece "Consultar". */
export function ehFinal(status: string): boolean {
  return STATUS_FINAIS.includes(status)
}

/**
 * Espera antes de descartar uma tentativa presa em Enviando (#88). A Nota Gateway
 * registra a nota ao recebê-la; a espera cobre o envio que ainda estava em
 * andamento, que hoje pode durar até o limite da função na Vercel.
 */
export const MINUTOS_PARA_DESCARTAR = 15

/** Tentativa que ficou em Enviando: o envio falhou e a nota pode não ter chegado. */
export function podeDescartarTentativa(nota: { status: string; criadoEm: string }, agora: Date): boolean {
  return nota.status === 'Enviando' && agora.getTime() - new Date(nota.criadoEm).getTime() >= MINUTOS_PARA_DESCARTAR * 60 * 1000
}

/** A SEFAZ não autorizou a nota. */
export function ehRecusada(status: string): boolean {
  return status === 'Negada' || status === 'Denegada'
}

/** Código da SEFAZ no início do motivo ("301 - Uso Denegado", "539: ..."); o separador varia. */
export function codigoRecusa(motivo: string | null): number | null {
  const m = motivo?.trim().match(/^(\d{3})(?!\d)/)
  return m ? Number(m[1]) : null
}

type NotaComMotivo = { status: string; motivoStatus: string | null }

/**
 * Denegada (301 emitente, 302/303 destinatário irregular): o número fica
 * registrado na SEFAZ e não volta a ser usado.
 */
export function ehDenegada(n: NotaComMotivo): boolean {
  if (n.status === 'Denegada') return true
  if (!ehRecusada(n.status)) return false
  const codigo = codigoRecusa(n.motivoStatus)
  return codigo === 301 || codigo === 302 || codigo === 303
}

/** 539: o número já foi usado em outra nota na SEFAZ. */
export function ehDuplicidade(n: NotaComMotivo): boolean {
  return ehRecusada(n.status) && codigoRecusa(n.motivoStatus) === 539
}

/**
 * O número desta nota ficou sem dono na SEFAZ e pode ser inutilizado por outra
 * (#597): só a recusada não denegada e a descartada (nunca chegou à Nota Gateway).
 * A lista é do que LIBERA: qualquer outro status, inclusive um novo da API, ocupa
 * o número, como a trava por exclusão do #80.
 */
export function numeroLivre(n: NotaComMotivo): boolean {
  if (n.status === 'Descartada') return true
  return ehRecusada(n.status) && !ehDenegada(n)
}

/**
 * Recusa que se reenvia com o mesmo id (e o mesmo número): na rejeição a Nota
 * Gateway manda os dados novos com o número da tentativa; no erro 4xx dela a
 * nota nem foi registrada. Só a denegada pede id novo (#347).
 */
export function reenviaMesmoNumero(n: NotaComMotivo): boolean {
  return ehRecusada(n.status) && !ehDenegada(n)
}

/**
 * Ao abrir o painel, a última tentativa do ambiente, se recusada: a tela da
 * recusa aparece sem enviar nem consultar de novo (#347). Lista do mais recente.
 * É a recusa aberta da venda: o servidor do vendedor usa esta mesma função (#535).
 */
export function recusaParaAbrir<N extends NotaComMotivo & { ambiente: string }>(notas: N[], ambiente: string): N | null {
  const ultima = notas.find(n => n.ambiente === ambiente)
  return ultima && ehRecusada(ultima.status) ? ultima : null
}

/**
 * O statusSefaz só serve de motivo à nota recusada: na nota cancelada do teste no
 * staging (09/10/2026), ele veio "100 - Autorizado o uso da NF-e".
 */
export function motivoDoStatus(n: { status: string; motivoStatus: string | null; statusSefaz: string | null }): string | null {
  return n.motivoStatus ?? (ehRecusada(n.status) ? n.statusSefaz : null)
}

/** Regra geral da SEFAZ: 24h contadas da autorização; depois disso ela recusa com 220. */
const PRAZO_CANCELAMENTO_MS = 24 * 60 * 60 * 1000

/**
 * A marca do pedido (#720): o cancelamento a grava sob a trava da NF, antes do DELETE. Usa o nome do status da
 * Nota Gateway de propósito: a trava de venda, a devolução e a tela já leem esta lista, e nenhuma precisa de regra nova.
 */
export const MARCA_DO_CANCELAMENTO = 'SolicitandoCancelamento'

const EM_CANCELAMENTO = [MARCA_DO_CANCELAMENTO, 'CancelamentoSolicitado', 'EmProcessoDeCancelamento', 'CanceladaAguardandoAtualizacaoPDF']

/** Cancelamento pedido, à espera da SEFAZ. */
export function emCancelamento(status: string): boolean {
  return EM_CANCELAMENTO.includes(status)
}

/**
 * Fim de um pedido de cancelamento. Logo depois do pedido, a consulta ainda pode
 * devolver o estado de antes: a Autorizada, ou a recusa do pedido anterior, que
 * só conta se a Nota Gateway alterou a nota depois do pedido. Sem essa data, a
 * recusa de um "Tentar de novo" só aparece no fim das consultas.
 */
export function cancelamentoConcluido(
  n: { status: string; dataUltimaAlteracao: string | null },
  pedido: { statusAntes: string; em: Date },
): boolean {
  if (n.status === 'Cancelada') return true
  if (n.status !== 'CancelamentoNegado') return false
  return pedido.statusAntes !== 'CancelamentoNegado' || (!!n.dataUltimaAlteracao && new Date(n.dataUltimaAlteracao) >= pedido.em)
}

export type SituacaoCancelamento = 'disponivel' | 'fora_do_prazo' | 'em_andamento' | 'indisponivel' | 'sem_data'

/**
 * Só nota autorizada (ou com cancelamento negado) cancela. Pedir o cancelamento
 * de uma negada também volta "Cancelada" da API, mas é cancelamento lógico,
 * sem nada na SEFAZ.
 */
export function situacaoCancelamento(nota: { status: string; dataAutorizacao: string | null }, agora: Date): SituacaoCancelamento {
  if (emCancelamento(nota.status)) return 'em_andamento'
  if (nota.status !== 'Autorizada' && nota.status !== 'CancelamentoNegado') return 'indisponivel'
  if (!nota.dataAutorizacao) return 'sem_data'
  return agora < limiteCancelamento(nota.dataAutorizacao) ? 'disponivel' : 'fora_do_prazo'
}

/** Por que o pedido não marca a NF (#720), na ordem em que o cancelamento confere: devolução viva, cancelamento em andamento, pedido extemporâneo, situação. */
export type RecusaDoCancelamento = 'devolucao_viva' | 'extemporaneo' | Exclude<SituacaoCancelamento, 'disponivel'>

/**
 * Status que a NF fica depois de uma consulta com a marca do pedido (#720). A marca sai quando a Nota Gateway mostra o
 * cancelamento ou quando tem MINUTOS_PARA_DESCARTAR ou mais. Até lá, Autorizada (o estado de antes do pedido) não a apaga.
 * CancelamentoNegado é ambíguo (pode ser o de antes do pedido): a data da última alteração da NG decide, como em `cancelamentoConcluido`;
 * sem data, segura: a marca só sai pelo prazo ou pela NG mostrar o cancelamento. Com o status de antes do pedido (`pedido`),
 * a conclusão de `cancelamentoConcluido` vale: a recusa que o pedido trouxe sai da marca.
 */
export function statusQueFica(
  n: { status: string; dataUltimaAlteracao: string | null },
  cancelamentoEm: Date | null,
  agora: Date,
  pedido?: { statusAntes: string; em: Date },
): string {
  if (cancelamentoEm === null || agora.getTime() - cancelamentoEm.getTime() >= MINUTOS_PARA_DESCARTAR * 60 * 1000) return n.status
  if (pedido && cancelamentoConcluido(n, pedido)) return n.status
  if (n.status === 'Autorizada') return MARCA_DO_CANCELAMENTO
  if (n.status === 'CancelamentoNegado' && (!n.dataUltimaAlteracao || new Date(n.dataUltimaAlteracao) < cancelamentoEm)) return MARCA_DO_CANCELAMENTO
  return n.status
}

/**
 * O que impede a marca, lido sob o FOR UPDATE da NF: null = pode marcar. A devolução viva vem antes da situação, como
 * a frase que o servidor e a tela mostram; o cancelamento em andamento vem antes do extemporâneo, que diria outro motivo. No pedido extemporâneo, a situação vale só se for `fora_do_prazo` de produção.
 */
export function motivoQueImpedeMarcar(
  nota: { status: string; ambiente: string; dataAutorizacao: string | null },
  devolucoes: { status: string }[],
  extemporaneo: boolean,
  agora: Date,
): RecusaDoCancelamento | null {
  if (temDevolucaoViva(devolucoes)) return 'devolucao_viva'
  if (emCancelamento(nota.status)) return 'em_andamento'
  if (extemporaneo) return podeCancelarExtemporaneo(nota, agora) ? null : 'extemporaneo'
  const situacao = situacaoCancelamento(nota, agora)
  return situacao === 'disponivel' ? null : situacao
}

/**
 * Depois das 24h, o contador pede à SEFAZ que libere o cancelamento; liberado, o
 * MOVA pede pela Nota Gateway como no prazo (#176). Homologação nunca valeu na SEFAZ.
 */
export function podeCancelarExtemporaneo(
  nota: { status: string; ambiente: string; dataAutorizacao: string | null },
  agora: Date,
): boolean {
  return nota.ambiente === 'Producao' && situacaoCancelamento(nota, agora) === 'fora_do_prazo'
}

export function normalizarContador(bruto: string): { ok: true; contador: string } | { ok: false; error: string } {
  const contador = bruto.trim()
  if (!contador) return { ok: false, error: 'Informe o contador que fez o pedido à SEFAZ' }
  return { ok: true, contador }
}

export function limiteCancelamento(dataAutorizacao: string): Date {
  return new Date(new Date(dataAutorizacao).getTime() + PRAZO_CANCELAMENTO_MS)
}

/**
 * Só a nota que valeu na SEFAZ desfaz o faturamento: sem data de autorização,
 * "Cancelada" é o cancelamento lógico de uma negada. Homologação nunca faturou.
 */
export function deveDesfazerFaturamento(nota: { status: string; ambiente: string; dataAutorizacao: string | null }): boolean {
  return nota.status === 'Cancelada' && nota.ambiente === 'Producao' && !!nota.dataAutorizacao
}

/**
 * O que a resposta da API faz com a venda. Só na troca de status: consultar de
 * novo uma nota que já estava autorizada ou cancelada não desfaz uma correção
 * feita à mão na venda ou na moto.
 */
export function efeitoNaVenda(
  statusAntes: string | null,
  nota: { status: string; ambiente: string; dataAutorizacao: string | null },
): 'faturar' | 'desfazer' | null {
  // A marca só se põe sobre Autorizada ou CancelamentoNegado, que já faturaram a venda: a volta para Autorizada não refatura (#720).
  const antes = statusAntes === MARCA_DO_CANCELAMENTO ? 'Autorizada' : statusAntes
  if (nota.status === antes || nota.ambiente !== 'Producao') return null
  if (nota.status === 'Autorizada') return 'faturar'
  return deveDesfazerFaturamento(nota) ? 'desfazer' : null
}

export type TravaDoCancelamento =
  'emissao_em_andamento' | 'devolucao_em_andamento' | 'cancelar_nf' | 'cancelamento_em_andamento' | 'tentar_de_novo' | 'fora_do_prazo' | 'sem_data'

/** O que a trava lê de uma NF de devolução: a NF que ela devolve, o status, o número e o ambiente. */
export type DevolucaoDaNota = { notaOriginalId: string; status: string; numero: string | null; ambiente: string }

/** NF de produção viva: a que trava a venda. O índice de nota única deixa no máximo uma por venda. */
export function notaVivaDeProducao<N extends { ambiente: string; status: string }>(notas: N[]): N | undefined {
  return notas.find(n => n.ambiente === 'Producao' && !STATUS_MORTOS.includes(n.status))
}

/**
 * A NF de produção viva que vale, com a devolução Autorizada dela (#713): o "Cancelar venda" libera.
 * Só conta a devolução da própria NF e do mesmo ambiente; a de outra Conta não chega aqui (quem lê filtra pela Conta).
 */
export function devolucaoLiberadora<N extends { id: string; ambiente: string; status: string }, D extends DevolucaoDaNota>(
  notas: N[],
  devolucoes: D[],
): { nota: N; devolucao: D } | null {
  const nota = notaVivaDeProducao(notas)
  if (!nota || !STATUS_QUE_VALEM_NA_SEFAZ.includes(nota.status)) return null
  const devolucao = devolucoes.find(d => d.notaOriginalId === nota.id && d.ambiente === nota.ambiente && ehDevolucaoViva(d.status))
  return devolucao?.status === 'Autorizada' ? { nota, devolucao } : null
}

/**
 * Trava do "Cancelar venda" (ADR-0014), com a nota que trava. Só a nota de
 * produção viva trava: a de homologação nunca valeu na SEFAZ, e a morta não vale
 * mais. Devolução Autorizada da nota libera (#713); devolução viva em andamento trava antes da NF.
 */
export function travaDoCancelamentoDaVenda<N extends { id: string; ambiente: string; status: string; dataAutorizacao: string | null }>(
  notas: N[],
  agora: Date,
  devolucoes: DevolucaoDaNota[] = [],
): { trava: TravaDoCancelamento; nota: N } | null {
  const nota = notaVivaDeProducao(notas)
  if (!nota || devolucaoLiberadora(notas, devolucoes)) return null
  const emAndamento = devolucoes.some(d => d.notaOriginalId === nota.id && ehDevolucaoViva(d.status) && d.status !== 'Autorizada')
  if (emAndamento) return { trava: 'devolucao_em_andamento', nota }
  const situacao = situacaoCancelamento(nota, agora)
  const trava: TravaDoCancelamento =
    situacao === 'disponivel' ? (nota.status === 'CancelamentoNegado' ? 'tentar_de_novo' : 'cancelar_nf')
    : situacao === 'em_andamento' ? 'cancelamento_em_andamento'
    : situacao === 'indisponivel' ? 'emissao_em_andamento'
    : situacao
  return { trava, nota }
}

/**
 * A NF da venda é a de produção devolvida que libera o cancelamento (#713). Com rascunho do Bling (`blingNfeId`) não libera:
 * o número pode repetir o da NF do MOVA, e a NF da venda é a do Bling (#746, ADR-0014).
 */
export function nfDaVendaEhDevolvida(notaFiscalSaida: string | null, numeroDaNotaDevolvida: string | null, blingNfeId: string | null): boolean {
  return !!notaFiscalSaida && numeroDaNotaDevolvida === notaFiscalSaida && !blingNfeId
}

/**
 * A NF da venda não é a do MOVA: veio do Bling ou foi digitada (#746). É a do MOVA só com o número da NF viva de produção
 * da Conta e sem rascunho do Bling; número igual ao de NF morta ou de homologação não conta, porque a NF do MOVA morta
 * não trava nada e o número pode ter vindo do Bling. `notasDaConta`: as NFs de saída da Conta de quem pergunta.
 */
export function nfDaVendaEhDoBling<N extends { numero: string | null; ambiente: string; status: string }>(
  notaFiscalSaida: string | null, blingNfeId: string | null, notasDaConta: N[],
): boolean {
  return !!notaFiscalSaida && (!!blingNfeId || notaVivaDeProducao(notasDaConta)?.numero !== notaFiscalSaida)
}

/** Frase do número da NF no Editar venda quando a NF do MOVA viva trava a troca (#746). Tela e servidor usam o mesmo texto. */
export const MENSAGEM_NUMERO_DA_NF_TRAVADO = 'Esta NF foi emitida pelo MOVA: o número não muda aqui.'

/**
 * Editar venda não troca o número da NF de saída enquanto a NF do MOVA viva de produção existir: a emissão do MOVA recusa
 * venda com NF, então com NF viva o número da venda é a prova de que a NF é a do MOVA (#746).
 */
export function numeroDaNfTravadoNaEdicao(temNfVivaDeProducao: boolean, numeroAtual: string | null): boolean {
  return temNfVivaDeProducao && !!numeroAtual
}

/** Forma do selo da NF; a cor vem de seloDoStatus (ou do selo próprio do cartão). */
export const CLASSE_BASE_DO_SELO = 'inline-flex h-5 items-center rounded-full border px-2 text-xs font-medium'

/**
 * Selo da NF de saída pelo status (texto e cor). Status fora da lista cai em "Em processamento", nunca em
 * "Autorizada": uma NF que a tela não sabe ler não pode parecer válida (#80).
 */
export function seloDoStatus(status: string): { rotulo: string; classes: string } {
  if (status === 'Autorizada') return { rotulo: 'Autorizada', classes: 'border-success/30 bg-success/10 text-success' }
  if (ehRecusada(status)) return { rotulo: 'Não autorizada', classes: 'border-destructive/30 bg-destructive/10 text-destructive' }
  if (status === 'Descartada') return { rotulo: 'Descartada', classes: 'border-input bg-muted text-muted-foreground' }
  return { rotulo: 'Em processamento', classes: 'border-border bg-muted text-foreground' }
}
