// Envio das notas ao contador (#402): regras sem banco nem rede.
import { diaBrt } from '@/lib/data-venda'
import { formatarCpfCnpj } from '@/lib/documento'
import { periodoBr, type CategoriaNota } from '@/lib/notas-emitidas'
import { zipDasNotas, type Baixar } from '@/lib/notas-emitidas-arquivos'
import { plural } from '@/lib/texto'

// O Resend aceita até 40 MB por e-mail já em base64, que cresce 4/3; a folga cobre o texto e os cabeçalhos.
export const LIMITE_ANEXO_BYTES = 28 * 1024 * 1024

export const VALIDADE_LINK_DIAS = 7

export const FRASE_ESCOLHER_CNPJ_DO_ENVIO = 'Este grupo tem mais de um CNPJ. Escolha o CNPJ do envio.'

// Média do staging (#402, 26/10): DANFE ~23 KB e XML ~8 KB por nota. Só para o resumo do diálogo.
const BYTES_POR_NOTA = 31 * 1024

export function tamanhoEstimado(notas: number): { texto: string; porLink: boolean } {
  const bytes = notas * BYTES_POR_NOTA
  const mb = Math.round(bytes / (1024 * 1024))
  return { texto: mb < 1 ? 'menos de 1 MB' : `cerca de ${mb} MB`, porLink: bytes > LIMITE_ANEXO_BYTES }
}

export type UltimoEnvio = { em: string; para: string; notas: number }

/** Último envio de cada CNPJ (pelo id) e o último sem CNPJ gravado, de antes da separação por CNPJ (#629). */
export type EnviosAoContador = { porCnpj: Record<string, UltimoEnvio>; antigo: UltimoEnvio | null }

const envioPara = (e: UltimoEnvio, nome?: string) => `${diaBrt(e.em)}, ${nome ? `${nome}, ` : ''}para ${e.para}, ${plural(e.notas, 'nota', 'notas')}`

/**
 * A linha "Último envio ao contador" da página: só o mais recente entre o de cada CNPJ do grupo e o de antes da separação por CNPJ.
 * Com 1 CNPJ, o texto de sempre; com 2 ou mais, também a razão do CNPJ ou "(grupo inteiro)" para o envio antigo (N4).
 */
export function ultimoEnvioDaPagina(cnpjs: readonly { id: string; nome: string }[], { porCnpj, antigo }: EnviosAoContador): string | null {
  const todos = [
    ...cnpjs.flatMap(c => (porCnpj[c.id] ? [{ envio: porCnpj[c.id], nome: c.nome }] : [])),
    ...(antigo ? [{ envio: antigo, nome: undefined }] : []),
  ].sort((x, y) => y.envio.em.localeCompare(x.envio.em))
  const [ultimo] = todos
  if (!ultimo) return null
  if (cnpjs.length < 2) return envioPara(ultimo.envio)
  return ultimo.nome ? envioPara(ultimo.envio, ultimo.nome) : `${envioPara(ultimo.envio)} (grupo inteiro)`
}

/** O envio de antes da separação por CNPJ, para o aviso do diálogo: enquanto houver CNPJ ainda sem envio próprio (N5). */
export function avisoDoEnvioAntigo(cnpjs: readonly { id: string }[], { porCnpj, antigo }: EnviosAoContador): string | null {
  return antigo && cnpjs.some(c => !porCnpj[c.id]) ? envioPara(antigo) : null
}

/** "Último envio" na linha de um CNPJ do diálogo: a data e as notas. */
export const envioNaLinha = (e: UltimoEnvio | undefined): string | null => (e ? `${diaBrt(e.em)}, ${plural(e.notas, 'nota', 'notas')}` : null)

/** Quem assina as notas no e-mail: o grupo (com 1 CNPJ, como sempre) ou "razão (CNPJ)" no grupo de 2 ou mais; sem razão social, só o CNPJ (D7). */
export function nomeNoEmail(grupo: string, { cnpj, razaoSocial }: { cnpj: string; razaoSocial: string | null }, variosCnpjs: boolean): string {
  if (!variosCnpjs) return grupo
  const documento = formatarCpfCnpj(cnpj)
  return razaoSocial?.trim() ? `${razaoSocial.trim()} (${documento})` : documento
}

export function emailAoContador(p: {
  grupo: string
  de: string
  ate: string
  autorizadas: number
  canceladas: number
  faltaram: number
  link?: string
}): { assunto: string; texto: string } {
  const periodo = periodoBr(p.de, p.ate)
  const linhas = [
    'Olá,',
    '',
    `Seguem o XML e o PDF (DANFE) das notas fiscais de saída de ${p.grupo}, emitidas em ${periodo}: `
      + `${plural(p.autorizadas, 'autorizada', 'autorizadas')} e ${plural(p.canceladas, 'cancelada', 'canceladas')}.`,
    '',
    p.link
      ? `O arquivo passou do tamanho de anexo. Baixe pelo link abaixo, válido por ${VALIDADE_LINK_DIAS} dias:\n${p.link}`
      : 'Os arquivos estão no zip em anexo.',
  ]
  if (p.faltaram > 0) {
    linhas.push('', `${plural(p.faltaram, 'arquivo não estava disponível', 'arquivos não estavam disponíveis')} na hora do envio; a lista está no zip.`)
  }
  linhas.push('', 'Enviado pelo MOVA.')
  return { assunto: `Notas fiscais ${p.grupo} ${periodo}`, texto: linhas.join('\n') }
}

type NotaDoEnvio = { id: string; numero: string | null; serie: string | null; categoria: CategoriaNota; linkXml: string | null; linkDanfe: string | null }

export type ResultadoEnvio =
  | { ok: true; modo: 'anexo' | 'link'; notas: number; faltaram: number }
  | { ok: false; erro: 'sem_notas' | 'link' | 'email' }

/** Monta o zip (XML + PDF), escolhe anexo ou link e manda. Rede e Storage entram por parâmetro. */
export async function enviarAoContador(
  p: { grupo: string; de: string; ate: string; notas: NotaDoEnvio[]; limiteAnexo?: number; tempoEsgotado?: () => boolean },
  d: {
    baixar: Baixar
    enviar: (e: { assunto: string; texto: string; anexo?: { nome: string; conteudo: Uint8Array } }) => Promise<boolean>
    /** Guarda o zip e devolve o link assinado, ou null se não deu. */
    publicar: (zip: Uint8Array) => Promise<string | null>
  },
): Promise<ResultadoEnvio> {
  if (p.notas.length === 0) return { ok: false, erro: 'sem_notas' }
  let baixados = 0
  const contando: Baixar = async url => { const c = await d.baixar(url); if (c) baixados++; return c }
  const zip = new Uint8Array(await new Response(zipDasNotas(p.notas, ['xml', 'pdf'], contando, p.tempoEsgotado)).arrayBuffer())
  const faltaram = p.notas.length * 2 - baixados

  const modo = zip.length <= (p.limiteAnexo ?? LIMITE_ANEXO_BYTES) ? 'anexo' : 'link'
  const link = modo === 'link' ? await d.publicar(zip) : undefined
  if (link === null) return { ok: false, erro: 'link' }

  const email = emailAoContador({
    grupo: p.grupo, de: p.de, ate: p.ate, faltaram, link,
    autorizadas: p.notas.filter(n => n.categoria === 'autorizada').length,
    canceladas: p.notas.filter(n => n.categoria === 'cancelada').length,
  })
  const anexo = modo === 'anexo' ? { nome: `notas-${p.de}-a-${p.ate}.zip`, conteudo: zip } : undefined
  if (!(await d.enviar({ ...email, anexo }))) return { ok: false, erro: 'email' }
  return { ok: true, modo, notas: p.notas.length, faltaram }
}
