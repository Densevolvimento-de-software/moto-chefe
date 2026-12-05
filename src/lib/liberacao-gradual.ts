import { eq } from 'drizzle-orm'
import { db } from './db'
import { liberacoesGradual, liberacoesGradualGrupos, lojas } from './db/schema'
import type { ChaveLiberacao } from './liberacao-gradual-lista'
import { lojasOndeVale } from './lojas-onde-vale'
import { JANELA_LIBERACOES_MS, liberadaNoGrupo, montarLinhas, type LinhaDoBanco, type LinhaLiberacao } from './liberacao-gradual-regra'

export { JANELA_LIBERACOES_MS }

type Foto = { lidaEm: number; linhas: ReadonlyMap<ChaveLiberacao, LinhaLiberacao> }

// Única escrita de estado do módulo: a última leitura. A gravação da #364 zera com zerarMemoriaDasLiberacoes().
const memoria: { geracao: number; foto: Foto | null } = { geracao: 0, foto: null }

export type LinhaDoBancoComDesde = LinhaDoBanco & { desde: Date }

// Uma consulta só: estado, "desde" e grupos vêm do mesmo instante, nunca de antes e depois de um commit. Traz também as
// chaves que a lista do código já não tem (a tela mostra como "saíram daqui"); quem decide usa lerLinhas, que as ignora.
// O leitor entra para a gravação da #364 reler a chave dentro da transação dela; a memória nunca recebe isso.
export async function lerLinhasDoBanco(leitor: Pick<typeof db, 'select'>, chave?: ChaveLiberacao): Promise<LinhaDoBancoComDesde[]> {
  return leitor.select({
    chave: liberacoesGradual.chave,
    estado: liberacoesGradual.estado,
    desde: liberacoesGradual.desde,
    grupoId: liberacoesGradualGrupos.grupoId,
  }).from(liberacoesGradual)
    .leftJoin(liberacoesGradualGrupos, eq(liberacoesGradualGrupos.chave, liberacoesGradual.chave))
    .where(chave ? eq(liberacoesGradual.chave, chave) : undefined)
}

export async function lerLinhas(leitor: Pick<typeof db, 'select'>, chave?: ChaveLiberacao) {
  return montarLinhas(await lerLinhasDoBanco(leitor, chave))
}

// Sempre o db: a foto vai para a memória do processo, então não pode vir de transação sem commit.
async function lerDoBanco(agora: number): Promise<Foto> {
  return { lidaEm: agora, linhas: await lerLinhas(db) }
}

async function fotoAtual(agora: number): Promise<Foto> {
  const atual = memoria.foto
  if (atual && Math.abs(agora - atual.lidaEm) < JANELA_LIBERACOES_MS) return atual
  const geracao = memoria.geracao
  const nova = await lerDoBanco(agora)
  // Se o zerar rodou durante a leitura, a foto dela já nasce velha: não volta para a memória.
  if (memoria.geracao === geracao) memoria.foto = nova
  return nova
}

export async function liberadaParaGrupo(chave: ChaveLiberacao, grupoId: string, agora = Date.now()): Promise<boolean> {
  const foto = await fotoAtual(agora)
  return liberadaNoGrupo(foto.linhas.get(chave), grupoId)
}

// Ação sobre registro (venda, OS, peça): decide pelo grupo da loja do registro, não pelo grupo da sessão.
export async function liberadaParaLoja(chave: ChaveLiberacao, lojaId: string, agora = Date.now()): Promise<boolean> {
  const [linha] = await db.select({ grupoId: lojas.grupoId }).from(lojas)
    .where(eq(lojas.id, lojaId))
    .limit(1)
  if (!linha) return false
  return liberadaParaGrupo(chave, linha.grupoId, agora)
}

export function zerarMemoriaDasLiberacoes(): void {
  memoria.geracao += 1
  memoria.foto = null
}

/** Lojas (das dadas) em que a liberação da chave vale: uma consulta por loja distinta. */
export function lojasOndeChaveVale(chave: ChaveLiberacao, lojaIds: string[]): Promise<Set<string>> {
  return lojasOndeVale(lojaIds, id => liberadaParaLoja(chave, id))
}
