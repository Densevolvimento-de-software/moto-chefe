// Casca do card da meta do vendedor (#444): lê a meta e o já vendido do próprio vendedor no grupo ativo e
// devolve o card, ou null. Quem é vendedor sai da lista do grupo (linhaDoVendedorNoMes), a mesma regra da
// tela de metas, então gestor sem papel vendedor não recebe card. O grupo chega validado pela página.
import { linhaDoVendedorNoMes } from '@/lib/metas-individuais-banco'
import { grupoTemMetasIndividuais } from '@/lib/metas-individuais-opcao-banco'
import { montarCardMeta, type CardMeta } from '@/lib/meta-vendedor-card'

export async function cardDoVendedorNoMes(grupoId: string, usuarioId: string, ano: number, mes: number, dia: number): Promise<CardMeta | null> {
  if (!(await grupoTemMetasIndividuais(grupoId))) return null
  const linha = await linhaDoVendedorNoMes(grupoId, usuarioId, ano, mes)
  if (!linha) return null
  return montarCardMeta({ meta: linha.meta, vendido: linha.vendido, ano, mes, dia })
}
