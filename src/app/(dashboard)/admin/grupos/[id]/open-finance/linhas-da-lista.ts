// Regra pura da lista de contas do Open Finance do grupo (#634, PR3a-2 B): o que a tela escreve em cada linha. Sem banco: a casca
// entrega as linhas guardadas e o que o MOVA sabe de cada CNPJ. O que sai daqui vai ao navegador, então só leva texto já pronto
// (nunca a URL, o número inteiro da conta nem o id dela no mcp.ai).
import { percentualDoPix } from '@/lib/custo-pix'
import { dataEAsHoraBrt, dataPuraBr, diaBrt } from '@/lib/data-venda'
import { formatarCpfCnpj } from '@/lib/documento'
import type { ContaGuardada, TitularConhecido } from '@/lib/open-finance-contas'
import type { TipoDaConta } from '@/lib/open-finance-leitura'
import { estadoDaConta, FRASE_CONTA_SO_NAO, type EstadoDaConta, type OutroGrupoComSim, type TravasDaConta } from '@/lib/open-finance-por-conta'

/** Com que a tela começa cada pergunta: `null` até a conta ser respondida. `custo` é o texto do campo, em % (taxa 0.008 = "0,80"). */
export type RespostaDaTela = { despesa: boolean | null; desde: string | null; pix: boolean | null; custo: string }

export type LinhaDaTela = {
  id: string; rotulo: string; sumiuEm: string | null; titular: string; titularDetalhe: string | null
  /** `estadoDaConta`, a função do servidor, com a mesma informação que ele usa: a conta ainda não respondida que outro grupo já tem em "Sim" sai como `travada_outro_grupo`. */
  estado: EstadoDaConta
  /** Frase no lugar das duas perguntas (poupança e cartão); `null` nas contas correntes. */
  semPerguntas: string | null
  /** Texto de cada pergunta, sem Sim/Não nem Salvar (titular de outra Rede, e a conta que não veio sem nenhum "Sim" guardado); `null` quando a conta recebe resposta. */
  guardadas: { despesa: string; pix: string } | null
  /**
   * A conta que não veio na última leitura e ainda tem "Sim" guardado só aceita "Não" (L2): `frase` é o porquê, mostrado na linha; `despesa` e `pix` são a nota do "Sim" guardado
   * de cada pergunta (a pergunta que já é "Não" fica com `null`, e mostra o texto fixo). `null` nas outras contas.
   */
  soNao: { frase: string; despesa: string | null; pix: string | null } | null
  /** Texto no lugar de cada pergunta que outro grupo já tem em "Sim", sem Sim/Não ("No PIX de G (Rede R)"); `null` na pergunta que segue respondível. */
  travadas: { despesa: string | null; pix: string | null }
  resposta: RespostaDaTela
}

const TIPO: Record<TipoDaConta, string> = { corrente: 'Corrente', poupanca: 'Poupança', cartao: 'Cartão de crédito' }

function titularDaTela(documento: string | null, conhecido: TitularConhecido | undefined): Pick<LinhaDaTela, 'titular' | 'titularDetalhe'> {
  if (!documento) return { titular: 'Não informado', titularDetalhe: null }
  const numero = formatarCpfCnpj(documento)
  if (conhecido?.tipo === 'outra_rede') return { titular: conhecido.rede, titularDetalhe: 'titular de outra Rede' }
  if (conhecido?.razaoSocial) return { titular: conhecido.razaoSocial, titularDetalhe: numero }
  return { titular: numero, titularDetalhe: null }
}

const SEM_PERGUNTAS: Partial<Record<TipoDaConta, string>> = { poupanca: 'poupança fica fora', cartao: 'aparece em Cartões' }
export const NAO_ENTRA = 'Não entra'
const NAO_ENTRA_NAS_DUAS = { despesa: NAO_ENTRA, pix: NAO_ENTRA }
const NENHUMA_TRAVADA: LinhaDaTela['travadas'] = { despesa: null, pix: null }
const SEM_TRAVAS: TravasDaConta = { pix: null, despesa: null }

const travadaEmTexto = (onde: string, o: OutroGrupoComSim | null) => (o ? `${onde} ${o.grupo} (Rede ${o.rede})` : null)

const custoDoCampo = (taxa: string) => percentualDoPix(Number(taxa)).replace('%', '')

// Só a conta que não veio e tem "Sim" guardado tem o que responder (e só "Não"); a nota diz o que o "Não" vai apagar, e o texto do Sim/Não some ao clicar nele.
function soNaoDaConta(c: ContaGuardada): LinhaDaTela['soNao'] {
  if (!c.despesa && !c.pix) return null
  return {
    frase: FRASE_CONTA_SO_NAO,
    despesa: c.despesa ? `Guardado: ${c.despesaDesde ? `desde ${dataPuraBr(c.despesaDesde)}` : 'desde o começo'}` : null,
    pix: c.pix ? `Guardado: custo ${custoDoCampo(c.pixCustoTaxa)}%` : null,
  }
}

// "16/12/2026 às 17h19": a hora de Brasília, com "h" entre hora e minuto.
const comHoraEmH = (d: Date) => dataEAsHoraBrt(d).replace(/:(\d{2})$/, 'h$1')

/** A marca do grupo já convertido: "Convertido em 17/12/2026 às 16h40 por Maria", na hora de Brasília. Sem o usuário (apagado depois da conversão), sem o "por". */
export const marcaDaConversao = (em: Date, por: string | null) => `Convertido em ${comHoraEmH(em)}${por ? ` por ${por}` : ''}`

/** `travasPorLinha`: o outro grupo com "Sim" em cada pergunta, por id de linha (`travasDoGrupo`); linha sem entrada não tem trava. */
export function resumoDaLista(contas: ContaGuardada[], conhecidos: ReadonlyMap<string, TitularConhecido>, travasPorLinha: ReadonlyMap<string, TravasDaConta>) {
  const linhas: LinhaDaTela[] = contas.map(c => {
    const conhecido = c.titularDocumento ? conhecidos.get(c.titularDocumento) : undefined
    const trava = travasPorLinha.get(c.id) ?? SEM_TRAVAS
    const estado = estadoDaConta({ ...c, titularDeOutraRede: conhecido?.tipo === 'outra_rede', travadaPix: trava.pix !== null, travadaDespesa: trava.despesa !== null })
    // Quem não recebe resposta (sumida, de outra Rede, poupança, cartão) já mostra outro texto, e o nome do outro grupo não chega à tela.
    const recebeResposta = estado !== 'sumiu' && estado !== 'titular_outra_rede' && estado !== 'sem_perguntas'
    const soNao = estado === 'sumiu' ? soNaoDaConta(c) : null
    return {
      id: c.id,
      rotulo: `${c.banco} · ${TIPO[c.tipo]}${c.final ? ` · final ${c.final}` : ''}`,
      sumiuEm: c.ausenteDesde ? diaBrt(c.ausenteDesde) : null,
      ...titularDaTela(c.titularDocumento, conhecido),
      estado,
      semPerguntas: estado === 'sem_perguntas' ? SEM_PERGUNTAS[c.tipo] ?? null : null,
      // A conta que não veio recebe resposta (só "Não") quando ainda tem "Sim" guardado; sem ele não há o que responder.
      guardadas: (estado === 'sumiu' && soNao === null) || estado === 'titular_outra_rede' ? NAO_ENTRA_NAS_DUAS : null,
      soNao,
      travadas: recebeResposta ? { despesa: travadaEmTexto('Em Despesas de', trava.despesa), pix: travadaEmTexto('No PIX de', trava.pix) } : NENHUMA_TRAVADA,
      resposta: { despesa: c.respondidoEm ? c.despesa : null, desde: c.despesaDesde, pix: c.respondidoEm ? c.pix : null, custo: custoDoCampo(c.pixCustoTaxa) },
    }
  })
  // A hora da leitura é a da conta vista ou a da conta marcada como sumida: as duas gravam na hora de ler.
  const horas = contas.flatMap(c => [c.vistaEm, c.ausenteDesde]).filter((d): d is Date => d !== null)
  return {
    linhas,
    presentes: contas.filter(c => !c.ausenteDesde).length,
    ultimaLeitura: horas.length > 0 ? comHoraEmH(new Date(Math.max(...horas.map(Number)))) : null,
  }
}
