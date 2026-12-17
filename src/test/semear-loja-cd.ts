import { sql } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import { type Base, type Executor, cnpjDeTeste, idDoInsert, semearCd, semearContaBase, semearModelo, semearUsuario } from '@/test/semear-conta'
import { sessaoDe } from '@/test/sessao'

/**
 * Cenário dos testes de banco do CD (#631): uma Conta com loja comum, CD sem CNPJ e um usuário por persona. A persona é o
 * papel real (e o papel extra) e a loja do cadastro; `sessaoDaPersona` devolve o que `getUsuarioLogado` devolveria.
 */
export type Persona = { chave: string; papel: string; papeisExtras?: string[]; semLoja?: boolean; noCd?: boolean }

export const PERSONAS: Record<string, Persona> = {
  'admin_geral': { chave: 'geral', papel: 'admin_geral', semLoja: true },
  'admin_socio': { chave: 'socio', papel: 'admin_socio' },
  'aux_adm': { chave: 'aux', papel: 'aux_adm' },
  'aux_adm com o CD como loja': { chave: 'aux-cd', papel: 'aux_adm', noCd: true },
  'vendedor': { chave: 'vend', papel: 'vendedor' },
  'vendedor com o CD como loja': { chave: 'vend-cd', papel: 'vendedor', noCd: true },
  'aux_adm com o papel extra de vendedor': { chave: 'aux-vend', papel: 'aux_adm', papeisExtras: ['vendedor'] },
}

export type ContaComCd = Base & { cdId: string | null; modeloId: string; origemId: string; usuarioIds: Record<string, string> }

/**
 * Conta nova por teste (o que o teste lê é só dele). `prefixo` é o do arquivo de teste (único entre os `*.db.test.ts`). A loja
 * ganha preço mínimo (R$ 500) e taxas: sem eles o preço mínimo devolve null e a guarda "a loja vende" não provaria nada.
 */
export async function semearContaComCd(tx: Executor, { prefixo, comCd = true }: { prefixo: string; comCd?: boolean }): Promise<ContaComCd> {
  const suf = randomUUID()
  const base = await semearContaBase(tx, { prefixo, nome: suf, cnpj: cnpjDeTeste() })
  const cdId = comCd ? await semearCd(tx, base.grupoId, `CD ${prefixo} ${suf}`) : null
  const usuarioIds: Record<string, string> = {}
  for (const p of Object.values(PERSONAS)) {
    if (p.noCd && !cdId) continue
    usuarioIds[p.chave] = await semearUsuario(tx, { ...base, lojaId: p.noCd ? cdId! : base.lojaId }, { papel: p.papel, rotulo: p.chave, semLoja: p.semLoja, comGrupo: true })
  }
  const modelo = `${prefixo} ${suf}`
  const modeloId = await semearModelo(tx, modelo)
  // Taxa e preço por loja (#882): sem as linhas da loja, buscarPrecificacao devolve null e a guarda "a loja vende" não provaria nada. O CD não tem linha.
  await tx.execute(sql`insert into configuracao_taxas_loja (loja_id) values (${base.lojaId})`)
  await tx.execute(sql`insert into precificacao_loja (nome, valor_minimo, loja_id) values (${modelo}, 500, ${base.lojaId})`)
  const origemId = await idDoInsert(tx, sql`insert into origens_venda (grupo_id, nome) values (${base.grupoId}, 'Loja') returning id`)
  return { ...base, cdId, modeloId, origemId, usuarioIds }
}

/**
 * `extra` troca campos da sessão à mão (`lojaId`, `modulosExtras`...). O `lojaTipo` sai da loja que a sessão tem no fim, como o
 * `getUsuarioLogado` o lê (nulo sem loja): quem troca a loja em `extra` não precisa lembrar do tipo, e o teste que roda no CD não
 * deixa de passar pela regra do menu do CD (D3, ADR-0030) sem ninguém ver.
 */
export function sessaoDaPersona(c: ContaComCd, p: Persona, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const sessao = {
    ...sessaoDe(c, p.papel, c.usuarioIds[p.chave], {
      lojaId: p.semLoja ? null : p.noCd ? c.cdId : c.lojaId, contaId: p.papel === 'admin_geral' ? null : c.contaId, gruposAcesso: [c.grupoId],
    }),
    email: `${p.chave}@teste.invalid`, papeisExtras: p.papeisExtras ?? [], grupoLiberado: null, aprovaPagamentoSensivel: p.papel === 'admin_socio',
    ...extra,
  }
  return { lojaTipo: sessao.lojaId === null ? null : sessao.lojaId === c.cdId ? 'cd' : 'loja', ...sessao }
}

/** Moto montada e disponível na loja (a comum ou o CD). */
export const semearMotoDisponivel = (tx: Executor, c: ContaComCd, lojaId: string, status = 'montada') =>
  idDoInsert(tx, sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade)
    values (${`CD631-${randomUUID()}`}, ${c.modeloId}, ${lojaId}, 'CINZA', '1', ${status}, 'disponivel') returning id`)

/** Loja em que a moto está agora, lida no banco. */
export const lojaDaMoto = async (tx: Executor, motoId: string) =>
  ((await tx.execute(sql`select loja_id from motos where id = ${motoId}`)) as unknown as { rows: { loja_id: string }[] }).rows[0].loja_id

const CLIENTE = { clienteNome: 'Cliente sintético', clienteCpf: '52998224725', clienteCelular: '35999990631', clienteEmail: 'c@teste.invalid',
  clienteCep: '', clienteLogradouro: '', clienteNumero: '', clienteComplemento: '', clienteBairro: '', clienteCidade: '', clienteEstado: '' }

/** Corpo da venda (e do pedido de aprovação, com `tipo: 'transferencia'`) que a tela manda; R$ 1.000, acima do mínimo. */
export const vendaDe = (c: ContaComCd, motoId: string, tipo = 'pix') =>
  ({ motoId, ...CLIENTE, valorTotal: '1000', pagamentos: [{ tipo, valor: 1000 }], origemId: c.origemId })

/** Corpo da reserva com entrada de R$ 300 (mínimo da loja: 30% de R$ 500). */
export const reservaDe = (motoId: string) => ({ motoId, ...CLIENTE, valorReserva: '300', valorTotalVenda: '1000',
  pagamentos: [{ tipo: 'pix', valor: 300 }], dataPrevistaFinalizacao: '2026-11-30' })
