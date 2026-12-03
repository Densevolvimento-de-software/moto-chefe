// Reabrir um orçamento gravado (#421, 3b-1). Casca: lê o banco e o relógio. Os dados da folha saem da função pura
// `dadosDaFolhaGravada` (src/lib/orcamento-pecas.ts), a mesma da gravação. Sem registro visível, a resposta é sempre a
// mesma frase: outra Conta, outra loja que o usuário não vê, id inexistente, id que não é UUID e prazo vencido.
import { and, asc, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { orcamentosPecas, orcamentosPecasItens } from '@/lib/db/schema'
import { hojeBrt } from '@/lib/data-venda'
import { dadosDaFolhaGravada, type DadosDaFolha } from '@/lib/orcamento-pecas'
import { liberadaParaLoja } from '@/lib/liberacao-gradual'
import { MENSAGEM_LIBERACAO_DESLIGADA } from '@/lib/liberacao-gradual-regra'
import { RecusaUsuario } from '@/lib/resultado-action'
import { ehUuid } from '@/lib/uuid'
import { condicaoDoEscopo, escopoDoUsuario, type Usuario } from './orcamentos-pecas-escopo'

export const NAO_ENCONTRADO_ORCAMENTO = 'Orçamento não encontrado'

export async function lerOrcamentoPecas(usuario: Usuario, id: string): Promise<DadosDaFolha> {
  if (!ehUuid(id)) throw new RecusaUsuario(NAO_ENCONTRADO_ORCAMENTO)
  const escopo = await escopoDoUsuario(usuario)
  if (!escopo) throw new RecusaUsuario(NAO_ENCONTRADO_ORCAMENTO)

  const [orcamento] = await db.select({
    id: orcamentosPecas.id,
    lojaId: orcamentosPecas.lojaId,
    numero: orcamentosPecas.numero,
    clienteNome: orcamentosPecas.clienteNome,
    razaoSocial: orcamentosPecas.razaoSocial,
    lojaNome: orcamentosPecas.lojaNome,
    lojaEndereco: orcamentosPecas.lojaEndereco,
    alteradoEm: orcamentosPecas.alteradoEm,
  })
    .from(orcamentosPecas)
    .where(and(eq(orcamentosPecas.id, id), condicaoDoEscopo(escopo, hojeBrt())))
    .limit(1)
  if (!orcamento) throw new RecusaUsuario(NAO_ENCONTRADO_ORCAMENTO)

  // Liberação pela loja do registro, lida no servidor (ADR-0022). Só depois de achar o registro: quem não vê não sabe que existe.
  if (!(await liberadaParaLoja('orcamento_pecas', orcamento.lojaId))) throw new RecusaUsuario(MENSAGEM_LIBERACAO_DESLIGADA)

  const itens = await db.select({
    descricao: orcamentosPecasItens.descricao,
    quantidade: orcamentosPecasItens.quantidade,
    valorUnitario: orcamentosPecasItens.valorUnitario,
  })
    .from(orcamentosPecasItens)
    .where(and(eq(orcamentosPecasItens.orcamentoId, orcamento.id), eq(orcamentosPecasItens.grupoId, escopo.grupoId)))
    .orderBy(asc(orcamentosPecasItens.posicao))

  return dadosDaFolhaGravada({ ...orcamento, itens })
}
