import { and, eq, isNull, sql } from 'drizzle-orm'
import { db, execRows } from '@/lib/db'
import { mensalidades } from '@/lib/db/schema'
import { hojeBrt } from '@/lib/data-venda'
import { enviarEmail } from '@/lib/email'
import { adesaoACobrar, basePrimeiraMensalidade, cobrancasDevidas, ehRegimeNovo, taxaDaPrimeiraMensalidade, valorBase } from './regras'
import { grupoQuePaga, lojaQuePaga, versaoAssinadaDaAdesao } from './regime'
import { emailVencimento } from './mensagens'
import { enviarCobranca, gerarLink } from './link'
import { recuperarAdesoes } from './adesao'
import { fichasSemLojaDoCron } from './ficha-sem-loja'

type LojaCobravel = {
  loja_id: string
  loja_nome: string
  grupo_id: string
  grupo_nome: string
  /** O 1º acesso do grupo ou, se vier depois, `loja_ligada_em` da ficha: de onde conta a 1ª mensalidade. */
  base_em: string
  valor_mensal: string
  email: string | null
  responsavel: string | null
  versao_assinada: number | null
  adesao_status: 'aberta' | 'paga' | 'cancelada' | null
  adesao_paga_em: string | null
  taxa_ficha: string | null
  /** A 1ª competência de mensalidade que a loja já tem, de qualquer status: ela já cobrou, de onde ela veio. */
  primeira_competencia: string | null
}

export type ResultadoGrupo = { grupo: string; criadas: number; links: number; erro?: string }

/**
 * Lojas que pagam (#704): a ficha está ligada a elas, elas são lojas ativas (`lojaQuePaga`), o grupo está ativo, já teve o 1º
 * acesso e não é isento, e a ficha tem valor. O valor mensal e a taxa são só os da ficha: a configuração de mensalidade vale
 * para a isenção (grupo sem linha nela não é isento: só os do Cesar foram marcados, 0128).
 */
async function lojasCobraveis(): Promise<LojaCobravel[]> {
  return execRows(sql`
    select l.id as loja_id, l.nome as loja_nome, g.id as grupo_id, g.nome as grupo_nome,
           greatest(g.primeiro_acesso_em, a.loja_ligada_em)::text as base_em,
           a.valor_mensal::text as valor_mensal, a.email, a.responsavel, ${versaoAssinadaDaAdesao} as versao_assinada,
           ad.status as adesao_status, ad.pago_em::text as adesao_paga_em, a.taxa_implantacao::text as taxa_ficha,
           (select min(m.competencia) from mensalidades m where m.loja_id = l.id and m.tipo = 'mensalidade') as primeira_competencia
    from adesoes_mova a
    join lojas l on l.id = a.loja_id and ${lojaQuePaga}
    join grupos g on g.id = l.grupo_id
    left join mensalidade_config c on c.grupo_id = g.id
    left join mensalidades ad on ad.loja_id = l.id and ad.tipo = 'adesao'
    where ${grupoQuePaga} and a.valor_mensal is not null
    order by g.nome, l.nome
  `) as Promise<LojaCobravel[]>
}

/**
 * Cria as cobranças que já deviam existir e o link de cada uma; no fim, recupera a adesão
 * (`recuperarAdesoes`, #804). Seguro para rodar
 * mais de uma vez: a cobrança é única por (loja, competência), e cobrança aberta
 * sem link (o Mercado Pago falhou antes) ganha o link na próxima rodada.
 */
export async function gerarCobrancas(agora: Date = new Date()): Promise<ResultadoGrupo[]> {
  const hoje = hojeBrt(agora)
  // Antes de escolher quem paga: liga as fichas sem loja; as que seguem sem ela ou em loja desativada não cobram, e o resultado diz quais.
  const resultados: ResultadoGrupo[] = await fichasSemLojaDoCron()

  for (const l of await lojasCobraveis()) {
    const r: ResultadoGrupo = { grupo: `${l.grupo_nome} — ${l.loja_nome}`, criadas: 0, links: 0 }
    const falhas: string[] = []
    try {
      const mensal = Number(l.valor_mensal)
      const regimeNovo = ehRegimeNovo(l.versao_assinada)
      const taxa = taxaDaPrimeiraMensalidade(regimeNovo, Number(l.taxa_ficha ?? 0))
      // Isento não chega aqui: a mesma regra que decide se o 1º acesso cria a adesão.
      const cobraAdesao = adesaoACobrar({ versaoAssinada: l.versao_assinada, taxaFicha: l.taxa_ficha, isento: false }) !== null
      const base = basePrimeiraMensalidade({
        regimeNovo, cobraAdesao,
        primeiroAcesso: new Date(l.base_em),
        adesao: l.adesao_status ? { status: l.adesao_status, pagoEm: l.adesao_paga_em ? new Date(l.adesao_paga_em) : null } : null,
      })
      // Só por SQL manual: sem a data, não há de onde contar a 1ª mensalidade.
      if (l.adesao_status === 'paga' && !l.adesao_paga_em) falhas.push('adesão paga sem data do pagamento')
      // A loja que já cobrou segue de onde parou. A base dela vem do 1º acesso do grupo, e a loja trazida de outro grupo (a junção,
      // #637) passa a contar do 1º acesso do grupo novo: se ele for anterior, as competências de antes da loja sairiam vencidas,
      // e a taxa, que já foi na 1ª dela, iria de novo na primeira que o grupo novo contar como 1ª.
      const jaCobrou = l.primeira_competencia !== null
      const devidas = (base ? cobrancasDevidas(base, hoje) : []).filter(c => !jaCobrou || c.competencia >= l.primeira_competencia!)
      for (const c of devidas) {
        // O alvo é por loja: duas lojas do mesmo grupo cobram a mesma competência (0257 tirou a unique por grupo).
        const criada = await db.insert(mensalidades).values({
          grupoId: l.grupo_id,
          lojaId: l.loja_id,
          competencia: c.competencia,
          valor: valorBase(c.n, mensal, jaCobrou ? 0 : taxa).toFixed(2),
          taxaImplantacao: (c.n === 0 && !jaCobrou ? taxa : 0).toFixed(2),
          vencimento: c.vencimento,
        }).onConflictDoNothing({ target: [mensalidades.lojaId, mensalidades.competencia] }).returning({ id: mensalidades.id })
        r.criadas += criada.length
      }

      // A adesão sai pelo recuperarAdesoes, o mesmo caminho do 1º acesso.
      const semLink = await db.select().from(mensalidades).where(and(
        eq(mensalidades.lojaId, l.loja_id), eq(mensalidades.tipo, 'mensalidade'), eq(mensalidades.status, 'aberta'), isNull(mensalidades.linkPagamento),
      ))
      for (const m of semLink) {
        // Cobrança que já nasce vencida (cron parado, 1ª rodada com atrasadas) leva
        // multa e juros no link; senão o webhook aceitaria o valor base como pago.
        const link = await gerarLink(m, l.loja_nome, l.email, hoje)
        // Outro caminho ("Pagar") gravou o link primeiro.
        if (!link.gravou) continue
        r.links++
        // O link já foi gravado e a próxima rodada não reenvia: a falha precisa aparecer.
        const falha = await enviarCobranca(m, { loja: l.loja_nome, grupo: l.grupo_nome, email: l.email, responsavel: l.responsavel }, link)
        if (falha) falhas.push(`${m.competencia}: ${falha}`)
      }
      if (falhas.length) r.erro = falhas.join('; ')
    } catch (e) {
      // Uma loja com problema não para a cobrança das outras.
      r.erro = e instanceof Error ? e.message : 'erro desconhecido'
    }
    resultados.push(r)
  }
  return [...resultados, ...await recuperarAdesoes(agora)]
}

/**
 * E-mail no dia do vencimento para cada mensalidade ainda aberta, para a ficha da loja dela. Pula grupo desativado (ADR-0030).
 * Marca o envio antes de mandar: se o cron rodar de novo no mesmo dia, ninguém recebe dois.
 */
export type ResultadoAvisos = { enviados: number; falhas: string[] }

export async function avisarVencimentos(agora: Date = new Date()): Promise<ResultadoAvisos> {
  const hoje = hojeBrt(agora)
  const marcadas = await execRows(sql`
    update mensalidades m set aviso_vencimento_em = now()
    from lojas l
    join grupos g on g.id = l.grupo_id
    left join adesoes_mova a on a.loja_id = l.id
    left join mensalidade_config c on c.grupo_id = g.id
    where l.id = m.loja_id and g.ativo and m.tipo = 'mensalidade' and m.status = 'aberta' and m.vencimento = ${hoje}
      and m.aviso_vencimento_em is null and not coalesce(c.isento, false)
    returning m.valor::text as valor, m.acrescimo::text as acrescimo, m.vencimento::text as vencimento,
              m.competencia, m.link_pagamento, l.nome as loja, g.nome as grupo, a.email, a.responsavel
  `) as { valor: string; acrescimo: string; vencimento: string; competencia: string; link_pagamento: string | null; loja: string; grupo: string; email: string | null; responsavel: string | null }[]
  // Já marcada, a próxima rodada não reenvia: a falha precisa aparecer na resposta do cron.
  const r: ResultadoAvisos = { enviados: 0, falhas: [] }
  for (const m of marcadas) {
    if (!m.email) {
      r.falhas.push(`${m.grupo} — ${m.loja} ${m.competencia}: adesão sem e-mail`)
      continue
    }
    const e = emailVencimento({ responsavel: m.responsavel, loja: m.loja, grupo: m.grupo, valor: Number(m.valor) + Number(m.acrescimo), vencimento: m.vencimento, link: m.link_pagamento })
    const envio = await enviarEmail({ para: m.email, assunto: e.assunto, texto: e.texto, html: e.html })
    if (envio.status === 'enviado') r.enviados++
    else r.falhas.push(`${m.grupo} — ${m.loja} ${m.competencia}: e-mail ${envio.status}`)
  }
  return r
}
