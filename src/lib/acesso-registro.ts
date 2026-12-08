import { eq, inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import { grupos, lojas } from '@/lib/db/schema'
import { podeVerGrupo } from '@/lib/acesso-grupo'
import { podeVendedorReservarForaDaLoja } from '@/lib/loja-galpao'
import { liberadaParaLoja } from '@/lib/liberacao-gradual'
import { CHAVE_ACESSO_LOJA_RESPONSAVEL } from '@/lib/liberacao-gradual-lista'

type Executor = Pick<typeof db, 'select'>

// Tela de detalhe aberta pelo endereço (moto, OS): o registro só aparece se o grupo
// da loja dele é um que o usuário pode ver. Mesma regra do seletor de grupo
// (podeVerGrupo); quem chama devolve 404 quando dá false, para não revelar que o
// registro existe em outro grupo.
export async function podeAbrirRegistroDaLoja(
  usuario: { papel: string; lojaId: string | null; gruposAcesso?: readonly string[] | null; contaId: string | null; grupoLiberado?: string | null },
  lojaId: string,
  exec: Executor = db,
): Promise<boolean> {
  const ids = usuario.lojaId && usuario.lojaId !== lojaId ? [lojaId, usuario.lojaId] : [lojaId]
  const linhas = await exec
    .select({ lojaId: lojas.id, grupoId: lojas.grupoId, ativo: grupos.ativo, contaId: grupos.contaId })
    .from(lojas)
    .innerJoin(grupos, eq(grupos.id, lojas.grupoId))
    .where(inArray(lojas.id, ids))
  const doRegistro = linhas.find(l => l.lojaId === lojaId)
  if (!doRegistro) return false
  if (usuario.papel === 'admin_geral') return true
  if (!doRegistro.ativo) return false
  const grupoDaPropriaLoja = usuario.lojaId
    ? linhas.find(l => l.lojaId === usuario.lojaId)?.grupoId ?? null
    : null
  return podeVerGrupo(
    { papel: usuario.papel, gruposAcesso: usuario.gruposAcesso ? [...usuario.gruposAcesso] : null, contaId: usuario.contaId },
    grupoDaPropriaLoja,
    { id: doRegistro.grupoId, contaId: doRegistro.contaId },
  )
}

export type UsuarioDeAcesso = {
  papel: string
  // Papel de verdade, antes de usuarioDaRede trocar o admin_rede por admin_socio na requisição.
  papelReal?: string | null
  lojaId: string | null
  gruposAcesso?: readonly string[] | null
  contaId: string | null
  grupoLiberado?: string | null
}

// Quando a liberação está desligada, cada gravação segue a regra que já tinha (spec, decisão 10):
// 'agir' = a regra de agir de sempre (admin_geral e admin_socio no grupo que veem; os demais só na loja);
// 'grupo' = a regra de abrir (qualquer papel no grupo que vê), usada pelas gravações que nunca tiveram a de agir.
export type RegraDeHoje = 'agir' | 'grupo'

// Regra nova (acesso_loja_responsavel): admin_rede e admin_geral no grupo que veem; os demais só na própria loja.
// Sócio sem loja não age em nenhuma (spec, decisão 3). O sócio na própria loja mantém a recusa de grupo inativo
// que a regra de hoje já tem (podeAbrirRegistroDaLoja).
async function agirPelaResponsabilidade(usuario: UsuarioDeAcesso, lojaId: string, exec: Executor): Promise<boolean> {
  const respondePeloGrupo = (usuario.papelReal ?? usuario.papel) === 'admin_rede' || usuario.papel === 'admin_geral'
  if (respondePeloGrupo) return podeAbrirRegistroDaLoja(usuario, lojaId, exec)
  if (usuario.lojaId !== lojaId) return false
  return usuario.papel === 'admin_socio' ? podeAbrirRegistroDaLoja(usuario, lojaId, exec) : true
}

async function agirPelaRegraDeHoje(usuario: UsuarioDeAcesso, lojaId: string, exec: Executor, hoje: RegraDeHoje): Promise<boolean> {
  if (hoje === 'grupo' || usuario.papel === 'admin_geral' || usuario.papel === 'admin_socio') {
    return podeAbrirRegistroDaLoja(usuario, lojaId, exec)
  }
  return usuario.lojaId === lojaId
}

// Liberada para a loja, vale a regra nova; desligada, a que a gravação já usava.
async function porLiberacao(lojaId: string, nova: () => Promise<boolean>, hoje: () => Promise<boolean>): Promise<boolean> {
  return (await liberadaParaLoja(CHAVE_ACESSO_LOJA_RESPONSAVEL, lojaId)) ? nova() : hoje()
}

// Ação (ou impressão) sobre registro de uma loja escolhida pelo payload ou buscado por id. Com a liberação
// acesso_loja_responsavel ligada no grupo da loja, quem responde pela loja age só nela (ver agirPelaResponsabilidade).
export async function podeAgirNaLoja(
  usuario: UsuarioDeAcesso,
  lojaId: string,
  exec: Executor = db,
  hoje: RegraDeHoje = 'agir',
): Promise<boolean> {
  return porLiberacao(
    lojaId,
    () => agirPelaResponsabilidade(usuario, lojaId, exec),
    () => agirPelaRegraDeHoje(usuario, lojaId, exec, hoje),
  )
}

// Leitura por tela (spec, decisão 8): a regra de agir de hoje, sem o gate da liberação. Detalhe da OS, comprovante,
// impressões e certificado leem por aqui; gravação segue em podeAgirNaLoja. Os *DoUsuario que servem às duas
// recebem `acesso`, com 'agir' como padrão.
export type Acesso = 'agir' | 'ler'

export async function podeLerNaLoja(usuario: UsuarioDeAcesso, lojaId: string, exec: Executor = db): Promise<boolean> {
  return agirPelaRegraDeHoje(usuario, lojaId, exec, 'agir')
}

// Editar venda: sócio e admin_rede em qualquer loja do grupo que vê, como abrir o registro; aux_adm preso à própria
// loja. Tela e action usam esta mesma regra (#576). Com a liberação ligada, o sócio passa à própria loja (spec, decisão 5).
const PAPEIS_EDITAM_VENDA = new Set(['admin_geral', 'admin_socio', 'aux_adm'])

export async function podeEditarVendaDaLoja(usuario: UsuarioDeAcesso, lojaId: string, exec: Executor = db): Promise<boolean> {
  if (!PAPEIS_EDITAM_VENDA.has(usuario.papel)) return false
  return porLiberacao(
    lojaId,
    () => agirPelaResponsabilidade(usuario, lojaId, exec),
    async () => {
      if (usuario.papel === 'aux_adm' && usuario.lojaId) return usuario.lojaId === lojaId
      return podeAbrirRegistroDaLoja(usuario, lojaId, exec)
    },
  )
}

// Reservar, vender ou pedir venda de uma moto: como podeAgirNaLoja, mais a exceção
// do Galpão Matriz para quem vende (CONTEXT.md), dentro do grupo dele. É a regra que
// a tela já aplica; aqui ela vale também para quem chama a action direto.
export async function podeVenderMotoDaLoja(
  usuario: { papel: string; papeisExtras?: readonly string[] | null; lojaId: string | null; gruposAcesso?: readonly string[] | null; contaId: string | null; grupoLiberado?: string | null },
  lojaId: string,
  exec: Executor = db,
): Promise<boolean> {
  if (await podeAgirNaLoja(usuario, lojaId, exec)) return true
  const vende = usuario.papel === 'vendedor' || (usuario.papeisExtras ?? []).includes('vendedor')
  return vende && podeVendedorReservarForaDaLoja(lojaId) && (await podeAbrirRegistroDaLoja(usuario, lojaId, exec))
}
