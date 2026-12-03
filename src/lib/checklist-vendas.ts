import { sinalVisivel, type SinalChecklist } from '@/lib/checklist-pendencia'
import { liberadaParaLoja } from '@/lib/liberacao-gradual'
import { lojasOndeVale } from '@/lib/lojas-onde-vale'
import { CHAVE_PENDENCIAS_CHECKLIST } from '@/lib/liberacao-gradual-lista'

// A consulta devolve o sinal sem filtro. Só esta casca põe na linha o que o usuário pode ver.
export type VendaComSinalBruto = { lojaId: string; vendedorId: string; checklistSinalBruto: SinalChecklist }

export type VendaComChecklist<T extends VendaComSinalBruto> = Omit<T, 'checklistSinalBruto'> & {
  checklistSinal: SinalChecklist
  // Chave ligada na loja da venda: a tela só muda o layout do cartão com ela ligada.
  checklistLiberada: boolean
}

// Só o sinal sai daqui: as respostas da checklist ficam na consulta e não chegam ao navegador.
export async function checklistDasVendas<T extends VendaComSinalBruto>(
  usuario: { id: string; papel: string },
  vendas: readonly T[],
): Promise<VendaComChecklist<T>[]> {
  // A liberação vale pela loja da venda, não pelo grupo ativo da sessão (ADR-0022).
  const liberadas = await lojasOndeVale(vendas.map(v => v.lojaId), id => liberadaParaLoja(CHAVE_PENDENCIAS_CHECKLIST, id))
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
