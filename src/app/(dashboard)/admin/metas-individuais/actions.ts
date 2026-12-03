'use server'
// Opção "metas individuais" (#441): só o admin_geral liga e desliga. A checagem é a primeira linha, e o pedido
// passa pela leitura pura antes de qualquer consulta. Sem Conta no filtro: a tela é da plataforma, de propósito.
import { revalidatePath } from 'next/cache'
import { exigirAdminGeral } from '@/lib/admin-geral'
import { lerPedidoDeOpcao, ROTA_METAS_INDIVIDUAIS } from '@/lib/metas-individuais-opcao'
import { gravarOpcaoMetasIndividuais } from '@/lib/metas-individuais-opcao-banco'
import { lerPedidoDeForma } from '@/lib/comissao-forma'
import { gravarSimuladorComissao, trocarFormaComissao } from '@/lib/comissao-forma-banco'
import { hojeBrt } from '@/lib/data-venda'
import { acao, RecusaUsuario, type ResultadoAction } from '@/lib/resultado-action'

export async function ligarDesligarMetasIndividuaisAction(entrada: unknown): Promise<ResultadoAction> {
  return acao(async () => {
    const admin = await exigirAdminGeral()
    const leitura = lerPedidoDeOpcao(entrada)
    if (!leitura.ok) throw new RecusaUsuario(leitura.erro)
    const r = await gravarOpcaoMetasIndividuais(admin.id, leitura.pedido)
    if (!r.ok) throw new RecusaUsuario(r.erro)
    revalidatePath(ROTA_METAS_INDIVIDUAIS)
  })
}

// Forma da comissão e simulador (#511): mesmo caminho da opção de metas. A vigência sai de hoje em Brasília,
// lido aqui no servidor; o pedido não traz vigência nem autor.
export async function trocarFormaComissaoAction(entrada: unknown): Promise<ResultadoAction> {
  return acao(async () => {
    const admin = await exigirAdminGeral()
    const leitura = lerPedidoDeForma(entrada)
    if (!leitura.ok) throw new RecusaUsuario(leitura.erro)
    const r = await trocarFormaComissao(admin.id, leitura.pedido, hojeBrt())
    if (!r.ok) throw new RecusaUsuario(r.erro)
    revalidatePath(ROTA_METAS_INDIVIDUAIS)
  })
}

export async function ligarDesligarSimuladorComissaoAction(entrada: unknown): Promise<ResultadoAction> {
  return acao(async () => {
    const admin = await exigirAdminGeral()
    const leitura = lerPedidoDeOpcao(entrada)
    if (!leitura.ok) throw new RecusaUsuario(leitura.erro)
    const r = await gravarSimuladorComissao(admin.id, leitura.pedido)
    if (!r.ok) throw new RecusaUsuario(r.erro)
    revalidatePath(ROTA_METAS_INDIVIDUAIS)
  })
}
