import { and, eq, ilike, isNotNull, or, sql } from 'drizzle-orm'
import type { db } from '@/lib/db'
import { conciliacoesCartao, grupos } from '@/lib/db/schema'
import { padraoNsuDoTerminal } from '@/lib/conciliacao-terminal'

// Condição do terminal nas linhas de cartão, comum às duas consultas abaixo.
// `soSerial` procura só em `rawData.serial`; sem ele, também no NSU (InfinityPay, serial embutido).
const condicaoDoTerminal = (terminal: string, soSerial: boolean) => soSerial
  ? eq(sql`${conciliacoesCartao.rawData}->>'serial'`, terminal)
  : or(
      ilike(conciliacoesCartao.nsu, padraoNsuDoTerminal(terminal)),
      eq(sql`${conciliacoesCartao.rawData}->>'serial'`, terminal),
    )

/**
 * Grupos da Conta em que o terminal (serial da maquininha) já apareceu na conciliação (#460).
 * Terminal visto só em outra Conta volta vazio, como desconhecido.
 *
 * Na InfinityPay o serial vem embutido no NSU, então por padrão também se procura ali.
 * `soSerial` procura só em `rawData.serial`: o NSU da Cielo é o Código da venda (19 dígitos), e
 * um serial curto de só números casaria com o código de uma venda qualquer por acaso.
 */
export async function gruposDoTerminalNaConta(
  exec: Pick<typeof db, 'selectDistinct'>, contaId: string, terminal: string, { soSerial = false } = {},
): Promise<string[]> {
  const linhas = await exec
    .selectDistinct({ grupoId: conciliacoesCartao.grupoId })
    .from(conciliacoesCartao)
    .innerJoin(grupos, eq(conciliacoesCartao.grupoId, grupos.id))
    .where(and(eq(grupos.contaId, contaId), condicaoDoTerminal(terminal, soSerial)))
  return linhas.map(l => l.grupoId)
}

/** CNPJs do grupo em que o terminal já apareceu (#633): a trava recusa relatório de maquininha de outro CNPJ. */
export async function cnpjsDoTerminalNoGrupo(
  exec: Pick<typeof db, 'selectDistinct'>, grupoId: string, terminal: string, { soSerial = false } = {},
): Promise<string[]> {
  const linhas = await exec
    .selectDistinct({ cnpjGrupoId: conciliacoesCartao.cnpjGrupoId })
    .from(conciliacoesCartao)
    .where(and(eq(conciliacoesCartao.grupoId, grupoId), isNotNull(conciliacoesCartao.cnpjGrupoId), condicaoDoTerminal(terminal, soSerial)))
  return linhas.flatMap(l => (l.cnpjGrupoId ? [l.cnpjGrupoId] : []))
}
