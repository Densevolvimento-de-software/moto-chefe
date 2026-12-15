import { and, eq, isNull } from 'drizzle-orm'
import { db } from '@/lib/db'
import { adesoesMova, grupos, lojas } from '@/lib/db/schema'
import { criarAdesaoDaLoja } from '@/lib/mensalidade/adesao'
import { ligarFichasSemLoja } from '@/lib/mensalidade/ficha-sem-loja'

// Marca o 1º acesso do grupo que o usuário está usando (#207). É o grupo ativo, e não
// o da loja, para contar também o sócio sem loja e quem troca de grupo no seletor.

/** O admin_geral implanta o cliente: o acesso dele não inicia a cobrança. */
export function contaComoPrimeiroAcesso(papel: string): boolean {
  return papel !== 'admin_geral'
}

/** Só escreve no banco se o grupo ainda não tem a data; o grupo já vem carregado. */
export function precisaRegistrar(papel: string, grupo: { primeiroAcessoEm: Date | null }): boolean {
  return contaComoPrimeiroAcesso(papel) && grupo.primeiroAcessoEm === null
}

/**
 * O que o layout faz em toda página: se o papel conta e o grupo ativo ainda não tem a data,
 * registra o 1º acesso. O papel é o efetivo: o admin_rede na persona de um grupo liberado entra
 * como admin_socio e conta (decisão do Luis, 09/11/2026, #803).
 */
export async function registrarSePrimeiroAcesso(
  papel: string, grupo: { id: string; primeiroAcessoEm: Date | null }, agora: Date = new Date(),
): Promise<{ adesaoId: string | null }> {
  return precisaRegistrar(papel, grupo) ? registrarPrimeiroAcesso(grupo.id, agora) : { adesaoId: null }
}

/**
 * Grava a data do 1º acesso e, no regime novo, a cobrança da adesão de cada loja do grupo que tem ficha ligada (#803, #704),
 * na mesma transação. Antes, liga à loja única do grupo a ficha que foi vinculada a ele sem loja (`ligarFichasSemLoja`). A falha
 * de uma adesão (a unique por grupo, que fica até a 0257, barra a de uma loja quando outra loja do
 * grupo já tem a sua) não desfaz a data nem as outras: sem a data o grupo ficaria sem adesão e sem mensalidade, calado,
 * porque as duas partem dela. Com a data, a rede do cron (`recuperarAdesoes`, #804) acha a loja sem adesão, tenta de novo todo
 * dia e põe o erro no resultado. Falha fora da adesão (a gravação da data) sobe. Devolve o id da 1ª adesão criada, ou null,
 * para o link do Mercado Pago ser pedido fora daqui; as outras (só com 2+ fichas por grupo, depois da 0257) saem pelo cron
 * ou pelo "Pagar".
 */
export async function registrarPrimeiroAcesso(
  grupoId: string, agora: Date = new Date(), exec: Pick<typeof db, 'transaction'> = db,
): Promise<{ adesaoId: string | null }> {
  return exec.transaction(async tx => {
    // Acesso simultâneo espera o outro terminar e já não acha a data nula.
    const marcado = await tx.update(grupos).set({ primeiroAcessoEm: agora })
      .where(and(eq(grupos.id, grupoId), isNull(grupos.primeiroAcessoEm)))
      .returning({ id: grupos.id })
    if (marcado.length === 0) return { adesaoId: null }

    // Falhar aqui também não desfaz a data: o cron liga as fichas de todos os grupos e mostra o erro.
    try {
      await tx.transaction(sp => ligarFichasSemLoja(sp, grupoId))
    } catch (e) {
      console.error('[primeiro-acesso] ficha sem loja não ligada, fica para o cron:', e instanceof Error ? e.message : e)
    }

    const comFicha = await tx.select({ id: lojas.id }).from(lojas)
      .innerJoin(adesoesMova, eq(adesoesMova.lojaId, lojas.id)).where(eq(lojas.grupoId, grupoId)).orderBy(lojas.nome)
    let adesaoId: string | null = null
    for (const loja of comFicha) {
      // Savepoint por loja: o erro do insert aborta a transação inteira no Postgres; só assim a data e as outras adesões
      // valem mesmo quando uma falha.
      try {
        const criada = await tx.transaction(sp => criarAdesaoDaLoja(sp, loja.id, agora))
        adesaoId ??= criada
      } catch (e) {
        console.error('[primeiro-acesso] adesão não criada, fica para o cron:', e instanceof Error ? e.message : e)
      }
    }
    return { adesaoId }
  })
}
