// Quem pode ficar como vendedor no que se lança agora (#1046). A tela monta a lista por vendedoresParaLancar e o
// servidor confere pela mesma lista, para as duas não divergirem.
import { and, desc, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { grupos, reservas } from '@/lib/db/schema'
import { RecusaUsuario } from '@/lib/resultado-action'
import { listarUsuariosDoGrupo } from '@/lib/usuarios-do-grupo'
import { vendedorDaConta } from '@/lib/vendedor-da-conta'
import { vendedorDaVenda, vendedoresQuePodeEscolher } from '@/lib/vendedor-escolhido'

type QuemLanca = { id: string; papel: string; lojaId: string | null }
type PapeisQueVendem = NonNullable<Parameters<typeof listarUsuariosDoGrupo>[1]>['papeis']

/** As pessoas do grupo que quem lança pode escolher. Quem lança pode não estar nela: a tela o acrescenta. */
export async function vendedoresParaLancar(quemLanca: QuemLanca, grupoId: string, papeis: PapeisQueVendem) {
  const [[grupo], vendemNoGrupo] = await Promise.all([
    db.select({ deOutraLoja: grupos.auxAdmVendedorDeOutraLoja }).from(grupos).where(eq(grupos.id, grupoId)).limit(1),
    listarUsuariosDoGrupo(grupoId, { papeis }),
  ])
  return vendedoresQuePodeEscolher(quemLanca, vendemNoGrupo, grupo?.deOutraLoja ?? false)
}

// O servidor lê a reserva: o pedido não diz que é uma. A Conta continua conferida, como na edição.
// Há moto com mais de uma reserva ativa: vale a mais nova, a mesma que a tela traz (queries/motos).
async function ehOVendedorDaReserva(vendedorId: string, moto: { id: string; lojaId: string }, grupoLiberado: string | null) {
  const [reserva] = await db.select({ vendedorId: reservas.vendedorId }).from(reservas)
    .where(and(eq(reservas.motoId, moto.id), eq(reservas.status, 'ativa'))).orderBy(desc(reservas.criadoEm)).limit(1)
  return reserva?.vendedorId === vendedorId && vendedorDaConta(vendedorId, moto.lojaId, grupoLiberado)
}

/**
 * Em nome de quem o lançamento sai, já conferido. Recusa quem a lista não traz, com a mesma frase para pessoa de
 * outra loja, de outra Conta e id inexistente.
 *
 * `motoVendida` só vai em quem VENDE (venda e pedido de aprovação): a reserva já gravada no nome de alguém fora
 * da lista (outra loja, desativado) se efetiva mantendo o nome. Reservar não a passa.
 */
export async function vendedorDoLancamento(
  usuario: QuemLanca & { grupoLiberado: string | null },
  escolhido: string | null | undefined,
  { grupoId, papeis, motoVendida }: { grupoId: string; papeis: PapeisQueVendem; motoVendida?: { id: string; lojaId: string } },
): Promise<string> {
  const vendedorId = vendedorDaVenda(usuario, escolhido)
  if (vendedorId === usuario.id) return vendedorId
  const podeEscolher = await vendedoresParaLancar(usuario, grupoId, papeis)
  if (podeEscolher.some(p => p.id === vendedorId)) return vendedorId
  if (motoVendida && await ehOVendedorDaReserva(vendedorId, motoVendida, usuario.grupoLiberado)) return vendedorId
  throw new RecusaUsuario('Vendedor não encontrado')
}
