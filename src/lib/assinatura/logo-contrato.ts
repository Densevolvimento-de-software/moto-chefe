import { esc } from '@/lib/html'

// Só imagem embutida: a cópia assinada (html_snapshot) não pode depender de arquivo externo. Qualquer
// outra coisa (URL, javascript:, aspas, <) fica de fora do HTML; a regex é o que barra.
const RE_LOGO = /^data:image\/(?:png|jpeg);base64,(?=.)((?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?)$/

// A logo vai para html_snapshot e dados_json a cada envio: sem teto, uma imagem grande infla o banco.
const TETO_LOGO_CARACTERES = 200 * 1024

/** A logo só vale se for data URI png/jpeg com base64 válido e até o teto; qualquer outra coisa vira nulo. */
export function logoContratoValida(valor: string | null | undefined): string | null {
  return valor && valor.length <= TETO_LOGO_CARACTERES && RE_LOGO.test(valor) ? valor : null
}

/** Bloco com a logo no topo do contrato; sem logo válida, string vazia (nada de `<img>`). */
export function cabecalhoLogoContrato(valor: string | null | undefined): string {
  const logo = logoContratoValida(valor)
  if (!logo) return ''
  return `<p style="text-align:center;margin:0 0 12px"><img src="${esc(logo)}" alt="" style="height:48px"></p>`
}
