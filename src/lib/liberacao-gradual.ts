import { eq } from 'drizzle-orm'
import { db } from './db'
import { grupos, liberacoesGradual, liberacoesGradualGrupos, lojas } from './db/schema'
import type { ChaveLiberacao } from './liberacao-gradual-lista'
import { liberadaNoGrupo, montarLinhas, type LinhaLiberacao } from './liberacao-gradual-regra'

// Quanto tempo a leitura fica na memória do processo. Ligar ou desligar vale em até esse tempo.
export const JANELA_LIBERACOES_MS = 30_000

type Executor = Pick<typeof db, 'select'>
type Foto = { lidaEm: number; linhas: ReadonlyMap<ChaveLiberacao, LinhaLiberacao> }

// Única escrita de estado do módulo: a última leitura. A gravação da #364 zera com zerarMemoriaDasLiberacoes().
const memoria: { geracao: number; foto: Foto | null } = { geracao: 0, foto: null }

async function lerDoBanco(exec: Executor, agora: number): Promise<Foto> {
  // Uma consulta só: estado e grupos vêm do mesmo instante, nunca de antes e depois de um commit.
  const linhas = await exec.select({
    chave: liberacoesGradual.chave,
    estado: liberacoesGradual.estado,
    grupoId: liberacoesGradualGrupos.grupoId,
  }).from(liberacoesGradual)
    .leftJoin(liberacoesGradualGrupos, eq(liberacoesGradualGrupos.chave, liberacoesGradual.chave))
  return { lidaEm: agora, linhas: montarLinhas(linhas) }
}

async function fotoAtual(exec: Executor, agora: number): Promise<Foto> {
  const atual = memoria.foto
  if (atual && agora - atual.lidaEm < JANELA_LIBERACOES_MS) return atual
  const geracao = memoria.geracao
  const nova = await lerDoBanco(exec, agora)
  // Se o zerar rodou durante a leitura, a foto dela já nasce velha: não volta para a memória.
  if (memoria.geracao === geracao) memoria.foto = nova
  return nova
}

export async function liberadaParaGrupo(chave: ChaveLiberacao, grupoId: string, agora = Date.now(), exec: Executor = db): Promise<boolean> {
  const foto = await fotoAtual(exec, agora)
  return liberadaNoGrupo(foto.linhas.get(chave), grupoId)
}

// Ação sobre registro (venda, OS, peça): decide pelo grupo da loja do registro, não pelo grupo da sessão.
export async function liberadaParaLoja(chave: ChaveLiberacao, lojaId: string, agora = Date.now(), exec: Executor = db): Promise<boolean> {
  const [linha] = await exec.select({ grupoId: grupos.id }).from(lojas)
    .innerJoin(grupos, eq(grupos.id, lojas.grupoId))
    .where(eq(lojas.id, lojaId))
    .limit(1)
  if (!linha) return false
  return liberadaParaGrupo(chave, linha.grupoId, agora, exec)
}

export function zerarMemoriaDasLiberacoes(): void {
  memoria.geracao += 1
  memoria.foto = null
}
