/**
 * Texto que a pessoa lê: o HTML sem as tags (o que está só no `href` ou em atributo não conta), com o espaço fixo (o do R$)
 * trocado por espaço comum e os espaços em sequência colapsados em um.
 */
export const textoVisivel = (html: string): string => html.replace(/<[^>]*>/g, ' ').replace(/\u00a0|&nbsp;/g, ' ').replace(/\s+/g, ' ')
