// Regra pura do destinatário da Entrada (#674): a moto de XML só entra se a nota foi emitida para um CNPJ
// de loja do grupo de entrada. Sem banco: quem busca os CNPJs do grupo é a casca (entrada-motos.ts).
import { formatarCpfCnpj, rotuloDocumento, soDigitosDoc, tipoPessoaSeCompleto } from '@/lib/documento'
import { escolherCnpjDoGrupo, FRASE_CNPJ_NAO_ENCONTRADO } from '@/lib/grupo-cnpj'

export type CnpjDoGrupo = { id: string; cnpj: string }

/**
 * Moto de XML é a que traz o campo do destinatário, vazio incluso. A ficha não conta: a planilha completada por XML
 * chega com a ficha e sem o campo. `undefined` é planilha, e a planilha não entra na regra.
 */
export function ehMotoDeXml(moto: { destinatarioCnpj?: string }): boolean {
  return typeof moto.destinatarioCnpj === 'string'
}

/** Tem moto de planilha ou manual no lote: é ela que pede o CNPJ comprador do pedido. */
export function temMotoSemXml(motos: readonly { moto: { destinatarioCnpj?: string } }[]): boolean {
  return motos.some(p => !ehMotoDeXml(p.moto))
}

/** Linha de `cnpjs_grupo` a que a nota foi emitida; null se o destinatário é de fora, vazio ou não tem 14 dígitos. */
export function cnpjGrupoDoDestinatario(destinatario: string | null | undefined, cnpjsDoGrupo: readonly CnpjDoGrupo[]): string | null {
  const d = soDigitosDoc(destinatario)
  if (d.length !== 14) return null
  return cnpjsDoGrupo.find(c => soDigitosDoc(c.cnpj) === d)?.id ?? null
}

export const FRASE_ESCOLHER_CNPJ_COMPRADOR = 'Escolha o CNPJ comprador.'
export const FRASE_GRUPO_SEM_CNPJ = 'O grupo ainda não tem CNPJ cadastrado. Cadastre um CNPJ antes de dar entrada.'
const FRASE_DA_ESCOLHA = { fora: FRASE_CNPJ_NAO_ENCONTRADO, varios: FRASE_ESCOLHER_CNPJ_COMPRADOR, nenhum: FRASE_GRUPO_SEM_CNPJ }

/**
 * CNPJ de entrada de uma moto. Moto de XML: o destinatário da nota, e `null` se ele não é de loja do grupo
 * (a recusa é de quem chama; a moto segue sem CNPJ, pelo gatilho da 0227). Sem XML: o comprador escolhido
 * (tem de ser do grupo), ou o único CNPJ do grupo; com 2 ou mais, a escolha é obrigatória. Comprador vazio ('')
 * chega como `undefined`: a action faz essa troca, senão '' cairia como CNPJ fora do grupo.
 */
export function cnpjDeEntradaDaMoto(
  moto: { destinatarioCnpj?: string },
  cnpjs: readonly CnpjDoGrupo[],
  comprador: string | undefined,
): { ok: true; cnpjGrupoId: string | null } | { ok: false; frase: string } {
  if (ehMotoDeXml(moto)) return { ok: true, cnpjGrupoId: cnpjGrupoDoDestinatario(moto.destinatarioCnpj, cnpjs) }
  const escolha = escolherCnpjDoGrupo(cnpjs, comprador)
  return escolha.ok ? { ok: true, cnpjGrupoId: escolha.cnpj.id } : { ok: false, frase: FRASE_DA_ESCOLHA[escolha.motivo] }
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
