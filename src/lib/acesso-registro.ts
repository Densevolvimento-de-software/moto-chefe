import { eq, inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import { grupos, lojas } from '@/lib/db/schema'
import { podeVerGrupo } from '@/lib/acesso-grupo'
import { podeVendedorReservarForaDaLoja } from '@/lib/loja-galpao'
import { ehLojaCd, FRASE_CD_SO_MOTO } from '@/lib/loja-cd'
import { FRASE_TELA_DE_OUTRA_LOJA, lojaEfetivaDoLancamento } from '@/lib/loja-do-lancamento'
import { RecusaUsuario } from '@/lib/resultado-action'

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

// 'agir' = a regra de agir de sempre (admin_geral e admin_socio no grupo que veem; os demais só na loja);
// 'grupo' = a regra de abrir (qualquer papel no grupo que vê), usada pelas gravações que nunca tiveram a de agir.
export type RegraDeHoje = 'agir' | 'grupo'

async function agirPelaRegraDeHoje(usuario: UsuarioDeAcesso, lojaId: string, exec: Executor, hoje: RegraDeHoje): Promise<boolean> {
  if (hoje === 'grupo' || usuario.papel === 'admin_geral' || usuario.papel === 'admin_socio') {
    return podeAbrirRegistroDaLoja(usuario, lojaId, exec)
  }
  return usuario.lojaId === lojaId
}

// Ação (ou impressão) sobre registro de uma loja escolhida pelo payload ou buscado por id.
export async function podeAgirNaLoja(
  usuario: UsuarioDeAcesso,
  lojaId: string,
  exec: Executor = db,
  hoje: RegraDeHoje = 'agir',
): Promise<boolean> {
  return agirPelaRegraDeHoje(usuario, lojaId, exec, hoje)
}

// Leitura por tela: a regra de agir. Detalhe da OS, comprovante, impressões e certificado leem por aqui; gravação segue
// em podeAgirNaLoja. Os *DoUsuario que servem às duas recebem `acesso`, com 'agir' como padrão.
export type Acesso = 'agir' | 'ler'

export async function podeLerNaLoja(usuario: UsuarioDeAcesso, lojaId: string, exec: Executor = db): Promise<boolean> {
  return agirPelaRegraDeHoje(usuario, lojaId, exec, 'agir')
}

// Editar venda: sócio e admin_rede em qualquer loja do grupo que vê, como abrir o registro; aux_adm preso à própria
// loja. Tela e action usam esta mesma regra (#576).
const PAPEIS_EDITAM_VENDA = new Set(['admin_geral', 'admin_socio', 'aux_adm'])

export async function podeEditarVendaDaLoja(usuario: UsuarioDeAcesso, lojaId: string, exec: Executor = db): Promise<boolean> {
  if (!PAPEIS_EDITAM_VENDA.has(usuario.papel)) return false
  if (usuario.papel === 'aux_adm' && usuario.lojaId) return usuario.lojaId === lojaId
  return podeAbrirRegistroDaLoja(usuario, lojaId, exec)
}

// A loja é CD (lojas.tipo = 'cd', ADR-0030)? Lê pelo id, sem Conta: quem chama já conferiu a Conta
// (no where da moto) ou o acesso à loja. Loja inexistente não é CD.
export async function lojaIdEhCd(lojaId: string, exec: Executor = db): Promise<boolean> {
  const [loja] = await exec.select({ tipo: lojas.tipo }).from(lojas).where(eq(lojas.id, lojaId)).limit(1)
  return ehLojaCd(loja?.tipo)
}

// Lançamento novo que grava em loja (caixa, OS, agenda, cupom, despesa, conta a pagar, demanda, garantia, peças) não grava no CD
// (ADR-0030, #631), nem para quem o tem como loja no cadastro nem para o sócio que o escolhe. Quem chama já conferiu a Conta
// e o acesso à loja: a frase do CD de outra Conta revelaria que o id existe.
export async function exigirLojaQueLanca(lojaId: string, exec: Executor = db): Promise<void> {
  if (await lojaIdEhCd(lojaId, exec)) throw new RecusaUsuario(FRASE_CD_SO_MOTO)
}

// Loja em que um lançamento novo grava, a partir da que a tela mandou: a regra da loja, o acesso a ela e a trava do CD, nesta
// ordem. Toda recusa volta à tela. `fraseSemLoja` é a de cada lançamento.
export async function lojaParaLancar(usuario: UsuarioDeAcesso, lojaPedida: string | null | undefined, fraseSemLoja: string): Promise<string> {
  const loja = lojaEfetivaDoLancamento(usuario, lojaPedida)
  if ('recusa' in loja) throw new RecusaUsuario(loja.recusa === 'outra_loja' ? FRASE_TELA_DE_OUTRA_LOJA : fraseSemLoja)
  if (!(await podeAgirNaLoja(usuario, loja.lojaId))) throw new RecusaUsuario('Sem permissão para esta loja')
  await exigirLojaQueLanca(loja.lojaId)
  return loja.lojaId
}

// Reservar, vender ou pedir venda de uma moto: como podeAgirNaLoja, mais a exceção
// do Galpão Matriz para quem vende (CONTEXT.md), dentro do grupo dele. É a regra que
// a tela já aplica; aqui ela vale também para quem chama a action direto.
// A moto do CD não se vende nem se reserva, em nenhum papel (admin_geral incluído): a trava vem antes das
// duas regras. O `false` é o mesmo de quem não tem acesso; quem quiser dar a frase do CD (motoDoUsuario)
// pergunta por lojaIdEhCd só depois de conferir a Conta.
export async function podeVenderMotoDaLoja(
  usuario: { papel: string; papeisExtras?: readonly string[] | null; lojaId: string | null; gruposAcesso?: readonly string[] | null; contaId: string | null; grupoLiberado?: string | null },
  lojaId: string,
  exec: Executor = db,
): Promise<boolean> {
  if (await lojaIdEhCd(lojaId, exec)) return false
  if (await podeAgirNaLoja(usuario, lojaId, exec)) return true
  const vende = usuario.papel === 'vendedor' || (usuario.papeisExtras ?? []).includes('vendedor')
  return vende && podeVendedorReservarForaDaLoja(lojaId) && (await podeAbrirRegistroDaLoja(usuario, lojaId, exec))
}
