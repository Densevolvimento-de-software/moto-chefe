'use server'
import { getUsuarioLogado, podeCategorizarDespesaBanco } from '@/lib/auth'
import { getGrupoAtivo, listarLojaIdsDoGrupoAtivo } from '@/lib/grupo'
import { exigirLojaQueLanca } from '@/lib/acesso-registro'
import { db } from '@/lib/db'
import { despesas, despesasOpenFinance, beneficiariosDespesa } from '@/lib/db/schema'
import { conferirCategoriaDespesa } from '@/lib/categorias-do-grupo'
import { eq, and, asc, isNull } from 'drizzle-orm'
import { revalidatePath } from 'next/cache'
import { acao, RecusaUsuario } from '@/lib/resultado-action'
import { LIMITE_OBSERVACAO_SAIDA } from '@/lib/observacao-saida'

const ADMINS = ['admin_geral', 'admin_socio'] as const

type DespesaInput = {
  lojaId: string | null
  categoria: string
  /** A quem se destinou. Obrigatório nas categorias marcadas com exigeBeneficiario. */
  beneficiario?: string | null
  descricao?: string
  valor: string
  data: string
  formaPagamento: string
  banco: string
}

function assertAdmin(papel: string) {
  if (!ADMINS.includes(papel as typeof ADMINS[number])) {
    throw new Error('Sem permissão')
  }
}

// A aba "Importar do Banco" é mais restrita que o resto da tela: todo sócio vê,
// mas só quem passa por aqui categoriza. Ver podeCategorizarDespesaBanco.
function assertPodeCategorizar(usuario: { papel: string; categorizaDespesaBanco: boolean | null }) {
  assertAdmin(usuario.papel)
  if (!podeCategorizarDespesaBanco(usuario)) {
    throw new Error('Sem permissão para categorizar saídas do banco')
  }
}

/**
 * Confere que a categoria é do grupo (#834) e devolve o beneficiário a gravar, ou null quando
 * a categoria não pede.
 *
 * A exigência sai da CATEGORIA (categorias_despesa.exige_beneficiario), não de uma
 * lista de nomes aqui: assim uma categoria nova passa a pedir sem deploy. O nome
 * precisa estar no catálogo do grupo — texto livre viraria "Cesar", "cesar" e
 * "César" na mesma coluna, e o relatório por sócio não fecharia.
 */
async function categoriaEBeneficiario(
  grupoId: string,
  categoria: string,
  beneficiario: string | null | undefined,
  categoriaAtual?: string | null,
): Promise<string | null> {
  const { exigeBeneficiario } = await conferirCategoriaDespesa(db, grupoId, categoria, categoriaAtual)
  if (!exigeBeneficiario) return null

  const nome = beneficiario?.trim()
  if (!nome) throw new RecusaUsuario(`A categoria "${categoria}" exige informar a quem se destinou`)

  const [encontrado] = await db
    .select({ nome: beneficiariosDespesa.nome })
    .from(beneficiariosDespesa)
    .where(and(
      eq(beneficiariosDespesa.grupoId, grupoId),
      eq(beneficiariosDespesa.nome, nome),
      eq(beneficiariosDespesa.ativo, true),
    ))
    .limit(1)
  if (!encontrado) throw new RecusaUsuario('Beneficiário não encontrado no grupo ativo')

  return encontrado.nome
}

function parseValor(v: string) {
  const n = parseFloat(v)
  if (isNaN(n) || n <= 0) throw new Error('Valor inválido')
  return v
}

async function lojaIdValidaNoGrupo(usuario: { papel: string; lojaId: string | null; gruposAcesso: string[] | null; contaId: string | null }, lojaId: string | null) {
  if (!lojaId) return null
  const lojaIdsGrupo = await listarLojaIdsDoGrupoAtivo(usuario)
  if (!lojaIdsGrupo.includes(lojaId)) return null
  // No CD a recusa lança: devolver null viraria despesa "Geral", sem loja (#631). Loja fora do grupo segue como sempre.
  await exigirLojaQueLanca(lojaId)
  return lojaId
}

async function criarDespesa(dados: DespesaInput) {
  const usuario = await getUsuarioLogado()
  assertAdmin(usuario.papel)
  parseValor(dados.valor)
  const grupo = await getGrupoAtivo(usuario)
  const lojaId = await lojaIdValidaNoGrupo(usuario, dados.lojaId)

  const beneficiario = await categoriaEBeneficiario(grupo.id, dados.categoria, dados.beneficiario)

  await db.insert(despesas).values({
    grupoId:        grupo.id,
    lojaId,
    usuarioId:      usuario.id,
    categoria:      dados.categoria,
    beneficiario,
    descricao:      dados.descricao?.trim() || null,
    valor:          dados.valor,
    data:           dados.data,
    formaPagamento: dados.formaPagamento,
    banco:          dados.banco,
  })

  revalidatePath('/despesas')
  revalidatePath('/financeiro')
}

async function editarDespesa(id: string, dados: DespesaInput) {
  const usuario = await getUsuarioLogado()
  assertAdmin(usuario.papel)
  parseValor(dados.valor)
  const grupo = await getGrupoAtivo(usuario)
  const lojaId = await lojaIdValidaNoGrupo(usuario, dados.lojaId)

  const [atual] = await db.select({ categoria: despesas.categoria }).from(despesas)
    .where(and(eq(despesas.id, id), eq(despesas.grupoId, grupo.id))).limit(1)
  if (!atual) throw new Error('Despesa não encontrada')
  const beneficiario = await categoriaEBeneficiario(grupo.id, dados.categoria, dados.beneficiario, atual.categoria)

  const res = await db.update(despesas).set({
    lojaId,
    categoria:      dados.categoria,
    beneficiario,
    descricao:      dados.descricao?.trim() || null,
    valor:          dados.valor,
    data:           dados.data,
    formaPagamento: dados.formaPagamento,
    banco:          dados.banco,
  }).where(and(eq(despesas.id, id), eq(despesas.grupoId, grupo.id)))
    .returning({ id: despesas.id })

  if (!res.length) throw new Error('Despesa não encontrada')

  revalidatePath('/despesas')
  revalidatePath('/financeiro')
}

// Recusa de categoria (#834) volta como { ok: false, erro }: lançada, a mensagem some no build de
// produção (#404). Os outros erros destas gravações seguem lançados, como antes.
export async function criarDespesaAction(dados: DespesaInput) {
  return acao(() => criarDespesa(dados))
}

export async function editarDespesaAction(id: string, dados: DespesaInput) {
  return acao(() => editarDespesa(id, dados))
}

export async function excluirDespesaAction(id: string) {
  const usuario = await getUsuarioLogado()
  assertAdmin(usuario.papel)
  const grupo = await getGrupoAtivo(usuario)

  const res = await db.delete(despesas)
    .where(and(eq(despesas.id, id), eq(despesas.grupoId, grupo.id)))
    .returning({ id: despesas.id })

  if (!res.length) throw new Error('Despesa não encontrada')

  revalidatePath('/despesas')
  revalidatePath('/financeiro')
}

/**
 * Observação do operador na saída do banco, pronta para gravar: aparada, ou null quando vazia.
 * Recusa acima do limite, e quem chama roda isto antes de qualquer gravação (#761).
 */
function observacaoDaSaida(observacao: string | null | undefined): string | null {
  const texto = observacao?.trim() || null
  if (texto && texto.length > LIMITE_OBSERVACAO_SAIDA) {
    throw new RecusaUsuario(`A observação passa de ${LIMITE_OBSERVACAO_SAIDA} caracteres`)
  }
  return texto
}

async function lancarDespesaOpenFinance(
  id: string,
  categoria: string,
  lojaId: string | null,
  beneficiario?: string | null,
  observacao?: string | null,
) {
  const usuario = await getUsuarioLogado()
  assertPodeCategorizar(usuario)
  if (!categoria.trim()) throw new Error('Categoria é obrigatória')
  const observacaoValida = observacaoDaSaida(observacao)

  const grupo = await getGrupoAtivo(usuario)
  const lojaIdValida = await lojaIdValidaNoGrupo(usuario, lojaId)
  const beneficiarioValidado = await categoriaEBeneficiario(grupo.id, categoria, beneficiario)

  const [linha] = await db.select().from(despesasOpenFinance)
    .where(and(eq(despesasOpenFinance.id, id), eq(despesasOpenFinance.grupoId, grupo.id)))
    .limit(1)
  if (!linha) throw new Error('Saída não encontrada')
  if (linha.despesaId) throw new Error('Essa saída já foi lançada')

  await db.transaction(async (tx) => {
    const [despesaCriada] = await tx.insert(despesas).values({
      grupoId:        grupo.id,
      lojaId:         lojaIdValida,
      usuarioId:      usuario.id,
      categoria,
      beneficiario:   beneficiarioValidado,
      descricao:      linha.descricao,
      valor:          linha.valor,
      data:           linha.data.toISOString().split('T')[0],
      formaPagamento: linha.tipoOperacao ?? 'Outro',
      banco:          linha.banco,
    }).returning({ id: despesas.id })

    const atualizados = await tx.update(despesasOpenFinance).set({
      categoria,
      lojaId: lojaIdValida,
      despesaId: despesaCriada.id,
      lancadoPorId: usuario.id,
      lancadoEm: new Date(),
      observacao: observacaoValida,
    }).where(and(
      eq(despesasOpenFinance.id, id),
      eq(despesasOpenFinance.grupoId, grupo.id),
      isNull(despesasOpenFinance.despesaId),
    )).returning({ id: despesasOpenFinance.id })

    if (atualizados.length === 0) {
      throw new Error('Essa saída já foi lançada')
    }
  })

  revalidatePath('/despesas')
  revalidatePath('/financeiro')
}

async function editarCategorizacaoOpenFinance(
  id: string,
  categoria: string,
  lojaId: string | null,
  beneficiario?: string | null,
  observacao?: string | null,
) {
  const usuario = await getUsuarioLogado()
  assertPodeCategorizar(usuario)
  if (!categoria.trim()) throw new Error('Categoria é obrigatória')
  const observacaoValida = observacaoDaSaida(observacao)

  const grupo = await getGrupoAtivo(usuario)
  const lojaIdValida = await lojaIdValidaNoGrupo(usuario, lojaId)

  const [linha] = await db.select().from(despesasOpenFinance)
    .where(and(eq(despesasOpenFinance.id, id), eq(despesasOpenFinance.grupoId, grupo.id)))
    .limit(1)
  if (!linha) throw new Error('Saída não encontrada')
  if (!linha.despesaId) throw new Error('Essa saída ainda não foi lançada')
  const beneficiarioValidado = await categoriaEBeneficiario(grupo.id, categoria, beneficiario, linha.categoria)

  await db.transaction(async (tx) => {
    // Despesa e saída só do grupo ativo: saída que aponte para despesa de outro grupo não muda nada (#132).
    const editadas = await tx.update(despesas).set({
      lojaId: lojaIdValida,
      categoria,
      beneficiario: beneficiarioValidado,
    }).where(and(eq(despesas.id, linha.despesaId!), eq(despesas.grupoId, grupo.id)))
      .returning({ id: despesas.id })
    if (editadas.length === 0) throw new Error('Saída não encontrada')

    await tx.update(despesasOpenFinance).set({
      categoria,
      lojaId: lojaIdValida,
      observacao: observacaoValida,
    }).where(and(eq(despesasOpenFinance.id, id), eq(despesasOpenFinance.grupoId, grupo.id)))
  })

  revalidatePath('/despesas')
  revalidatePath('/financeiro')
}

export async function lancarDespesaOpenFinanceAction(id: string, categoria: string, lojaId: string | null, beneficiario?: string | null, observacao?: string | null) {
  return acao(() => lancarDespesaOpenFinance(id, categoria, lojaId, beneficiario, observacao))
}

export async function editarCategorizacaoOpenFinanceAction(id: string, categoria: string, lojaId: string | null, beneficiario?: string | null, observacao?: string | null) {
  return acao(() => editarCategorizacaoOpenFinance(id, categoria, lojaId, beneficiario, observacao))
}

export async function cancelarCategorizacaoOpenFinanceAction(id: string) {
  const usuario = await getUsuarioLogado()
  assertPodeCategorizar(usuario)
  const grupo = await getGrupoAtivo(usuario)

  const [linha] = await db.select().from(despesasOpenFinance)
    .where(and(eq(despesasOpenFinance.id, id), eq(despesasOpenFinance.grupoId, grupo.id)))
    .limit(1)
  if (!linha) throw new Error('Saída não encontrada')
  if (!linha.despesaId) throw new Error('Essa saída ainda não foi lançada')

  await db.transaction(async (tx) => {
    // Limpa a referência antes de excluir a despesa, pra não violar a FK.
    await tx.update(despesasOpenFinance).set({
      categoria: null,
      lojaId: null,
      despesaId: null,
      lancadoPorId: null,
      lancadoEm: null,
    }).where(and(eq(despesasOpenFinance.id, id), eq(despesasOpenFinance.grupoId, grupo.id)))

    // Despesa de outro grupo não se apaga: a transação volta e a saída fica como estava (#132).
    const apagadas = await tx.delete(despesas)
      .where(and(eq(despesas.id, linha.despesaId!), eq(despesas.grupoId, grupo.id)))
      .returning({ id: despesas.id })
    if (apagadas.length === 0) throw new Error('Saída não encontrada')
  })

  revalidatePath('/despesas')
  revalidatePath('/financeiro')
}

// ─── Beneficiários (a quem se destinou) ───────────────────────────────────────
// Catálogo por grupo, editável em /admin/categorias-caixa.

export async function listarBeneficiariosAction() {
  const usuario = await getUsuarioLogado()
  assertAdmin(usuario.papel)
  const grupo = await getGrupoAtivo(usuario)
  return db
    .select({ id: beneficiariosDespesa.id, nome: beneficiariosDespesa.nome, ativo: beneficiariosDespesa.ativo })
    .from(beneficiariosDespesa)
    .where(eq(beneficiariosDespesa.grupoId, grupo.id))
    .orderBy(asc(beneficiariosDespesa.ordem), asc(beneficiariosDespesa.nome))
}

export async function criarBeneficiarioAction(nome: string) {
  const usuario = await getUsuarioLogado()
  assertAdmin(usuario.papel)
  const limpo = nome.trim()
  if (!limpo) throw new Error('Informe o nome')
  const grupo = await getGrupoAtivo(usuario)

  await db.insert(beneficiariosDespesa)
    .values({ grupoId: grupo.id, nome: limpo })
    // Índice único por (grupo, nome): recadastrar um nome existente não duplica.
    .onConflictDoNothing({ target: [beneficiariosDespesa.grupoId, beneficiariosDespesa.nome] })

  revalidatePath('/admin/categorias-caixa')
  revalidatePath('/despesas')
}

/**
 * Liga e desliga em vez de apagar: as despesas guardam o NOME, e sumir com o
 * beneficiário do catálogo deixaria lançamentos antigos apontando para alguém que
 * a tela não sabe mais listar.
 */
export async function alternarBeneficiarioAtivoAction(id: string, ativo: boolean) {
  const usuario = await getUsuarioLogado()
  assertAdmin(usuario.papel)
  const grupo = await getGrupoAtivo(usuario)

  const res = await db.update(beneficiariosDespesa)
    .set({ ativo })
    .where(and(eq(beneficiariosDespesa.id, id), eq(beneficiariosDespesa.grupoId, grupo.id)))
    .returning({ id: beneficiariosDespesa.id })
  if (!res.length) throw new Error('Beneficiário não encontrado no grupo ativo')

  revalidatePath('/admin/categorias-caixa')
  revalidatePath('/despesas')
}
