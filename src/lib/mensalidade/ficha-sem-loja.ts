import { sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { grupoQuePaga } from './regime'
import type { ResultadoGrupo } from './gerar'

/**
 * Liga à loja única do grupo a ficha que está vinculada ao grupo e sem loja (#704). A cobrança parte da loja da ficha, e a 0256
 * só a preenche quando a ficha troca de grupo: a ficha vinculada a um grupo que ainda não tinha loja segue sem ela quando a loja
 * nasce (`/admin/lojas`, ou a ativação do código anterior ao PR da cobrança por loja). Esse grupo pagava; sem esta ligação ele
 * deixaria de pagar, calado. Roda no 1º acesso (`grupoId`: só o grupo dele) e no começo do cron (todos).
 *
 * A regra de qual é a loja é a do banco (`loja_unica_do_grupo`, a mesma do backfill e do gatilho da 0256). Não liga a ficha cuja
 * loja já tem outra ficha, nem quando o grupo tem mais de uma ficha sem loja: o banco não escolhe entre duas, e a ligação de uma
 * bateria no índice único da loja e desfaria o comando inteiro, o dos outros grupos junto. `loja_ligada_em` fica nulo: a cobrança
 * conta do 1º acesso, como contava.
 */
export async function ligarFichasSemLoja(exec: Pick<typeof db, 'execute'>, grupoId?: string): Promise<void> {
  await exec.execute(sql`
    update adesoes_mova a set loja_id = loja_unica_do_grupo(a.grupo_id)
    where a.loja_id is null and a.grupo_id is not null ${grupoId === undefined ? sql`` : sql`and a.grupo_id = ${grupoId}`}
      and loja_unica_do_grupo(a.grupo_id) is not null
      and not exists (select 1 from adesoes_mova o where o.loja_id = loja_unica_do_grupo(a.grupo_id))
      and not exists (select 1 from adesoes_mova o where o.grupo_id = a.grupo_id and o.loja_id is null and o.id <> a.id)
  `)
}

/**
 * Passo do cron antes de escolher quem paga: liga as fichas sem loja e devolve um erro para cada uma que segue sem ela e que
 * cobraria se tivesse (grupo que paga e ficha com valor mensal): o grupo tem 0 ou 2+ lojas pagantes, ou a loja já tem outra ficha.
 * Sem a linha, a ficha deixaria de ser cobrada em silêncio. A falha do passo também vira linha, e não derruba o cron.
 */
export async function fichasSemLojaDoCron(exec: Pick<typeof db, 'execute' | 'transaction'> = db): Promise<ResultadoGrupo[]> {
  try {
    // Savepoint (ou transação, na `db`): se falhar, só esta gravação se desfaz.
    await exec.transaction(sp => ligarFichasSemLoja(sp))
    const { rows } = await exec.execute(sql`
      select g.nome as grupo, a.loja as ficha
      from adesoes_mova a
      join grupos g on g.id = a.grupo_id
      left join mensalidade_config c on c.grupo_id = g.id
      where a.loja_id is null and a.valor_mensal is not null and ${grupoQuePaga}
      order by g.nome, a.loja
    `) as unknown as { rows: { grupo: string; ficha: string }[] }
    return rows.map(r => ({ grupo: r.grupo, criadas: 0, links: 0, erro: `adesão de ${r.ficha} sem loja: não foi cobrada` }))
  } catch (e) {
    return [{ grupo: 'fichas sem loja', criadas: 0, links: 0, erro: `passo das fichas sem loja falhou: ${e instanceof Error ? e.message : 'erro desconhecido'}` }]
  }
}
