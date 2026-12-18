// A URL do mcp.ai do grupo (#634, PR3a-2 C): "https obrigatório" e as frases da recusa num lugar só. Pura e sem a cifra, porque a tela
// confere antes de enviar e o servidor confere de novo (esconder o botão não protege nada, #891).

export const FRASE_URL_VAZIA = 'Cole a URL do mcp.ai do grupo.'
export const FRASE_URL_SEM_HTTPS = 'A URL precisa começar com https://.'

export const ehUrlHttps = (url: string): boolean => /^https:\/\//i.test(url)

/** A URL colada, sem os espaços das pontas, ou a frase da recusa. O que não é texto vale como vazio. */
export function conferirUrlColada(texto: unknown): { ok: true; url: string } | { ok: false; erro: string } {
  const url = typeof texto === 'string' ? texto.trim() : ''
  if (!url) return { ok: false, erro: FRASE_URL_VAZIA }
  if (!ehUrlHttps(url)) return { ok: false, erro: FRASE_URL_SEM_HTTPS }
  return { ok: true, url }
}
