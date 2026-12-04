import { getGrupoAtivo, listarLojaIdsDoGrupoAtivo, listarLojasDaVisao, listarLojasDoGrupoAtivo } from '@/lib/grupo'

type Usuario = Parameters<typeof listarLojasDoGrupoAtivo>[0]

// Lojas da tela de Estoque e da sua impressão: uma função só, para o papel sair com o que a pessoa vê.
// Admin (admin_geral, admin_socio) segue as lojas da visão da Conta; os outros papéis ficam no grupo ativo.
const ADMINS = ['admin_geral', 'admin_socio']

export type LojaDaTela = { id: string; nome: string; grupoId: string; grupoNome: string; ativa: boolean }

export async function lojasDaTelaDoShowroom(usuario: Usuario): Promise<{ lojas: LojaDaTela[]; ids: string[]; idsDoGrupoAtivo: string[] }> {
  if (ADMINS.includes(usuario.papel)) {
    const [lojas, idsDoGrupoAtivo] = await Promise.all([
      listarLojasDaVisao(usuario, { incluirInativas: true }),
      listarLojaIdsDoGrupoAtivo(usuario),
    ])
    return { lojas, ids: lojas.map(l => l.id), idsDoGrupoAtivo }
  }
  const [grupo, lojasDoGrupo] = await Promise.all([
    getGrupoAtivo(usuario),
    listarLojasDoGrupoAtivo(usuario, { somenteAtivas: false }),
  ])
  const lojas = lojasDoGrupo.map(l => ({ ...l, grupoNome: grupo.nome }))
  const ids = lojas.map(l => l.id)
  return { lojas, ids, idsDoGrupoAtivo: ids }
}
