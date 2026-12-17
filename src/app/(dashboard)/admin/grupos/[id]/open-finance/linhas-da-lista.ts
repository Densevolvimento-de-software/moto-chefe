// Regra pura da lista de contas do Open Finance do grupo (#634, PR3a-2 B): o que a tela escreve em cada linha. Sem banco: a casca
// entrega as linhas guardadas e o que o MOVA sabe de cada CNPJ. O que sai daqui vai ao navegador, então só leva texto já pronto
// (nunca a URL, o número inteiro da conta nem o id dela no mcp.ai).
import { dataEAsHoraBrt, diaBrt } from '@/lib/data-venda'
import { formatarCpfCnpj } from '@/lib/documento'

export type TipoDaConta = 'corrente' | 'poupanca' | 'cartao'

export type ContaGuardada = {
  id: string
  banco: string
  tipo: TipoDaConta
  final: string | null
  titularDocumento: string | null
  vistaEm: Date
  ausenteDesde: Date | null
}

/** O que o MOVA sabe de um CNPJ titular. CNPJ que nenhum grupo cadastrou (ou CPF) fica fora do mapa: é "fora do MOVA". */
export type TitularConhecido = { tipo: 'rede'; razaoSocial: string | null } | { tipo: 'outra_rede'; rede: string }

export type LinhaDaTela = { id: string; rotulo: string; sumiuEm: string | null; titular: string; titularDetalhe: string | null }

const TIPO: Record<TipoDaConta, string> = { corrente: 'Corrente', poupanca: 'Poupança', cartao: 'Cartão de crédito' }

function titularDaTela(documento: string | null, conhecido: TitularConhecido | undefined): Pick<LinhaDaTela, 'titular' | 'titularDetalhe'> {
  if (!documento) return { titular: 'Não informado', titularDetalhe: null }
  const numero = formatarCpfCnpj(documento)
  if (conhecido?.tipo === 'outra_rede') return { titular: conhecido.rede, titularDetalhe: 'titular de outra Rede' }
  if (conhecido?.razaoSocial) return { titular: conhecido.razaoSocial, titularDetalhe: numero }
  return { titular: numero, titularDetalhe: null }
}

// "16/12/2026 às 17h19": a hora de Brasília, com "h" entre hora e minuto.
const comHoraEmH = (d: Date) => dataEAsHoraBrt(d).replace(/:(\d{2})$/, 'h$1')

export function resumoDaLista(contas: ContaGuardada[], conhecidos: ReadonlyMap<string, TitularConhecido>) {
  const linhas: LinhaDaTela[] = contas.map(c => ({
    id: c.id,
    rotulo: `${c.banco} · ${TIPO[c.tipo]}${c.final ? ` · final ${c.final}` : ''}`,
    sumiuEm: c.ausenteDesde ? diaBrt(c.ausenteDesde) : null,
    ...titularDaTela(c.titularDocumento, c.titularDocumento ? conhecidos.get(c.titularDocumento) : undefined),
  }))
  // A hora da leitura é a da conta vista ou a da conta marcada como sumida: as duas gravam na hora de ler.
  const horas = contas.flatMap(c => [c.vistaEm, c.ausenteDesde]).filter((d): d is Date => d !== null)
  return {
    linhas,
    presentes: contas.filter(c => !c.ausenteDesde).length,
    ultimaLeitura: horas.length > 0 ? comHoraEmH(new Date(Math.max(...horas.map(Number)))) : null,
  }
}
