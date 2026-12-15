import { sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { grupoQuePaga } from './regime'
import type { ResultadoGrupo } from './gerar'

/**
 * Liga à loja única do grupo a ficha vinculada ao grupo e sem loja (#704). A 0256 só preenche a loja da ficha quando ela troca
 * de grupo; se a loja nasce depois do vínculo (`/admin/lojas`, ou a ativação do código anterior), a ficha segue sem loja e o
 * grupo, que pagava, deixa de pagar calado. Só nos grupos que pagam (`grupoQuePaga`), os mesmos que o cron lê: ficha de grupo
 * isento, desativado ou sem 1º acesso não cobra. Roda no 1º acesso (só o grupo dele) e no cron (todos). A loja é a da regra do
 * banco (`loja_unica_do_grupo`, a do backfill da 0256). Não liga se a loja já tem outra ficha, nem se o grupo tem 2+ fichas sem
 * loja: a ficha ligada bateria no índice único e desfaria o comando inteiro, o dos outros grupos junto. `loja_ligada_em` fica
 * nulo: a cobrança conta do 1º acesso, como contava.
 */
export async function ligarFichasSemLoja(exec: Pick<typeof db, 'execute'>, grupoId?: string): Promise<void> {
  await exec.execute(sql`
    update adesoes_mova a set loja_id = loja_unica_do_grupo(g.id)
    from grupos g left join mensalidade_config c on c.grupo_id = g.id
    where g.id = a.grupo_id and ${grupoQuePaga} ${grupoId === undefined ? sql`` : sql`and g.id = ${grupoId}`}
      and a.loja_id is null and loja_unica_do_grupo(g.id) is not null
      and not exists (select 1 from adesoes_mova o where o.loja_id = loja_unica_do_grupo(g.id))
      and not exists (select 1 from adesoes_mova o where o.grupo_id = g.id and o.loja_id is null and o.id <> a.id)
  `)
}

/**
 * Passo do cron antes de escolher quem paga: liga as fichas sem loja e devolve um erro por ficha que segue sem ela e que cobraria
 * se tivesse (grupo que paga, ficha com valor mensal): sem a linha, ela deixaria de ser cobrada em silêncio. A falha do passo
 * também vira linha e não derruba o cron.
 */
export async function fichasSemLojaDoCron(exec: Pick<typeof db, 'execute' | 'transaction'> = db): Promise<ResultadoGrupo[]> {
  try {
    // Savepoint (ou transação, na `db`): se falhar, só esta gravação se desfaz.
    await exec.transaction(sp => ligarFichasSemLoja(sp))
    const { rows } = await exec.execute(sql`
      select g.nome as grupo, a.loja as ficha from adesoes_mova a
      join grupos g on g.id = a.grupo_id left join mensalidade_config c on c.grupo_id = g.id
      where a.loja_id is null and a.valor_mensal is not null and ${grupoQuePaga}
      order by g.nome, a.loja
    `) as unknown as { rows: { grupo: string; ficha: string }[] }
    return rows.map(r => ({ grupo: r.grupo, criadas: 0, links: 0, erro: `adesão de ${r.ficha} sem loja: não foi cobrada` }))
  } catch (e) {
    return [{ grupo: 'fichas sem loja', criadas: 0, links: 0, erro: `passo das fichas sem loja falhou: ${e instanceof Error ? e.message : 'erro desconhecido'}` }]
  }
}
