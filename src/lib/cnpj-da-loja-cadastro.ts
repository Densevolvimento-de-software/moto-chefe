// CNPJ da loja no cadastro (#632, ADR-0026 e ADR-0027): o ponto só que grava os dados de uma linha de `cnpjs_grupo` (o `ativo` da
// linha que já existe é gravado em `admin/grupos/actions.ts`) e mantém `grupos` com o mesmo valor enquanto o grupo tem 1 CNPJ. Essa
// escrita dupla é da etapa A: o código anterior (um rollback) e os leitores de `grupos.cnpj` ainda não migrados leem de `grupos`; a
// etapa B (0254) a tira.
// Roda na transação de quem chama, que segura a linha do grupo (`for no key update`) ou acabou de criá-lo. Não confere a
// Conta: quem chama já leu o grupo no servidor. Só o admin_geral grava por aqui: a frase de CNPJ em outro grupo confirma
// que ele existe (grupo-cnpj.ts).
import { and, eq } from 'drizzle-orm'
import type { db } from '@/lib/db'
import { cnpjsGrupo, grupos } from '@/lib/db/schema'
import { cnpjValido } from '@/lib/documento'
import { FRASE_CNPJ_EM_OUTRO_GRUPO, FRASE_CNPJ_INVALIDO, FRASE_CNPJ_JA_E_DO_GRUPO, FRASE_CNPJ_NAO_ENCONTRADO, somenteDigitos } from '@/lib/grupo-cnpj'
import { RecusaUsuario } from '@/lib/resultado-action'
import { ehUuid } from '@/lib/uuid'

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

/** Os 5 dados da empresa de um CNPJ que já existe. O número não está aqui porque não muda (Q5). */
export type DadosDaEmpresa = Omit<DadosDoCnpj, 'cnpj'>

// As mesmas 6 propriedades em `cnpjs_grupo` e em `grupos`: o que a linha tem vai para o grupo sem remapear campo.
const CAMPOS_DO_CNPJ = {
  cnpj: cnpjsGrupo.cnpj,
  razaoSocial: cnpjsGrupo.razaoSocial,
  enderecoSede: cnpjsGrupo.enderecoSede,
  cidadeSede: cnpjsGrupo.cidadeSede,
  comarcaForo: cnpjsGrupo.comarcaForo,
  emailContador: cnpjsGrupo.emailContador,
}

/** Recusa o CNPJ que não tem 14 números ou cujo dígito verificador não bate, e devolve só os dígitos. */
export function exigirCnpjValido(cnpj: string): string {
  if (!cnpjValido(cnpj)) throw new RecusaUsuario(FRASE_CNPJ_INVALIDO)
  return somenteDigitos(cnpj)
}

/**
 * Cria o CNPJ no grupo e devolve o id da linha, ativa ou não (`ativo`: no grupo que nasce inativo, a linha também). Com o CNPJ já
 * em outro grupo (de qualquer Rede) ou neste, recusa com a frase de cada caso e nada grava; uma corrida com outra gravação do
 * mesmo número cai na mesma frase, nunca no erro 23505 cru.
 */
export async function criarCnpjDoGrupo(tx: Escritor, grupoId: string, dados: DadosDoCnpj, ativo = true): Promise<string> {
  const cnpj = exigirCnpjValido(dados.cnpj)
  const [nova] = await tx.insert(cnpjsGrupo).values({
    grupoId,
    cnpj,
    razaoSocial: dados.razaoSocial,
    enderecoSede: dados.enderecoSede,
    cidadeSede: dados.cidadeSede,
    comarcaForo: dados.comarcaForo,
    emailContador: dados.emailContador,
    ativo,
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
 * Lê o grupo pelo id e tranca a linha dele até o fim da transação de quem chama: duas gravações no mesmo grupo não contam os CNPJs
 * de antes uma da outra, e o `ativo` devolvido é o de depois da espera, não o de antes dela. `no key update` deixa passar quem só
 * aponta para o grupo por chave estrangeira. Grupo que não existe e id que nem é um UUID recebem a mesma recusa.
 */
export async function travarGrupo(tx: Pick<typeof db, 'select'>, grupoId: string) {
  const [grupo] = ehUuid(grupoId)
    ? await tx.select({ id: grupos.id, contaId: grupos.contaId, ativo: grupos.ativo }).from(grupos).where(eq(grupos.id, grupoId)).for('no key update')
    : []
  if (!grupo) throw new RecusaUsuario('Grupo não encontrado')
  return grupo
}

/**
 * Corrige os dados da empresa de um CNPJ do grupo; vale para todas as lojas dele, que leem a empresa pela linha. A linha tem de
 * ser do grupo: de outro (da mesma Rede ou de outra), inexistente ou nem um id recebe a mesma frase, e nada grava. Com 1 CNPJ só,
 * o grupo recebe a mesma cópia (escrita dupla).
 */
export async function editarCnpjDoGrupo(tx: Escritor, grupoId: string, cnpjGrupoId: string, dados: DadosDaEmpresa): Promise<void> {
  const { razaoSocial, enderecoSede, cidadeSede, comarcaForo, emailContador } = dados
  const [linha] = ehUuid(cnpjGrupoId)
    ? await tx.update(cnpjsGrupo).set({ razaoSocial, enderecoSede, cidadeSede, comarcaForo, emailContador })
      .where(and(eq(cnpjsGrupo.id, cnpjGrupoId), eq(cnpjsGrupo.grupoId, grupoId))).returning({ id: cnpjsGrupo.id })
    : []
  if (!linha) throw new RecusaUsuario(FRASE_CNPJ_NAO_ENCONTRADO)
  await copiarCnpjUnicoParaOGrupo(tx, grupoId)
}

/**
 * Escrita dupla da etapa A: com exatamente 1 CNPJ, as colunas de `grupos` recebem os 6 campos dele. Com 2 ou mais, cada
 * CNPJ vale na própria linha e `grupos` fica como está. Quem muda a linha do CNPJ único (editar, trocar) chama de novo.
 */
export async function copiarCnpjUnicoParaOGrupo(tx: Escritor, grupoId: string): Promise<void> {
  const linhas = await tx.select(CAMPOS_DO_CNPJ).from(cnpjsGrupo).where(eq(cnpjsGrupo.grupoId, grupoId)).limit(2)
  if (linhas.length === 1) await tx.update(grupos).set(linhas[0]).where(eq(grupos.id, grupoId))
}
