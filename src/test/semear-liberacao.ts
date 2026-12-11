import { sql } from 'drizzle-orm'
import type { ChaveLiberacao, EstadoLiberacao } from '@/lib/liberacao-gradual-lista'
import type { Executor } from './semear-conta'
import { travaSegura } from './trava-liberacao-de-teste'

/**
 * Único lugar dos testes de banco que grava ou apaga Liberação gradual. Não importa `@/lib/db` (a URL do banco só
 * vale depois do `before`) e recusa gravar sem a trava de `travarChaveDeTeste()`: os arquivos do `test:db` rodam em
 * paralelo no mesmo banco e dividem as linhas da liberação.
 */

/** Chave dos testes do mecanismo: é a da primeira função real. Sair da lista quebra o type-check aqui. */
export const CHAVE_DOS_TESTES: ChaveLiberacao = 'despesas_conta_outro_cnpj'

const exigirTrava = () => {
  if (!travaSegura()) throw new Error('segure travarChaveDeTeste() antes de gravar liberação no banco de teste')
}

// A memória de 30 s do servidor guardaria o estado de antes: o import é dinâmico porque o módulo abre o banco ao carregar.
const zerarMemoria = async () => (await import('@/lib/liberacao-gradual')).zerarMemoriaDasLiberacoes()

/** `chave` aceita texto: as sobras dos testes de exclusão são chaves que já não estão na lista. */
export async function ligarLiberacao(
  tx: Executor,
  chave: string,
  estado: EstadoLiberacao,
  grupoIds: readonly string[] = [],
  { desdeHaDias = 0, semZerarMemoria = false }: { desdeHaDias?: number; semZerarMemoria?: boolean } = {},
) {
  exigirTrava()
  await tx.execute(sql`insert into liberacoes_gradual (chave, estado, desde) values (${chave}, ${estado}, now() - make_interval(days => ${desdeHaDias}))
    on conflict (chave) do update set estado = excluded.estado, desde = excluded.desde`)
  await tx.execute(sql`delete from liberacoes_gradual_grupos where chave = ${chave}`)
  for (const grupoId of grupoIds) await tx.execute(sql`insert into liberacoes_gradual_grupos (chave, grupo_id) values (${chave}, ${grupoId})`)
  // Só o teste da própria memória de 30 s precisa gravar por baixo dela, como um outro servidor faria.
  if (!semZerarMemoria) await zerarMemoria()
}

/** Desmarca um grupo, como a tela faz em 'escolhidos': os outros seguem e o `desde` não anda. Regravar a lista pelo `ligarLiberacao` mexeria no `desde` e apagaria os grupos marcados por outro arquivo do banco de teste. */
export async function desmarcarGrupoDaLiberacao(tx: Executor, chave: string, grupoId: string) {
  exigirTrava()
  await tx.execute(sql`delete from liberacoes_gradual_grupos where chave = ${chave} and grupo_id = ${grupoId}`)
  await zerarMemoria()
}

/** Sem linha vale desligada; os grupos marcados saem junto (cascade). */
export async function desligarLiberacao(tx: Executor, ...chaves: string[]) {
  exigirTrava()
  for (const chave of chaves) await tx.execute(sql`delete from liberacoes_gradual where chave = ${chave}`)
  await zerarMemoria()
}

/** Apaga as sobras de um arquivo de teste pelo prefixo de chave que só ele usa (`like`, como os testes já faziam). */
export async function desligarLiberacoesComPrefixo(tx: Executor, prefixo: string) {
  exigirTrava()
  await tx.execute(sql`delete from liberacoes_gradual where chave like ${prefixo + '%'}`)
  await zerarMemoria()
}
