import { and, eq, inArray, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { configuracaoTaxasLoja, motos, precificacaoLoja } from '@/lib/db/schema'
import { listarModelosDaConta } from '@/lib/modelos-da-conta'
import { travarPrecificacaoDaLoja } from '@/lib/tabela-preco-padrao'
import { lerTotal12x, type PadraoSimulador } from '@/lib/simulador-padrao'
import { RecusaUsuario } from '@/lib/resultado-action'
import { ehUuid } from '@/lib/uuid'
import { motoNaoArquivada } from '@/lib/queries/showroom'

type Executor = Pick<typeof db, 'select'>

// O preço casa com o modelo pelo nome original em caixa alta (ver custoMotoExpr).
export const chaveNome = (s: string) => s.trim().toUpperCase()

/** Id de preço de outra loja, de outra Conta, inexistente ou que nem é UUID: a mesma frase para todos, para o pedido forjado não descobrir o que existe. */
export const PRECO_NAO_ENCONTRADO = 'Preço não encontrado'

/**
 * Modelos que a Conta precifica: o mesmo conjunto de /admin/modelos, sem os ocultos
 * (#496). O estoque conta por modelo_id só nas lojas pedidas; por nome, um modelo de
 * outra Conta com o mesmo nome levava o estoque desta.
 */
export async function catalogoDePrecificacao(contaId: string, lojaIds: string[], exec: Executor = db) {
  const [catalogo, estoque] = await Promise.all([
    listarModelosDaConta(contaId, exec),
    lojaIds.length === 0 ? [] : exec
      .select({ modeloId: motos.modeloId, qtd: sql<number>`count(*)::int` })
      .from(motos)
      .where(and(eq(motos.disponibilidade, 'disponivel'), motoNaoArquivada(), inArray(motos.lojaId, lojaIds)))
      .groupBy(motos.modeloId),
  ])
  const qtdPorModelo = new Map(estoque.map(e => [e.modeloId, e.qtd]))
  return catalogo.map(m => ({
    id: m.id,
    modelo: m.modeloOriginal,
    marca: m.marca,
    estoqueDisponivel: qtdPorModelo.get(m.id) ?? 0,
  }))
}

/** O nome é de um modelo que a Conta precifica? Fora dela responde igual a inexistente. */
export async function modeloPrecificavel(contaId: string, nome: string, exec: Executor = db) {
  const alvo = chaveNome(nome)
  return (await listarModelosDaConta(contaId, exec)).some(m => chaveNome(m.modeloOriginal) === alvo)
}

function total12xParaGravar(v: string): string | null {
  const n = lerTotal12x(v)
  if (n === 'invalido') throw new RecusaUsuario('Valor em 12x inválido')
  return n === null ? null : n.toFixed(2)
}

/**
 * Grava o preço de um modelo na loja (#882); o servidor já conferiu que a loja é da Conta. `precId` vem preenchido quando a linha
 * já tem preço; null é um modelo do catálogo ainda não precificado na loja, e a linha nasce agora. `precId` que não é desta loja
 * é recusado.
 *
 * O nome grava em caixa alta porque é ele que casa com `modelos.modelo` nas consultas de
 * preço mínimo e de custo. O upsert é por (loja, nome), com a trava da loja, para não
 * criar duas linhas do mesmo modelo se dois usuários salvarem ao mesmo tempo.
 */
export async function salvarPrecoDoModelo(
  loja: { id: string; contaId: string },
  data: {
    precId?: string | null
    nome: string
    valorMinimo: string
    custo?: string
    /** Total em 12x: undefined não mexe; vazio ou zero limpa. */
    valor12x?: string
  },
  exec: Pick<typeof db, 'select' | 'transaction'> = db,
): Promise<void> {
  const nome = chaveNome(data.nome)
  if (!nome) throw new RecusaUsuario('Nome do modelo é obrigatório')
  const campos = {
    nome,
    valorMinimo: data.valorMinimo,
    custo: data.custo || null,
    // Não veio: não mexe no que está gravado. Veio vazio ou zero: limpa.
    ...(data.valor12x === undefined ? {} : { valor12x: total12xParaGravar(data.valor12x) }),
  }

  // Só modelo do catálogo da Conta (#496). O preço avulso antigo continua
  // editável enquanto mantém o próprio nome.
  const daLinha = data.precId ? and(eq(precificacaoLoja.id, data.precId), eq(precificacaoLoja.lojaId, loja.id)) : undefined
  const atual = daLinha && ehUuid(data.precId!)
    ? (await exec.select({ nome: precificacaoLoja.nome }).from(precificacaoLoja).where(daLinha).limit(1))[0]
    : undefined
  if (data.precId && !atual) throw new RecusaUsuario(PRECO_NAO_ENCONTRADO)
  const mantemNome = !!atual && chaveNome(atual.nome) === nome
  if (!mantemNome && !(await modeloPrecificavel(loja.contaId, nome, exec))) {
    throw new RecusaUsuario('Modelo não encontrado')
  }

  // Mesma trava do preenchimento automático (os dois conferem e inserem pelo nome, #522), da importação e da cópia entre lojas (#932):
  // editar uma linha que já existe também espera por elas, senão entra entre o plano e a gravação da cópia.
  await exec.transaction(async tx => {
    await travarPrecificacaoDaLoja(tx, loja.id)
    if (daLinha) {
      await tx.update(precificacaoLoja).set(campos).where(daLinha)
      return
    }
    const [existente] = await tx
      .select({ id: precificacaoLoja.id })
      .from(precificacaoLoja)
      .where(and(eq(precificacaoLoja.lojaId, loja.id), sql`upper(btrim(${precificacaoLoja.nome})) = ${nome}`))
      .limit(1)
    if (existente) {
      await tx.update(precificacaoLoja).set(campos).where(and(eq(precificacaoLoja.id, existente.id), eq(precificacaoLoja.lojaId, loja.id)))
    } else {
      await tx.insert(precificacaoLoja).values({ lojaId: loja.id, ...campos })
    }
  })
}

/** Padrão de cards do simulador da loja (#882). Loja sem linha de taxas nasce com as taxas zeradas; o servidor já conferiu a loja. */
export async function salvarPadraoSimulador(
  lojaId: string,
  padrao: PadraoSimulador,
  exec: Pick<typeof db, 'insert'> = db,
): Promise<void> {
  await exec.insert(configuracaoTaxasLoja)
    .values({ lojaId, padraoSimulador: padrao })
    .onConflictDoUpdate({
      target: configuracaoTaxasLoja.lojaId,
      set: { padraoSimulador: padrao, atualizadoEm: sql`now()` },
      setWhere: eq(configuracaoTaxasLoja.lojaId, lojaId),
    })
}
