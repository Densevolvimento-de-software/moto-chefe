'use server'
// Opção "metas individuais" (#441): só o admin_geral liga e desliga. A checagem é a primeira linha, e o pedido
// passa pela leitura pura antes de qualquer consulta. Sem Conta no filtro: a tela é da plataforma, de propósito.
import { revalidatePath } from 'next/cache'
import { exigirAdminGeral } from '@/lib/admin-geral'
import { lerPedidoDeOpcao, ROTA_METAS_INDIVIDUAIS } from '@/lib/metas-individuais-opcao'
import { gravarOpcaoMetasIndividuais } from '@/lib/metas-individuais-opcao-banco'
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
