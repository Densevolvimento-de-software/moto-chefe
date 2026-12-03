// Venda com checklists de entrega para os testes de banco da lista de vendas (#448) e da lista de
// pendências (#449). Recebe o executor, como semear-conta.ts: não importa @/lib/db.
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { idDoInsert, semearContaBase, semearModelo, semearUsuario, type Base, type Executor } from '@/test/semear-conta'

export type DocumentoChecklist = {
  status?: 'assinado' | 'pendente'
  modo?: 'digital' | 'papel'
  respostas?: unknown
  assinadoEm?: string
}

export type AlvoVenda = Pick<Base, 'grupoId' | 'lojaId'>

export async function semearContaComVendas(tx: Executor, { prefixo, nome, cnpj }: { prefixo: string; nome: string; cnpj: string }) {
  const base = await semearContaBase(tx, { prefixo, nome, cnpj })
  return {
    base,
    modeloId: await semearModelo(tx, `${prefixo} ${randomUUID()}`),
    aux: await semearUsuario(tx, base, { papel: 'aux_adm', rotulo: 'aux' }),
    vendedorA: await semearUsuario(tx, base, { papel: 'vendedor', rotulo: 'vendA' }),
    vendedorB: await semearUsuario(tx, base, { papel: 'vendedor', rotulo: 'vendB' }),
    socio: await semearUsuario(tx, base, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true }),
  }
}

// Venda com as checklists dadas, na loja do `alvo` (padrão: a loja da Conta).
export async function semearVendaComChecklists(tx: Executor, c: { base: Base; modeloId: string }, { vendedorId, dataVenda, docs = [], alvo = c.base }: {
  vendedorId: string; dataVenda: string; docs?: DocumentoChecklist[]; alvo?: AlvoVenda
}): Promise<string> {
  const motoId = await idDoInsert(tx, sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade)
    values (${randomUUID()}, ${c.modeloId}, ${alvo.lojaId}, 'CINZA', '1', 'vendida', 'vendida') returning id`)
  const pedidoId = await idDoInsert(tx, sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${motoId}, ${alvo.lojaId}, ${vendedorId}) returning id`)
  const vendaId = await idDoInsert(tx, sql`insert into vendas (pedido_venda_id, moto_id, loja_id, vendedor_id, efetivado_por, cliente_nome, cliente_cpf, valor, forma_pagamento, data_venda)
    values (${pedidoId}, ${motoId}, ${alvo.lojaId}, ${vendedorId}, ${vendedorId}, 'Cliente sintético', '52998224725', 1000, 'pix', ${dataVenda}) returning id`)
  for (const d of docs) {
    await tx.execute(sql`insert into documentos_assinatura (grupo_id, loja_id, venda_id, tipo, token, status, html_snapshot, snapshot_hash, celular_destino, expira_em, assinatura_modo, respostas_json, assinado_em)
      values (${alvo.grupoId}, ${alvo.lojaId}, ${vendaId}, 'checklist_entrega', ${randomUUID()}, ${d.status ?? 'assinado'}, '<p>doc</p>', 'h', '35999999999', now(),
        ${d.modo ?? 'digital'}, ${d.respostas === undefined ? null : JSON.stringify(d.respostas)}::jsonb, ${d.assinadoEm ?? null})`)
  }
  return vendaId
}
