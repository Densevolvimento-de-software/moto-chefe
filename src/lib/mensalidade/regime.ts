import { sql } from 'drizzle-orm'
import { VERSAO_COBRANCA_ADESAO_NO_ACESSO } from './regras'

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

/**
 * A ficha `a` (adesoes_mova) de um grupo `g` que paga e que o cron cobraria (valor mensal, ou taxa com o contrato da adesão no acesso, se
 * a adesão do grupo ainda não foi criada ou está aberta sem link) mas não cobra: sem loja, ou ligada a loja desativada quando nenhuma loja
 * do grupo cobra (o cron não troca a ficha de loja). Trecho único do passo das fichas sem loja do cron e da Saúde financeira (#976).
 */
export const fichaQueNaoCobra = sql`(${grupoQuePaga}
  and (a.valor_mensal is not null or (a.taxa_implantacao > 0 and ${versaoAssinadaDaAdesao} = ${VERSAO_COBRANCA_ADESAO_NO_ACESSO}
    and not exists (select 1 from mensalidades m where m.grupo_id = g.id and m.tipo = 'adesao' and (m.status <> 'aberta' or m.link_pagamento is not null))))
  and (a.loja_id is null or not exists (select 1 from lojas l join adesoes_mova o on o.loja_id = l.id where l.grupo_id = g.id and ${lojaQuePaga})))`
