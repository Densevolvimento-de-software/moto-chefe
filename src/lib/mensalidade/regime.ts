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
 * O grupo `g` paga: está ativo, já teve o 1º acesso e não é isento (`c` é a linha dele em `mensalidade_config`, left join: sem
 * linha não é isento, 0128). Trecho único das consultas de quem cobra, com `lojaQuePaga` (#704).
 */
export const grupoQuePaga = sql`(g.ativo and g.primeiro_acesso_em is not null and not coalesce(c.isento, false))`

/**
 * A loja `l` cobra mensalidade: `lojaQuePaga`, `grupoQuePaga` e ficha `a` (adesoes_mova, ligada a ela) com valor mensal. É o critério
 * do cron (`lojasCobraveis`) num lugar só; a Saúde financeira (#971) o usa para dizer quem é cobrável, sem repetir o SQL.
 */
export const lojaCobravel = sql`(${lojaQuePaga} and ${grupoQuePaga} and a.valor_mensal is not null)`
