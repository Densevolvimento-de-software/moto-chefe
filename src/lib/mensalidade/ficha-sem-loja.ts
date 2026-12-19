import { sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { linhas } from '@/lib/sql-linhas'
import { grupoQuePaga, lojaQuePaga, versaoAssinadaDaAdesao } from './regime'
import { VERSAO_COBRANCA_ADESAO_NO_ACESSO } from './regras'
import type { ResultadoGrupo } from './gerar'

/**
 * Liga a ficha vinculada ao grupo e sem loja à loja única dele (`loja_unica_do_grupo`, a regra da 0256), só nos grupos que pagam
 * (#704): no 1º acesso, o dele; no cron, todos. Fica sem loja a ficha cuja loja única está desativada, a de grupo que já tem cobrança
 * em outra loja (ligar a esta recomeçaria a cobrança) e a que bateria no índice único (a loja já tem ficha, ou 2+ fichas sem loja).
 * `loja_ligada_em` fica nulo: a cobrança conta do 1º acesso.
 */
export async function ligarFichasSemLoja(exec: Pick<typeof db, 'execute'>, grupoId?: string): Promise<void> {
  await exec.execute(sql`
    update adesoes_mova a set loja_id = l.id
    from grupos g join lojas l on l.id = loja_unica_do_grupo(g.id) and ${lojaQuePaga} left join mensalidade_config c on c.grupo_id = g.id
    where g.id = a.grupo_id and ${grupoQuePaga} ${grupoId === undefined ? sql`` : sql`and g.id = ${grupoId}`} and a.loja_id is null
      and not exists (select 1 from adesoes_mova o where o.loja_id = l.id)
      and not exists (select 1 from adesoes_mova o where o.grupo_id = g.id and o.loja_id is null and o.id <> a.id)
      and not exists (select 1 from mensalidades m where m.grupo_id = g.id and m.loja_id <> l.id)
  `)
}

/**
 * Passo do cron antes de escolher quem paga: liga as fichas sem loja e devolve um erro por ficha de grupo que paga e que cobraria
 * (valor mensal, ou taxa com o contrato da adesão no acesso, se a adesão do grupo ainda não foi criada ou está aberta sem link) e não foi cobrada: sem loja,
 * ou ligada a loja desativada quando nenhuma loja do grupo cobra (o cron não troca a ficha de loja). A falha do passo também vira
 * linha e não derruba o cron.
 */
export async function fichasSemLojaDoCron(exec: Pick<typeof db, 'execute' | 'transaction'> = db): Promise<ResultadoGrupo[]> {
  try {
    // Savepoint (ou transação, na `db`): se falhar, só esta gravação se desfaz.
    await exec.transaction(sp => ligarFichasSemLoja(sp))
    const rows = await linhas<{ grupo: string; ficha: string; loja: string | null }>(exec, sql`
      select g.nome as grupo, a.loja as ficha, s.nome as loja from adesoes_mova a
      join grupos g on g.id = a.grupo_id left join mensalidade_config c on c.grupo_id = g.id left join lojas s on s.id = a.loja_id
      where ${grupoQuePaga}
        and (a.valor_mensal is not null or (a.taxa_implantacao > 0 and ${versaoAssinadaDaAdesao} = ${VERSAO_COBRANCA_ADESAO_NO_ACESSO}
          and not exists (select 1 from mensalidades m where m.grupo_id = g.id and m.tipo = 'adesao' and (m.status <> 'aberta' or m.link_pagamento is not null))))
        and (a.loja_id is null or not exists (select 1 from lojas l join adesoes_mova o on o.loja_id = l.id where l.grupo_id = g.id and ${lojaQuePaga}))
      order by g.nome, a.loja
    `)
    return rows.map(r => ({ grupo: r.grupo, criadas: 0, links: 0,
      erro: `adesão de ${r.ficha} ${r.loja === null ? 'sem loja' : `ligada à loja desativada ${r.loja}`}: não foi cobrada` }))
  } catch (e) {
    return [{ grupo: 'fichas sem loja', criadas: 0, links: 0, erro: `passo das fichas sem loja falhou: ${e instanceof Error ? e.message : 'erro desconhecido'}` }]
  }
}
