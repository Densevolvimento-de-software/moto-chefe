// Regra pura do destinatário da Entrada (#674): a moto de XML só entra se a nota foi emitida para um CNPJ
// de loja do grupo de entrada. Sem banco: quem busca os CNPJs do grupo é a casca (entrada-motos.ts).
import { formatarCpfCnpj, rotuloDocumento, soDigitosDoc, tipoPessoaSeCompleto } from '@/lib/documento'

export type CnpjDoGrupo = { id: string; cnpj: string }

/**
 * Moto de XML é a que traz o campo do destinatário, vazio incluso. A ficha não conta: a planilha completada por XML
 * chega com a ficha e sem o campo. `undefined` é planilha, e a planilha não entra na regra.
 */
export function ehMotoDeXml(moto: { destinatarioCnpj?: string }): boolean {
  return typeof moto.destinatarioCnpj === 'string'
}

/** Linha de `cnpjs_grupo` a que a nota foi emitida; null se o destinatário é de fora, vazio ou não tem 14 dígitos. */
export function cnpjGrupoDoDestinatario(destinatario: string | null | undefined, cnpjsDoGrupo: readonly CnpjDoGrupo[]): string | null {
  const d = soDigitosDoc(destinatario)
  if (d.length !== 14) return null
  return cnpjsDoGrupo.find(c => soDigitosDoc(c.cnpj) === d)?.id ?? null
}

const SO_DO_GRUPO = 'Só entra moto de nota emitida para o CNPJ de uma loja do grupo.'
const OUTRO_GRUPO = 'Se a compra foi de outro grupo da Rede, dê a entrada lá e transfira'

// 11 ou 14 dígitos viram CPF ou CNPJ na frase; qualquer outra coisa vale como sem documento.
function documento(destinatario: string | null | undefined): { rotulo: 'CNPJ' | 'CPF'; texto: string } | null {
  if (!tipoPessoaSeCompleto(destinatario)) return null
  return { rotulo: rotuloDocumento(destinatario), texto: formatarCpfCnpj(destinatario) }
}

/** Frase da recusa de uma moto de XML fora do grupo (ou sem documento). Quem chama põe o chassi na frente. */
export function fraseDaMotoForaDoGrupo(chassi: string, destinatario: string | null | undefined): string {
  const doc = documento(destinatario)
  if (!doc) return `${chassi}: a nota não traz o CNPJ do destinatário. ${SO_DO_GRUPO}`
  return `${chassi}: nota emitida para o ${doc.rotulo} ${doc.texto}, que não é de loja deste grupo. ${SO_DO_GRUPO} ${OUTRO_GRUPO} a moto para cá.`
}

/** Frase da recusa da nota com peças, uma por destinatário de fora. Sem chassi. */
export function fraseDaNotaForaDoGrupo(destinatario: string | null | undefined): string {
  const doc = documento(destinatario)
  if (!doc) return `A nota não traz o CNPJ do destinatário. ${SO_DO_GRUPO}`
  return `Nota emitida para o ${doc.rotulo} ${doc.texto}, que não é de loja deste grupo. ${SO_DO_GRUPO} ${OUTRO_GRUPO} as motos para cá.`
}
