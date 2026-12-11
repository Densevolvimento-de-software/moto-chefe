import { esc } from '@/lib/html'

// Só imagem embutida: a cópia assinada (html_snapshot) não pode depender de arquivo externo. Qualquer
// outra coisa (URL, javascript:, aspas, <) fica de fora do HTML; a regex é o que barra.
const RE_LOGO = /^data:image\/(?:png|jpeg);base64,(?=.)((?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?)$/

/** Bloco com a logo no topo do contrato; sem logo válida, string vazia (nada de `<img>`). */
export function cabecalhoLogoContrato(valor: string | null | undefined): string {
  if (!valor || !RE_LOGO.test(valor)) return ''
  return `<p style="text-align:center;margin:0 0 12px"><img src="${esc(valor)}" alt="" style="height:48px"></p>`
}
