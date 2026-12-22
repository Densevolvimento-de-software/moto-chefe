// Open Finance por conta (#634, ADR-0028): a resposta do mcp.ai vira as linhas a guardar em open_finance_contas e diz quais
// contas guardadas sumiram dela. Regra pura: sem banco, sem rede e sem data atual (a hora da leitura é da casca).
import { soDigitosDoc } from './documento'
import { nomeDaConta, type ContaDaUrl } from './mcpai'

export type TipoDaConta = 'corrente' | 'poupanca' | 'cartao'

export type LinhaLida = {
  contaMcpai: string
  banco: string
  tipo: TipoDaConta
  final: string | null
  titularDocumento: string | null
  // A conexão (item_id) da conta no mcp.ai: a regra de hoje do PIX libera todas as correntes dela pelo id (Editar grupo).
  itemMcpai: string | null
  // Vazio com `false` é "não informado": a casca mantém o titular guardado. Com `true` a conexão do cartão tem dois titulares:
  // a casca apaga o guardado, porque titular errado é pior que vazio (a trava entre Redes decidiria pelo CNPJ errado).
  titularEmConflito: boolean
}

export type LeituraDasContas =
  | { situacao: 'lida'; linhas: LinhaLida[] }
  // O mcp.ai respondeu sem nenhuma conta BANCÁRIA (teste grátis vencido responde assim, sem erro), mesmo que traga cartões:
  // sem a lista de contas não dá para saber o que sumiu, então não há o que guardar nem quem riscar.
  | { situacao: 'sem_contas' }
  // Conta sem id, ou com espaço no id: o banco recusa (0249), então a leitura inteira conta como falha.
  | { situacao: 'invalida' }

const idValido = (id: unknown): id is string => typeof id === 'string' && id !== '' && !/\s/.test(id)

// CPF ou CNPJ só com números: é o que a tabela aceita e o que compara com cnpjs_grupo na trava entre Redes.
const titularDe = (taxNumber: string | undefined): string | null => {
  const digitos = soDigitosDoc(taxNumber)
  return digitos.length === 11 || digitos.length === 14 ? digitos : null
}

// Só os 4 últimos dígitos: o número inteiro nunca sai do servidor.
const finalDe = (numero: string | undefined): string | null => soDigitosDoc(numero).slice(-4) || null

// O cartão não traz titular: ele vem da conta bancária da mesma conexão (item_id). Dois titulares na conexão: ninguém decide.
function titularesPorConexao(contas: ContaDaUrl[]): Map<string, Set<string>> {
  const porConexao = new Map<string, Set<string>>()
  for (const c of contas) {
    if (c.tipo !== 'BANK' || !c.item_id) continue
    const titular = titularDe(c.taxNumber)
    if (titular) porConexao.set(c.item_id, (porConexao.get(c.item_id) ?? new Set()).add(titular))
  }
  return porConexao
}

function titularDaLinha(c: ContaDaUrl, porConexao: Map<string, Set<string>>): Pick<LinhaLida, 'titularDocumento' | 'titularEmConflito'> {
  if (c.tipo !== 'CREDIT') return { titularDocumento: titularDe(c.taxNumber), titularEmConflito: false }
  const daConexao = porConexao.get(c.item_id ?? '')
  if (daConexao?.size === 1) return { titularDocumento: [...daConexao][0], titularEmConflito: false }
  return { titularDocumento: null, titularEmConflito: (daConexao?.size ?? 0) > 1 }
}

export function linhasDaLeitura(contas: ContaDaUrl[]): LeituraDasContas {
  if (!contas.some(c => c.tipo === 'BANK')) return { situacao: 'sem_contas' }
  if (!contas.every(c => idValido(c.id))) return { situacao: 'invalida' }

  const porConexao = titularesPorConexao(contas)
  const linhas = new Map<string, LinhaLida>()
  for (const c of contas) {
    if (linhas.has(c.id)) continue
    linhas.set(c.id, {
      contaMcpai: c.id,
      // Sem o marketingName: em alguns bancos ele é "Agência: … | Conta: …" (mesma regra do PIX).
      banco: nomeDaConta({ bank: c.bank, name: c.name }),
      tipo: c.tipo === 'CREDIT' ? 'cartao' : c.subtype === 'SAVINGS_ACCOUNT' ? 'poupanca' : 'corrente',
      final: finalDe(c.number),
      itemMcpai: c.item_id || null,
      ...titularDaLinha(c, porConexao),
    })
  }
  return { situacao: 'lida', linhas: [...linhas.values()] }
}

/** Contas guardadas que esta leitura não trouxe e ainda não estavam marcadas: a data de ausência é a da primeira falta. */
export function contasSumidas(guardadas: { contaMcpai: string; ausenteDesde: Date | null }[], linhas: LinhaLida[]): string[] {
  const lidas = new Set(linhas.map(l => l.contaMcpai))
  return guardadas.filter(g => g.ausenteDesde === null && !lidas.has(g.contaMcpai)).map(g => g.contaMcpai)
}
