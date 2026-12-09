'use server'

import { getUsuarioLogado } from '@/lib/auth'
import { contaDoGrupoAtivo } from '@/lib/grupo'
import { listarImportacoesDaLoja } from '@/lib/entrada-importacoes'

// Casca fina: a permissão da Entrada, a loja da Conta e o período ficam em listarImportacoesDaLoja.
export async function listarImportacoesEntrada(parametros: { lojaId: string; de: string; ate: string }) {
  const usuario = await getUsuarioLogado()
  const contaId = await contaDoGrupoAtivo(usuario)
  return listarImportacoesDaLoja(usuario, { ...parametros, contaId })
}
