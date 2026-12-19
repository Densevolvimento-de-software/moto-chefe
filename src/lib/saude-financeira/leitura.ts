// Leitura da Saúde financeira (#971): só lê, só o servidor chama, e nenhuma linha leva e-mail, CNPJ nem link de pagamento. É de todas as lojas por
// decisão (tela do admin_geral, como Mensalidades): o acesso é travado na página, não aqui.
import { sql, type SQL } from 'drizzle-orm'
import { db } from '@/lib/db'
import { competencia } from '@/lib/mensalidade/regras'
import { lojaCobravel } from '@/lib/mensalidade/regime'
import type { AdesaoLida, CobrancaLida, LeituraSaudeFinanceira, LojaLida } from './resumo'

type Executor = Pick<typeof db, 'execute'>

const linhas = async <T>(exec: Executor, q: SQL) => ((await exec.execute(q)) as unknown as { rows: T[] }).rows

/**
 * `hoje` ('AAAA-MM-DD', Brasília) dá a competência. Só lê, e deixa estourar se o banco falhar: a página mostra o erro, não zeros.
 * `exec` é o banco; o teste passa uma transação.
 */
export async function lerSaudeFinanceira(hoje: string, exec: Executor = db): Promise<LeituraSaudeFinanceira> {
  // `elegivel` é o critério do cron (`lojaCobravel`); a ficha é única por loja (índice), então o join não repete a loja.
  const lojas = await linhas<LojaLida>(exec, sql`
    select l.id, l.nome, l.tipo, coalesce(c.isento, false) as isento, g.primeiro_acesso_em is not null as teve_primeiro_acesso,
           a.id is not null as tem_ficha, a.valor_mensal is not null as tem_valor, ${lojaCobravel} as elegivel
    from lojas l
    join grupos g on g.id = l.grupo_id
    left join mensalidade_config c on c.grupo_id = g.id
    left join adesoes_mova a on a.loja_id = l.id
    where l.ativa and g.ativo
    order by l.nome
  `)
  const cobrancas = await linhas<CobrancaLida>(exec, sql`
    select loja_id, status, vencimento::text as vencimento, valor::text as valor, taxa_implantacao::text as taxa_implantacao, acrescimo::text as acrescimo
    from mensalidades
    where tipo = 'mensalidade' and competencia = ${competencia(hoje)} and status <> 'cancelada'
  `)
  const adesoes = await linhas<AdesaoLida>(exec, sql`
    select loja_id, status, valor::text as valor, pago_em::text as pago_em
    from mensalidades
    where tipo = 'adesao' and status in ('aberta', 'paga')
  `)
  return { lojas, cobrancas, adesoes }
}
