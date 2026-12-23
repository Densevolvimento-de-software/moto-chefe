/** Arredonda um valor em reais para o centavo. */
export const centavos = (v: number) => Math.round(v * 100) / 100

/** Arredonda para cima ao centavo; o toFixed tira o resto de ponto flutuante (800,0000000001 fica 800). */
export const centavosParaCima = (v: number) => Math.ceil(Number((v * 100).toFixed(6))) / 100

/** Diz se o valor já fecha no centavo, sem mais de dois decimais; a folga é do ponto flutuante (1,1 × 100 não dá 110 exato). */
export const fechaNoCentavo = (v: number) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6
