import { sql } from 'drizzle-orm'

/**
 * Versão da cobrança do contrato assinado da adesão `a` (adesoes_mova), ou null sem contrato
 * assinado. Trecho único para o 1º acesso e o cron; quem decide o regime é `ehRegimeNovo`.
 */
export const versaoAssinadaDaAdesao = sql`(
  select max(c.versao_cobranca) from contratos_adesao c where c.adesao_id = a.id and c.status = 'assinado'
)`

/**
 * A loja `l` (lojas) paga mensalidade: é loja, não CD, e está ativa (loja desativada não gera cobrança nova). Com a ficha
 * ligada a ela (`a.loja_id = l.id`), é o que faz uma loja cobrar (#704). Trecho único das consultas da cobrança: cron, adesão e 1º acesso.
 */
export const lojaQuePaga = sql`(l.tipo = 'loja' and l.ativa)`

/**
 * O grupo `g` (grupos) paga: está ativo, já teve o 1º acesso e não é isento. `c` é a linha dele em `mensalidade_config` (left join):
 * sem linha, o grupo não é isento (só os do Cesar foram marcados, 0128). Junto com `lojaQuePaga`, o que o cron, a adesão e o aviso
 * de ficha sem loja leem para saber quem cobrar (#704).
 */
export const grupoQuePaga = sql`(g.ativo and g.primeiro_acesso_em is not null and not coalesce(c.isento, false))`
