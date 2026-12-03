import { sql, type AnyColumn } from 'drizzle-orm'
import type { ModoAssinatura } from '@/lib/checklist-pendencia'

// Predicado da checklist de entrega assinada, num lugar só: o pré-filtro (queries/pendencias-checklist.ts) e a
// subconsulta abaixo usam o mesmo. Sem alias: cada uso tem documentos_assinatura no próprio FROM.
export const CHECKLIST_ENTREGA_ASSINADA = sql`tipo = 'checklist_entrega' AND status = 'assinado'`

// Respostas saem da consulta só para a regra de pendência; a linha que vai à tela leva apenas o sinal.
// Só em consulta com join: `vendaId` precisa sair qualificado ("vendas"."id"); sem join, casa com o id da tabela de dentro.
export function checklistAssinadasDaVenda(vendaId: AnyColumn) {
  return sql<{ modo: ModoAssinatura; respostas: unknown; assinadoEm: string }[] | null>`(
    SELECT json_agg(json_build_object('modo', assinatura_modo, 'respostas', respostas_json, 'assinadoEm', assinado_em))
    FROM documentos_assinatura
    WHERE venda_id = ${vendaId} AND ${CHECKLIST_ENTREGA_ASSINADA}
  )`
}
