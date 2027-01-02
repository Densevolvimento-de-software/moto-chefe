// Semente comum dos testes de banco da API de leitura (#315): chave, Conta, loja e cliente. Tirada dos testes de vendas
// (#323) e de metas (#326). Cada arquivo guarda os próprios ids para apagar no after.
import { createHash, randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { semearContaBase, semearLoja, type Base, type Executor } from '@/test/semear-conta'
import type { ClienteDaApi } from '@/lib/api-leitura-cliente'

export async function semearChaveDaApi(tx: Executor, token: string, { validaAte }: { validaAte?: Date } = {}) {
  const hash = createHash('sha256').update(token).digest('hex')
  const ate = validaAte ?? new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
  const linha = await tx.execute(sql`insert into api_chaves (hash, gerada_por, valida_ate) values (${hash}, ${randomUUID()}, ${ate.toISOString()}) returning id`)
  return { hash, id: (linha as { rows: { id: string }[] }).rows[0].id }
}

/** Endereço como a API o devolve quando o registro não tem nenhum campo dele. */
export const ENDERECO_VAZIO: ClienteDaApi['endereco'] = {
  logradouro: null, numero: null, complemento: null, bairro: null, cep: null, cidade: null, uf: null,
}

/** Cadastro de cliente completo e sintético, com telefone e CEP mascarados como a tela grava. Devolve o id. */
export async function semearCadastroDaApi(tx: Executor, contaId: string, marca: string, cpf: string): Promise<string> {
  const linha = await tx.execute(sql`insert into clientes (nome, tipo_pessoa, cpf_cnpj, sexo, email, celular, endereco, numero,
      complemento, bairro, cep, cidade, uf, indicador_ie, inscricao_estadual, conta_id)
    values (${`Cadastro ${marca}`}, 'fisica', ${cpf}, 'feminino', ${`${marca}@teste.invalid`}, '(35) 93333-4444', ${`Rua ${marca}`}, '12',
      'Sala 1', 'Centro', '37500-000', 'Cidade Sintética', 'MG', 'contribuinte', ${`IE${marca}`}, ${contaId}) returning id`)
  return (linha as { rows: { id: string }[] }).rows[0].id
}

/** O `cliente` que a API devolve para o cadastro de semearCadastroDaApi. */
export const clienteDoCadastroSemeado = (marca: string, documento: string): ClienteDaApi => ({
  nome: `Cadastro ${marca}`, tipoPessoa: 'fisica', documento, email: `${marca}@teste.invalid`, telefone: '35933334444',
  endereco: {
    logradouro: `Rua ${marca}`, numero: '12', complemento: 'Sala 1', bairro: 'Centro', cep: '37500000', cidade: 'Cidade Sintética', uf: 'MG',
  },
})

export async function semearContaDaApi(
  tx: Executor,
  { prefixo, cnpj, autorizada = false, desativada = false, grupoInativo = false }:
  { prefixo: string; cnpj: string; autorizada?: boolean; desativada?: boolean; grupoInativo?: boolean },
): Promise<Base> {
  const base = await semearContaBase(tx, { prefixo, nome: `Conta ${prefixo} ${randomUUID()}`, cnpj })
  await tx.execute(sql`update contas set autoriza_custo_despesa_meta = ${autorizada}, desativada_em = ${desativada ? sql`now()` : null} where id = ${base.contaId}`)
  if (grupoInativo) await tx.execute(sql`update grupos set ativo = false where id = ${base.grupoId}`)
  return base
}

export async function semearLojaDaApi(tx: Executor, grupoId: string, nome: string, { marcada = false, emailFabrica = null }: { marcada?: boolean; emailFabrica?: string | null } = {}) {
  const id = await semearLoja(tx, grupoId, nome)
  await tx.execute(sql`update lojas set loja_motochefe = ${marcada}, fabrica_email = ${emailFabrica} where id = ${id}`)
  return id
}
