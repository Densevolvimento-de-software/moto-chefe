/** Objeto simples, nem nulo nem lista: a guarda de JSON que veio de fora (resposta da NG, coluna jsonb, corpo do navegador). */
export const ehObjeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
