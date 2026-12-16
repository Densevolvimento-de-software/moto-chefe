import { createElement } from 'react'

/** Componente de cliente trocado por um que escreve as props que recebe: o teste de página lê o que a página mandou a ele. */
export const escreveProps = (id: string) => (props: object) => createElement('output', { id }, JSON.stringify(props))

const destrocar = (html: string) => html.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

/** As props que o componente `id` (de `escreveProps`) escreveu no HTML da página. */
export const propsDe = <T,>(html: string, id: string) => JSON.parse(destrocar(new RegExp(`<output id="${id}">([^<]*)</output>`).exec(html)![1])) as T
