// Conversão do Open Finance por conta (#634, PR 4a-2): do jeito de hoje do grupo (PIX pelo CNPJ e pelos ids do Editar grupo,
// Despesas pelas linhas por banco e por conta) para uma resposta por conta, mais a conferência de que PIX e Despesas ficam
// iguais. Regra pura: sem banco, sem rede e sem data atual. A casca lê a configuração do grupo e o que há nas outras Redes e
// passa tudo por parâmetro; a decisão de hoje é a do próprio sync (`contaLidaNoSync`, `bancoEntraNoPix`, `inicioDaContaNaDespesa`).
import { hojeBrt } from './data-venda'
import { idsContasLiberadas, inicioDaContaNaDespesa, linhasEmVigor, type ContaLiberadaDespesa, type SaidaDaConta } from './despesa-contas-liberadas'
import { BANCO_NAO_INFORMADO, bancoEntraNoPix, contaLidaNoSync, mesmoCnpj, nomeDaConta, type ContaDaUrl } from './mcpai'
import { linhasDaLeitura } from './open-finance-leitura'
import { contaEntraEmDespesas, contaEntraNoPix, TETO_CUSTO_DA_CONTA, type ContaDoGrupo } from './open-finance-por-conta'

/** A configuração de hoje do grupo, como o PIX e as Despesas a leem. */
export type ConfigDeHoje = {
  ativo: boolean
  /** O grupo tem URL própria do mcp.ai (a global é de outra empresa e não vale para converter). */
  chavePropria: boolean
  /** O ÚNICO CNPJ ativo do grupo; vazio com 0 ou 2 ou mais (`cnpjUnicoAtivoDoGrupo`). */
  cnpjUnico: string
  /** Ids do Editar grupo (conta ou conexão). */
  contasPixIds: readonly string[]
  /** Todas as linhas de Despesas do grupo; as em vigor saem pela chave abaixo. */
  linhasDespesa: ContaLiberadaDespesa[]
  /** Liberação `despesas_conta_outro_cnpj` do grupo: desligada, a linha por conta é ignorada (como no sync). */
  despesaContaOutroCnpj: boolean
  /** Custo do PIX do grupo, em fração (0.002 = 0,20%). */
  custoPixTaxa: number
}

/** O jeito de hoje sem o custo do PIX: o que a trava contra o grupo não convertido precisa (o custo só entra na conversão). */
export type JeitoDeHojeDoGrupo = Omit<ConfigDeHoje, 'custoPixTaxa'>

/** O que a casca lê fora do grupo. */
export type ForaDoGrupo = {
  /** Contas do mcp.ai cujo titular GUARDADO (o da leitura ou, se o banco não o informa, o de antes) é CNPJ de loja de outra Rede. */
  contasDeOutraRede: ReadonlySet<string>
  /** Contas do mcp.ai que já têm "Sim" em outro grupo (de qualquer Rede; o legado da mesma Rede fica para o 4b-2), por pergunta. */
  simEmOutroGrupo: { pix: ReadonlySet<string>; despesa: ReadonlySet<string> }
}

/** Quem entra: contas do PIX e, em Despesas, cada conta com o dia de início em Brasília (nulo = desde o começo). */
export type Liberacoes = { pix: ReadonlySet<string>; despesas: ReadonlyMap<string, string | null> }

export type RespostaProposta = {
  contaMcpai: string
  pix: boolean
  /** Fração do grupo, só quando a resposta é "Sim"; nulo deixa o custo guardado como está. */
  pixCustoTaxa: string | null
  despesa: boolean
  despesaDesde: string | null
}

export type MotivoDaRecusa =
  // Grupo que não converte: o PIX de hoje dele já falha se inativo; sem URL própria a conexão global é de outra empresa; o banco
  // recusaria custo acima do teto da conta.
  | 'grupo_inativo' | 'sem_url_propria' | 'custo_acima_do_teto'
  | 'sem_contas'
  | 'leitura_invalida' // conta da URL sem id, ou com espaço no id: o banco recusaria (0249), a leitura inteira conta como falha
  | 'sobra' // id do Editar grupo ou linha de Despesas (por conta ou por banco) que não acha conta na URL
  | 'titular_de_outra_rede' // conta de loja de outra Rede liberada hoje: a regra nova nunca a deixa entrar
  | 'sim_em_outro_grupo' // a conta já tem "Sim" em outro grupo, de qualquer Rede, e os índices do banco recusariam o segundo
  | 'diverge'

/** Só números: é o que a tela mostra. Nunca id, número ou nome de conta. */
export type Contagens = {
  contas: number
  pix: number
  despesa: number
  sobrasPix: number
  sobrasDespesa: number
  outraRede: number
  simEmOutroGrupo: number
  divergentes: number
}

export type ResultadoDaConversao =
  // `deHoje`: quem entra hoje, o "antes" que a casca confere contra o que releu depois de gravar.
  | { ok: true; respostas: RespostaProposta[]; contagens: Contagens; deHoje: Liberacoes }
  | { ok: false; motivos: MotivoDaRecusa[]; contagens: Contagens }

const SEM_CONTAGEM: Contagens = { contas: 0, pix: 0, despesa: 0, sobrasPix: 0, sobrasDespesa: 0, outraRede: 0, simEmOutroGrupo: 0, divergentes: 0 }

// Qualquer dia de início vale até este: serve para perguntar a `contaEntraEmDespesas` só "a conta entra?", sem escolher uma data.
const DIA_DEPOIS_DE_TODOS = '9999-12-31'

/** A resposta guardada de uma conta, como as telas da loja a leem (inclusive o titular de outra Rede, que tira a conta de tudo). */
export type RespostaGuardada = Pick<ContaDoGrupo, 'banco' | 'final' | 'tipo' | 'pix' | 'despesa' | 'despesaDesde' | 'respondidoEm' | 'ausenteDesde' | 'titularDeOutraRede'> & { contaMcpai: string }

/** Quem entra no PIX e em Despesas pelas regras do Open Finance por conta, sem a trava de outro grupo: o "depois" da conferência. */
export function liberacoesDasRespostas(contas: readonly RespostaGuardada[]): Liberacoes {
  const pix = new Set<string>()
  const despesas = new Map<string, string | null>()
  for (const { contaMcpai, ...c } of contas) {
    const conta: ContaDoGrupo = { ...c, travadaPix: false, travadaDespesa: false }
    if (contaEntraNoPix(conta)) pix.add(contaMcpai)
    if (contaEntraEmDespesas(conta, DIA_DEPOIS_DE_TODOS)) despesas.set(contaMcpai, conta.despesaDesde)
  }
  return { pix, despesas }
}

/** O custo do PIX que o grupo tem hoje e o que ficou gravado em cada conta (como o banco devolve, ex. "0.002500"). */
export type CustosDoPix = { esperado: number; gravados: ReadonlyMap<string, string> }

/**
 * PIX e Despesas ficam iguais? Conta que entra de um lado só, ou com dia de início diferente, diverge; conta se conta uma vez.
 * Com `custos`, a conta que entra no PIX com custo diferente do de hoje do grupo também diverge: é o que o PIX desconta de cada
 * recebimento. Só a casca passa `custos`, com o que releu depois de gravar; a proposta traz o custo do grupo por construção.
 */
export function conversaoConfere(antes: Liberacoes, depois: Liberacoes, custos?: CustosDoPix): { confere: boolean; divergentes: number } {
  const divergentes = new Set<string>()
  for (const id of new Set([...antes.pix, ...depois.pix])) {
    if (antes.pix.has(id) !== depois.pix.has(id)) divergentes.add(id)
  }
  for (const id of new Set([...antes.despesas.keys(), ...depois.despesas.keys()])) {
    if (!antes.despesas.has(id) || !depois.despesas.has(id) || antes.despesas.get(id) !== depois.despesas.get(id)) divergentes.add(id)
  }
  if (custos) {
    for (const id of depois.pix) {
      if (Number(custos.gravados.get(id)) !== custos.esperado) divergentes.add(id)
    }
  }
  return { confere: divergentes.size === 0, divergentes: divergentes.size }
}

/** O jeito de hoje do grupo, montado como o sync o monta: as linhas de Despesas em vigor e as liberações de PIX (ids do Editar grupo) e de Despesas (contas das linhas). */
function jeitoDeHoje({ chavePropria, cnpjUnico, contasPixIds, linhasDespesa, despesaContaOutroCnpj }: JeitoDeHojeDoGrupo) {
  const linhas = linhasEmVigor(linhasDespesa, despesaContaOutroCnpj)
  return { cnpjUnico, linhas, pix: { chavePropria, ids: contasPixIds }, despesa: { chavePropria, ids: idsContasLiberadas(linhas) } }
}
type JeitoDeHoje = ReturnType<typeof jeitoDeHoje>

/** A conta entra hoje no PIX (sem a lista fixa, que a casca confere à parte) e em Despesas, e o sync a lê em Despesas? A decisão é a do próprio sync. */
function contaNoJeitoDeHoje(c: Parameters<typeof contaLidaNoSync>[0], banco: string, j: JeitoDeHoje) {
  const daConta = { banco, contaId: c.id, doCnpjDoGrupo: mesmoCnpj(c.taxNumber, j.cnpjUnico) }
  const lidaEmDespesas = contaLidaNoSync(c, { origem: 'despesas', cnpjUnico: j.cnpjUnico, liberacao: j.despesa })
  return {
    pix: contaLidaNoSync(c, { origem: 'pix', cnpjUnico: j.cnpjUnico, liberacao: j.pix }),
    daConta,
    lidaEmDespesas,
    naDespesa: lidaEmDespesas ? inicioDaContaNaDespesa(daConta, j.linhas) : { entra: false as const },
  }
}

/** A conta como a lista guardada a tem (open_finance_contas), sem o objeto cru do mcp.ai. */
export type ContaGuardadaParaTrava = { contaMcpai: string; itemMcpai: string | null; titularDocumento: string | null; tipo: string; banco: string }

/**
 * A conta guardada, de outro grupo, entra hoje no PIX ou em Despesas deste grupo? É a trava contra o grupo ainda não convertido: a regra de hoje
 * é a do sync, aplicada sobre a linha guardada. Trava a mais, nunca a menos: ignora a lista fixa do PIX (a linha guarda o banco sem o marketingName,
 * que a lista compara) e trata toda corrente como `CHECKING_ACCOUNT` (a linha não guarda o subtype), então a conexão libera todas as correntes dela.
 * Poupança e cartão nunca entram. A conta guardada como `Banco não informado` não diz o nome que o sync compara com a linha de Despesas por banco
 * (o `marketingName`, que a leitura não guarda): ela casa com QUALQUER linha por banco de H que valha para ela (a do CNPJ de H), a trava a mais
 * em vez de deixar passar uma conta que H importa hoje.
 */
export function contaGuardadaNoJeitoDeHoje(conta: ContaGuardadaParaTrava, hoje: JeitoDeHojeDoGrupo): { pix: boolean; despesa: boolean } {
  if (conta.tipo !== 'corrente') return { pix: false, despesa: false }
  const c = { id: conta.contaMcpai, item_id: conta.itemMcpai ?? undefined, subtype: 'CHECKING_ACCOUNT', taxNumber: conta.titularDocumento ?? undefined }
  const jeito = jeitoDeHoje(hoje)
  // Com o nome da conta posto em toda linha por banco, `inicioDaContaNaDespesa` (a regra do sync) acha as linhas que valem e o menor início.
  const linhas = conta.banco === BANCO_NAO_INFORMADO ? jeito.linhas.map(l => (l.contaId === null ? { ...l, banco: conta.banco } : l)) : jeito.linhas
  const { pix, naDespesa } = contaNoJeitoDeHoje(c, conta.banco, { ...jeito, linhas })
  return { pix, despesa: naDespesa.entra }
}

/**
 * As respostas que dão o mesmo resultado de hoje, a partir das contas de UMA leitura da URL, ou o motivo de não converter.
 * Só conta corrente é perguntada; a que hoje fica fora responde "Não" (e a resposta existe, para não virar aviso de conta nova).
 * Conta de titular de outra Rede não recebe resposta. O dia de início de Despesas é o de Brasília do menor `inicio_em`: uma
 * saída do mesmo dia, antes da hora do início, passa a entrar quando as telas lerem a resposta. `agora` só marca a resposta
 * como dada para as regras do "depois"; quem grava usa a hora do banco.
 */
export function respostasDaConversao(o: { contas: ContaDaUrl[]; hoje: ConfigDeHoje; fora: ForaDoGrupo; agora: Date }): ResultadoDaConversao {
  const { hoje, fora } = o
  const doGrupo: MotivoDaRecusa[] = []
  if (!hoje.ativo) doGrupo.push('grupo_inativo')
  if (!hoje.chavePropria) doGrupo.push('sem_url_propria')
  if (!(hoje.custoPixTaxa >= 0 && hoje.custoPixTaxa <= TETO_CUSTO_DA_CONTA)) doGrupo.push('custo_acima_do_teto')
  if (doGrupo.length > 0) return { ok: false, motivos: doGrupo, contagens: SEM_CONTAGEM }

  const leitura = linhasDaLeitura(o.contas)
  if (leitura.situacao !== 'lida') return { ok: false, motivos: [leitura.situacao === 'invalida' ? 'leitura_invalida' : 'sem_contas'], contagens: SEM_CONTAGEM }

  // O sync só vê as contas BANK; repetida pelo id, vale a primeira, como na leitura que guarda as linhas.
  const bancarias = new Map<string, ContaDaUrl>()
  for (const c of o.contas) if (c.tipo === 'BANK' && !bancarias.has(c.id)) bancarias.set(c.id, c)
  const jeito = jeitoDeHoje(hoje)
  const { cnpjUnico, linhas } = jeito

  const antes = { pix: new Set<string>(), despesas: new Map<string, string | null>() }
  const guardadas: RespostaGuardada[] = []
  const respostas: RespostaProposta[] = []
  const lidasEmDespesas: Omit<SaidaDaConta, 'data'>[] = []
  let outraRede = 0
  let simEmOutroGrupo = 0

  for (const l of leitura.linhas) {
    if (l.tipo !== 'corrente') continue
    const c = bancarias.get(l.contaMcpai)
    if (!c) continue
    const { pix: lidaNoPix, daConta, lidaEmDespesas, naDespesa } = contaNoJeitoDeHoje(c, nomeDaConta(c), jeito)
    const pix = lidaNoPix && bancoEntraNoPix(daConta.banco, cnpjUnico)
    if (lidaEmDespesas) lidasEmDespesas.push(daConta)
    const despesaDesde = naDespesa.entra && naDespesa.inicioEm ? hojeBrt(naDespesa.inicioEm) : null

    // Titular de outra Rede que entra hoje recusa (P3) e fica fora do antes e do depois: a mesma conta não conta também como divergente.
    if (fora.contasDeOutraRede.has(l.contaMcpai)) {
      if (pix || naDespesa.entra) outraRede++
      continue
    }
    if (pix) antes.pix.add(l.contaMcpai)
    if (naDespesa.entra) antes.despesas.set(l.contaMcpai, despesaDesde)
    if ((pix && fora.simEmOutroGrupo.pix.has(l.contaMcpai)) || (naDespesa.entra && fora.simEmOutroGrupo.despesa.has(l.contaMcpai))) simEmOutroGrupo++

    respostas.push({ contaMcpai: l.contaMcpai, pix, pixCustoTaxa: pix ? String(hoje.custoPixTaxa) : null, despesa: naDespesa.entra, despesaDesde })

    guardadas.push({ contaMcpai: l.contaMcpai, banco: l.banco, final: l.final, tipo: l.tipo, pix, despesa: naDespesa.entra, despesaDesde, respondidoEm: o.agora, ausenteDesde: null, titularDeOutraRede: false })
  }

  // Sobra: o id do Editar grupo, ou a linha de Despesas, que não acha conta na URL; converter a perderia calada. A linha por banco
  // acha uma conta quando o sync a leria e a linha a alcança (`inicioDaContaNaDespesa` com só essa linha): conta do CNPJ do grupo.
  const idsDaUrl = new Set(bancarias.keys())
  const conexoesDaUrl = new Set([...bancarias.values()].flatMap(c => (c.item_id ? [c.item_id] : [])))
  const sobrasPix = hoje.contasPixIds.filter(id => !idsDaUrl.has(id) && !conexoesDaUrl.has(id)).length
  const sobrasDespesa = linhas.filter(l =>
    l.contaId === null ? !lidasEmDespesas.some(conta => inicioDaContaNaDespesa(conta, [l]).entra) : !idsDaUrl.has(l.contaId),
  ).length

  // O depois: as telas da loja lerão a resposta pelas regras do Open Finance por conta.
  const { confere, divergentes } = conversaoConfere(antes, liberacoesDasRespostas(guardadas))
  const contagens: Contagens = {
    contas: respostas.length,
    pix: respostas.filter(r => r.pix).length,
    despesa: respostas.filter(r => r.despesa).length,
    sobrasPix, sobrasDespesa, outraRede, simEmOutroGrupo, divergentes,
  }
  const motivos: MotivoDaRecusa[] = []
  if (sobrasPix + sobrasDespesa > 0) motivos.push('sobra')
  if (outraRede > 0) motivos.push('titular_de_outra_rede')
  if (simEmOutroGrupo > 0) motivos.push('sim_em_outro_grupo')
  if (!confere) motivos.push('diverge')
  return motivos.length > 0 ? { ok: false, motivos, contagens } : { ok: true, respostas, contagens, deHoje: antes }
}
