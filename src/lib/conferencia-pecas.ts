/**
 * Estado de cada linha de peça na conferência da nota (#427). A tela edita texto; aqui
 * se decide o que impede gravar (estoque inteiro, preço da peça nova) e o que só avisa.
 */
import { ehCfopDeRemessa, type ItemPecaNfe } from '@/lib/nfe-entrada'
import type { Conferencia, LinhaEntradaPeca } from '@/lib/entrada-pecas'

export type Destino = 'catalogo' | 'nova' | 'ignorar'

/** Item do XML ou da planilha; só a planilha pode vir sem custo. */
export type ItemConferencia = Omit<ItemPecaNfe, 'custoUnitario'> & { custoUnitario: number | null }

export type LinhaConferencia = {
  item: ItemConferencia
  /** Como a pessoa digitou, com vírgula. */
  quantidade: string
  destino: Destino
  pecaId: string
  nome: string
  /** Preço da peça NOVA, valor do CurrencyInput: reais com ponto ("79.90") ou vazio. */
  preco: string
  /** Preço de venda que a peça do catálogo escolhida tinha ao abrir a conferência; vazio sem peça escolhida. */
  precoAtual: string
  /** Preço de venda digitado para a peça do catálogo (#993); começa igual ao atual, e só o que mudar vai para o servidor. Sem o lápis a tela não tem o campo: fica igual ao atual. */
  precoPeca: string
}

// Quantidade é texto livre. Com vírgula, ela é o decimal e o ponto é milhar
// ("1.234,56"); sem vírgula, o ponto é o decimal ("1.5").
const numero = (s: string) => {
  const t = s.trim()
  return Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t)
}

const mudouPreco = (l: LinhaConferencia) => Number(l.precoPeca) !== Number(l.precoAtual)

/** Peça escolhida no catálogo: o preço digitado volta para o dela. Peça fora da lista (inativa) fica sem preço e não muda. */
export function escolherPeca(pecas: Conferencia['pecas'], pecaId: string): Pick<LinhaConferencia, 'pecaId' | 'precoAtual' | 'precoPeca'> {
  const preco = pecas.find(p => p.id === pecaId)?.valor ?? ''
  return { pecaId, precoAtual: preco, precoPeca: preco }
}

export function linhaInicial(item: ItemConferencia, sugestao: string | null, pecas: Conferencia['pecas']): LinhaConferencia {
  return {
    item,
    quantidade: String(item.quantidade).replace('.', ','),
    destino: sugestao ? 'catalogo' : 'nova',
    nome: sugestao ? '' : item.nomeLegivel,
    preco: '',
    ...escolherPeca(pecas, sugestao ?? ''),
  }
}

/** O que impede a linha de entrar; `null` se pode gravar. */
export function problemaDaLinha(l: LinhaConferencia): string | null {
  if (l.destino === 'ignorar') return null
  const q = numero(l.quantidade)
  if (!Number.isInteger(q) || q <= 0) return 'A quantidade precisa ser um número inteiro maior que zero.'
  if (l.destino === 'catalogo') {
    if (!l.pecaId) return 'Escolha a peça do catálogo.'
    // Preço que não mudou nunca trava (cadastro antigo pode ter 0); mexer exige preço de verdade.
    if (mudouPreco(l) && !(Number(l.precoPeca) > 0)) return 'Informe o preço de venda.'
  }
  if (l.destino === 'nova') {
    if (!l.nome.trim()) return 'Informe o nome da peça nova.'
    if (!(Number(l.preco) > 0)) return 'Informe o preço de venda da peça nova.'
  }
  return null
}

// Unidades em que um item da nota costuma trazer várias peças (P1).
const UNIDADES_DE_VARIAS = ['CX', 'CAIXA', 'KIT', 'PCT', 'PACOTE', 'JG', 'JOGO']

/** Aviso que não impede gravar. */
export function avisoDaLinha(l: LinhaConferencia): string | null {
  if (l.destino === 'ignorar') return null
  return UNIDADES_DE_VARIAS.includes(l.item.unidade.toUpperCase())
    ? `A nota diz ${l.item.unidade.toUpperCase()}: confira quantas unidades entram.`
    : null
}

export function resumoDaLinha(l: LinhaConferencia, loja: string, nomePeca?: string): string {
  if (l.destino === 'ignorar') return 'Esta linha não entra no estoque.'
  const qtd = `${l.quantidade} ${numero(l.quantidade) === 1 ? 'unidade' : 'unidades'}`
  const resumo = l.destino === 'nova'
    ? `Vai cadastrar a peça e somar ${qtd} na ${loja}.`
    : `Vai somar ${qtd} em ${nomePeca ?? 'a peça escolhida'} na ${loja}.`
  return ehCfopDeRemessa(l.item.cfop) ? `${resumo} Nota de remessa: o custo da peça não muda.` : resumo
}

/** Linhas prontas para o servidor; quem chama confere antes que nenhuma tem problema. */
export function paraGravacao(linhas: LinhaConferencia[]): LinhaEntradaPeca[] {
  return linhas.filter(l => l.destino !== 'ignorar').map(l => {
    const { ncm, cest, origem, cfop } = l.item
    const base = { codigo: l.item.codigo, nomeXml: l.item.nomeXml, quantidade: numero(l.quantidade), custoUnitario: l.item.custoUnitario, fiscal: { ncm, cest, origem }, cfop }
    return l.destino === 'nova'
      ? { ...base, nova: { nome: l.nome.trim(), valor: Number(l.preco) } }
      // Só o preço mexido vai: um ajuste feito pelo lápis entre a abertura e o Registrar não é pisado.
      : { ...base, pecaId: l.pecaId, ...(mudouPreco(l) ? { valor: Number(l.precoPeca) } : {}) }
  })
}
