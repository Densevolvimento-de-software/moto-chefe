import { sql } from 'drizzle-orm'
import { db, execRows } from '@/lib/db'
import { mensalidades } from '@/lib/db/schema'
import { hojeBrt } from '@/lib/data-venda'
import { adesaoACobrar, VERSAO_COBRANCA_ADESAO_NO_ACESSO } from './regras'
import { lojaQuePaga, versaoAssinadaDaAdesao } from './regime'
import { cobrarAdesao } from './link'
import type { ResultadoGrupo } from './gerar'

type Executor = Pick<typeof db, 'execute' | 'insert'>
type DadosDaAdesao = { grupo_id: string; versao_assinada: number | null; taxa_ficha: string | null; isento: boolean }

/**
 * Cria a cobrança da adesão da loja, se ela paga (`lojaQuePaga`) e está no regime novo (contrato da ficha assinado na versão 2,
 * taxa da ficha > 0, grupo não isento). Idempotente pelo índice de uma adesão por loja. Vence no dia (Brasília) em que é criada:
 * criada depois do 1º acesso (pelo cron, ou na ligação da ficha à loja), não nasce vencida. Usada pelo 1º acesso, dentro da
 * transação dele, pelo cron (#804) e pela ligação da ficha. Devolve o id da adesão criada, ou null se não criou.
 */
export async function criarAdesaoDaLoja(exec: Executor, lojaId: string, agora: Date): Promise<string | null> {
  const [d] = (await exec.execute(sql`
    select l.grupo_id, ${versaoAssinadaDaAdesao} as versao_assinada,
           a.taxa_implantacao::text as taxa_ficha,
           coalesce(cfg.isento, false) as isento
    from adesoes_mova a
    join lojas l on l.id = a.loja_id and ${lojaQuePaga}
    left join mensalidade_config cfg on cfg.grupo_id = l.grupo_id
    where a.loja_id = ${lojaId}
  `) as unknown as { rows: DadosDaAdesao[] }).rows
  if (!d) return null
  const valor = adesaoACobrar({ versaoAssinada: d.versao_assinada, taxaFicha: d.taxa_ficha, isento: d.isento })
  if (valor === null) return null

  // O alvo é o índice da loja, e o da unique por grupo (que fica até a 0257) não: se a adesão de outra loja do grupo já existe,
  // esta dá erro em vez de "nada criado" calado.
  const [criada] = await exec.insert(mensalidades).values({
    grupoId: d.grupo_id, lojaId, tipo: 'adesao', competencia: null,
    valor: valor.toFixed(2), taxaImplantacao: valor.toFixed(2), vencimento: hojeBrt(agora),
  }).onConflictDoNothing({ target: mensalidades.lojaId, where: sql`tipo = 'adesao'` }).returning({ id: mensalidades.id })
  return criada?.id ?? null
}

type Pendente = { grupo_nome: string; loja_id: string; loja_nome: string; adesao_id: string | null }

/**
 * Lojas que pagam, de grupo ativo e não isento com 1º acesso, cuja adesão falta (contrato da ficha assinado na versão 2) ou
 * está aberta sem link. Sem filtro de valor mensal: a adesão não depende dele. O filtro de isento
 * mora só aqui: o `cobrarAdesao` não o confere.
 */
function adesoesPendentes(): Promise<Pendente[]> {
  return execRows(sql`
    select g.nome as grupo_nome, l.id as loja_id, l.nome as loja_nome, m.id as adesao_id
    from adesoes_mova a
    join lojas l on l.id = a.loja_id and ${lojaQuePaga}
    join grupos g on g.id = l.grupo_id
    left join mensalidades m on m.loja_id = l.id and m.tipo = 'adesao'
    left join mensalidade_config c on c.grupo_id = g.id
    where g.ativo and g.primeiro_acesso_em is not null and not coalesce(c.isento, false)
      and ((m.id is null and ${versaoAssinadaDaAdesao} = ${VERSAO_COBRANCA_ADESAO_NO_ACESSO})
        or (m.status = 'aberta' and m.link_pagamento is null))
    order by g.nome, l.nome
  `) as Promise<Pendente[]>
}

async function recuperarUma(p: Pendente, agora: Date): Promise<ResultadoGrupo | null> {
  // A loja aparece também no laço das mensalidades: a linha da adesão leva o rótulo.
  const grupo = `${p.grupo_nome} — ${p.loja_nome} (adesão)`
  try {
    const criada = p.adesao_id ? null : await criarAdesaoDaLoja(db, p.loja_id, agora)
    const id = p.adesao_id ?? criada
    // Taxa zero ou vazia, ou grupo isento: não há o que cobrar nem o que mostrar no resultado.
    if (!id) return null
    const { url, falha } = await cobrarAdesao(id, agora)
    return { grupo, criadas: criada ? 1 : 0, links: url ? 1 : 0, ...(falha ? { erro: falha } : {}) }
  } catch (e) {
    // Uma loja com problema não para a recuperação das outras.
    return { grupo, criadas: 0, links: 0, erro: e instanceof Error ? e.message : 'erro desconhecido' }
  }
}

/**
 * Rede do cron para a adesão (#804): cria a que faltou depois do 1º acesso ou da ligação da ficha à loja e gera o link (e o e-mail,
 * uma vez) da que ficou sem, pelo mesmo `cobrarAdesao` do 1º acesso e do "Pagar".
 */
export async function recuperarAdesoes(agora: Date = new Date()): Promise<ResultadoGrupo[]> {
  // Falha da consulta não pode derrubar o cron: as mensalidades já foram gravadas e o aviso do
  // dia do vencimento roda depois, na mesma rota.
  const pendentes = await adesoesPendentes().catch((e: unknown) => e instanceof Error ? e : new Error('erro desconhecido'))
  if (pendentes instanceof Error) return [{ grupo: 'adesões', criadas: 0, links: 0, erro: pendentes.message }]
  const resultados: (ResultadoGrupo | null)[] = []
  for (const p of pendentes) resultados.push(await recuperarUma(p, agora))
  return resultados.filter(r => r !== null)
}
