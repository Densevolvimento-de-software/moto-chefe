'use server'
import { db } from '@/lib/db'
import { lojas, motos, usuarios } from '@/lib/db/schema'
import { eq, and, ne, count } from 'drizzle-orm'
import { getUsuarioLogado } from '@/lib/auth'
import { revalidatePath } from 'next/cache'
import { geoDaLoja } from '@/lib/frete'
import { cifrarSenhaFabrica } from '@/lib/fabrica-senha'
import { motoNaoArquivada } from '@/lib/queries/showroom'
import { acao, RecusaUsuario, type ResultadoAction } from '@/lib/resultado-action'

// RecusaUsuario + acao(): lançada, a frase vira "Minified React error #441" no build de produção (#404).
async function assertAdmin() {
  const u = await getUsuarioLogado()
  if (u.papel !== 'admin_geral') throw new RecusaUsuario('Acesso restrito ao Admin Geral')
  return u
}

async function geocodificarSeInformado(cep: string | null) {
  const geo = await geoDaLoja(cep)
  return { geo, geocodificado: !geo.cep || geo.latitude !== null }
}

export async function criarLojaAction(formData: FormData): Promise<ResultadoAction<{ geocodificado: boolean }>> {
  return acao(() => criarLoja(formData))
}
async function criarLoja(formData: FormData) {
  await assertAdmin()
  const grupoId = formData.get('grupoId') as string
  if (!grupoId) throw new RecusaUsuario('Selecione o grupo')
  const { geo, geocodificado } = await geocodificarSeInformado(formData.get('cep') as string | null)
  await db.insert(lojas).values({
    nome: formData.get('nome') as string,
    cidade: formData.get('cidade') as string,
    endereco: formData.get('endereco') as string,
    grupoId,
    ...geo,
  })
  revalidatePath('/admin/lojas')
  return { geocodificado }
}

export async function editarLojaAction(id: string, formData: FormData): Promise<ResultadoAction<{ geocodificado: boolean }>> {
  return acao(() => editarLoja(id, formData))
}
async function editarLoja(id: string, formData: FormData) {
  await assertAdmin()
  const { geo, geocodificado } = await geocodificarSeInformado(formData.get('cep') as string | null)
  // Senha em branco mantém a atual: a tela nunca recebe a gravada (#292).
  const senhaNova = (formData.get('fabricaSenha') as string | null)?.trim()
  await db.update(lojas).set({
    nome: formData.get('nome') as string,
    cidade: formData.get('cidade') as string,
    endereco: formData.get('endereco') as string,
    fabricaEmail: (formData.get('fabricaEmail') as string | null)?.trim() || null,
    ...(senhaNova ? { fabricaSenha: cifrarSenhaFabrica(senhaNova) } : {}),
    ...geo,
  }).where(eq(lojas.id, id))
  revalidatePath('/admin/lojas')
  revalidatePath('/simulador')
  revalidatePath('/garantias')
  return { geocodificado }
}

export async function desativarLojaAction(id: string): Promise<ResultadoAction> {
  return acao(() => desativarLoja(id))
}
async function desativarLoja(id: string) {
  await assertAdmin()

  const [{ total: motosAtivas }] = await db
    .select({ total: count() })
    .from(motos)
    .where(and(eq(motos.lojaId, id), ne(motos.status, 'vendida'), motoNaoArquivada()))

  if (motosAtivas > 0) {
    throw new RecusaUsuario(`Loja possui ${motosAtivas} moto(s) ativa(s). Transfira-as antes de desativar.`)
  }

  const [{ total: usuariosAtivos }] = await db
    .select({ total: count() })
    .from(usuarios)
    .where(eq(usuarios.lojaId, id))

  if (usuariosAtivos > 0) {
    throw new RecusaUsuario(`Loja possui ${usuariosAtivos} usuário(s) associado(s). Reatribua-os antes de desativar.`)
  }

  await db.update(lojas).set({ ativa: false }).where(eq(lojas.id, id))
  revalidatePath('/admin/lojas')
}
