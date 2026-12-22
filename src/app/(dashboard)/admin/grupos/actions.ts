'use server'
import { contasParaNovoGrupo, criarGrupo } from '@/lib/grupo-novo'
import { db } from '@/lib/db'
import { cnpjsGrupo, contas, grupos, lojas, mercadopagoConfig, openFinanceConversoes } from '@/lib/db/schema'
import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import { moverGrupo, previaMoverGrupo } from '@/lib/mover-grupo'
import { origemDaRequisicaoAtual } from '@/lib/log-acoes'
import { getUsuarioLogado } from '@/lib/auth'
import { revalidatePath } from 'next/cache'
import { cifrar, decifrar } from '@/lib/cripto'
import { cifrarChaveMcp, pedeMexerNaChaveMcp } from '@/lib/chave-mcp'
import { credencialMcpDoGrupoPorId, resumirEndpoint } from '@/lib/mcpai-credencial'
import { rotulosDasContasDaChave } from '@/lib/mcpai'
import { idsContasPixDoPedido } from '@/lib/pix-contas-liberadas'
import { FALHA_AO_ROTULAR, type RotuloConta } from '@/lib/rotulos-contas-mcp'
import { alterarTransferenciaEntreGrupos } from '@/lib/transferencia-grupos'
import { count } from 'drizzle-orm'
import { acao, RecusaUsuario, type ResultadoAction } from '@/lib/resultado-action'
import { ehUuid } from '@/lib/uuid'
import { cnpjsDoGrupo } from '@/lib/grupo'
import { copiarCnpjUnicoParaOGrupo, criarCnpjDoGrupo, editarCnpjDoGrupo, exigirCnpjValido, travarGrupo, type DadosDaEmpresa, type DadosDoCnpj } from '@/lib/cnpj-da-loja-cadastro'
import { CHAVE_GRUPO_VARIOS_CNPJS, CHAVE_OPEN_FINANCE_POR_CONTA } from '@/lib/liberacao-gradual-lista'
import { liberadaParaGrupo } from '@/lib/liberacao-gradual'
import { FRASE_PEDIDO_INCOMPLETO, FRASE_URL_E_IDS_NA_PAGINA, fraseDaTrava } from '@/lib/open-finance-por-conta'
import { grupoComSimNosIds, grupoConvertido } from '@/lib/open-finance-respostas'
import { lojasOndeVale } from '@/lib/lojas-onde-vale'
import { prepararLojaNova } from '@/lib/loja-nova'
import { geocodificarSeInformado } from '@/lib/frete'
import { LIMITE_SIGLA, normalizarSigla } from '@/lib/grupo-sigla'
import { FRASE_CNPJ_JA_E_DO_GRUPO, FRASE_CNPJ_JA_NA_LISTA, FRASE_LOJA_INCOMPLETA, FRASE_UM_CNPJ_SO } from '@/lib/grupo-cnpj'
import {
  aplicarCredencialMp, conferirCredencialMp, credencialMpParaTela, DEPENDENCIAS_CREDENCIAL_MP,
} from '@/lib/mercadopago/credencial'

// RecusaUsuario: nas actions que devolvem ResultadoAction, a frase chega à tela também em produção (#404).
async function assertAdmin() {
  const u = await getUsuarioLogado()
  if (u.papel !== 'admin_geral') throw new RecusaUsuario('Acesso restrito ao Admin Geral')
  return u
}

/**
 * O valor cifrado da chave do mcp.ai NÃO sai daqui: esta lista alimenta um
 * componente de cliente (o dialog), ou seja, tudo o que ela devolve é
 * serializado para o navegador. Em lugar do valor vai um resumo — host e os
 * últimos caracteres — que é o bastante para a pessoa reconhecer qual chave
 * está salva sem que a credencial trafegue.
 */
export async function listarGruposAction() {
  await assertAdmin()
  const linhas = await db.select({
    // Lista explícita do que a tela usa (#1035): com a linha inteira, toda coluna do grupo, credencial de integração incluída, iria ao navegador, e
    // coluna nova também. A URL do mcp.ai e o Client Secret do Bling não saem: só o resumo da primeira e se existe o segundo.
    g: {
      id: grupos.id, nome: grupos.nome, ativo: grupos.ativo, contaId: grupos.contaId, sigla: grupos.sigla,
      blingClientId: grupos.blingClientId, mcpaiEndpointUrl: grupos.mcpaiEndpointUrl, mcpaiContasPixIds: grupos.mcpaiContasPixIds,
    },
    // O Secret só entra para virar este fato, com a mesma regra de `contaDoGrupoUsaBling`: vazio não conta.
    blingSecretConfigurado: sql<boolean>`coalesce(${grupos.blingClientSecret}, '') <> ''`,
    // Da credencial do Mercado Pago, só a conta e o documento do titular, para o resumo; o token nunca entra no select.
    contaNome: contas.nome, mpUserId: mercadopagoConfig.userId, mpTitular: mercadopagoConfig.titularDocumento,
    // A chave do marcador é o grupo (primária): a junção não multiplica linha. É o mesmo fato de `grupoConvertido`, em lote.
    convertido: sql<boolean>`${openFinanceConversoes.grupoId} is not null`,
  }).from(grupos)
    .innerJoin(contas, eq(contas.id, grupos.contaId))
    .leftJoin(mercadopagoConfig, eq(mercadopagoConfig.grupoId, grupos.id))
    .leftJoin(openFinanceConversoes, eq(openFinanceConversoes.grupoId, grupos.id))
    .orderBy(grupos.nome)
  // Os CNPJs de todos os grupos numa consulta só, ativos ou não (#633), com os nomes das lojas que usam cada um (as inativas também): o aviso do
  // Mercado Pago compara com cada um, e o Editar Grupo (#632) mostra um cartão por CNPJ.
  const cnpjsDeTodos = await db.select({
    id: cnpjsGrupo.id, grupoId: cnpjsGrupo.grupoId, cnpj: cnpjsGrupo.cnpj, razaoSocial: cnpjsGrupo.razaoSocial, enderecoSede: cnpjsGrupo.enderecoSede,
    cidadeSede: cnpjsGrupo.cidadeSede, comarcaForo: cnpjsGrupo.comarcaForo, emailContador: cnpjsGrupo.emailContador,
    lojas: sql<string[]>`coalesce(array_agg(${lojas.nome} order by ${lojas.nome}) filter (where ${lojas.id} is not null), '{}')`,
  }).from(cnpjsGrupo).leftJoin(lojas, eq(lojas.cnpjGrupoId, cnpjsGrupo.id)).groupBy(cnpjsGrupo.id).orderBy(cnpjsGrupo.cnpj)
  const cnpjsPorGrupo = new Map<string, (typeof cnpjsDeTodos)[number][]>()
  for (const c of cnpjsDeTodos) {
    const lista = cnpjsPorGrupo.get(c.grupoId)
    if (lista) lista.push(c)
    else cnpjsPorGrupo.set(c.grupoId, [c])
  }
  // Em quais grupos a chave de vários CNPJs vale (muda a ajuda sob o número do CNPJ) e a do Open Finance por conta (mostra o botão da
  // página dele), em lote como em admin/lojas/page.tsx.
  const ids = linhas.map(l => l.g.id)
  const [valem, valemOpenFinance] = await Promise.all([
    lojasOndeVale(ids, g => liberadaParaGrupo(CHAVE_GRUPO_VARIOS_CNPJS, g)),
    lojasOndeVale(ids, g => liberadaParaGrupo(CHAVE_OPEN_FINANCE_POR_CONTA, g)),
  ])
  return linhas.map(({ g: { mcpaiEndpointUrl, ...g }, blingSecretConfigurado, contaNome, mpUserId, mpTitular, convertido }) => ({
    ...g,
    blingSecretConfigurado,
    contaNome,
    mcpaiConfigurado: !!mcpaiEndpointUrl,
    mcpaiResumo: mcpaiEndpointUrl ? resumoDaChave(mcpaiEndpointUrl) : null,
    cnpjs: cnpjsPorGrupo.get(g.id) ?? [],
    variosCnpjs: valem.has(g.id),
    openFinanceLiberado: valemOpenFinance.has(g.id),
    // A URL e os IDs do PIX saem do Editar grupo (#634, PR10a): chave ligada e conversão feita, sem olhar a URL. `editarGrupo` decide pelos mesmos dois fatos.
    openFinanceNaPagina: valemOpenFinance.has(g.id) && convertido,
    ...credencialMpParaTela(mpUserId, mpTitular, (cnpjsPorGrupo.get(g.id) ?? []).map(c => c.cnpj)),
  }))
}

function resumoDaChave(cifrado: string): string {
  try {
    return resumirEndpoint(decifrar(cifrado).toString('utf8'))
  } catch {
    // CERT_MASTER_KEY trocada ou valor corrompido: a tela precisa dizer que tem
    // algo salvo e que não serve, em vez de fingir que está tudo certo.
    return 'chave salva, mas ilegível — cadastre de novo'
  }
}

type GrupoInput = {
  nome: string
  cnpj: string
  ativo: boolean
  blingClientId?: string
  /**
   * Client Secret do Bling. Vazio NÃO apaga o que está salvo: o valor nunca volta para a tela (só se existe), então campo em branco é "não mexi".
   * Para trocar, cola-se o novo; para apagar, existe `blingRemover` (só no Editar).
   */
  blingClientSecret?: string
  /** Só no Editar: apaga o Client ID e o Secret juntos (sem o par o Bling não funciona). Vence um Secret novo no mesmo pedido. */
  blingRemover?: boolean
  /**
   * URL do endpoint do mcp.ai desta empresa. Vazio NÃO apaga a chave que já
   * está salva: como o valor nunca volta para a tela (é credencial), um campo
   * em branco significa "não mexi nisso", não "apague". Para trocar, cola-se
   * a nova; para apagar, existe `mcpaiRemover`.
   */
  mcpaiEndpointUrl?: string
  mcpaiRemover?: boolean
  /**
   * Ids de contas do mcp.ai de outro CNPJ que entram na tela PIX (#236), só no Editar. Ausente não mexe; vazio
   * apaga. Recusado em grupo sem chave própria: na chave global (de outra empresa) o id nem pode existir.
   */
  mcpaiContasPix?: string
  /**
   * Access Token do Mercado Pago (só no Editar). Vazio não mexe; `mpRemover` apaga. Conferido no
   * Mercado Pago antes de gravar (src/lib/mercadopago/credencial.ts).
   */
  mpToken?: string
  mpRemover?: boolean
  // Qualificação da empresa no contrato de compra e venda. Sem os três, o envio
  // de contrato fica bloqueado neste grupo (ver @/lib/assinatura/documento).
  razaoSocial?: string
  enderecoSede?: string
  cidadeSede?: string
  comarcaForo?: string
  /** Sigla do seletor de empresa (#691). Vazia grava null. */
  sigla?: string
}

function exigirNome(dados: Pick<GrupoInput, 'nome'>) {
  if (!dados.nome.trim()) throw new RecusaUsuario('Nome obrigatório')
}

function exigirSigla(dados: Pick<GrupoInput, 'sigla'>) {
  if ((normalizarSigla(dados.sigla)?.length ?? 0) > LIMITE_SIGLA) throw new RecusaUsuario(`A sigla tem no máximo ${LIMITE_SIGLA} caracteres.`)
}

/**
 * O Client ID e o Secret do Bling do pedido, aparados; em branco (ou ausente) vira `null`. Um valor que não é texto (pedido forjado) recusa o pedido
 * inteiro: nunca vira texto, nem estoura, nem apaga o salvo. Serve ao Editar e ao Novo Grupo; cada um decide o que o `null` significa na sua gravação.
 */
function lerTextosDoBling(dados: Pick<GrupoInput, 'blingClientId' | 'blingClientSecret'>) {
  const texto = (bruto: unknown) => {
    if (bruto === undefined) return null
    if (typeof bruto !== 'string') throw new RecusaUsuario(FRASE_PEDIDO_INCOMPLETO)
    return bruto.trim() || null
  }
  const secret = texto(dados.blingClientSecret)
  // O Secret sai daqui já cifrado, como a chave do mcp.ai: o Novo e o Editar gravam o mesmo valor, e o texto puro nunca chega ao banco.
  return { id: texto(dados.blingClientId), secret: secret === null ? null : cifrar(secret) }
}

/**
 * A credencial do Bling do pedido de Editar. `secret`: `undefined` = não mexer na coluna; `null` = apagar; texto = novo valor. O Remover apaga o ID junto
 * (`id: null`) e só vale com `true` (outro valor não apaga nada).
 */
function lerCredencialBling(dados: Pick<GrupoInput, 'blingClientId' | 'blingClientSecret' | 'blingRemover'>) {
  const { id, secret } = lerTextosDoBling(dados)
  if (dados.blingRemover === true) return { id: null, secret: null }
  return { id, secret: secret ?? undefined }
}

// Sem o Mercado Pago: o campo só existe no Editar Grupo (decisão do Luis, #51). Todo grupo nasce com um CNPJ e a 1ª loja (#632):
// os dados do CNPJ são os de `GrupoInput` mais o e-mail do contador, e a loja leva os mesmos 4 campos do Nova Loja.
type NovoGrupoInput = Omit<GrupoInput, 'mpToken' | 'mpRemover' | 'blingRemover'> & {
  contaId?: string | null
  emailContador?: string
  loja: { nome: string; cidade: string; endereco: string; cep?: string }
}

/** Cria o grupo, o CNPJ e a 1ª loja numa transação só. Devolve se o CEP da loja foi localizado: a tela avisa, como no Nova Loja. */
export async function criarGrupoAction(dados: NovoGrupoInput): Promise<ResultadoAction<{ geocodificado: boolean }>> {
  return acao(() => gravarNovoGrupo(dados))
}
async function gravarNovoGrupo(dados: NovoGrupoInput) {
  await assertAdmin()
  exigirNome(dados)
  exigirSigla(dados)
  const loja = { nome: dados.loja.nome.trim(), cidade: dados.loja.cidade.trim(), endereco: dados.loja.endereco.trim() }
  if (!loja.nome || !loja.cidade || !loja.endereco) throw new RecusaUsuario(FRASE_LOJA_INCOMPLETA)
  // Nome, sigla, loja, CNPJ (14 números e dígito), credencial do Bling e chave do mcp.ai são conferidos antes da rede: pedido com erro desses não consulta o CEP.
  const cnpj = {
    cnpj: exigirCnpjValido(dados.cnpj),
    razaoSocial: dados.razaoSocial?.trim() || null,
    enderecoSede: dados.enderecoSede?.trim() || null,
    cidadeSede: dados.cidadeSede?.trim() || null,
    comarcaForo: dados.comarcaForo?.trim() || null,
    emailContador: dados.emailContador?.trim() || null,
  }
  const bling = lerTextosDoBling(dados)
  const mcpaiEndpointUrl = cifrarChaveMcp(dados) ?? null
  // A rede (CEP) fica fora da transação, como em criarLoja.
  const { geo, geocodificado } = await geocodificarSeInformado(dados.loja.cep ?? null)

  // Conta nova (padrão) ou uma existente escolhida pelo admin_geral (#199, ADR-0018). A recusa de qualquer passo desfaz todos.
  await db.transaction(async tx => {
    // Sem `cnpj` no grupo, o gatilho da 0227 não cria a linha do CNPJ: ela nasce abaixo, junto com a cópia dos campos para `grupos`.
    const { grupoId } = await criarGrupo(tx, {
      nome: dados.nome.trim(),
      cnpj: null,
      ativo: dados.ativo,
      blingClientId: bling.id,
      blingClientSecret: bling.secret,
      mcpaiEndpointUrl,
      sigla: normalizarSigla(dados.sigla),
    }, dados.contaId || null)
    const cnpjGrupoId = await criarCnpjDoGrupo(tx, grupoId, cnpj, dados.ativo)
    const [nova] = await tx.insert(lojas).values({ nome: loja.nome, cidade: loja.cidade, endereco: loja.endereco, grupoId, tipo: 'loja', cnpjGrupoId, ...geo }).returning({ id: lojas.id })
    await prepararLojaNova(tx, nova.id)
  })
  revalidatePath('/admin/grupos')
  revalidatePath('/admin/lojas')
  revalidatePath('/', 'layout')
  return { geocodificado }
}

export async function listarContasAction() {
  await assertAdmin()
  return contasParaNovoGrupo()
}

/** Um CNPJ editado no Editar Grupo: o id da linha e os 5 dados da empresa. O número do CNPJ não muda. */
type CnpjEditado = { id: string } & Record<keyof DadosDaEmpresa, string>
// O CNPJ e os dados fiscais saíram do grupo (#632): o Editar leva, no lugar deles, os CNPJs que a pessoa mudou e, se "Cadastrar CNPJ" foi usado, o CNPJ novo (um por Salvar).
type EditarGrupoInput = Omit<GrupoInput, 'cnpj' | 'razaoSocial' | 'enderecoSede' | 'cidadeSede' | 'comarcaForo'> & {
  cnpjs: CnpjEditado[]
  cnpjNovo?: Record<keyof DadosDoCnpj, string> | null
}

/**
 * Os 5 dados da empresa de um CNPJ do pedido, campo a campo. Campo que não é texto (ausente, nulo, número) recusa o pedido inteiro: nunca vira `null`,
 * que apagaria o dado salvo. Texto vazio apaga, de propósito: foi a pessoa que esvaziou o campo.
 */
function lerDadosDaEmpresa(c: Record<string, unknown>): DadosDaEmpresa {
  const texto = (v: unknown) => (typeof v === 'string' ? v.trim() || null : undefined)
  const dados = {
    razaoSocial: texto(c.razaoSocial), enderecoSede: texto(c.enderecoSede), cidadeSede: texto(c.cidadeSede),
    comarcaForo: texto(c.comarcaForo), emailContador: texto(c.emailContador),
  }
  if (Object.values(dados).includes(undefined)) throw new RecusaUsuario(FRASE_PEDIDO_INCOMPLETO)
  return dados as DadosDaEmpresa
}

/** O pedido mexe na chave ou traz a lista de IDs do PIX, mesmo vazia (que apagaria os IDs)? Na lista, só `undefined` é "não mexi". */
const pedeMexerNaUrlOuNosIds = (d: Pick<GrupoInput, 'mcpaiEndpointUrl' | 'mcpaiRemover' | 'mcpaiContasPix'>) =>
  pedeMexerNaChaveMcp(d) || d.mcpaiContasPix !== undefined

/** Grupo que lê o Open Finance por conta (chave ligada e conversão feita) não tem a URL e os IDs mexidos pelo Editar grupo: recusa. Só lê a chave e o marcador se o pedido mexe neles. */
async function recusarUrlEIdsDaPagina(leitor: Parameters<typeof grupoConvertido>[0], grupoId: string, dados: Pick<GrupoInput, 'mcpaiEndpointUrl' | 'mcpaiRemover' | 'mcpaiContasPix'>) {
  if (pedeMexerNaUrlOuNosIds(dados) && await liberadaParaGrupo(CHAVE_OPEN_FINANCE_POR_CONTA, grupoId) && await grupoConvertido(leitor, grupoId)) throw new RecusaUsuario(FRASE_URL_E_IDS_NA_PAGINA)
}

function lerCnpjsEditados(brutos: unknown): { id: string; dados: DadosDaEmpresa }[] {
  if (!Array.isArray(brutos)) throw new RecusaUsuario(FRASE_PEDIDO_INCOMPLETO)
  return brutos.map((c: Record<string, unknown> | null) => {
    if (typeof c?.id !== 'string') throw new RecusaUsuario(FRASE_PEDIDO_INCOMPLETO)
    return { id: c.id, dados: lerDadosDaEmpresa(c) }
  })
}

/** O CNPJ novo: ausente (`undefined` ou nulo) é "nada a criar"; os 6 campos têm de ser texto, e o número é conferido aqui, antes de qualquer rede. */
function lerCnpjNovo(bruto: unknown): DadosDoCnpj | null {
  if (bruto === undefined || bruto === null) return null
  const c = bruto as Record<string, unknown>
  if (typeof c !== 'object' || typeof c.cnpj !== 'string') throw new RecusaUsuario(FRASE_PEDIDO_INCOMPLETO)
  const dados = lerDadosDaEmpresa(c)
  return { cnpj: exigirCnpjValido(c.cnpj), ...dados }
}

/**
 * Grava o grupo e os dados dos CNPJs editados (`cnpjs`) numa transação só: uma recusa desfaz tudo. `aviso`: a credencial gravou, mas há o que
 * conferir (CNPJ do titular diferente, decisão do Luis).
 */
export async function editarGrupoAction(id: string, dados: EditarGrupoInput): Promise<ResultadoAction<{ aviso: string | null }>> {
  return acao(() => editarGrupo(id, dados))
}
async function editarGrupo(id: string, dados: EditarGrupoInput) {
  const usuario = await assertAdmin()
  exigirNome(dados)
  exigirSigla(dados)
  const bling = lerCredencialBling(dados)
  const cnpjsEditados = lerCnpjsEditados(dados.cnpjs)
  const cnpjNovo = lerCnpjNovo(dados.cnpjNovo)
  const [existe] = ehUuid(id) ? await db.select({ id: grupos.id, contaId: grupos.contaId, chave: grupos.mcpaiEndpointUrl }).from(grupos).where(eq(grupos.id, id)).limit(1) : []
  if (!existe) throw new RecusaUsuario('Grupo não encontrado')
  // Grupo que lê o Open Finance por conta: a URL e os IDs do PIX são da página dele, e a tela nem os manda. Pedido que os traz (tela de antes da conversão, ou
  // forjado) é recusado inteiro, antes de qualquer consulta de fora (Mercado Pago). Ler a chave e o marcador só se o pedido mexe neles.
  await recusarUrlEIdsDaPagina(db, id, dados)
  // CNPJ novo só com a chave de vários CNPJs ligada para este grupo. Lida antes da transação, como em criarLoja; esconder o botão não protege nada (#891).
  if (cnpjNovo && !(await liberadaParaGrupo(CHAVE_GRUPO_VARIOS_CNPJS, id))) throw new RecusaUsuario(FRASE_UM_CNPJ_SO)

  const chaveMcp = cifrarChaveMcp(dados)
  const idsPix = idsContasPixDoPedido({
    texto: dados.mcpaiContasPix, jaTinha: !!existe.chave, chaveNova: typeof chaveMcp === 'string', remover: chaveMcp === null,
  })
  if (!idsPix.ok) throw new RecusaUsuario(idsPix.erro)
  // O Mercado Pago é consultado antes, fora da transação, com os CNPJs que o grupo terá depois deste Salvar: os do banco e o CNPJ novo (o titular vale se for
  // qualquer um deles, #633). Sem o novo, o token da conta dele, colado no mesmo Salvar, avisava de um "outro CNPJ" que acabou de ser cadastrado.
  const cnpjsDoBanco = (await cnpjsDoGrupo(existe.contaId, id)).map(c => c.cnpj)
  const mp = await conferirCredencialMp({ mpToken: dados.mpToken, mpRemover: dados.mpRemover }, cnpjNovo ? [...cnpjsDoBanco, cnpjNovo.cnpj] : cnpjsDoBanco, DEPENDENCIAS_CREDENCIAL_MP)
  if (!mp.ok) throw new RecusaUsuario(mp.erro)

  await db.transaction(async tx => {
    // Tranca o grupo e só então lê os CNPJs: o que outra gravação criou enquanto este pedido esperava já conta (achado do Unblocked no #828).
    const grupo = await travarGrupo(tx, id)
    // A conferência de antes vale só até a consulta ao Mercado Pago (segundos): outro Admin Geral pode converter o grupo nesse meio, e a URL e os IDs deste
    // pedido gravariam num grupo convertido. Com o grupo trancado a conversão não muda mais, então confere de novo, como o `converterGrupo`.
    await recusarUrlEIdsDaPagina(tx, grupo.id, dados)
    // Conta que outro grupo já tem em "Sim" no PIX não entra pelos IDs: os PIX dela se dividiriam entre os dois (L3). Recusa o Salvar inteiro.
    if (idsPix.ids !== undefined) {
      const outroGrupo = await grupoComSimNosIds(tx, grupo.id, idsPix.ids)
      if (outroGrupo !== null) throw new RecusaUsuario(fraseDaTrava('pix', outroGrupo))
    }
    const linhas = await cnpjsDoGrupo(grupo.contaId, grupo.id, tx)
    // Com 1 CNPJ, o espelho da 0253 regrava a linha do CNPJ com o que está em `grupos` quando o update leva `ativo` ou os dados fiscais. A linha é
    // a verdade: o grupo recebe a cópia dela antes, para o update não desfazer um conserto feito só na linha, e os CNPJs editados vão por último.
    await copiarCnpjUnicoParaOGrupo(tx, grupo.id)
    await tx.update(grupos).set({
      nome: dados.nome.trim(),
      ativo: dados.ativo,
      // Espalhamento condicional: sem chave nova e sem pedido de remoção, a
      // coluna nem entra no UPDATE — é o que faz "campo em branco" preservar a
      // credencial já cadastrada.
      ...(chaveMcp !== undefined ? { mcpaiEndpointUrl: chaveMcp } : {}),
      ...(idsPix.ids !== undefined ? { mcpaiContasPixIds: idsPix.ids } : {}),
      blingClientId: bling.id,
      // Como a chave do mcp.ai: sem Secret novo e sem Remover, a coluna nem entra no UPDATE.
      ...(bling.secret !== undefined ? { blingClientSecret: bling.secret } : {}),
      sigla: normalizarSigla(dados.sigla),
    }).where(eq(grupos.id, id))
    // O grupo que volta de inativo para ativo reativa todos os CNPJs dele: nenhuma tela desativa um CNPJ sozinho, e o 1º que ficou inativo junto com
    // o grupo (regra abaixo) sumiria da tela de notas fiscais por CNPJ depois de o 2º nascer. O `ativo` de antes vem da leitura trancada acima.
    // Fora disso, com 1 CNPJ a linha dele acompanha o `ativo` do grupo, pelo id lido acima (o espelho da 0253 faz o mesmo hoje; esta escrita fica
    // para quando ele sair, 0254); com 2 ou mais, cada CNPJ guarda o seu.
    if (!grupo.ativo && dados.ativo) await tx.update(cnpjsGrupo).set({ ativo: true }).where(eq(cnpjsGrupo.grupoId, grupo.id))
    else if (linhas.length === 1) await tx.update(cnpjsGrupo).set({ ativo: dados.ativo }).where(and(eq(cnpjsGrupo.id, linhas[0].id), eq(cnpjsGrupo.grupoId, grupo.id)))
    for (const c of cnpjsEditados) await editarCnpjDoGrupo(tx, grupo.id, c.id, c.dados)
    await aplicarCredencialMp(tx, id, usuario.id, mp.plano)
    // Por último: uma recusa dele desfaz tudo o que este Salvar gravou. Nasce ativo e sem loja, qualquer que seja o `ativo` do grupo. Exceção: grupo sem CNPJ e
    // inativo, em que o espelho da 0253 regrava a linha nova como inativa (some com a 0254; reativar o grupo a liga). As regras do grupo de 1 CNPJ acima
    // valeram para o grupo como entrou; com 2 CNPJs a cópia para `grupos` não acontece, e o número do grupo e a linha do 1º ficam como estão.
    if (cnpjNovo) {
      await criarCnpjDoGrupo(tx, grupo.id, cnpjNovo).catch((e: unknown) => {
        // A frase de "CNPJ da loja" não serve aqui: neste diálogo o CNPJ que o grupo já tem aparece na lista de cartões.
        throw e instanceof RecusaUsuario && e.message === FRASE_CNPJ_JA_E_DO_GRUPO ? new RecusaUsuario(FRASE_CNPJ_JA_NA_LISTA) : e
      })
    }
  })
  revalidatePath('/admin/grupos')
  revalidatePath('/admin/lojas')
  revalidatePath('/', 'layout')
  return { aviso: mp.plano.acao === 'gravar' ? mp.plano.aviso : null }
}

/** Contas com mais de um grupo e a chave de transferência entre grupos (#552). */
export async function listarContasTransferenciaAction() {
  await assertAdmin()
  const linhas = await db.select({ id: contas.id, nome: contas.nome, ligada: contas.transferenciaEntreGrupos, grupos: count(grupos.id) })
    .from(contas).innerJoin(grupos, eq(grupos.contaId, contas.id))
    .groupBy(contas.id, contas.nome, contas.transferenciaEntreGrupos)
    .orderBy(contas.nome)
  return linhas.filter(c => c.grupos > 1)
}

export async function alterarTransferenciaEntreGruposAction(contaId: string, ligada: boolean) {
  const usuario = await getUsuarioLogado()
  const r = await alterarTransferenciaEntreGrupos(usuario, contaId, ligada)
  if (r.ok) revalidatePath('/admin/grupos')
  return r
}

// ─── Mover grupo para outra Conta (#554) ─────────────────────────────────────

/** Contas ativas para onde um grupo pode ir, com os grupos de cada uma para reconhecer. */
export async function contasDestinoAction() {
  await assertAdmin()
  return db.select({
    id: contas.id,
    nome: contas.nome,
    grupos: sql<string[]>`coalesce(array_agg(${grupos.nome} order by ${grupos.nome}) filter (where ${grupos.id} is not null), '{}')`,
  }).from(contas).leftJoin(grupos, eq(grupos.contaId, contas.id))
    .where(isNull(contas.desativadaEm)).groupBy(contas.id).orderBy(asc(contas.nome))
}

/** Só leitura: o que iria junto e o que bloqueia. */
export async function previaMoverGrupoAction(grupoId: string, contaDestinoId: string) {
  await assertAdmin()
  return previaMoverGrupo(db, grupoId, contaDestinoId)
}

export async function moverGrupoAction(grupoId: string, contaDestinoId: string) {
  const u = await getUsuarioLogado()
  if (u.papel !== 'admin_geral') return { ok: false as const, erro: 'Acesso restrito ao Admin Geral', previa: null }
  const origem = await origemDaRequisicaoAtual()
  const r = await db.transaction(tx => moverGrupo(tx, u, grupoId, contaDestinoId, origem))
  if (r.ok) {
    revalidatePath('/admin/grupos')
    revalidatePath('/', 'layout')
  }
  return r
}

/**
 * O que a chave PRÓPRIA do grupo enxerga no mcp.ai, em rótulos para a tela mostrar ao lado de cada ID (#253).
 * Só `admin_geral`; o grupo é lido pelo id no servidor. Sem chave própria devolve vazio (a global é de outra
 * empresa). Nunca devolve a chave, número, agência nem CNPJ, e erro do mcp.ai sobe só como frase genérica.
 */
export async function rotulosDosIdsAction(grupoId: string): Promise<ResultadoAction<RotuloConta[]>> {
  return acao(() => rotulosDosIds(grupoId))
}
async function rotulosDosIds(grupoId: string): Promise<RotuloConta[]> {
  await assertAdmin()
  const chave = ehUuid(grupoId)
    ? await credencialMcpDoGrupoPorId(grupoId).catch(() => { throw new RecusaUsuario(FALHA_AO_ROTULAR) })
    : null
  if (!chave) throw new RecusaUsuario('Grupo não encontrado')
  if (!chave.url) return []
  const lido = await rotulosDasContasDaChave(chave.url)
  if (!lido.ok) throw new RecusaUsuario(lido.erro)
  return lido.rotulos
}
