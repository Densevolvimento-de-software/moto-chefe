// Regra da API de vendas de peça (#324, ADR-0021). Puro: sem banco e sem relógio. Uma linha é um item da venda. A consulta
// já filtrou pelas lojas que saem e pelo período; aqui se monta a linha e se lê o cursor.
import type { Periodo } from '@/lib/api-leitura-vendas'
import { codificarCursorObjeto, decodificarCursorObjeto, MAIOR_NUMERO_DO_CURSOR } from '@/lib/api-leitura-pagina'
import { pessoaDaApi } from '@/lib/api-leitura-pessoas'
import { clienteDoCadastroOuSolto, type ClienteDaApi, type DadosDoComprador } from '@/lib/api-leitura-cliente'
import { hojeBrt } from '@/lib/data-venda'
import { ehUuid } from '@/lib/uuid'

/** Ordem da página: data da venda até o milissegundo, número da venda e id do item (o número não é único). */
export type CursorVendaPeca = { d: string; n: number; i: string }

export type LinhaVendaPecaBanco = {
  itemId: string; dataVenda: Date; numero: number
  lojaId: string; lojaNome: string
  vendedorId: string | null; vendedorNome: string | null
  peca: string; quantidade: number; valorUnitario: number; valor: number
  totalCobrado: number; temBonificacao: boolean
  cadastro: DadosDoComprador | null
  /** O comprador do balcão, gravado na venda sem cadastro. */
  solto: Partial<DadosDoComprador>
}

/** Só estes campos saem. `totalCobrado`, `temBonificacao` e `cliente` são da venda e repetem em cada item dela. */
export type VendaPecaDaApi = {
  data: string; numero: number
  loja: { id: string; nome: string }
  vendedor: { id: string; nome: string } | null
  peca: string; quantidade: number; valorUnitario: number; valor: number
  totalCobrado: number; temBonificacao: boolean
  cliente: ClienteDaApi | null
}

export function linhaDaVendaPeca(l: LinhaVendaPecaBanco): VendaPecaDaApi {
  return {
    data: hojeBrt(l.dataVenda),
    numero: l.numero,
    loja: { id: l.lojaId, nome: l.lojaNome },
    vendedor: pessoaDaApi(l.vendedorId, l.vendedorNome),
    peca: l.peca,
    quantidade: l.quantidade,
    valorUnitario: l.valorUnitario,
    valor: l.valor,
    totalCobrado: l.totalCobrado,
    temBonificacao: l.temBonificacao,
    cliente: clienteDoCadastroOuSolto(l.cadastro, l.solto),
  }
}

export function cursorDaUltimaVendaPeca(l: { dataVenda: Date; numero: number; itemId: string }): CursorVendaPeca {
  return { d: l.dataVenda.toISOString(), n: l.numero, i: l.itemId }
}

export function codificarCursorDaVendaPeca(c: CursorVendaPeca): string {
  return codificarCursorObjeto({ d: c.d, n: c.n, i: c.i })
}

/**
 * Lê o cursor da página. Valida campo a campo: só as chaves d, n e i; data em ISO com milissegundo (ida e volta dão o
 * mesmo texto); número inteiro positivo; id que é UUID; dia de Brasília dentro do período. Sem cursor é a 1ª página.
 */
export function lerCursorDaVendaPeca(texto: string | null, periodo: Periodo): { ok: true; cursor: CursorVendaPeca | null } | { ok: false } {
  if (texto === null) return { ok: true, cursor: null }
  const valor = decodificarCursorObjeto(texto)
  if (valor === null || Object.keys(valor).sort().join(',') !== 'd,i,n') return { ok: false }
  const { d, n, i } = valor
  if (typeof d !== 'string' || typeof n !== 'number' || typeof i !== 'string') return { ok: false }
  if (!Number.isSafeInteger(n) || n < 1 || n > MAIOR_NUMERO_DO_CURSOR || !ehUuid(i)) return { ok: false }
  const instante = Date.parse(d)
  if (Number.isNaN(instante) || new Date(instante).toISOString() !== d) return { ok: false }
  const dia = hojeBrt(new Date(instante))
  if (dia < periodo.de || dia > periodo.ate) return { ok: false }
  return { ok: true, cursor: { d, n, i } }
}
