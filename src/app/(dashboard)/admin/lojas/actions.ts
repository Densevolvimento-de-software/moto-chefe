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
import { criarCnpjDoGrupo, editarCnpjDoGrupo, travarGrupo, type DadosDaEmpresa, type DadosDoCnpj } from '@/lib/cnpj-da-loja-cadastro'
import { escolherCnpjDoGrupo, FRASE_CNPJ_NAO_ENCONTRADO, FRASE_UM_CNPJ_SO, regrasDaLojaNova } from '@/lib/grupo-cnpj'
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

// Os 5 dados da empresa de um CNPJ. O número não passa por aqui: não muda depois de cadastrado.
function dadosDaEmpresa(formData: FormData): DadosDaEmpresa {
  return {
    razaoSocial: texto(formData, 'razaoSocial'),
    enderecoSede: texto(formData, 'enderecoSede'),
    cidadeSede: texto(formData, 'cidadeSede'),
    comarcaForo: texto(formData, 'comarcaForo'),
    emailContador: texto(formData, 'emailContador'),
  }
}

// Os 6 campos de um CNPJ novo, se algum veio preenchido (só a razão social, sem o número, também é pedido de CNPJ novo).
function cnpjNovoDoFormulario(formData: FormData): DadosDoCnpj | null {
  const dados = { cnpj: texto(formData, 'cnpj'), ...dadosDaEmpresa(formData) }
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
    const grupo = await travarGrupo(tx, grupoId)
    const cnpjs = await cnpjsDoGrupo(grupo.contaId, grupo.id, tx)
    const { aceitaCd, aceitaCnpjNovo } = regrasDaLojaNova(variosCnpjs, cnpjs.length)

    // O CNPJ vai explícito: o gatilho da 0227 só fica para o código antigo.
    let cnpjGrupoId: string | null = null
    if (tipo === 'cd') {
      if (!aceitaCd) throw new RecusaUsuario(FRASE_CD_NAO_LIBERADO)
      if (cnpjEscolhido || cnpjNovo) throw new RecusaUsuario(FRASE_CD_SEM_CNPJ)
    } else if (cnpjNovo) {
      // Chave desligada: um CNPJ por grupo, e a 1ª loja é quem traz o CNPJ de um grupo que ainda não tem.
      if (!aceitaCnpjNovo) throw new RecusaUsuario(FRASE_UM_CNPJ_SO)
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

/**
 * Corrige os 5 dados da empresa de um CNPJ do grupo (`razaoSocial`, `enderecoSede`, `cidadeSede`, `comarcaForo`,
 * `emailContador`). O número não muda: o servidor monta o que grava com esses 5 campos e nunca lê `cnpj` do formulário.
 */
export async function editarCnpjDoGrupoAction(grupoId: string, cnpjGrupoId: string, formData: FormData): Promise<ResultadoAction> {
  return acao(() => editarCnpj(grupoId, cnpjGrupoId, formData))
}
async function editarCnpj(grupoId: string, cnpjGrupoId: string, formData: FormData) {
  await assertAdmin()
  await db.transaction(async tx => {
    const grupo = await travarGrupo(tx, grupoId)
    await editarCnpjDoGrupo(tx, grupo.id, cnpjGrupoId, dadosDaEmpresa(formData))
  })
  revalidatePath('/admin/grupos')
  revalidatePath('/admin/lojas')
}

/**
 * Passa a loja para outro CNPJ do mesmo grupo, só com a chave `grupo_varios_cnpjs` ligada para o grupo dela. Só muda o CNPJ da
 * loja: o CNPJ de entrada das motos que ela já recebeu continua o que era (a NF de saída sai por ele, #552).
 */
export async function trocarCnpjDaLojaAction(lojaId: string, cnpjGrupoId: string): Promise<ResultadoAction> {
  return acao(() => trocarCnpjDaLoja(lojaId, cnpjGrupoId))
}
async function trocarCnpjDaLoja(lojaId: string, cnpjGrupoId: string) {
  await assertAdmin()
  const [loja] = ehUuid(lojaId) ? await db.select({ grupoId: lojas.grupoId, tipo: lojas.tipo }).from(lojas).where(eq(lojas.id, lojaId)).limit(1) : []
  if (!loja) throw new RecusaUsuario('Loja não encontrada')
  if (loja.tipo === 'cd') throw new RecusaUsuario(FRASE_CD_SEM_CNPJ)
  // O grupo vem da loja lida no servidor, nunca do pedido; a chave é lida antes da transação, como em criarLoja.
  if (!(await liberadaParaGrupo(CHAVE_GRUPO_VARIOS_CNPJS, loja.grupoId))) throw new RecusaUsuario(FRASE_UM_CNPJ_SO)

  await db.transaction(async tx => {
    const grupo = await travarGrupo(tx, loja.grupoId)
    const escolha = escolherCnpjDoGrupo(await cnpjsDoGrupo(grupo.contaId, grupo.id, tx), cnpjGrupoId)
    if (!escolha.ok) throw new RecusaUsuario(FRASE_CNPJ_NAO_ENCONTRADO)
    await tx.update(lojas).set({ cnpjGrupoId: escolha.cnpj.id }).where(eq(lojas.id, lojaId))
  })
  revalidatePath('/admin/lojas')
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
