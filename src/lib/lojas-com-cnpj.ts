// As lojas com o CNPJ de cada uma, só leitura (#632, Q4): a lista da tela de Lojas, com todas as lojas para o admin_geral e as dos
// grupos que enxergam para o admin_socio e o admin_rede. Gravar é só do admin_geral, nas actions de admin/lojas.
import { and, count, eq, inArray, sql, type SQL } from 'drizzle-orm'
import { db } from '@/lib/db'
import { cnpjsGrupo, grupos, lojas } from '@/lib/db/schema'
import { formatarCpfCnpj } from '@/lib/documento'
import { listarGruposVisiveis } from '@/lib/grupo'

type Leitor = Pick<typeof db, 'select'>
type Usuario = Parameters<typeof listarGruposVisiveis>[0]

// O admin_rede chega ao servidor como admin_socio (usuarioDaRede); os dois nomes entram para quem passar o papel do cadastro.
const PAPEIS_QUE_LEEM = ['admin_socio', 'admin_rede']

// undefined = todas (admin_geral); null = nada. Os grupos vêm da regra do seletor, no escopo da requisição (na persona de um
// grupo liberado, só esse grupo); a Conta entra também na consulta, como 2ª barreira, sem depender só da lista de grupos.
async function filtroDeLeitura(usuario: Usuario, exec: Leitor): Promise<SQL | undefined | null> {
  if (usuario.papel === 'admin_geral') return undefined
  if (!PAPEIS_QUE_LEEM.includes(usuario.papel) || !usuario.contaId) return null
  const ids = (await listarGruposVisiveis(usuario, undefined, exec)).map(g => g.id)
  return ids.length ? and(inArray(lojas.grupoId, ids), eq(grupos.contaId, usuario.contaId))! : null
}

/**
 * Cada loja com o CNPJ dela (número com máscara e razão social); o CD não tem CNPJ. Ativas ou não, como a tela de hoje lista.
 * O CEP e o login do portal da fábrica são do Editar loja, que é só do admin_geral: os demais papéis os recebem vazios. A senha
 * nunca é lida, só se há uma.
 */
export async function listarLojasComCnpj(usuario: Usuario, exec: Leitor = db) {
  const filtro = await filtroDeLeitura(usuario, exec)
  if (filtro === null) return []
  const linhas = await exec.select({
    id: lojas.id, nome: lojas.nome, cidade: lojas.cidade, endereco: lojas.endereco, ativa: lojas.ativa, tipo: lojas.tipo,
    grupoId: lojas.grupoId, grupoNome: grupos.nome, cnpjGrupoId: lojas.cnpjGrupoId, cnpj: cnpjsGrupo.cnpj, razaoSocial: cnpjsGrupo.razaoSocial,
    cep: lojas.cep, fabricaEmail: lojas.fabricaEmail, temFabricaSenha: sql<boolean>`${lojas.fabricaSenha} is not null`,
  })
    .from(lojas)
    .innerJoin(grupos, eq(grupos.id, lojas.grupoId))
    .leftJoin(cnpjsGrupo, eq(cnpjsGrupo.id, lojas.cnpjGrupoId))
    .where(filtro)
    .orderBy(lojas.nome)
  const doPortal = usuario.papel === 'admin_geral'
  return linhas.map(({ cnpj, cep, fabricaEmail, temFabricaSenha, ...loja }) => ({
    ...loja,
    cnpj: cnpj ? formatarCpfCnpj(cnpj) : null,
    ...(doPortal ? { cep, fabricaEmail, temFabricaSenha } : { cep: null, fabricaEmail: null, temFabricaSenha: false }),
  }))
}

/**
 * Os CNPJs de todos os grupos, com quantas lojas usam cada um (as inativas contam; o CD não tem CNPJ): as opções do "CNPJ da loja".
 * Lê todas as Contas, por isso só o admin_geral recebe; os demais papéis, nada.
 */
export async function cnpjsDosGrupos(usuario: Usuario, exec: Leitor = db) {
  if (usuario.papel !== 'admin_geral') return []
  return exec.select({ id: cnpjsGrupo.id, grupoId: cnpjsGrupo.grupoId, cnpj: cnpjsGrupo.cnpj, razaoSocial: cnpjsGrupo.razaoSocial, lojas: count(lojas.id) })
    .from(cnpjsGrupo)
    .leftJoin(lojas, eq(lojas.cnpjGrupoId, cnpjsGrupo.id))
    .groupBy(cnpjsGrupo.id)
    .orderBy(cnpjsGrupo.cnpj)
}
