'use server'
// Actions das metas individuais (#442). Login e papel vêm do servidor; o grupo é o ativo da sessão, validado
// por getGrupoAtivo. O pedido do navegador passa por lerPedidoDeMeta, que só copia usuário, ano, mês e valor.
import { getUsuarioLogado, temPapel } from '@/lib/auth'
import { getGrupoAtivo, UsuarioSemGrupo } from '@/lib/grupo'
import { grupoTemMetasIndividuais } from '@/lib/metas-individuais-opcao-banco'
import {
  ehVendedorDoGrupo, gravarLoteDeMetas, gravarMetaIndividual, idsDosVendedoresDoGrupo, linhaDoVendedorNoMes, linhasDoMesDoGrupo,
} from '@/lib/metas-individuais-banco'
import {
  lerMes, lerPedidoDeMeta, MENSAGEM_VENDEDOR_NAO_ENCONTRADO, podeDefinirMetas, ROTA_DEFINIR_METAS_INDIVIDUAIS, type LinhaDaMeta,
} from '@/lib/metas-individuais'
import { conferirVendedoresDoLote, lerLoteDeMetas } from '@/lib/metas-individuais-lote'
import { podeAcessarComLiberacao } from '@/lib/navegacao-servidor'
import { acao, RecusaUsuario, type ResultadoAction } from '@/lib/resultado-action'

const MENSAGEM_SEM_PERMISSAO = 'Sem permissão'
const MENSAGEM_OPCAO_DESLIGADA = 'As metas individuais não estão ligadas para este grupo'

// Usuário sem grupo enxerga a função desligada (como em liberadaNaSessao); outra falha continua estourando.
async function grupoDoUsuario(usuario: Parameters<typeof getGrupoAtivo>[0]) {
  try {
    return await getGrupoAtivo(usuario)
  } catch (e) {
    if (e instanceof UsuarioSemGrupo) return null
    throw e
  }
}

export type MetasDoMes = { ligada: boolean; linhas: LinhaDaMeta[] }

export async function salvarMetaIndividualAction(entrada: unknown): Promise<ResultadoAction> {
  return acao(async () => {
    const usuario = await getUsuarioLogado()
    if (!podeDefinirMetas(usuario.papel)) throw new RecusaUsuario(MENSAGEM_SEM_PERMISSAO)
    const leitura = lerPedidoDeMeta(entrada)
    if (!leitura.ok) throw new RecusaUsuario(leitura.erro)
    const grupo = await grupoDoUsuario(usuario)
    if (!grupo || !(await grupoTemMetasIndividuais(grupo.id))) throw new RecusaUsuario(MENSAGEM_OPCAO_DESLIGADA)
    if (!(await ehVendedorDoGrupo(grupo.id, leitura.pedido.usuarioId))) throw new RecusaUsuario(MENSAGEM_VENDEDOR_NAO_ENCONTRADO)
    await gravarMetaIndividual(grupo.id, usuario.id, leitura.pedido)
  })
}

/**
 * Quem define vê todos os vendedores do grupo. O vendedor vê só a própria linha. Os outros papéis não leem.
 * Com a opção desligada, a resposta é vazia e `ligada: false`: a tela sabe que a função não existe para o grupo.
 */
export async function metasIndividuaisDoMesAction(ano: unknown, mes: unknown): Promise<ResultadoAction<MetasDoMes>> {
  return acao(async () => {
    const usuario = await getUsuarioLogado()
    const definidor = podeDefinirMetas(usuario.papel)
    if (!definidor && !temPapel(usuario, 'vendedor')) throw new RecusaUsuario(MENSAGEM_SEM_PERMISSAO)
    const mesLido = lerMes(ano, mes)
    if (!mesLido.ok) throw new RecusaUsuario(mesLido.erro)
    const grupo = await grupoDoUsuario(usuario)
    if (!grupo || !(await grupoTemMetasIndividuais(grupo.id))) return { ligada: false, linhas: [] }
    if (definidor) return { ligada: true, linhas: await linhasDoMesDoGrupo(grupo.id, mesLido.ano, mesLido.mes) }
    const linha = await linhaDoVendedorNoMes(grupo.id, usuario.id, mesLido.ano, mesLido.mes)
    return { ligada: true, linhas: linha ? [linha] : [] }
  })
}

/**
 * Salva o mês inteiro da tela (#443): cada vendedor com o valor da linha (vazio ou zero apaga). Tudo ou nada:
 * uma linha recusada impede as outras. Papel e opção do grupo conferidos antes de ler o lote.
 */
export async function salvarMetasIndividuaisDoMesAction(ano: unknown, mes: unknown, linhas: unknown): Promise<ResultadoAction> {
  return acao(async () => {
    const usuario = await getUsuarioLogado()
    const grupo = await grupoDoUsuario(usuario)
    if (!grupo || !(await grupoTemMetasIndividuais(grupo.id))) throw new RecusaUsuario(MENSAGEM_OPCAO_DESLIGADA)
    // Mesma decisão da página e do menu: item, papel, modulosBloqueados e papeisExtras saem de um ponto só.
    if (!(await podeAcessarComLiberacao(usuario, ROTA_DEFINIR_METAS_INDIVIDUAIS))) throw new RecusaUsuario(MENSAGEM_SEM_PERMISSAO)
    const lote = lerLoteDeMetas(ano, mes, linhas)
    if (!lote.ok) throw new RecusaUsuario(lote.erro)
    const conferido = conferirVendedoresDoLote(lote.pedidos, await idsDosVendedoresDoGrupo(grupo.id))
    if (!conferido.ok) throw new RecusaUsuario(conferido.erro)
    await gravarLoteDeMetas(grupo.id, usuario.id, lote.pedidos)
  })
}
