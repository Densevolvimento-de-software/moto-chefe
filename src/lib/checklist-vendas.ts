import { sinalVisivel, type SinalChecklist } from '@/lib/checklist-pendencia'
import { liberadaParaLoja } from '@/lib/liberacao-gradual'

type VendaComSinal = { id: string; lojaId: string; vendedorId: string; checklistSinal: SinalChecklist }

// A liberação vale pela loja da venda, não pelo grupo ativo da sessão (ADR-0022).
async function lojasLiberadas(lojaIds: readonly string[]): Promise<ReadonlySet<string>> {
  const resultado = await Promise.all(lojaIds.map(async id => ((await liberadaParaLoja('pendencias_checklist', id)) ? id : null)))
  return new Set(resultado.filter((id): id is string => id !== null))
}

// Só o sinal sai daqui: as respostas da checklist ficam na consulta e não chegam ao navegador.
export async function checklistDasVendas<T extends VendaComSinal>(
  usuario: { id: string; papel: string },
  vendas: readonly T[],
): Promise<T[]> {
  const liberadas = await lojasLiberadas([...new Set(vendas.map(v => v.lojaId))])
  return vendas.map(v => ({
    ...v,
    checklistSinal: sinalVisivel({
      sinal: v.checklistSinal,
      papel: usuario.papel,
      usuarioId: usuario.id,
      vendedorId: v.vendedorId,
      liberada: liberadas.has(v.lojaId),
    }),
  }))
}
