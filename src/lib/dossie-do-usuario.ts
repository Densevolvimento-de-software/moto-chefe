import { and, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { documentosAssinatura, vendas } from '@/lib/db/schema'
import type { podeAgirNaLoja } from '@/lib/acesso-registro'
import { liberadaParaLoja } from '@/lib/liberacao-gradual'
import { papelDependeDaLiberacao, papelPodeVerDossie } from '@/lib/dossie-do-usuario-regra'
import { CHAVE_PENDENCIAS_CHECKLIST } from '@/lib/liberacao-gradual-lista'
import { vendaEmQueAge, vendasDoEscopo } from '@/lib/venda-do-usuario'

type Executor = Pick<typeof db, 'select'>

/**
 * Quem pode abrir o dossiê de venda desta loja. O aux_adm depende da Liberação gradual do grupo DA LOJA DA VENDA
 * (ADR-0022: ação sobre registro não decide pela sessão). O admin mantém o acesso nos dois estados.
 */
export async function podeVerDossieNaLoja(usuario: Parameters<typeof podeAgirNaLoja>[0], lojaId: string): Promise<boolean> {
  const liberada = papelDependeDaLiberacao(usuario.papel) && (await liberadaParaLoja(CHAVE_PENDENCIAS_CHECKLIST, lojaId))
  return papelPodeVerDossie(usuario.papel, liberada)
}

/**
 * Documento de assinatura que o usuário pode abrir no dossiê, com a venda, ou null.
 * Documento de outra Conta volta null, igual a id inexistente: a página responde 404
 * nos dois casos, sem revelar que ele existe (#840).
 */
export async function dossieDoUsuario(
  usuario: Parameters<typeof podeAgirNaLoja>[0],
  documentoId: string,
  exec: Executor = db,
) {
  const daConta = vendasDoEscopo(usuario)
  if (daConta === null) return null
  const [linha] = await exec.select({ doc: documentosAssinatura }).from(documentosAssinatura)
    .innerJoin(vendas, eq(vendas.id, documentosAssinatura.vendaId))
    .where(and(eq(documentosAssinatura.id, documentoId), daConta)).limit(1)
  if (!linha) return null
  const { doc } = linha
  const venda = await vendaEmQueAge(usuario, doc.vendaId, exec, 'ler')
  if (!venda || !(await podeVerDossieNaLoja(usuario, venda.lojaId))) return null
  return { doc, venda }
}
