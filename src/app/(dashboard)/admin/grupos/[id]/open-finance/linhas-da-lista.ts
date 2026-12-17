// Regra pura da lista de contas do Open Finance do grupo (#634, PR3a-2 B): o que a tela escreve em cada linha. Sem banco: a casca
// entrega as linhas guardadas e o que o MOVA sabe de cada CNPJ. O que sai daqui vai ao navegador, então só leva texto já pronto
// (nunca a URL, o número inteiro da conta nem o id dela no mcp.ai).
import { percentualDoPix } from '@/lib/custo-pix'
import { dataEAsHoraBrt, dataPuraBr, diaBrt } from '@/lib/data-venda'
import { formatarCpfCnpj } from '@/lib/documento'
import type { ContaGuardada, TitularConhecido } from '@/lib/open-finance-contas'
import type { TipoDaConta } from '@/lib/open-finance-leitura'
import { estadoDaConta, type EstadoDaConta } from '@/lib/open-finance-por-conta'

/** Com que a tela começa cada pergunta: `null` até a conta ser respondida. `custo` é o texto do campo, em % (taxa 0.008 = "0,80"). */
export type RespostaDaTela = { despesa: boolean | null; desde: string | null; pix: boolean | null; custo: string }

export type LinhaDaTela = {
  id: string; rotulo: string; sumiuEm: string | null; titular: string; titularDetalhe: string | null
  /** `estadoDaConta`, a função do servidor, sem a trava de outro grupo (ela entra no 3b-3): a conta ainda não respondida que outro grupo já tem em "Sim" sai como `nova_sem_resposta`, e o servidor recusa o "Sim" com a frase da trava. */
  estado: EstadoDaConta
  /** Frase no lugar das duas perguntas (poupança e cartão); `null` nas contas correntes. */
  semPerguntas: string | null
  /** Texto de cada pergunta, sem Sim/Não nem Salvar (conta que sumiu e titular de outra Rede); `null` quando a conta recebe resposta. */
  guardadas: { despesa: string; pix: string } | null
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
const NAO_ENTRA = 'Não entra'

const custoDoCampo = (taxa: string) => percentualDoPix(Number(taxa)).replace('%', '')

// A conta que sumiu mostra o que ficou gravado; a que nunca foi respondida não entra em nada.
function respostasEmTexto(c: ContaGuardada): { despesa: string; pix: string } {
  if (!c.respondidoEm) return { despesa: NAO_ENTRA, pix: NAO_ENTRA }
  const desde = c.despesaDesde ? `Sim, desde ${dataPuraBr(c.despesaDesde)} (guardado)` : 'Sim (guardado)'
  return { despesa: c.despesa ? desde : NAO_ENTRA, pix: c.pix ? `Sim, custo ${custoDoCampo(c.pixCustoTaxa)}% (guardado)` : NAO_ENTRA }
}

// "16/12/2026 às 17h19": a hora de Brasília, com "h" entre hora e minuto.
const comHoraEmH = (d: Date) => dataEAsHoraBrt(d).replace(/:(\d{2})$/, 'h$1')

export function resumoDaLista(contas: ContaGuardada[], conhecidos: ReadonlyMap<string, TitularConhecido>) {
  const linhas: LinhaDaTela[] = contas.map(c => {
    const conhecido = c.titularDocumento ? conhecidos.get(c.titularDocumento) : undefined
    // `travadaPix`/`travadaDespesa` ficam falsos: a tela ainda não sabe do "Sim" em outro grupo (3b-3).
    const estado = estadoDaConta({ ...c, titularDeOutraRede: conhecido?.tipo === 'outra_rede', travadaPix: false, travadaDespesa: false })
    return {
      id: c.id,
      rotulo: `${c.banco} · ${TIPO[c.tipo]}${c.final ? ` · final ${c.final}` : ''}`,
      sumiuEm: c.ausenteDesde ? diaBrt(c.ausenteDesde) : null,
      ...titularDaTela(c.titularDocumento, conhecido),
      estado,
      semPerguntas: estado === 'sem_perguntas' ? SEM_PERGUNTAS[c.tipo] ?? null : null,
      guardadas: estado === 'sumiu' ? respostasEmTexto(c) : estado === 'titular_outra_rede' ? { despesa: NAO_ENTRA, pix: NAO_ENTRA } : null,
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
