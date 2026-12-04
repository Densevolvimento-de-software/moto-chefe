// Leitura e gravação da opção "metas individuais" do grupo (#441). Quem grava confere o papel antes
// (exigirAdminGeral, na action). Gravação e log saem na mesma transação; o `ne` na condição faz um
// clique duplo gravar e registrar uma vez só.
import { and, asc, eq, ne } from 'drizzle-orm'
import { db } from '@/lib/db'
import { contas, formaComissaoGrupo, grupos } from '@/lib/db/schema'
import type { FormaComissao, LinhaDeForma } from '@/lib/comissao-forma'
import { registrarAcaoSensivel } from '@/lib/log-acoes'
import type { ResultadoAction } from '@/lib/resultado-action'
import { grupoAtivoDeContaAtiva } from '@/lib/grupo-ativo'
import { MENSAGEM_GRUPO_NAO_ENCONTRADO, type PedidoDeOpcao } from '@/lib/metas-individuais-opcao'
import type { GrupoNaTela } from '@/lib/metas-individuais-opcao-tela'

type Leitor = Pick<typeof db, 'select'>
type Escritor = Pick<typeof db, 'select' | 'update' | 'transaction'>

// A opção de um grupo. Quem chama passa o grupo da sessão ou do registro, nunca um id do navegador sem conferir.
export async function grupoTemMetasIndividuais(grupoId: string, exec: Leitor = db): Promise<boolean> {
  const [linha] = await exec.select({ ligada: grupos.metasIndividuaisLigadas }).from(grupos)
    .where(eq(grupos.id, grupoId)).limit(1)
  return linha?.ligada ?? false
}

// Trava o grupo até o fim da transação: a gravação e o log saem juntos, e duas mudanças do mesmo grupo entram em fila.
// `no key update` (e não `update`) para não segurar quem só referencia o grupo, como a forma da comissão.
// Só grupo ativo de Conta ativa; fora disso quem chama responde a frase de grupo inexistente.
export async function grupoParaGravar(exec: Leitor, grupoId: string) {
  const [alvo] = await exec.select({ nome: grupos.nome }).from(grupos)
    .innerJoin(contas, eq(contas.id, grupos.contaId))
    .where(and(eq(grupos.id, grupoId), grupoAtivoDeContaAtiva()))
    .for('no key update', { of: grupos })
    .limit(1)
  return alvo ?? null
}

// Opções ligadas ou desligadas do grupo. A coluna e o nome no log saem daqui, para todas gravarem do mesmo jeito.
export type OpcaoDoGrupo = 'metas_individuais' | 'simulador_comissao'

const valorDaOpcao = (opcao: OpcaoDoGrupo, ligada: boolean) =>
  opcao === 'metas_individuais' ? { metasIndividuaisLigadas: ligada } : { simuladorComissaoLigado: ligada }

const colunaDaOpcao = (opcao: OpcaoDoGrupo) =>
  opcao === 'metas_individuais' ? grupos.metasIndividuaisLigadas : grupos.simuladorComissaoLigado

// Clique duplo: o `ne` na condição faz a segunda gravação não mexer nem registrar o log de novo.
export async function gravarOpcaoDoGrupo(
  adminId: string,
  opcao: OpcaoDoGrupo,
  pedido: { grupoId: string; ligada: boolean },
  exec: Escritor = db,
): Promise<ResultadoAction> {
  return exec.transaction(async tx => {
    const alvo = await grupoParaGravar(tx, pedido.grupoId)
    if (!alvo) return { ok: false, erro: MENSAGEM_GRUPO_NAO_ENCONTRADO }
    const [trocado] = await tx.update(grupos).set(valorDaOpcao(opcao, pedido.ligada))
      .where(and(eq(grupos.id, pedido.grupoId), ne(colunaDaOpcao(opcao), pedido.ligada)))
      .returning({ id: grupos.id })
    if (!trocado) return { ok: true, dados: undefined }
    await registrarAcaoSensivel({
      tipo: 'opcao_grupo_alterada', usuarioId: adminId, grupoId: pedido.grupoId,
      detalhe: { opcao, grupoId: pedido.grupoId, grupoNome: alvo.nome, de: !pedido.ligada, para: pedido.ligada },
    }, tx)
    return { ok: true, dados: undefined }
  })
}

export const gravarOpcaoMetasIndividuais = (adminId: string, pedido: PedidoDeOpcao, exec: Escritor = db): Promise<ResultadoAction> =>
  gravarOpcaoDoGrupo(adminId, 'metas_individuais', pedido, exec)

export type GrupoComFormas = GrupoNaTela & { simuladorLigado: boolean; linhas: LinhaDeForma[] }

type LinhaDaConsulta = {
  id: string
  nome: string
  contaNome: string
  ligada: boolean
  simuladorLigado: boolean
  vigenciaInicio: string | null
  forma: string | null
}

// Uma linha de consulta por grupo e mês de forma (o grupo sem forma vem com nulo). Sai um grupo por id, com as suas linhas.
export function agruparGrupos(rows: LinhaDaConsulta[]): GrupoComFormas[] {
  const ids = [...new Set(rows.map(r => r.id))]
  return ids.map(id => {
    const doGrupo = rows.filter(r => r.id === id)
    const { nome, contaNome, ligada, simuladorLigado } = doGrupo[0]
    return {
      id, nome, contaNome, ligada, simuladorLigado,
      linhas: doGrupo.flatMap(r => (r.vigenciaInicio && r.forma
        ? [{ vigenciaInicio: r.vigenciaInicio, forma: r.forma as FormaComissao }]
        : [])),
    }
  })
}

// Os grupos da tela Metas e comissão: ativos e de Conta ativa, de todas as Contas (a tela é da plataforma).
// Uma consulta só: a lista de grupos e as formas de cada um saem da mesma leitura, sem juntar duas por id.
export async function listarGruposComMetasIndividuais(exec: Leitor = db): Promise<GrupoComFormas[]> {
  const rows = await exec.select({
    id: grupos.id,
    nome: grupos.nome,
    contaNome: contas.nome,
    ligada: grupos.metasIndividuaisLigadas,
    simuladorLigado: grupos.simuladorComissaoLigado,
    vigenciaInicio: formaComissaoGrupo.vigenciaInicio,
    forma: formaComissaoGrupo.forma,
  }).from(grupos)
    .innerJoin(contas, eq(contas.id, grupos.contaId))
    .leftJoin(formaComissaoGrupo, eq(formaComissaoGrupo.grupoId, grupos.id))
    .where(grupoAtivoDeContaAtiva())
    .orderBy(asc(contas.nome), asc(grupos.nome), asc(formaComissaoGrupo.vigenciaInicio))
  return agruparGrupos(rows)
}
