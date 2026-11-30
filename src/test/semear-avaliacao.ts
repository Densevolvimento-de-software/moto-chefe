// Cenário dos testes de banco da avaliação de atendimento: uma Conta com uma loja (e uma segunda
// loja no mesmo grupo), uma venda feita pelo vendedor e as personas que importam para a regra.
import { sql } from 'drizzle-orm'
import { idDoInsert, semearContaBase, semearModelo, semearLoja, semearUsuario, type Executor } from '@/test/semear-conta'

export type Persona = {
  id: string; papel: string; papeisExtras: string[]; lojaId: string | null
  gruposAcesso: string[] | null; contaId: string; grupoLiberado: null
}

export async function semearCenarioAvaliacao(
  tx: Executor,
  { prefixo, nome, cnpj, ligada = true }: { prefixo: string; nome: string; cnpj: string; ligada?: boolean },
) {
  const base = await semearContaBase(tx, { prefixo, nome, cnpj })
  await tx.execute(sql`update grupos set avaliacao_atendimento_ativa = ${ligada} where id = ${base.grupoId}`)
  const lojaB = await semearLoja(tx, base.grupoId, `${prefixo} ${nome} loja B`)

  const vendedorId = await semearUsuario(tx, base, { papel: 'vendedor', rotulo: 'vend', nomeDoUsuario: 'João da Silva' })
  const auxId = await semearUsuario(tx, base, { papel: 'aux_adm', rotulo: 'aux' })
  const socioId = await semearUsuario(tx, base, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true })
  const auxLojaBId = await idDoInsert(tx, sql`insert into usuarios (id, nome, email, papel, loja_id, grupos_acesso)
    values (gen_random_uuid(), 'aux B', ${`${prefixo.toLowerCase()}-${nome.toLowerCase()}-auxb@teste.invalid`}, 'aux_adm', ${lojaB}, '{}'::uuid[]) returning id`)

  const venda = async (vendedor: string) => {
    const modelo = await semearModelo(tx, `${prefixo} ${nome} ${Math.random()}`)
    const moto = await idDoInsert(tx, sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status)
      values (${`${prefixo}-${nome}-${Math.random()}`}, ${modelo}, ${base.lojaId}, 'CINZA', '1', 'vendida') returning id`)
    const pedido = await idDoInsert(tx, sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id, status)
      values (${moto}, ${base.lojaId}, ${vendedor}, 'efetivado') returning id`)
    return idDoInsert(tx, sql`insert into vendas (pedido_venda_id, moto_id, loja_id, vendedor_id, efetivado_por, cliente_nome, cliente_cpf, valor, forma_pagamento)
      values (${pedido}, ${moto}, ${base.lojaId}, ${vendedor}, ${vendedor}, 'Maria Cliente', '52998224725', 1000, 'pix') returning id`)
  }

  const p = (id: string, papel: string, lojaId: string | null, gruposAcesso: string[] | null): Persona =>
    ({ id, papel, papeisExtras: [], lojaId, gruposAcesso, contaId: base.contaId, grupoLiberado: null })

  return {
    base, lojaB,
    vendaId: await venda(vendedorId),
    /** Venda em que o próprio aux_adm é o vendedor. */
    vendaDoAuxId: await venda(auxId),
    novaVenda: venda,
    vendedor: p(vendedorId, 'vendedor', base.lojaId, null),
    aux: p(auxId, 'aux_adm', base.lojaId, null),
    socio: p(socioId, 'admin_socio', null, [base.grupoId]),
    auxLojaB: p(auxLojaBId, 'aux_adm', lojaB, null),
  }
}
