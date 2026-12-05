// Acesso do vendedor à NF de saída de uma venda (#535). Sem 'use server': a NF e o bloqueio da NF reusam a mesma decisão.

import { liberadaParaGrupo, liberadaParaLoja } from '@/lib/liberacao-gradual'
import { CHAVE_NF_SAIDA_VENDEDOR } from '@/lib/liberacao-gradual-lista'
import { grupoEmissorDaVenda } from '@/lib/notagateway/grupo-emissor'
import { recusaDaVendaParaVendedor, type RecusaDaVendaNf } from '@/lib/nf-saida-vendedor'
import { podeOperarNfSaida } from './papeis-nf-saida'

type UsuarioDaNf = { papel: string; emiteNfSaida: boolean; lojaId: string | null }

/** Admin passa como antes. O vendedor só na venda da própria loja, com a permissão e a função liberada (#535). */
export async function recusaDaVendaNf(
  usuario: UsuarioDaNf, venda: { lojaId: string }, grupoEmissorId: string | null,
): Promise<RecusaDaVendaNf | null> {
  if (podeOperarNfSaida(usuario.papel)) return null
  return recusaDaVendaParaVendedor({
    papel: usuario.papel, emiteNfSaida: usuario.emiteNfSaida, lojaDoUsuario: usuario.lojaId, lojaDaVenda: venda.lojaId,
    liberadaNaLoja: await liberadaParaLoja(CHAVE_NF_SAIDA_VENDEDOR, venda.lojaId),
    // O grupo que emite (moto de outro CNPJ, #552) também precisa da função liberada.
    liberadaNoEmissor: grupoEmissorId !== null && (await liberadaParaGrupo(CHAVE_NF_SAIDA_VENDEDOR, grupoEmissorId)),
  })
}

/** Grupo que emite a NF da venda (o da compra da moto, com a transferência entre grupos ligada: #552). */
export const grupoEmissorIdDaVenda = async (motoId: string, lojaId: string) =>
  (await grupoEmissorDaVenda(motoId, lojaId))?.grupoId ?? null
