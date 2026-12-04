// Texto do cabeçalho da impressão: o primeiro `.sub` sem estilo (o do relatório, não o da data).
export const cabecalhoDaImpressao = (html: string) => html.match(/<div class="sub">([^<]*)<\/div>/)?.[1]
