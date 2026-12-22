/**
 * Entrada de peças pela NF-e (#341, #426). Tudo é gravado na Conta da LOJA de destino,
 * nunca na que vier do payload, e só se o usuário pode usar a loja. Quem chama roda isto
 * dentro da mesma transação das motos (#429).
 */
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import type { db } from '@/lib/db'
import { grupos, historicoEstoque, lojas, motos, notasEntrada, pecasCatalogo, pecasVinculoFornecedor, usuarios } from '@/lib/db/schema'
import { daLoja, inserirPeca, pecaUsavelNaLoja } from '@/lib/pecas-da-conta'
import { moverSaldo } from '@/lib/estoque-pecas-loja'
import { liberadaParaLoja } from '@/lib/liberacao-gradual'
import { CHAVE_CATALOGO_PECAS_POR_LOJA } from '@/lib/liberacao-gradual-lista'
import { lojaIdEhCd, podeAbrirRegistroDaLoja, podeAgirNaLoja } from '@/lib/acesso-registro'
import { FRASE_CD_SO_MOTO } from '@/lib/loja-cd'
import { cnpjValido } from '@/lib/documento'
import { normalizarCest, normalizarNcm, origemValida } from '@/lib/nfe-fiscal'
import { ehCfopDeRemessa } from '@/lib/nfe-entrada'
import { somenteDigitos } from '@/lib/grupo-cnpj'
import { podeEditarLapis } from '@/app/(dashboard)/pecas/papeis'
import { createHash } from 'node:crypto'

type Executor = Pick<typeof db, 'select' | 'insert' | 'update'>

export type LinhaEntradaPeca = {
  codigo: string
  nomeXml: string
  quantidade: number
  /** `null` só na planilha sem custo: não sobrescreve o custo que a peça já tem. */
  custoUnitario: number | null
  /** O que o XML trouxe do item (#992); só a entrada por XML grava. A planilha manda vazio e o servidor ignora. */
  fiscal?: { ncm: string; cest: string; origem: string }
  /** CFOP do item no XML (#993); remessa não muda o custo. Só a entrada por XML o usa; vazio na planilha. */
  cfop?: string
} & (
  /** `valor`: preço de venda novo da peça existente; ausente = não muda. Só quem tem o lápis (`podeEditarLapis`) o manda. */
  { pecaId: string; valor?: number } | { nova: { nome: string; valor: number } }
)

export type EntradaPecas = {
  lojaId: string
  usuario: Parameters<typeof podeAgirNaLoja>[0] & { id: string }
  nota: { chaveAcesso: string; numero: string; fornecedorCnpj: string }
  linhas: LinhaEntradaPeca[]
}

/** Entrada recusada; a transação desfaz tudo. A frase não revela dado de outra Conta. */
export class EntradaPecasRecusada extends Error {}

/**
 * O que impede cada linha de entrar, sem gravar nada. Peça de outra Conta e id
 * inexistente recebem a mesma frase. O CD não recebe peça (ADR-0030, #631): com ao menos uma linha, a lista é só a
 * frase dele, sem as de cada linha; nota sem linha de peça entra com as motos. Quem chama já conferiu o acesso à loja.
 * `papel`: quem registra a entrada. O preço de venda da peça existente é de quem tem o lápis; `valor` vindo de outro
 * papel recusa a nota (a tela dele nem mostra o campo), antes de olhar a peça, para a frase não revelar se ela existe.
 */
export async function conferirLinhasPecas(exec: Executor, lojaId: string, linhas: LinhaEntradaPeca[], papel: string): Promise<string[]> {
  if (linhas.length > 0 && (await lojaIdEhCd(lojaId, exec))) return [FRASE_CD_SO_MOTO]
  const erros: string[] = []
  const mudaPreco = podeEditarLapis(papel)
  for (const linha of linhas) {
    if (!Number.isInteger(linha.quantidade) || linha.quantidade <= 0) {
      erros.push(`${linha.nomeXml}: a quantidade precisa ser um número inteiro maior que zero`)
    } else if ('nova' in linha && !(linha.nova.valor > 0)) {
      erros.push(`${linha.nomeXml}: peça nova precisa de preço de venda`)
    } else if ('pecaId' in linha && linha.valor !== undefined && !mudaPreco) {
      erros.push(`${linha.nomeXml}: só a administração muda o preço de venda`)
    } else if ('pecaId' in linha && linha.valor !== undefined && !(typeof linha.valor === 'number' && Number.isFinite(linha.valor) && linha.valor > 0)) {
      erros.push(`${linha.nomeXml}: preço de venda precisa ser maior que zero`)
    } else if ('pecaId' in linha && !(await pecaUsavelNaLoja(exec, lojaId, linha.pecaId))) {
      erros.push(`${linha.nomeXml}: peça não encontrada`)
    }
  }
  return erros
}

// Loja de outra Conta e loja inexistente recebem a mesma frase: a diferença revelaria
// que a loja existe.
async function lojaDeDestino(exec: Executor, usuario: EntradaPecas['usuario'], lojaId: string) {
  if (!(await podeAbrirRegistroDaLoja(usuario, lojaId, exec))) {
    throw new EntradaPecasRecusada('Loja de destino não encontrada')
  }
  const [loja] = await exec.select({ grupoId: grupos.id, contaId: grupos.contaId })
    .from(lojas).innerJoin(grupos, eq(grupos.id, lojas.grupoId))
    .where(eq(lojas.id, lojaId))
  if (!loja) throw new EntradaPecasRecusada('Loja de destino não encontrada')
  return loja
}

const MENSAGEM_PECA_SO_NA_PROPRIA_LOJA = 'Peças só entram na própria loja'

/**
 * NCM, CEST e origem que a linha traz do XML, campo a campo (#992). Cada um só entra no formato da NF-e; fora dele a peça
 * mantém o que tinha (avise, não bloqueie: a trava da prévia da NF é do #996). CEST vazio é nota sem CEST e limpa o da peça.
 */
function fiscalParaGravar(fiscal: LinhaEntradaPeca['fiscal']) {
  const campos: { ncm?: string; cest?: string | null; origem?: string } = {}
  if (typeof fiscal?.ncm === 'string') {
    const ncm = normalizarNcm(fiscal.ncm)
    if (ncm.ok) campos.ncm = ncm.ncm
  }
  if (typeof fiscal?.cest === 'string') {
    const cest = normalizarCest(fiscal.cest)
    if (cest.ok && (cest.cest || !fiscal.cest.trim())) campos.cest = cest.cest
  }
  if (typeof fiscal?.origem === 'string' && origemValida(fiscal.origem)) campos.origem = fiscal.origem
  return campos
}

async function pecaTemNcm(exec: Executor, contaId: string, pecaId: string): Promise<boolean> {
  const [peca] = await exec.select({ ncm: pecasCatalogo.ncm }).from(pecasCatalogo)
    .where(and(eq(pecasCatalogo.id, pecaId), eq(pecasCatalogo.contaId, contaId)))
    // Mesma trava do Editar (fiscalDaPeca): um Editar que limpe o NCM no meio não deixa CEST sem NCM.
    .for('update')
  return Boolean(peca?.ncm)
}

/**
 * Sem fornecedor (planilha sem CNPJ) não há vínculo: '' juntaria fornecedores diferentes.
 * `comFiscal`: só a entrada por XML grava NCM, CEST e origem e conhece o CFOP (remessa não muda o custo, #993); a planilha
 * não tem de onde tirá-los e segue com o custo dela.
 */
async function gravarLinhas(
  exec: Executor, contaId: string, lojaId: string, linhas: LinhaEntradaPeca[], fornecedorCnpj: string | null, comFiscal: boolean, papel: string,
) {
  const erros = await conferirLinhasPecas(exec, lojaId, linhas, papel)
  if (erros.length) throw new EntradaPecasRecusada(erros.join('\n'))

  for (const linha of linhas) {
    const pecaId = 'pecaId' in linha
      ? linha.pecaId
      : (await inserirPeca(exec, contaId, linha.nova)).id

    const fiscal = comFiscal ? fiscalParaGravar(linha.fiscal) : {}
    // CEST sem NCM não fica na peça: com o NCM desta nota fora do formato, só vale se a peça já tinha um.
    if (fiscal.cest && !fiscal.ncm && !(await pecaTemNcm(exec, contaId, pecaId))) delete fiscal.cest
    // `cfop` vem do navegador: o que não é texto conta como desconhecido (custo atualiza), não estoura na conferência.
    const remessa = comFiscal && typeof linha.cfop === 'string' && ehCfopDeRemessa(linha.cfop)
    const campos = {
      ...(linha.custoUnitario !== null && !remessa ? { custo: String(linha.custoUnitario) } : {}),
      // Só a peça existente muda de preço aqui: `valor` solto numa linha `nova` não passa pela conferência e não pode trocar o `nova.valor`.
      ...('pecaId' in linha && linha.valor !== undefined ? { valor: String(linha.valor) } : {}),
      ...fiscal,
    }
    if (Object.keys(campos).length) {
      await exec.update(pecasCatalogo)
        .set({ ...campos, atualizadoEm: new Date() })
        .where(and(eq(pecasCatalogo.id, pecaId), eq(pecasCatalogo.contaId, contaId)))
    }
    await moverSaldo(exec, pecaId, lojaId, linha.quantidade)
    if (fornecedorCnpj === null) continue
    await exec.insert(pecasVinculoFornecedor).values({
      contaId,
      fornecedorCnpj,
      codigo: linha.codigo,
      nomeXml: linha.nomeXml,
      pecaId,
    }).onConflictDoUpdate({
      target: [pecasVinculoFornecedor.contaId, pecasVinculoFornecedor.fornecedorCnpj, pecasVinculoFornecedor.codigo, pecasVinculoFornecedor.nomeXml],
      set: { pecaId, atualizadoEm: sql`now()` },
      setWhere: eq(pecasVinculoFornecedor.contaId, contaId),
    })
  }
}

export async function gravarEntradaPecas(exec: Executor, entrada: EntradaPecas): Promise<void> {
  const { contaId, grupoId } = await lojaDeDestino(exec, entrada.usuario, entrada.lojaId)
  // Nota só de motos passa com linhas vazias: a regra de peça não se aplica a ela.
  if (entrada.linhas.length && !(await podeAgirNaLoja(entrada.usuario, entrada.lojaId, exec, 'grupo'))) {
    throw new EntradaPecasRecusada(MENSAGEM_PECA_SO_NA_PROPRIA_LOJA)
  }
  await gravarLinhas(exec, contaId, entrada.lojaId, entrada.linhas, entrada.nota.fornecedorCnpj, true, entrada.usuario.papel)
  // Da nota só os campos do formulário; Conta, grupo, loja e o resto são do servidor.
  await exec.insert(notasEntrada).values({
    contaId,
    grupoId,
    lojaId: entrada.lojaId,
    chaveAcesso: entrada.nota.chaveAcesso,
    numero: entrada.nota.numero,
    fornecedorCnpj: entrada.nota.fornecedorCnpj,
    criadoPor: entrada.usuario.id,
  })
}

type ItemDaPlanilha = Pick<LinhaEntradaPeca, 'codigo' | 'nomeXml' | 'quantidade' | 'custoUnitario'>

export type EntradaPlanilhaPecas = {
  lojaId: string
  usuario: EntradaPecas['usuario']
  /** Opcional; com ele, a entrada grava o vínculo código/fornecedor como no XML. */
  fornecedorCnpj: string | null
  linhas: LinhaEntradaPeca[]
}

/**
 * Mesmo conteúdo, mesma impressão, em qualquer ordem das linhas. O que se escolhe na
 * conferência (peça existente ou nova) fica de fora: a planilha é a mesma.
 */
export function impressaoDaPlanilha(itens: ItemDaPlanilha[]): string {
  const chave = itens
    .map(i => JSON.stringify([i.codigo.trim(), i.nomeXml.trim().toUpperCase(), i.quantidade, i.custoUnitario]))
    .sort()
    .join('\n')
  return createHash('sha256').update(chave).digest('hex')
}

function cnpjDoFornecedor(cnpj: string | null): string | null {
  if (!cnpj?.trim()) return null
  if (!cnpjValido(cnpj)) throw new EntradaPecasRecusada('CNPJ do fornecedor inválido')
  return somenteDigitos(cnpj)
}

/** Planilha de peças (#519): tudo ou nada, registrada como "planilha", sem chave nem número. */
export async function gravarEntradaPlanilhaPecas(exec: Executor, entrada: EntradaPlanilhaPecas): Promise<void> {
  const { contaId, grupoId } = await lojaDeDestino(exec, entrada.usuario, entrada.lojaId)
  if (!entrada.linhas.length) throw new EntradaPecasRecusada('A planilha não tem itens')
  if (!(await podeAgirNaLoja(entrada.usuario, entrada.lojaId, exec, 'grupo'))) throw new EntradaPecasRecusada(MENSAGEM_PECA_SO_NA_PROPRIA_LOJA)
  const fornecedorCnpj = cnpjDoFornecedor(entrada.fornecedorCnpj)
  await gravarLinhas(exec, contaId, entrada.lojaId, entrada.linhas, fornecedorCnpj, false, entrada.usuario.papel)
  await exec.insert(notasEntrada).values({
    contaId,
    grupoId,
    lojaId: entrada.lojaId,
    origem: 'planilha',
    fornecedorCnpj,
    impressaoDigital: impressaoDaPlanilha(entrada.linhas),
    criadoPor: entrada.usuario.id,
  })
}

export type Conferencia = {
  pecas: { id: string; nome: string; valor: string }[]
  /** Peça sugerida pelo vínculo para cada item, na ordem recebida. */
  sugestoes: (string | null)[]
  /**
   * Quando e por quem a nota já entrou nesta Conta. `soPeloNumero`: achada só pelo número
   * da nota nas motos, que se repete entre fornecedores; é um indício, não certeza.
   */
  notaJaLancada: { em: Date; por: string; soPeloNumero: boolean } | null
}

/**
 * Peças dos vínculos que a loja pode receber (#641). `null`: chave desligada, o vínculo vale como sempre. Ligada,
 * só peça com saldo na loja (o critério de daLoja), e não só peça ativa: a gravação aceita peça inativa com saldo.
 */
async function vinculosUsaveis(exec: Pick<typeof db, 'select'>, lojaId: string, pecaIds: string[]): Promise<Set<string> | null> {
  if (!(await liberadaParaLoja(CHAVE_CATALOGO_PECAS_POR_LOJA, lojaId))) return null
  if (!pecaIds.length) return new Set()
  const linhas = await exec.select({ id: pecasCatalogo.id }).from(pecasCatalogo)
    .where(and(inArray(pecasCatalogo.id, pecaIds), await daLoja(lojaId)))
  return new Set(linhas.map(l => l.id))
}

function vinculoNaLista(
  vinculos: { codigo: string; nomeXml: string; pecaId: string }[],
  usaveis: Set<string> | null,
  item: { codigo: string; nomeXml: string },
): string | undefined {
  const pecaId = vinculos.find(v => v.codigo === item.codigo && v.nomeXml === item.nomeXml)?.pecaId
  return pecaId && (usaveis === null || usaveis.has(pecaId)) ? pecaId : undefined
}

const catalogoAtivoDaLoja = async (exec: Pick<typeof db, 'select'>, lojaId: string) =>
  exec.select({ id: pecasCatalogo.id, nome: pecasCatalogo.nome, valor: pecasCatalogo.valor })
    .from(pecasCatalogo)
    .where(and(await daLoja(lojaId), eq(pecasCatalogo.ativo, true)))
    .orderBy(asc(pecasCatalogo.nome))

/**
 * Tudo o que a tela de conferência lê, só da Conta da loja de destino. `null` se o
 * usuário não pode usar a loja (ou ela não existe), sem distinguir os dois.
 */
export async function carregarConferencia(
  exec: Pick<typeof db, 'select'>,
  usuario: EntradaPecas['usuario'],
  lojaId: string,
  nota: EntradaPecas['nota'] & { itens: { codigo: string; nomeXml: string }[] },
): Promise<Conferencia | null> {
  if (!(await podeAbrirRegistroDaLoja(usuario, lojaId, exec))) return null
  if (!(await podeAgirNaLoja(usuario, lojaId, exec, 'grupo'))) return null
  const [loja] = await exec.select({ contaId: grupos.contaId }).from(lojas)
    .innerJoin(grupos, eq(grupos.id, lojas.grupoId)).where(eq(lojas.id, lojaId))
  const contaId = loja.contaId

  const pecas = await catalogoAtivoDaLoja(exec, lojaId)

  const vinculos = nota.itens.length
    ? await exec.select({ codigo: pecasVinculoFornecedor.codigo, nomeXml: pecasVinculoFornecedor.nomeXml, pecaId: pecasVinculoFornecedor.pecaId })
      .from(pecasVinculoFornecedor)
      .where(and(
        eq(pecasVinculoFornecedor.contaId, contaId),
        eq(pecasVinculoFornecedor.fornecedorCnpj, nota.fornecedorCnpj),
        inArray(pecasVinculoFornecedor.codigo, nota.itens.map(i => i.codigo)),
      ))
    : []
  const usaveis = await vinculosUsaveis(exec, lojaId, vinculos.map(v => v.pecaId))
  const sugestoes = nota.itens.map(i => vinculoNaLista(vinculos, usaveis, i) ?? null)

  return { pecas, sugestoes, notaJaLancada: await notaJaLancadaNaConta(exec, contaId, nota) }
}

// Duas fontes (#429): notas_entrada pela chave e, sem ela, a entrada das motos pelo número.
async function notaJaLancadaNaConta(
  exec: Pick<typeof db, 'select'>,
  contaId: string,
  nota: EntradaPecas['nota'],
): Promise<Conferencia['notaJaLancada']> {
  const [pela] = await exec.select({ em: notasEntrada.criadoEm, por: usuarios.nome })
    .from(notasEntrada).innerJoin(usuarios, eq(usuarios.id, notasEntrada.criadoPor))
    .where(and(eq(notasEntrada.contaId, contaId), eq(notasEntrada.chaveAcesso, nota.chaveAcesso)))
    .orderBy(desc(notasEntrada.criadoEm)).limit(1)
  if (pela) return { ...pela, soPeloNumero: false }
  const [moto] = await exec.select({ em: historicoEstoque.data, por: usuarios.nome }).from(motos)
    .innerJoin(lojas, eq(lojas.id, motos.lojaId)).innerJoin(grupos, eq(grupos.id, lojas.grupoId))
    .innerJoin(historicoEstoque, and(eq(historicoEstoque.motoId, motos.id), eq(historicoEstoque.tipo, 'entrada')))
    .innerJoin(usuarios, eq(usuarios.id, historicoEstoque.usuarioId))
    .where(and(eq(grupos.contaId, contaId), eq(motos.notaFiscalEntrada, nota.numero)))
    .orderBy(desc(historicoEstoque.data)).limit(1)
  return moto ? { ...moto, soPeloNumero: true } : null
}

export type ConferenciaPlanilha = Omit<Conferencia, 'notaJaLancada'> & {
  /** Quando e por quem a mesma planilha já entrou nesta loja. Aviso, não bloqueio. */
  planilhaJaLancada: { em: Date; por: string } | null
}

const nomeComparavel = (s: string) => s.trim().replace(/\s+/g, ' ').toUpperCase()

/**
 * Conferência da planilha (#519), só da Conta da loja de destino. Sugestão pelo vínculo
 * do fornecedor quando há CNPJ; sem vínculo, pelo nome igual no catálogo. `null` se o
 * usuário não pode usar a loja (ou ela não existe), sem distinguir os dois.
 */
export async function carregarConferenciaPlanilha(
  exec: Pick<typeof db, 'select'>,
  usuario: EntradaPecas['usuario'],
  lojaId: string,
  planilha: { fornecedorCnpj: string | null; itens: ItemDaPlanilha[] },
): Promise<ConferenciaPlanilha | null> {
  if (!(await podeAbrirRegistroDaLoja(usuario, lojaId, exec))) return null
  if (!(await podeAgirNaLoja(usuario, lojaId, exec, 'grupo'))) return null
  const [loja] = await exec.select({ contaId: grupos.contaId }).from(lojas)
    .innerJoin(grupos, eq(grupos.id, lojas.grupoId)).where(eq(lojas.id, lojaId))
  const pecas = await catalogoAtivoDaLoja(exec, lojaId)

  const cnpj = planilha.fornecedorCnpj && cnpjValido(planilha.fornecedorCnpj) ? somenteDigitos(planilha.fornecedorCnpj) : null
  const vinculos = cnpj && planilha.itens.length
    ? await exec.select({ codigo: pecasVinculoFornecedor.codigo, nomeXml: pecasVinculoFornecedor.nomeXml, pecaId: pecasVinculoFornecedor.pecaId })
      .from(pecasVinculoFornecedor)
      .where(and(
        eq(pecasVinculoFornecedor.contaId, loja.contaId),
        eq(pecasVinculoFornecedor.fornecedorCnpj, cnpj),
        inArray(pecasVinculoFornecedor.codigo, planilha.itens.map(i => i.codigo)),
      ))
    : []
  const usaveis = await vinculosUsaveis(exec, lojaId, vinculos.map(v => v.pecaId))
  const sugestoes = planilha.itens.map(i =>
    vinculoNaLista(vinculos, usaveis, i)
    ?? pecas.find(p => nomeComparavel(p.nome) === nomeComparavel(i.nomeXml))?.id
    ?? null)

  const [ja] = await exec.select({ em: notasEntrada.criadoEm, por: usuarios.nome })
    .from(notasEntrada).innerJoin(usuarios, eq(usuarios.id, notasEntrada.criadoPor))
    .where(and(
      eq(notasEntrada.contaId, loja.contaId),
      eq(notasEntrada.lojaId, lojaId),
      eq(notasEntrada.impressaoDigital, impressaoDaPlanilha(planilha.itens)),
    ))
    .orderBy(desc(notasEntrada.criadoEm)).limit(1)

  return { pecas, sugestoes, planilhaJaLancada: ja ?? null }
}
