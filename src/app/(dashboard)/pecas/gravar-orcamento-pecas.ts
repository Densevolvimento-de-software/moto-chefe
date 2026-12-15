// Gravação do orçamento de peças (#424). NÃO é Server Action: sem 'use server', o navegador não a alcança. Quem a expõe
// é a action do PR seguinte, que antes confere login e liberação. Aqui valem a Conta e o preço, que não dependem da tela.
import { and, eq, inArray, sql } from 'drizzle-orm'
import { exigirLojaQueLanca, podeAgirNaLoja } from '@/lib/acesso-registro'
import { db } from '@/lib/db'
import { grupos, lojas, orcamentosPecas, orcamentosPecasItens, orcamentosPecasNumeracao, pecasCatalogo } from '@/lib/db/schema'
import { cnpjDaLoja, listarLojaIdsDoGrupoAtivo } from '@/lib/grupo'
import type { ItemLinha } from '@/lib/itens-peca'
import { dadosDaFolhaGravada, linhasDoOrcamento, nomeDoEmitente, type DadosDaFolha } from '@/lib/orcamento-pecas'
import { VALOR_MAXIMO, validarPedidoOrcamento, type PedidoOrcamento } from '@/lib/orcamento-pecas-pedido'
import { daLoja } from '@/lib/pecas-da-conta'
import { RecusaUsuario } from '@/lib/resultado-action'
import { escolheLojaDoEstoque, lojaDoEstoque, podeGerirPecas, podeVenderPeca } from './papeis'

type Gravador = { id: string } & Parameters<typeof listarLojaIdsDoGrupoAtivo>[0] & Parameters<typeof podeAgirNaLoja>[0]

// As recusas de loja moram só em lojaDoOrcamento (o produto pode mudar o texto).
const RECUSA_SEM_LOJA = 'Escolha a loja'
const RECUSA_LOJA = 'Sem permissão para esta loja'

/**
 * Quem é de loja grava na própria (o pedido é ignorado). Quem opera várias lojas (admin, sócio) manda a loja que a tela
 * mostra e ela tem que estar entre as do grupo ativo: o servidor não adivinha uma loja padrão. A regra de qual loja vale
 * é a de `lojaDoEstoque`, a mesma da página.
 */
async function lojaDoOrcamento(usuario: Gravador, pedida?: string | null): Promise<string> {
  if (escolheLojaDoEstoque(usuario.papel) && !pedida) throw new RecusaUsuario(RECUSA_SEM_LOJA)
  const doGrupo = await listarLojaIdsDoGrupoAtivo(usuario)
  const lojaId = lojaDoEstoque(usuario, doGrupo, pedida)
  // Admin com loja fora do grupo: recusa de permissão. Sem loja nenhuma (usuário sem loja): pede para escolher.
  if (!lojaId) throw new RecusaUsuario(escolheLojaDoEstoque(usuario.papel) ? RECUSA_LOJA : RECUSA_SEM_LOJA)
  if (!doGrupo.includes(lojaId) || !(await podeAgirNaLoja(usuario, lojaId))) throw new RecusaUsuario(RECUSA_LOJA)
  await exigirLojaQueLanca(lojaId)
  return lojaId
}

export type ResultadoDaGravacao = { id: string; numero: number; folha: DadosDaFolha }

export async function gravarOrcamentoPecas(usuario: Gravador, pedido: PedidoOrcamento): Promise<ResultadoDaGravacao> {
  if (!podeVenderPeca(usuario.papel)) throw new RecusaUsuario('Sem permissão')
  const podeDefinirPreco = podeGerirPecas(usuario.papel)
  const validado = validarPedidoOrcamento(pedido, { podeDefinirPreco })
  if (!validado.ok) throw new RecusaUsuario(validado.erro)
  const { cliente, itens } = validado.pedido
  const lojaId = await lojaDoOrcamento(usuario, pedido.lojaId)

  return db.transaction(async tx => {
    // Peça de outra Conta e id inexistente caem na mesma frase.
    const ids = [...new Set(itens.map(i => i.pecaId))]
    const daDaLoja = await daLoja(lojaId)
    const pecas = await tx.select({ id: pecasCatalogo.id, nome: pecasCatalogo.nome, valor: pecasCatalogo.valor })
      .from(pecasCatalogo).where(and(inArray(pecasCatalogo.id, ids), daDaLoja))
    if (pecas.length !== ids.length) throw new RecusaUsuario('Peça não encontrada')

    const [emitente] = await tx.select({
      grupoId: grupos.id, contaId: grupos.contaId, grupoNome: grupos.nome, lojaNome: lojas.nome, lojaEndereco: lojas.endereco,
    }).from(lojas).innerJoin(grupos, eq(grupos.id, lojas.grupoId)).where(eq(lojas.id, lojaId)).limit(1)
    if (!emitente) throw new RecusaUsuario(RECUSA_LOJA)
    // Razão do CNPJ da loja (#627): sem marca; o nome do grupo só entra se a razão faltar.
    const empresa = await cnpjDaLoja(emitente.contaId, lojaId, tx)

    // Preço e subtotal pela mesma função da tela e da folha; o catálogo é o lido aqui, na Conta da loja.
    const comSaldo = pecas.map(p => ({ ...p, quantidadeEstoque: 0 }))
    const linhas = itens.map((i, posicao) => {
      const item: ItemLinha = { id: String(posicao), pecaId: i.pecaId, quantidade: String(i.quantidade), valor: i.valorUnitario == null ? '' : String(i.valorUnitario) }
      const [linha] = linhasDoOrcamento([item], comSaldo, { podeDefinirPreco })
      if (!linha) throw new Error('Linha do orçamento sem preço')
      // O catálogo cabe mais que o orçamento (coluna 10,2): recusa com frase, não com o check do banco.
      if (linha.unitario > VALOR_MAXIMO) throw new RecusaUsuario(`Valor de "${linha.nome}" acima do limite do orçamento`)
      return { pecaId: i.pecaId, posicao, linha }
    })

    // Uma instrução só: a linha do grupo fica travada até o commit, então dois gravando juntos entram em fila
    // e nenhum repete número. Falhou depois, o contador volta junto.
    const [{ ultimo: numero }] = await tx.insert(orcamentosPecasNumeracao).values({ grupoId: emitente.grupoId, ultimo: 1 })
      .onConflictDoUpdate({ target: orcamentosPecasNumeracao.grupoId, set: { ultimo: sql.raw('"orcamentos_pecas_numeracao"."ultimo" + 1') } })
      .returning({ ultimo: orcamentosPecasNumeracao.ultimo })

    const razaoSocial = nomeDoEmitente({ razaoSocial: empresa?.razaoSocial ?? null, nome: emitente.grupoNome })
    // Campo a campo (#891): grupo, loja, número, autor e datas saem do servidor; nada do pedido entra por espalhamento.
    const [orcamento] = await tx.insert(orcamentosPecas).values({
      grupoId: emitente.grupoId,
      lojaId,
      numero,
      clienteNome: cliente,
      razaoSocial,
      lojaNome: emitente.lojaNome,
      lojaEndereco: emitente.lojaEndereco,
      criadoPor: usuario.id,
      alteradoPor: usuario.id,
    } satisfies typeof orcamentosPecas.$inferInsert).returning({ id: orcamentosPecas.id, alteradoEm: orcamentosPecas.alteradoEm })

    await tx.insert(orcamentosPecasItens).values(linhas.map(({ pecaId, posicao, linha }) => ({
      orcamentoId: orcamento.id,
      grupoId: emitente.grupoId,
      pecaId,
      posicao,
      descricao: linha.nome,
      quantidade: linha.quantidade,
      valorUnitario: linha.unitario.toFixed(2),
    }) satisfies typeof orcamentosPecasItens.$inferInsert))

    return {
      id: orcamento.id,
      numero,
      folha: dadosDaFolhaGravada({
        numero, razaoSocial, lojaNome: emitente.lojaNome, lojaEndereco: emitente.lojaEndereco, clienteNome: cliente, alteradoEm: orcamento.alteradoEm,
        itens: linhas.map(({ linha }) => ({ descricao: linha.nome, quantidade: linha.quantidade, valorUnitario: linha.unitario.toFixed(2) })),
      }),
    }
  })
}
