/**
 * Núcleo puro do scripts/cifrar-credenciais.ts (#1041): quais colunas, em que situação está cada valor e o que gravar. Nada aqui
 * toca o banco (isso é do cifrar-credenciais-banco.ts), e nenhuma saída leva valor: só contagens e o nome tabela.coluna.
 */
import { cifrar, decifrar, pacoteCifrado } from '../../src/lib/cripto'

export type AcaoDaColuna = 'cifrar' | 'apagar'
/** `chave` é a coluna que identifica a linha no update; `reverte` diz se o `--reverter` mexe nela (ver a lista abaixo). */
export type ColunaCredencial = { tabela: string; coluna: string; chave: string; acao: AcaoDaColuna; reverte: boolean }
export type Situacao = 'vazio' | 'texto-puro' | 'cifrado-abre' | 'cifrado-nao-abre'
export type LinhaDaColuna = { id: string; valor: string | null }
/** `antigo` vai no where do update: linha que mudou durante o script fica como está. */
export type Passo = { id: string; antigo: string; novo: string | null }
export type Contagem = { total: number; comValor: number; textoPuro: number; cifradoAbre: number; cifradoNaoAbre: number }
export type StatusDaColuna = { coluna: ColunaCredencial; contagem: Contagem }

/**
 * A lista de colunas num lugar só. As de `cifrar` guardam segredo que o app abre com a CERT_MASTER_KEY; as de `apagar` são de
 * uma integração que não é mais usada e sai do código: o valor some em vez de ser cifrado. `reverte` marca só as colunas do Bling:
 * o rollback do código que as passou a cifrar precisa delas em texto puro, e só delas. A senha da fábrica já era cifrada antes
 * do script (#300) e o código antigo a lê assim; devolvê-la a texto puro rebaixaria o que já estava seguro.
 */
export const COLUNAS_CREDENCIAL: readonly ColunaCredencial[] = [
  { tabela: 'grupos', coluna: 'bling_client_secret', chave: 'id', acao: 'cifrar', reverte: true },
  { tabela: 'bling_config', coluna: 'access_token', chave: 'grupo_id', acao: 'cifrar', reverte: true },
  { tabela: 'bling_config', coluna: 'refresh_token', chave: 'grupo_id', acao: 'cifrar', reverte: true },
  { tabela: 'lojas', coluna: 'fabrica_senha', chave: 'id', acao: 'cifrar', reverte: false },
  { tabela: 'kommo_config', coluna: 'client_secret', chave: 'id', acao: 'apagar', reverte: false },
  { tabela: 'kommo_config', coluna: 'access_token', chave: 'id', acao: 'apagar', reverte: false },
  { tabela: 'kommo_config', coluna: 'refresh_token', chave: 'id', acao: 'apagar', reverte: false },
]

/** As colunas que o `--reverter` lê, confere e grava; as outras ficam fora de tudo (nem a recusa por "não abre" olha para elas). */
export const colunasParaReverter = (colunas: readonly ColunaCredencial[]): ColunaCredencial[] => colunas.filter(c => c.reverte)

export const nomeDaColuna = (c: ColunaCredencial): string => `${c.tabela}.${c.coluna}`
const falhaDeConferencia = (c: ColunaCredencial): Error => new Error(`Conferência falhou em ${nomeDaColuna(c)}; nada gravado`)

/**
 * A chave mestra é conferida uma vez, no topo de statusDoBanco e de converter (cifrar-credenciais-banco.ts), antes de ler qualquer
 * valor: sem ela, todo pacote cairia aqui em "não abre", e não é isso que está errado.
 */
export function situacaoDoValor(valor: string | null): Situacao {
  if (!valor) return 'vazio'
  if (!pacoteCifrado(valor)) return 'texto-puro'
  try {
    decifrar(valor)
    return 'cifrado-abre'
  } catch {
    return 'cifrado-nao-abre'
  }
}

export function contarColuna(linhas: LinhaDaColuna[]): Contagem {
  const c: Contagem = { total: linhas.length, comValor: 0, textoPuro: 0, cifradoAbre: 0, cifradoNaoAbre: 0 }
  for (const l of linhas) {
    const s = situacaoDoValor(l.valor)
    if (s === 'vazio') continue
    c.comValor++
    if (s === 'texto-puro') c.textoPuro++
    else if (s === 'cifrado-abre') c.cifradoAbre++
    else c.cifradoNaoAbre++
  }
  return c
}

/** O que o `--aplicar` grava: cifra o texto puro (coluna de cifrar) ou zera o valor (coluna de apagar). */
export function planejarAplicar(coluna: ColunaCredencial, linhas: LinhaDaColuna[]): Passo[] {
  const passos: Passo[] = []
  for (const { id, valor } of linhas) {
    if (!valor) continue
    if (coluna.acao === 'apagar') {
      passos.push({ id, antigo: valor, novo: null })
      continue
    }
    if (situacaoDoValor(valor) !== 'texto-puro') continue
    const novo = cifrar(valor)
    // Pacote que não volta ao mesmo valor não substitui o original.
    if (decifrar(novo).toString('utf8') !== valor) throw falhaDeConferencia(coluna)
    passos.push({ id, antigo: valor, novo })
  }
  return passos
}

/** O que o `--reverter` grava: o texto puro de volta no lugar do pacote, só nas colunas de `colunasParaReverter`. */
export function planejarReverter(coluna: ColunaCredencial, linhas: LinhaDaColuna[]): Passo[] {
  const passos: Passo[] = []
  for (const { id, valor } of linhas) {
    if (situacaoDoValor(valor) !== 'cifrado-abre') continue
    const novo = decifrar(valor as string).toString('utf8')
    // Texto que ainda parece pacote seria lido como cifrado depois: o valor guardado era um pacote dentro de outro.
    if (pacoteCifrado(novo)) throw falhaDeConferencia(coluna)
    passos.push({ id, antigo: valor as string, novo })
  }
  return passos
}

/**
 * Pacote que não abre numa coluna de cifrar é sinal de chave errada ou de ambiente trocado: converter por cima apagaria o
 * rastro do que existia. A coluna de apagar não decifra nada, então não entra.
 */
export function motivoDeRecusa(status: StatusDaColuna[]): string | null {
  const nao = status.filter(s => s.coluna.acao === 'cifrar' && s.contagem.cifradoNaoAbre > 0)
  if (!nao.length) return null
  const onde = nao.map(s => `${nomeDaColuna(s.coluna)} (${s.contagem.cifradoNaoAbre})`).join(', ')
  return `Recusado: valor cifrado que não abre com a CERT_MASTER_KEY atual em ${onde}. Chave errada ou ambiente trocado; nada foi gravado.`
}

export function linhasDoStatus(status: StatusDaColuna[]): string[] {
  return status.map(({ coluna, contagem: c }) => {
    const nome = nomeDaColuna(coluna)
    if (coluna.acao === 'apagar') return `${nome}: total ${c.total}, com valor ${c.comValor} (o --aplicar apaga)`
    return `${nome}: total ${c.total}, texto puro ${c.textoPuro}, cifrado que abre ${c.cifradoAbre}, cifrado que não abre ${c.cifradoNaoAbre}`
  })
}
