import { sinalVisivel, type SinalChecklist } from '@/lib/checklist-pendencia'
import { liberadaParaLoja } from '@/lib/liberacao-gradual'

// A consulta devolve o sinal sem filtro. Só esta casca põe na linha o que o usuário pode ver.
export type VendaComSinalBruto = { lojaId: string; vendedorId: string; checklistSinalBruto: SinalChecklist }

export type VendaComChecklist<T extends VendaComSinalBruto> = Omit<T, 'checklistSinalBruto'> & {
  checklistSinal: SinalChecklist
  // Chave ligada na loja da venda: a tela só muda o layout do cartão com ela ligada.
  checklistLiberada: boolean
}

// A liberação vale pela loja da venda, não pelo grupo ativo da sessão (ADR-0022).
async function lojasLiberadas(lojaIds: readonly string[]): Promise<ReadonlySet<string>> {
  const resultado = await Promise.all(lojaIds.map(async id => ((await liberadaParaLoja('pendencias_checklist', id)) ? id : null)))
  return new Set(resultado.filter((id): id is string => id !== null))
}

// Só o sinal sai daqui: as respostas da checklist ficam na consulta e não chegam ao navegador.
export async function checklistDasVendas<T extends VendaComSinalBruto>(
  usuario: { id: string; papel: string },
  vendas: readonly T[],
): Promise<VendaComChecklist<T>[]> {
  const liberadas = await lojasLiberadas([...new Set(vendas.map(v => v.lojaId))])
  return vendas.map(({ checklistSinalBruto, ...v }) => ({
    ...v,
    checklistSinal: sinalVisivel({
      sinal: checklistSinalBruto,
      papel: usuario.papel,
      usuarioId: usuario.id,
      vendedorId: v.vendedorId,
      liberada: liberadas.has(v.lojaId),
    }),
    checklistLiberada: liberadas.has(v.lojaId),
  }))
}
