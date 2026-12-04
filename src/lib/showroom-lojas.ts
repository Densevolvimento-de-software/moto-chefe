import { getGrupoAtivo, listarLojaIdsDoGrupoAtivo, listarLojasDaVisao, listarLojasDoGrupoAtivo } from '@/lib/grupo'
import { rotularLojasDosGrupos, type LinhaDaLoja } from '@/lib/lojas-dos-grupos-visiveis'
import { ehAdminDeLojas } from '@/lib/vendas-relatorio'

type Usuario = Parameters<typeof listarLojasDoGrupoAtivo>[0]

// Lojas da tela de Estoque e da sua impressão: uma função só, para o papel sair com o que a pessoa vê.
// Admin (ehAdminDeLojas) segue a visão de grupos, e o admin_geral fica só no grupo ativo (visaoSoDoGrupoAtivo);
// os outros papéis ficam no grupo ativo.
// Opções do filtro de loja da tela (ativas, com o grupo quando há mais de um): a impressão usa as mesmas.
const opcoesDaTela = (lojas: Omit<LinhaDaLoja, 'cidade'>[]) => rotularLojasDosGrupos(lojas.filter(l => l.ativa))

export async function lojasDaTelaDoShowroom(usuario: Usuario): Promise<{ lojas: Omit<LinhaDaLoja, 'cidade'>[]; opcoes: { id: string; nome: string }[]; ids: string[]; idsDoGrupoAtivo: string[] }> {
  if (ehAdminDeLojas(usuario.papel)) {
    const [lojas, idsDoGrupoAtivo] = await Promise.all([
      listarLojasDaVisao(usuario, { incluirInativas: true }),
      listarLojaIdsDoGrupoAtivo(usuario),
    ])
    return { lojas, opcoes: opcoesDaTela(lojas), ids: lojas.map(l => l.id), idsDoGrupoAtivo }
  }
  const [grupo, lojasDoGrupo] = await Promise.all([
    getGrupoAtivo(usuario),
    listarLojasDoGrupoAtivo(usuario, { somenteAtivas: false }),
  ])
  const lojas = lojasDoGrupo.map(l => ({ ...l, grupoNome: grupo.nome }))
  const ids = lojas.map(l => l.id)
  return { lojas, opcoes: opcoesDaTela(lojas), ids, idsDoGrupoAtivo: ids }
}
