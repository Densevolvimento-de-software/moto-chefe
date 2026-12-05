import { getGrupoAtivo, listarLojaIdsDoGrupoAtivo, listarLojasDaVisao } from '@/lib/grupo'
import { filtroDeLoja, type LinhaDaLoja } from '@/lib/lojas-dos-grupos-visiveis'
import { lojasDosGrupos } from '@/lib/queries/lojas-dos-grupos'
import { ehAdminDeLojas } from '@/lib/vendas-relatorio'

type Usuario = { papel: string; lojaId: string | null; gruposAcesso: string[] | null; contaId: string | null }

// Tela de lojas a partir das linhas visíveis e do escopo: a escolha da URL passa por filtroDeLoja (#463). Pura: a
// tela e os testes que montam a lista chamam esta mesma função. O escopo da tela são só as opções ativas: é ele que
// "Todas as lojas" usa na lista, na busca e nas cores (loja inativa não entra, decisão do Luis, 04/12).
export function telaDoShowroom(linhas: LinhaDaLoja[], escopo: string[], pedidas: string[]) {
  const filtro = filtroDeLoja(linhas, escopo, pedidas)
  return { lojas: linhas, opcoes: filtro.opcoes, escopo: filtro.opcoes.map(o => o.id), escolhidas: filtro.escolhidas }
}

// Lojas da tela de Estoque e da sua impressão: uma regra só (filtroDeLoja, #463), para o papel sair com o que a
// pessoa vê. Admin segue a visão de grupos (admin_geral fica no grupo ativo, visaoSoDoGrupoAtivo); os outros
// papéis, as lojas do grupo ativo. A lista do filtro e a escolha da URL saem daqui: só lojas ativas viram opção.
export async function lojasDaTelaDoShowroom(usuario: Usuario, pedidas: string[]) {
  const { linhas, escopo, idsDoGrupoAtivo } = await lojasDoEscopoDaTela(usuario)
  return { ...telaDoShowroom(linhas, escopo, pedidas), idsDoGrupoAtivo }
}

// A divisão admin e não-admin difere de vendas-escopo.ts de propósito: lá o não-admin fica só na própria loja
// (lojasPermitidas); aqui ele escolhe qualquer loja do grupo ativo.
async function lojasDoEscopoDaTela(usuario: Usuario): Promise<{ linhas: LinhaDaLoja[]; escopo: string[]; idsDoGrupoAtivo: string[] }> {
  if (ehAdminDeLojas(usuario.papel)) {
    const [linhas, idsDoGrupoAtivo] = await Promise.all([
      listarLojasDaVisao(usuario, { incluirInativas: true }),
      listarLojaIdsDoGrupoAtivo(usuario),
    ])
    return { linhas, escopo: linhas.map(l => l.id), idsDoGrupoAtivo }
  }
  const grupo = await getGrupoAtivo(usuario)
  // A Conta é a do grupo que a sessão autorizou: no grupo liberado (ADR-0019) é a Conta dona dele, não a do usuário.
  const linhas = await lojasDosGrupos([grupo.id], { incluirInativas: true, contaId: grupo.contaId })
  const ids = linhas.map(l => l.id)
  return { linhas, escopo: ids, idsDoGrupoAtivo: ids }
}
