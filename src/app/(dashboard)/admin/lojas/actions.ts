'use server'
import { db } from '@/lib/db'
import { grupos, lojas, motos, usuarios } from '@/lib/db/schema'
import { eq, and, ne, count } from 'drizzle-orm'
import { getUsuarioLogado } from '@/lib/auth'
import { revalidatePath } from 'next/cache'
import { geoDaLoja } from '@/lib/frete'
import { cifrarSenhaFabrica } from '@/lib/fabrica-senha'
import { motoNaoArquivada } from '@/lib/queries/showroom'
import { acao, RecusaUsuario, type ResultadoAction } from '@/lib/resultado-action'
import { criarCnpjDoGrupo, type DadosDoCnpj } from '@/lib/cnpj-da-loja-cadastro'
import { escolherCnpjDoGrupo, FRASE_CNPJ_NAO_ENCONTRADO } from '@/lib/grupo-cnpj'
import { cnpjsDoGrupo } from '@/lib/grupo'
import { CHAVE_GRUPO_VARIOS_CNPJS } from '@/lib/liberacao-gradual-lista'
import { liberadaParaGrupo } from '@/lib/liberacao-gradual'
import { ehUuid } from '@/lib/uuid'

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

// A tela esconde o que a liberação do grupo não dá (CD, outro CNPJ); o servidor recusa o pedido forjado mesmo assim.
const FRASE_TIPO = 'Escolha se é Loja ou CD.'
const FRASE_CNPJ_DUPLO = 'Escolha um CNPJ da lista ou cadastre um novo, não os dois.'
const FRASE_CD_NAO_LIBERADO = 'O CD ainda não está liberado para este grupo.'
const FRASE_CD_SEM_CNPJ = 'O CD não tem CNPJ.'
const FRASE_UM_CNPJ_SO = 'Este grupo usa um CNPJ só. A loja usa ele.'
const FRASE_DA_ESCOLHA = {
  fora: FRASE_CNPJ_NAO_ENCONTRADO,
  varios: 'Escolha o CNPJ da loja.',
  nenhum: 'Este grupo ainda não tem CNPJ. Informe os dados do CNPJ da loja.',
}

// Texto do formulário aparado. Vazio, ausente ou arquivo no lugar do texto (pedido forjado) viram null.
function texto(formData: FormData, campo: string): string | null {
  const valor = formData.get(campo)
  return typeof valor === 'string' ? valor.trim() || null : null
}

// Os 6 campos de um CNPJ novo, se algum veio preenchido (só a razão social, sem o número, também é pedido de CNPJ novo).
function cnpjNovoDoFormulario(formData: FormData): DadosDoCnpj | null {
  const dados = {
    cnpj: texto(formData, 'cnpj'),
    razaoSocial: texto(formData, 'razaoSocial'),
    enderecoSede: texto(formData, 'enderecoSede'),
    cidadeSede: texto(formData, 'cidadeSede'),
    comarcaForo: texto(formData, 'comarcaForo'),
    emailContador: texto(formData, 'emailContador'),
  }
  return Object.values(dados).some(Boolean) ? { ...dados, cnpj: dados.cnpj ?? '' } : null
}

/**
 * Campos além dos de hoje (nome, cidade, endereço, cep, grupoId): `tipo` ('loja', o padrão, ou 'cd') e o CNPJ, que é
 * `cnpjGrupoId` (um CNPJ do grupo) ou os 6 campos de um CNPJ novo (`cnpj`, `razaoSocial`, `enderecoSede`, `cidadeSede`,
 * `comarcaForo`, `emailContador`). Sem eles, a loja nasce no único CNPJ do grupo, como antes.
 */
export async function criarLojaAction(formData: FormData): Promise<ResultadoAction<{ geocodificado: boolean }>> {
  return acao(() => criarLoja(formData))
}
async function criarLoja(formData: FormData) {
  await assertAdmin()
  const grupoId = formData.get('grupoId') as string
  if (!grupoId) throw new RecusaUsuario('Selecione o grupo')
  const tipo = texto(formData, 'tipo') ?? 'loja'
  if (tipo !== 'loja' && tipo !== 'cd') throw new RecusaUsuario(FRASE_TIPO)
  const cnpjEscolhido = texto(formData, 'cnpjGrupoId')
  const cnpjNovo = cnpjNovoDoFormulario(formData)
  if (cnpjEscolhido && cnpjNovo) throw new RecusaUsuario(FRASE_CNPJ_DUPLO)
  const { geo, geocodificado } = await geocodificarSeInformado(formData.get('cep') as string | null)
  // Lida antes da transação, para não segurar a conexão dela esperando outra do pool. A transação confere o mesmo id: grupo que não existe nem chega à decisão.
  const variosCnpjs = await liberadaParaGrupo(CHAVE_GRUPO_VARIOS_CNPJS, grupoId)

  await db.transaction(async tx => {
    // A linha do grupo fica trancada até o fim: duas lojas criadas juntas não contam os CNPJs de antes uma da outra.
    // `no key update` deixa passar quem só aponta para o grupo por chave estrangeira.
    const [grupo] = ehUuid(grupoId)
      ? await tx.select({ id: grupos.id, contaId: grupos.contaId }).from(grupos).where(eq(grupos.id, grupoId)).for('no key update')
      : []
    if (!grupo) throw new RecusaUsuario('Grupo não encontrado')
    const cnpjs = await cnpjsDoGrupo(grupo.contaId, grupo.id, tx)

    // O CNPJ vai explícito: o gatilho da 0227 só fica para o código antigo.
    let cnpjGrupoId: string | null = null
    if (tipo === 'cd') {
      if (!variosCnpjs) throw new RecusaUsuario(FRASE_CD_NAO_LIBERADO)
      if (cnpjEscolhido || cnpjNovo) throw new RecusaUsuario(FRASE_CD_SEM_CNPJ)
    } else if (cnpjNovo) {
      // Chave desligada: um CNPJ por grupo, e a 1ª loja é quem traz o CNPJ de um grupo que ainda não tem.
      if (!variosCnpjs && cnpjs.length > 0) throw new RecusaUsuario(FRASE_UM_CNPJ_SO)
      cnpjGrupoId = await criarCnpjDoGrupo(tx, grupo.id, cnpjNovo)
    } else {
      const escolha = escolherCnpjDoGrupo(cnpjs, cnpjEscolhido ?? undefined)
      if (!escolha.ok) throw new RecusaUsuario(FRASE_DA_ESCOLHA[escolha.motivo])
      cnpjGrupoId = escolha.cnpj.id
    }

    await tx.insert(lojas).values({
      nome: formData.get('nome') as string,
      cidade: formData.get('cidade') as string,
      endereco: formData.get('endereco') as string,
      grupoId: grupo.id,
      tipo,
      cnpjGrupoId,
      ...geo,
    })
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
