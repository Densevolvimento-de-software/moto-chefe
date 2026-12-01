'use server'
// Tela Liberação gradual (#364). Só o admin_geral grava: a checagem é a primeira linha, e o pedido passa pela leitura
// pura antes de qualquer consulta. A tela é da plataforma: não há Conta no filtro, de propósito.
import { revalidatePath } from 'next/cache'
import { exigirAdminGeral } from '@/lib/admin-geral'
import { alternarGrupoDaLiberacao, excluirSobraDaLiberacao, mudarEstadoDaLiberacao } from '@/lib/liberacao-gradual-gravacao'
import {
  lerPedidoDeEstado, lerPedidoDeExclusao, lerPedidoDeGrupo, ROTA_LIBERACAO_GRADUAL, type Leitura,
} from '@/lib/liberacao-gradual-mudanca'
import { acao, RecusaUsuario, type ResultadoAction } from '@/lib/resultado-action'

function aplicar<P>(
  entrada: unknown,
  ler: (entrada: unknown) => Leitura<P>,
  gravar: (adminId: string, pedido: P) => Promise<ResultadoAction>,
): Promise<ResultadoAction> {
  return acao(async () => {
    const admin = await exigirAdminGeral()
    const leitura = ler(entrada)
    if (!leitura.ok) throw new RecusaUsuario(leitura.erro)
    const r = await gravar(admin.id, leitura.pedido)
    if (!r.ok) throw new RecusaUsuario(r.erro)
    revalidatePath(ROTA_LIBERACAO_GRADUAL)
  })
}

export async function mudarEstadoAction(entrada: unknown): Promise<ResultadoAction> {
  return aplicar(entrada, lerPedidoDeEstado, mudarEstadoDaLiberacao)
}

export async function alternarGrupoAction(entrada: unknown): Promise<ResultadoAction> {
  return aplicar(entrada, lerPedidoDeGrupo, alternarGrupoDaLiberacao)
}

export async function excluirSobraAction(entrada: unknown): Promise<ResultadoAction> {
  return aplicar(entrada, lerPedidoDeExclusao, excluirSobraDaLiberacao)
}
