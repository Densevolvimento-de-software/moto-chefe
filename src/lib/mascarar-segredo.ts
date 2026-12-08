/**
 * Esconde segredos em texto que vai para log, mensagem ou arquivo (extraído de scripts/lib/postman-ng.ts,
 * #362). Função pura, sem dependência de script.
 */

// Trecho menor que isso não se distingue de texto comum; maior já não pode aparecer.
export const MINIMO_TRECHO = 8

/**
 * Mascara todo trecho de MINIMO_TRECHO caracteres ou mais de qualquer segredo. Não depende de
 * como o Postman quebra a linha: o pedaço que ficou de cada lado da quebra é mascarado sozinho.
 */
export function mascararTrechos(s: string, segredos: readonly string[]): { texto: string; trechos: number } {
  let trechos = 0
  // Segredo curto demais para a busca por trecho ainda sai mascarado quando aparece inteiro.
  for (const seg of segredos) {
    if (!seg) continue
    const partes = s.split(seg)
    trechos += partes.length - 1
    s = partes.join('****')
  }
  let texto = ''
  for (let p = 0; p < s.length;) {
    let maior = 0
    for (const seg of segredos) {
      for (let i = 0; i + MINIMO_TRECHO <= seg.length; i++) {
        let k = 0
        while (p + k < s.length && i + k < seg.length && s[p + k] === seg[i + k]) k++
        if (k > maior) maior = k
      }
    }
    if (maior >= MINIMO_TRECHO) { texto += '****'; trechos++; p += maior }
    else { texto += s[p]; p++ }
  }
  return { texto, trechos }
}

export const mascararTexto = (s: string, segredos: readonly string[]) => mascararTrechos(s, segredos).texto
