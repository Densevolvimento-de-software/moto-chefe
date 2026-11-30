import { PERGUNTAS_AVALIACAO, mediaDasNotas } from './regras'

// Contas do relatório de avaliações, puras: a consulta (relatorio.ts) traz uma linha por venda do mês
// e daqui saem resumo, médias e listas. Uma venda tem no máximo uma avaliação.

export type LinhaRelatorio = {
  vendaId: string; numero: number; dataVenda: string; cliente: string
  vendedorId: string; vendedor: string; lojaId: string; loja: string
  link: boolean; notas: number[] | null; comentario: string | null
}

export type Agrupado = {
  id: string; nome: string; vendas: number; semLink: number; avaliacoes: number
  media: number | null; piorItem: { indice: number; media: number } | null
}

/** Venda de quem está vendo o relatório: sem cliente, número e data (spec, aux_adm que também vende). */
type Identificacao = { vendaId: string | null; numero: number | null; dataVenda: string | null; cliente: string | null }
export type VendaSemLink = Identificacao & { vendedor: string; loja: string }
export type Resposta = Identificacao & { vendedor: string; loja: string; media: number; comentario: string | null }

export type RelatorioAvaliacoes = {
  resumo: { vendas: number; linksGerados: number; respondidas: number }
  porVendedor: Agrupado[]
  porLoja: Agrupado[]
  porItem: (number | null)[]
  semLink: VendaSemLink[]
  respostas: Resposta[]
}

function mediasPorItem(respostas: number[][]): (number | null)[] {
  return PERGUNTAS_AVALIACAO.map((_, i) => respostas.length ? mediaDasNotas(respostas.map(n => n[i])) : null)
}

function agrupar(linhas: LinhaRelatorio[], chave: (l: LinhaRelatorio) => [string, string]): Agrupado[] {
  const grupos = new Map<string, { nome: string; linhas: LinhaRelatorio[] }>()
  for (const l of linhas) {
    const [id, nome] = chave(l)
    const g = grupos.get(id) ?? { nome, linhas: [] }
    g.linhas.push(l)
    grupos.set(id, g)
  }
  return [...grupos].map(([id, g]) => {
    const notas = g.linhas.flatMap(l => (l.notas ? [l.notas] : []))
    const itens = mediasPorItem(notas)
    let piorItem: Agrupado['piorItem'] = null
    itens.forEach((media, indice) => {
      if (media !== null && (piorItem === null || media < piorItem.media)) piorItem = { indice, media }
    })
    return {
      id, nome: g.nome,
      vendas: g.linhas.length,
      semLink: g.linhas.filter(l => !l.link).length,
      avaliacoes: notas.length,
      media: notas.length ? mediaDasNotas(notas.map(mediaDasNotas)) : null,
      piorItem,
    }
  }).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
}

export function agregarRelatorio(linhas: LinhaRelatorio[], usuarioId: string): RelatorioAvaliacoes {
  const ordenadas = [...linhas].sort((a, b) => a.numero - b.numero)
  const identificacao = (l: LinhaRelatorio): Identificacao => l.vendedorId === usuarioId
    ? { vendaId: null, numero: null, dataVenda: null, cliente: null }
    : { vendaId: l.vendaId, numero: l.numero, dataVenda: l.dataVenda, cliente: l.cliente }
  const respondidas = ordenadas.filter(l => l.notas)
  // As linhas de quem vê o relatório e vendeu vão para o fim, sem a ordem do número da venda:
  // no meio da lista numerada, a posição entregaria qual venda é.
  const minha = (l: LinhaRelatorio) => l.vendedorId === usuarioId
  const media = (l: LinhaRelatorio) => (l.notas ? mediaDasNotas(l.notas) : 0)
  const outrasDepoisMinhas = (xs: LinhaRelatorio[]) =>
    [...xs.filter(l => !minha(l)), ...xs.filter(minha).sort((a, b) => media(a) - media(b))]
  return {
    resumo: { vendas: linhas.length, linksGerados: linhas.filter(l => l.link).length, respondidas: respondidas.length },
    porVendedor: agrupar(ordenadas, l => [l.vendedorId, l.vendedor]),
    porLoja: agrupar(ordenadas, l => [l.lojaId, l.loja]),
    porItem: mediasPorItem(respondidas.map(l => l.notas!)),
    semLink: outrasDepoisMinhas(ordenadas.filter(l => !l.link)).map(l => ({ ...identificacao(l), vendedor: l.vendedor, loja: l.loja })),
    respostas: outrasDepoisMinhas(respondidas).map(l => ({
      ...identificacao(l), vendedor: l.vendedor, loja: l.loja, media: mediaDasNotas(l.notas!), comentario: l.comentario,
    })),
  }
}
