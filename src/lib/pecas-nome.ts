/**
 * Nome de peça como o sistema compara: sem espaço sobrando e sem diferença de maiúscula.
 * Serve para casar item da nota com o catálogo e para não criar peça com nome repetido.
 */
export const nomeComparavel = (s: string) => s.trim().replace(/\s+/g, ' ').toUpperCase()
