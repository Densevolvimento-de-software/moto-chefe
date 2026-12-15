// CNPJ da loja no cadastro (#632, ADR-0026 e ADR-0027): o ponto só que grava uma linha de `cnpjs_grupo` e mantém
// `grupos` com o mesmo valor enquanto o grupo tem 1 CNPJ. Essa escrita dupla é da etapa A: o código anterior (um
// rollback) e os leitores de `grupos.cnpj` ainda não migrados leem de `grupos`; a etapa B (0254) a tira.
// Roda na transação de quem chama, que segura a linha do grupo (`for no key update`) ou acabou de criá-lo. Não confere a
// Conta: quem chama já leu o grupo no servidor. Só o admin_geral grava por aqui: a frase de CNPJ em outro grupo confirma
// que ele existe (grupo-cnpj.ts).
import { and, eq } from 'drizzle-orm'
import type { db } from '@/lib/db'
import { cnpjsGrupo, grupos } from '@/lib/db/schema'
import { cnpjValido } from '@/lib/documento'
import { FRASE_CNPJ_EM_OUTRO_GRUPO, somenteDigitos } from '@/lib/grupo-cnpj'
import { RecusaUsuario } from '@/lib/resultado-action'

type Escritor = Pick<typeof db, 'select' | 'insert' | 'update'>

/** Os 6 campos do CNPJ da loja, já aparados (vazio é `null`). O `cnpj` pode vir com máscara: só os dígitos são gravados. */
export type DadosDoCnpj = {
  cnpj: string
  razaoSocial: string | null
  enderecoSede: string | null
  cidadeSede: string | null
  comarcaForo: string | null
  emailContador: string | null
}

const FRASE_CNPJ_INVALIDO = 'O CNPJ não é válido. Confira os números.'
const FRASE_CNPJ_JA_E_DO_GRUPO = 'Este CNPJ já é deste grupo. Escolha ele na lista, em "CNPJ da loja".'

// As mesmas 6 propriedades em `cnpjs_grupo` e em `grupos`: o que a linha tem vai para o grupo sem remapear campo.
const CAMPOS_DO_CNPJ = {
  cnpj: cnpjsGrupo.cnpj,
  razaoSocial: cnpjsGrupo.razaoSocial,
  enderecoSede: cnpjsGrupo.enderecoSede,
  cidadeSede: cnpjsGrupo.cidadeSede,
  comarcaForo: cnpjsGrupo.comarcaForo,
  emailContador: cnpjsGrupo.emailContador,
}

/**
 * Cria o CNPJ no grupo e devolve o id da linha. Com o CNPJ já em outro grupo (de qualquer Rede) ou neste, recusa com a
 * frase de cada caso e nada grava; uma corrida com outra gravação do mesmo número cai na mesma frase, nunca no erro 23505 cru.
 */
export async function criarCnpjDoGrupo(tx: Escritor, grupoId: string, dados: DadosDoCnpj): Promise<string> {
  if (!cnpjValido(dados.cnpj)) throw new RecusaUsuario(FRASE_CNPJ_INVALIDO)
  const cnpj = somenteDigitos(dados.cnpj)
  const [nova] = await tx.insert(cnpjsGrupo).values({
    grupoId,
    cnpj,
    razaoSocial: dados.razaoSocial,
    enderecoSede: dados.enderecoSede,
    cidadeSede: dados.cidadeSede,
    comarcaForo: dados.comarcaForo,
    emailContador: dados.emailContador,
  }).onConflictDoNothing().returning({ id: cnpjsGrupo.id })
  if (!nova) {
    // Só olho o próprio grupo: o dono de um CNPJ de outro grupo, da mesma Rede ou de outra, nem é lido nem aparece na frase.
    const [doGrupo] = await tx.select({ id: cnpjsGrupo.id }).from(cnpjsGrupo)
      .where(and(eq(cnpjsGrupo.grupoId, grupoId), eq(cnpjsGrupo.cnpj, cnpj))).limit(1)
    throw new RecusaUsuario(doGrupo ? FRASE_CNPJ_JA_E_DO_GRUPO : FRASE_CNPJ_EM_OUTRO_GRUPO)
  }
  await copiarCnpjUnicoParaOGrupo(tx, grupoId)
  return nova.id
}

/**
 * Escrita dupla da etapa A: com exatamente 1 CNPJ, as colunas de `grupos` recebem os 6 campos dele. Com 2 ou mais, cada
 * CNPJ vale na própria linha e `grupos` fica como está. Quem muda a linha do CNPJ único (editar, trocar) chama de novo.
 */
export async function copiarCnpjUnicoParaOGrupo(tx: Escritor, grupoId: string): Promise<void> {
  const linhas = await tx.select(CAMPOS_DO_CNPJ).from(cnpjsGrupo).where(eq(cnpjsGrupo.grupoId, grupoId)).limit(2)
  if (linhas.length === 1) await tx.update(grupos).set(linhas[0]).where(eq(grupos.id, grupoId))
}
