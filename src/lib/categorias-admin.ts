/**
 * Cadastro de categorias de despesa e de caixa do grupo (#834). O grupo vem sempre do servidor
 * (grupo ativo do sócio) e vai no where de toda gravação: a categoria de outra Conta e a inexistente
 * recebem a mesma frase. Molde: src/lib/maquininhas-admin.ts.
 */
import { and, count, eq, inArray, ne } from 'drizzle-orm'
import type { db } from '@/lib/db'
import { categoriasCaixa, categoriasDespesa, despesas, despesasOpenFinance, lancamentosCaixa, lojas } from '@/lib/db/schema'
import { RecusaUsuario } from '@/lib/resultado-action'
import { normalizarClassificacao } from '@/lib/categoria-despesa'
import { CATEGORIA_NAO_ENCONTRADA, mesmoNome } from '@/lib/categorias-do-grupo'
import { TIPOS_CATEGORIA_CAIXA, tiposDeLancamentoDa, tiposQueRepetem } from '@/lib/categoria-caixa-tipo'

type Executor = Pick<typeof db, 'select' | 'insert' | 'update' | 'delete'>
// A edição abre a própria transação: quem chama não tem como gravar o cadastro sem os lançamentos.
type ComTransacao = Pick<typeof db, 'transaction'>

export type DadosCategoriaCaixa = { nome: string; tipo: string }
export type DadosCategoriaDespesa = {
  nome: string
  contaComoDespesa: boolean
  motivoNaoOperacional?: string | null
  grupoDre?: string | null
}

const COM_LANCAMENTOS = 'Esta categoria já tem lançamentos. Desative em vez de excluir.'

function nomeLimpo(nome: string): string {
  const limpo = nome.trim()
  if (!limpo) throw new RecusaUsuario('Nome obrigatório')
  return limpo
}

function recusarSeHouver(linhas: unknown[], frase: string) {
  if (linhas.length > 0) throw new RecusaUsuario(frase)
}

function exigirEncontrada<T>(linhas: T[]): T {
  if (linhas.length === 0) throw new RecusaUsuario(CATEGORIA_NAO_ENCONTRADA)
  return linhas[0]
}

// ─── Despesa ─────────────────────────────────────────────────────────────────

const daDespesaNoGrupo = (grupoId: string, id: string) =>
  and(eq(categoriasDespesa.id, id), eq(categoriasDespesa.grupoId, grupoId))

/** Lançamentos do grupo que usam a categoria: a despesa e o extrato guardam o nome, não o id. */
const comACategoria = (tabela: typeof despesas | typeof despesasOpenFinance, grupoId: string, nome: string) =>
  and(eq(tabela.grupoId, grupoId), mesmoNome(tabela.categoria, nome))

async function recusarNomeRepetidoDespesa(exec: Executor, grupoId: string, nome: string, idAtual?: string) {
  recusarSeHouver(await exec.select({ id: categoriasDespesa.id }).from(categoriasDespesa).where(and(
    eq(categoriasDespesa.grupoId, grupoId), mesmoNome(categoriasDespesa.nome, nome),
    ...(idAtual ? [ne(categoriasDespesa.id, idAtual)] : []),
  )).limit(1), 'Já existe uma categoria com esse nome')
}

export async function criarCategoriaDespesa(exec: Executor, grupoId: string, dados: DadosCategoriaDespesa): Promise<void> {
  const nome = nomeLimpo(dados.nome)
  const classificacao = normalizarClassificacao(dados)
  await recusarNomeRepetidoDespesa(exec, grupoId, nome)
  await exec.insert(categoriasDespesa).values({ grupoId, nome, ...classificacao })
}

export async function editarCategoriaDespesa(
  exec: ComTransacao, grupoId: string, id: string, dados: DadosCategoriaDespesa,
): Promise<void> {
  const nome = nomeLimpo(dados.nome)
  const classificacao = normalizarClassificacao(dados)
  await exec.transaction(async tx => {
    // `for update`: duas edições ao mesmo tempo não partem do mesmo nome antigo.
    const antiga = exigirEncontrada(await tx.select({ nome: categoriasDespesa.nome }).from(categoriasDespesa)
      .where(daDespesaNoGrupo(grupoId, id)).for('update'))
    await recusarNomeRepetidoDespesa(tx, grupoId, nome, id)
    await tx.update(categoriasDespesa).set({ nome, ...classificacao }).where(daDespesaNoGrupo(grupoId, id))
    if (antiga.nome === nome) return
    // Sem isto o lançamento antigo fica com um nome desconhecido e passa a contar como operacional (#1085).
    await tx.update(despesas).set({ categoria: nome }).where(comACategoria(despesas, grupoId, antiga.nome))
    await tx.update(despesasOpenFinance).set({ categoria: nome }).where(comACategoria(despesasOpenFinance, grupoId, antiga.nome))
  })
}

export async function definirCategoriaDespesaAtiva(exec: Executor, grupoId: string, id: string, ativo: boolean): Promise<void> {
  exigirEncontrada(await exec.update(categoriasDespesa).set({ ativo })
    .where(daDespesaNoGrupo(grupoId, id)).returning({ id: categoriasDespesa.id }))
}

/** A despesa guarda a categoria pelo nome: apagar a usada deixaria o histórico com um nome que o DRE não conhece. */
export async function excluirCategoriaDespesa(exec: Executor, grupoId: string, id: string): Promise<void> {
  const cat = exigirEncontrada(await exec.select({ nome: categoriasDespesa.nome }).from(categoriasDespesa)
    .where(daDespesaNoGrupo(grupoId, id)).limit(1))
  const [manual, banco] = await Promise.all([
    exec.select({ id: despesas.id }).from(despesas).where(comACategoria(despesas, grupoId, cat.nome)).limit(1),
    exec.select({ id: despesasOpenFinance.id }).from(despesasOpenFinance)
      .where(comACategoria(despesasOpenFinance, grupoId, cat.nome)).limit(1),
  ])
  recusarSeHouver([...manual, ...banco], COM_LANCAMENTOS)
  await exec.delete(categoriasDespesa).where(daDespesaNoGrupo(grupoId, id))
}

/**
 * Quantas despesas manuais do grupo usam a categoria. Conta só `despesas`: o extrato do Open
 * Finance guarda a categoria como texto, então o total real é maior. Serve de ordem de grandeza.
 */
export async function contarLancamentosDaCategoriaDespesa(exec: Executor, grupoId: string, nome: string): Promise<number> {
  const [linha] = await exec.select({ qtd: count() }).from(despesas).where(comACategoria(despesas, grupoId, nome))
  return Number(linha?.qtd ?? 0)
}

// ─── Caixa ───────────────────────────────────────────────────────────────────

const daCaixaNoGrupo = (grupoId: string, id: string) =>
  and(eq(categoriasCaixa.id, id), eq(categoriasCaixa.grupoId, grupoId))

/**
 * Lançamentos de caixa que usam a categoria. lancamentos_caixa não tem grupo_id: o grupo vem da loja do
 * lançamento. Só o tipo que a categoria atende ("ambos" vale para os dois): a "Ajuste" de entrada não é
 * usada pela saída.
 */
const noCaixaComACategoria = (exec: Pick<typeof db, 'select'>, grupoId: string, cat: { nome: string; tipo: string }) => and(
  inArray(lancamentosCaixa.lojaId, exec.select({ id: lojas.id }).from(lojas).where(eq(lojas.grupoId, grupoId))),
  mesmoNome(lancamentosCaixa.categoria, cat.nome),
  inArray(lancamentosCaixa.tipo, tiposDeLancamentoDa(cat.tipo)),
)

function dadosCaixa(dados: DadosCategoriaCaixa) {
  const nome = nomeLimpo(dados.nome)
  if (!(TIPOS_CATEGORIA_CAIXA as readonly string[]).includes(dados.tipo)) throw new RecusaUsuario('Tipo inválido')
  return { nome, tipo: dados.tipo }
}

// O mesmo nome vale como entrada e como saída; repete com o tipo que atende o mesmo lançamento.
async function recusarNomeRepetidoCaixa(exec: Executor, grupoId: string, nome: string, tipo: string, idAtual?: string) {
  recusarSeHouver(await exec.select({ id: categoriasCaixa.id }).from(categoriasCaixa).where(and(
    eq(categoriasCaixa.grupoId, grupoId), inArray(categoriasCaixa.tipo, tiposQueRepetem(tipo)), mesmoNome(categoriasCaixa.nome, nome),
    ...(idAtual ? [ne(categoriasCaixa.id, idAtual)] : []),
  )).limit(1), 'Já existe uma categoria com esse nome')
}

/**
 * A classificação da saída de caixa olha só o nome (`configDespesas`): uma entrada fora do cálculo com o nome de
 * uma saída operacional tiraria essa saída do total.
 */
async function recusarMarcaDiferenteCaixa(
  exec: Executor, grupoId: string, id: string, editada: { nome: string; tipo: string; contaComoDespesa: boolean },
) {
  const mesmas = await exec.select({ tipo: categoriasCaixa.tipo, contaComoDespesa: categoriasCaixa.contaComoDespesa })
    .from(categoriasCaixa).where(and(eq(categoriasCaixa.grupoId, grupoId), mesmoNome(categoriasCaixa.nome, editada.nome), ne(categoriasCaixa.id, id)))
  const juntas = [...mesmas, editada]
  const entradaFora = juntas.some(c => c.tipo === 'entrada' && !c.contaComoDespesa)
  const saidaOperacional = juntas.some(c => c.tipo !== 'entrada' && c.contaComoDespesa)
  if (entradaFora && saidaOperacional) {
    throw new RecusaUsuario('Esse nome já é de uma categoria que conta diferente nas despesas. Escolha outro nome.')
  }
}

export async function criarCategoriaCaixa(exec: Executor, grupoId: string, dados: DadosCategoriaCaixa): Promise<void> {
  const valores = dadosCaixa(dados)
  await recusarNomeRepetidoCaixa(exec, grupoId, valores.nome, valores.tipo)
  await exec.insert(categoriasCaixa).values({ grupoId, ...valores })
}

export async function editarCategoriaCaixa(exec: ComTransacao, grupoId: string, id: string, dados: DadosCategoriaCaixa): Promise<void> {
  const valores = dadosCaixa(dados)
  await exec.transaction(async tx => {
    const antiga = exigirEncontrada(await tx.select({ nome: categoriasCaixa.nome, tipo: categoriasCaixa.tipo, contaComoDespesa: categoriasCaixa.contaComoDespesa })
      .from(categoriasCaixa).where(daCaixaNoGrupo(grupoId, id)).for('update'))
    await recusarNomeRepetidoCaixa(tx, grupoId, valores.nome, valores.tipo, id)
    // Os lançamentos do tipo de antes vão levar o nome novo: se outra categoria já o usa nesse tipo, os dois históricos se misturariam.
    if (antiga.nome !== valores.nome) {
      await recusarNomeRepetidoCaixa(tx, grupoId, valores.nome, antiga.tipo, id)
      await recusarMarcaDiferenteCaixa(tx, grupoId, id, { ...valores, contaComoDespesa: antiga.contaComoDespesa })
    }
    await tx.update(categoriasCaixa).set(valores).where(daCaixaNoGrupo(grupoId, id))
    if (antiga.nome === valores.nome) return
    // Com o tipo de antes: é o que os lançamentos gravados usam, mesmo que a edição troque o tipo.
    await tx.update(lancamentosCaixa).set({ categoria: valores.nome }).where(noCaixaComACategoria(tx, grupoId, antiga))
  })
}

export async function definirCategoriaCaixaAtiva(exec: Executor, grupoId: string, id: string, ativo: boolean): Promise<void> {
  exigirEncontrada(await exec.update(categoriasCaixa).set({ ativo })
    .where(daCaixaNoGrupo(grupoId, id)).returning({ id: categoriasCaixa.id }))
}

export async function definirContaComoDespesaCaixa(
  exec: Executor, grupoId: string, id: string, contaComoDespesa: boolean,
): Promise<void> {
  exigirEncontrada(await exec.update(categoriasCaixa).set({ contaComoDespesa })
    .where(daCaixaNoGrupo(grupoId, id)).returning({ id: categoriasCaixa.id }))
}

export async function excluirCategoriaCaixa(exec: Executor, grupoId: string, id: string): Promise<void> {
  const cat = exigirEncontrada(await exec.select({ nome: categoriasCaixa.nome, tipo: categoriasCaixa.tipo })
    .from(categoriasCaixa).where(daCaixaNoGrupo(grupoId, id)).limit(1))
  recusarSeHouver(await exec.select({ id: lancamentosCaixa.id }).from(lancamentosCaixa)
    .where(noCaixaComACategoria(exec, grupoId, cat)).limit(1), COM_LANCAMENTOS)
  await exec.delete(categoriasCaixa).where(daCaixaNoGrupo(grupoId, id))
}
