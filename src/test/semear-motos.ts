import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { idDoInsert, semearContaBase, semearGrupo, semearModelo, semearUsuario, type Executor } from '@/test/semear-conta'

/**
 * Conta com dois grupos, sócio de todos, sócio "parcial" (só o 1º grupo), aux_adm e um modelo, para os
 * testes de Arquivar e Remover moto. O chassi é `prefixo + nome + sufixo`; a NF de entrada, `NF<nome>77`.
 */
export async function semearContaComMotos(tx: Executor, prefixo: string, nome: string, cnpj: string, cnpj2: string) {
  const base = await semearContaBase(tx, { prefixo, nome, cnpj })
  // Segundo grupo da mesma Conta, que o sócio "parcial" não tem marcado.
  const outro = await semearGrupo(tx, base.contaId, { prefixo, nome: nome + '2', cnpj: cnpj2 })
  const auxId = await semearUsuario(tx, base, { papel: 'aux_adm', rotulo: 'aux' })
  const socioId = await semearUsuario(tx, base, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true })
  const modeloId = await semearModelo(tx, prefixo + ' ' + nome)
  const novaMoto = (sufixo: string, lojaId = base.lojaId, disp = 'disponivel') =>
    inserirMoto(tx, { chassi: `${prefixo}${nome}${sufixo}`, modeloId, lojaId, nota: 'NF' + nome + '77', disponibilidade: disp })
  return {
    base, outro, auxId, socioId, novaMoto,
    socio: { id: socioId, papel: 'admin_socio', lojaId: null, gruposAcesso: [base.grupoId, outro.grupoId], contaId: base.contaId },
    socioParcial: { id: socioId, papel: 'admin_socio', lojaId: null, gruposAcesso: [base.grupoId], contaId: base.contaId },
    aux: { id: auxId, papel: 'aux_adm', lojaId: base.lojaId, gruposAcesso: [], contaId: base.contaId },
  }
}

// O único INSERT de moto dos testes de semeadura: o modelo, a loja, a nota e a disponibilidade vêm de quem chama.
type DadosDaMoto = { chassi: string; modeloId: string; lojaId: string; nota: string; disponibilidade: string; precoCompra?: number }
const inserirMoto = (tx: Executor, m: DadosDaMoto) =>
  idDoInsert(tx, sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade, preco_compra)
    values (${m.chassi}, ${m.modeloId}, ${m.lojaId}, 'CINZA', ${m.nota}, 'montada', ${m.disponibilidade}::disponibilidade_moto, ${m.precoCompra ?? null}) returning id`)

// Moto montada e disponível numa loja, com modelo próprio. O chassi é prefixo + marca + sufixo aleatório.
export async function semearMotoNaLoja(tx: Executor, prefixo: string, lojaId: string, marca = '') {
  const modeloId = await semearModelo(tx, `M${prefixo}-${randomUUID().slice(0, 8)}`)
  const chassi = `${prefixo}${marca}${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`
  await inserirMoto(tx, { chassi, modeloId, lojaId, nota: '1', disponibilidade: 'disponivel', precoCompra: 1000 })
  return chassi
}
