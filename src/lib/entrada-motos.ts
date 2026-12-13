/**
 * Gravação das motos de uma nota de entrada, comum a três caminhos: o lote da tela
 * (parcial, direto no banco), a nota com peças (#429) e o lote do onboarding
 * (scripts/importar-motos-xml.ts). Os dois últimos são tudo ou nada numa transação e
 * conferem as motos por conferirMotosDaEntrada. A tela confere a loja com
 * lojaDestinoDaEntrada.
 */
import { ehChaveDuplicada } from '@/lib/erro-pg'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { podeAbrirRegistroDaLoja } from '@/lib/acesso-registro'
import { contaDaLoja, lojasDoEscopo, type EscopoDoUsuario } from '@/lib/conta'
import { modelosUsaveisPelaConta } from '@/lib/modelos-da-conta'
import { cnpjsDoGrupo, grupoIdDaPropriaLoja } from '@/lib/grupo'
import { FRASE_NF_FORA_DO_GRUPO_DE_DESTINO, motivoParaMoverMoto } from '@/lib/entrada-mover-regras'
import { chassisNasMotos } from '@/lib/busca-chassi'
import { cnpjDeEntradaDaMoto, cnpjGrupoDoDestinatario, temMotoSemXml, type CnpjDoGrupo } from '@/lib/entrada-destinatario'
import { chaveDoChassi } from '@/lib/entrada-lista'
import { CHAVE_MOVER_MOTO_OUTRO_CNPJ } from '@/lib/liberacao-gradual-lista'
import { lerLinhas } from '@/lib/liberacao-gradual'
import { liberadaNoGrupo } from '@/lib/liberacao-gradual-regra'
import { cnpjsGrupo, historicoEstoque, lojas, motos, motosFiscal, pedidosVenda, reservas, vendas } from '@/lib/db/schema'
import { normalizarCor } from '@/lib/cores-moto'
import { CHASSI_ARQUIVADO } from '@/lib/arquivar-moto-regras'
import { separarMotosDaEntrada, type StatusNaEntrada } from '@/lib/entrada-motos-regras'
import { type FichaFiscal, type EmitenteNfe, type FichaDaMoto } from '@/lib/nfe-fiscal'

type Executor = Pick<typeof db, 'select' | 'insert' | 'update'>

/**
 * Loja de destino que o usuário pode usar, pela mesma regra da entrada de peças. Loja de
 * outra Conta e loja inexistente recebem a mesma frase, para um lojaId forjado no payload
 * não revelar que a loja existe.
 */
export async function lojaDestinoDaEntrada(
  usuario: Parameters<typeof podeAbrirRegistroDaLoja>[0],
  lojaId: string,
  exec: Pick<typeof db, 'select'> = db,
) {
  if (!(await podeAbrirRegistroDaLoja(usuario, lojaId, exec))) return { error: 'Loja não encontrada' as const }
  return { loja: { id: lojaId } }
}

export type MotoEntradaLote = {
  chassi: string
  cor: string
  motor?: string
  modeloId: string
  precoCompra: string
  notaFiscal: string
  /** Só da NF de XML: quem vendeu (CNPJ do emitente) e quem comprou (destinatário). Sem eles, moto já cadastrada não se move. */
  emitenteCnpj?: string
  /** Com o campo (vazio incluso) a moto é de XML: o CNPJ de entrada é o destinatário, e o lote confere que é de loja do grupo (#674, #630). */
  destinatarioCnpj?: string
}

/** `cnpjEntradaId` vem da regra (#630); sem ele o gatilho `motos_cnpj_de_entrada` (0227) preenche, só na exceção do script (#731). */
export async function inserirMotoDaEntrada(
  exec: Executor,
  e: { lojaId: string; usuarioId: string; status: StatusNaEntrada; chassi: string; moto: MotoEntradaLote; precoCompra: string; cnpjEntradaId?: string },
): Promise<string> {
  const nf = e.moto.notaFiscal.trim()
  const [novaMoto] = await exec.insert(motos).values({
    chassi: e.chassi,
    modeloId: e.moto.modeloId,
    lojaId: e.lojaId,
    cnpjEntradaId: e.cnpjEntradaId,
    status: e.status,
    cor: normalizarCor(e.moto.cor),
    notaFiscalEntrada: nf,
    motor: e.moto.motor?.trim() || null,
    precoCompra: e.precoCompra,
  }).returning({ id: motos.id })

  await exec.insert(historicoEstoque).values({
    motoId: novaMoto.id,
    lojaDestinoId: e.lojaId,
    usuarioId: e.usuarioId,
    tipo: 'entrada',
    statusNovo: e.status,
    observacao: `Entrada NF ${nf}`,
  })
  return novaMoto.id
}

/**
 * Grava a ficha fiscal das motos que acabaram de entrar, copiada do XML da nota
 * que as trouxe.
 *
 * É o primeiro passo para emitir nota própria e sair do Bling. A ficha é da
 * MOTO e não do modelo: o mesmo X12 vem da LAIOUNS como CEST 2600101 / origem 1
 * / CST 10 e da Q.P.A como 2600100 / origem 4 / CST 60, e a NF de saída espelha
 * a de entrada daquela moto — inclusive no nome fiscal (`xProd`), que sai
 * literal como veio.
 *
 * Só os campos FISCAIS vêm do XML. O valor não: a nota da fábrica sai com valor
 * diferente do que se paga a ela, então o `vUnCom` só pré-preenche o preço de
 * compra na tela (#513), e o que se grava é o que a pessoa confirmou ali.
 *
 * Reimportar a mesma nota é recusado antes (chassi já cadastrado), então o conflito só acontece
 * quando a moto volta por outro CNPJ do grupo: aí a ficha da NF nova substitui a anterior, porque
 * é a compra mais recente que governa a NF de saída.
 */
export async function gravarFichaFiscalDasMotos(
  exec: Executor,
  fichas: { motoId: string; emitente: EmitenteNfe; ficha: FichaFiscal }[],
) {
  for (const { motoId, emitente, ficha } of fichas) {
    const campos = camposDaFicha(emitente, ficha)
    await exec.insert(motosFiscal).values({ motoId, ...campos }).onConflictDoUpdate({ target: motosFiscal.motoId, set: campos })
  }
  return fichas.length
}

function camposDaFicha(emitente: EmitenteNfe, ficha: FichaFiscal) {
  return {
    emitenteCnpj: emitente.cnpj,
    emitenteNome: emitente.nome || null,
    nfNumero: emitente.nfNumero || null,
    nfChave: emitente.nfChave || null,
    cProd: ficha.codigo || null,
    xProd: ficha.descricao || null,
    ncm: ficha.ncm,
    cest: ficha.cest || null,
    unidade: ficha.unidade || null,
    origem: ficha.origem || null,
    cfopEntrada: ficha.cfopEntrada || null,
    cstIcmsEntrada: ficha.cstIcmsEntrada || null,
    cstPis: ficha.cstPis || null,
    cstCofins: ficha.cstCofins || null,
    classTribIbsCbs: ficha.classTribIbsCbs || null,
    tpPint: ficha.tpPint || null,
  }
}

/** CNPJ de entrada resolvido pela regra (#630); sem ele, o gatilho da 0227 decide (exceção do script, #731). */
export type MotoConferida = { chassi: string; moto: MotoEntradaLote; precoCompra: string; movimento?: Movimento; cnpjEntradaId?: string }

/** Conta, grupo e CNPJs da loja de destino, lidos uma vez por pedido e passados adiante (#630). */
export type ContextoDaEntrada = { lojaId: string; contaId: string; grupoId: string | null; cnpjs: CnpjDoGrupo[] }

export async function contextoDaEntrada(exec: Pick<typeof db, 'select'>, lojaId: string): Promise<ContextoDaEntrada> {
  const contaId = await contaDaLoja(lojaId, exec)
  const grupoId = await grupoIdDaPropriaLoja(lojaId, exec)
  const cnpjs = grupoId ? await cnpjsDoGrupo(contaId, grupoId, exec) : []
  return { lojaId, contaId, grupoId, cnpjs }
}

type StatusDaMoto = (typeof motos.$inferSelect)['status']

/**
 * Moto já cadastrada que esta entrada move para o CNPJ que a comprou (ADR-0026, Cesar 08/12). A venda
 * anterior fica no histórico; a moto volta com o status da entrada.
 */
export type Movimento = {
  motoId: string
  lojaAnteriorId: string
  statusAnterior: StatusDaMoto
  lojaId: string
  grupoId: string
  cnpjGrupoId: string
  /** Pedido da venda que trouxe a moto (a venda de NF igual à que chega), para o histórico marcar o ciclo. */
  pedidoVendaId: string | null
}

type Planejamento = { movimentos: Map<string, Movimento>; recusas: Map<string, string> }

/**
 * Moto pelo chassi, só se estiver no escopo de quem dá a entrada: chassi de outra Conta, de grupo fora da
 * persona do admin_rede e chassi livre dão o mesmo `null`.
 */
async function motoDaConta(exec: Pick<typeof db, 'select'>, escopo: EscopoDoUsuario, chassi: string) {
  const [m] = await exec.select({
    id: motos.id,
    lojaId: motos.lojaId,
    status: motos.status,
    modeloId: motos.modeloId,
    arquivadaEm: motos.arquivadaEm,
    nfEntradaAtual: motos.notaFiscalEntrada,
    cnpjEntrada: cnpjsGrupo.cnpj,
  }).from(motos)
    .leftJoin(cnpjsGrupo, eq(cnpjsGrupo.id, motos.cnpjEntradaId))
    .where(and(eq(motos.chassi, chassi), inArray(motos.lojaId, lojasDoEscopo(escopo))))
    .limit(1)
  return m ?? null
}

/** Reserva ativa, pedido pendente e a venda mais recente da moto: o que decide se ela pode mudar de CNPJ. */
async function impedimentosDaMoto(exec: Pick<typeof db, 'select'>, motoId: string) {
  const [reserva] = await exec.select({ id: reservas.id }).from(reservas)
    .where(and(eq(reservas.motoId, motoId), eq(reservas.status, 'ativa'))).limit(1)
  const [pedidoAberto] = await exec.select({ id: pedidosVenda.id }).from(pedidosVenda)
    .where(and(eq(pedidosVenda.motoId, motoId), eq(pedidosVenda.status, 'pendente'))).limit(1)
  const [venda] = await exec.select({ nfSaida: vendas.notaFiscalSaida, pedidoId: vendas.pedidoVendaId }).from(vendas)
    .where(eq(vendas.motoId, motoId)).orderBy(desc(vendas.numero)).limit(1)
  return { temReservaOuPedidoAtivo: !!reserva || !!pedidoAberto, venda: venda ?? null }
}

/**
 * Motos desta entrada que já estão no escopo de quem dá a entrada: move, se entrada-mover-regras.ts deixa,
 * ou recusa com o motivo. Só entram as que trazem dado de XML (emitente e destinatário); planilha e entrada
 * manual seguem pela recusa de sempre. Chassi de outra Conta, de grupo fora da persona e moto arquivada
 * também seguem por ela.
 */
async function planejarMovimentos(exec: Pick<typeof db, 'select'>, ctx: ContextoDaEntrada, lista: MotoConferida[], usuario: QuemDaEntrada): Promise<Planejamento> {
  const planejamento: Planejamento = { movimentos: new Map(), recusas: new Map() }
  if (!lista.some(m => m.moto.emitenteCnpj && m.moto.destinatarioCnpj)) return planejamento
  const escopo: EscopoDoUsuario = { contaId: ctx.contaId, grupoLiberado: usuario.grupoLiberado }
  const grupoId = ctx.grupoId
  if (!grupoId) return planejamento
  // Liberação gradual (ADR-0022), decidida pelo grupo da loja de destino. Lida no mesmo executor da gravação, para que a
  // transação enxergue o que ela mesma grava; a memória de 30 s do servidor não entra aqui.
  const liberacao = await lerLinhas(exec, CHAVE_MOVER_MOTO_OUTRO_CNPJ)
  if (!liberadaNoGrupo(liberacao.get(CHAVE_MOVER_MOTO_OUTRO_CNPJ), grupoId)) return planejamento
  const cnpjsDoDestino = ctx.cnpjs.map(c => c.cnpj)
  for (const m of lista) {
    const emitenteCnpj = m.moto.emitenteCnpj
    const destinatarioCnpj = m.moto.destinatarioCnpj
    if (!emitenteCnpj || !destinatarioCnpj) continue
    const atual = await motoDaConta(exec, escopo, m.chassi)
    if (!atual || atual.arquivadaEm) continue
    const { temReservaOuPedidoAtivo, venda } = await impedimentosDaMoto(exec, atual.id)
    const motivo = motivoParaMoverMoto(
      {
        arquivada: false,
        modeloId: atual.modeloId,
        nfEntradaAtual: atual.nfEntradaAtual,
        cnpjEntradaAtual: atual.cnpjEntrada,
        temReservaOuPedidoAtivo,
        vendaAtual: venda ? { nfSaida: venda.nfSaida } : null,
      },
      { numero: m.moto.notaFiscal.trim(), modeloId: m.moto.modeloId, emitenteCnpj, destinatarioCnpj },
      cnpjsDoDestino,
    )
    // O novo CNPJ de entrada é o próprio destinatário da NF (#630, M10): a regra já garante que ele é do grupo.
    const cnpjGrupoId = cnpjGrupoDoDestinatario(destinatarioCnpj, ctx.cnpjs)
    if (motivo || !cnpjGrupoId) {
      planejamento.recusas.set(m.chassi, `${m.chassi}: chassi já existe no sistema (${motivo ?? FRASE_NF_FORA_DO_GRUPO_DE_DESTINO})`)
    } else {
      planejamento.movimentos.set(m.chassi, {
        motoId: atual.id,
        lojaAnteriorId: atual.lojaId,
        statusAnterior: atual.status,
        lojaId: ctx.lojaId,
        grupoId,
        cnpjGrupoId,
        pedidoVendaId: venda?.pedidoId ?? null,
      })
    }
  }
  return planejamento
}

/**
 * Move a moto para o CNPJ que a NF traz (o destinatário, do grupo da loja de destino). Passa por cima da regra de venda vigente que não volta ao
 * estoque (estado-moto.ts) só neste caso: quem chama já conferiu motivoParaMoverMoto, que deixa passar
 * apenas a venda cuja NF de saída é a própria NF que chega. A venda fica no histórico; a moto volta com
 * o status da entrada, então a venda nova espera a montagem (caixa e em transporte não vendem).
 */
async function moverMotoDaEntrada(
  exec: Executor,
  m: MotoConferida & { movimento: Movimento },
  e: { usuarioId: string; status: StatusNaEntrada },
): Promise<string> {
  const nf = m.moto.notaFiscal.trim()
  const { movimento } = m
  // O planejamento leu a moto sem travá-la. Trava aqui e reconfere o que ele viu: entre conferir e gravar, outra
  // sessão pode ter reservado, vendido, arquivado ou já movido a moto (duas importações do mesmo XML).
  const [travada] = await exec.select({ lojaId: motos.lojaId, status: motos.status, arquivadaEm: motos.arquivadaEm }).from(motos)
    .where(eq(motos.id, movimento.motoId)).for('update')
  const agora = await impedimentosDaMoto(exec, movimento.motoId)
  if (
    !travada || travada.arquivadaEm
    || travada.lojaId !== movimento.lojaAnteriorId || travada.status !== movimento.statusAnterior
    || agora.temReservaOuPedidoAtivo || (agora.venda?.pedidoId ?? null) !== movimento.pedidoVendaId
  ) throw new MotoMudouNaEntrada(m.chassi)
  await exec.update(motos).set({
    lojaId: movimento.lojaId,
    grupoEntradaId: movimento.grupoId,
    cnpjEntradaId: movimento.cnpjGrupoId,
    notaFiscalEntrada: nf,
    status: e.status,
    disponibilidade: null,
    cor: normalizarCor(m.moto.cor),
    motor: m.moto.motor?.trim() || null,
    precoCompra: m.precoCompra,
  }).where(eq(motos.id, movimento.motoId))
  await exec.insert(historicoEstoque).values({
    motoId: movimento.motoId,
    lojaOrigemId: movimento.lojaAnteriorId,
    lojaDestinoId: movimento.lojaId,
    usuarioId: e.usuarioId,
    tipo: 'entrada',
    statusAnterior: movimento.statusAnterior,
    statusNovo: e.status,
    referenciaTipo: movimento.pedidoVendaId ? 'pedido_venda' : null,
    referenciaId: movimento.pedidoVendaId,
    observacao: `Entrada NF ${nf}: moto movida de outro CNPJ do grupo`,
  })
  return movimento.motoId
}

/** Recusa da gravação que encontra a moto diferente do que a conferência viu. A frase já leva o chassi. */
class MotoMudouNaEntrada extends Error {
  constructor(chassi: string) {
    super(`${chassi}: a moto mudou durante a importação. Confira o estoque e importe de novo.`)
  }
}

/** Uma moto da entrada já conferida: move a que a Conta já tem, insere a nova. */
async function gravarMotoConferida(
  exec: Executor,
  m: MotoConferida,
  e: { lojaId: string; usuarioId: string; status: StatusNaEntrada },
): Promise<string> {
  if (m.movimento) return moverMotoDaEntrada(exec, { ...m, movimento: m.movimento }, e)
  return inserirMotoDaEntrada(exec, { ...m, lojaId: e.lojaId, usuarioId: e.usuarioId, status: e.status })
}

/**
 * Quem dá a entrada: só o grupo liberado da persona do admin_rede muda a frase do chassi.
 * Obrigatório de propósito: quem esquecer de passar não volta a revelar o grupo irmão.
 */
export type QuemDaEntrada = { grupoLiberado: string | null }

/**
 * Motos de XML cuja nota não foi emitida para um CNPJ de loja do grupo da loja de destino (#674). Chassi que já
 * é moto no escopo de quem dá a entrada fica de fora: segue pela recusa de sempre (planejarMovimentos e chassi já
 * cadastrado). Conta, grupo e CNPJs vêm do contexto da loja, lido no servidor, nunca do pedido.
 */
export async function motosForaDoGrupoDaLoja(
  exec: Pick<typeof db, 'select'>,
  ctx: ContextoDaEntrada,
  usuario: QuemDaEntrada,
  motosDeXml: { chassi: string; destinatarioCnpj?: string }[],
): Promise<{ chassi: string; destinatarioCnpj?: string }[]> {
  const candidatas = motosDeXml.map(m => ({ chassi: chaveDoChassi(m.chassi), destinatarioCnpj: m.destinatarioCnpj })).filter(m => m.chassi)
  if (!candidatas.length) return []
  const noEscopo = new Set(await chassisNasMotos(candidatas.map(m => m.chassi), ctx.contaId, usuario.grupoLiberado, exec))
  return candidatas.filter(m => !noEscopo.has(m.chassi) && cnpjGrupoDoDestinatario(m.destinatarioCnpj, ctx.cnpjs) === null)
}

/**
 * Moto sem destinatário de XML (planilha e manual) precisa de um CNPJ que a diga: o comprador do pedido, ou o
 * único CNPJ do grupo. Recusa do pedido inteiro, com a frase, antes de gravar qualquer moto (#630, M8).
 */
export function recusaDoCnpjDoPedido(cnpjs: readonly CnpjDoGrupo[], comprador: string | undefined, haMotoSemXml: boolean): string[] {
  if (!haMotoSemXml) return []
  const r = cnpjDeEntradaDaMoto({}, cnpjs, comprador)
  return r.ok ? [] : [r.frase]
}

/** XML fora do grupo sai sem CNPJ de entrada: quem decide é o gatilho da 0227 (exceção do script, #731). */
function resolverCnpjDeEntrada(moto: MotoEntradaLote, cnpjs: readonly CnpjDoGrupo[], comprador: string | undefined):
  { ok: true; cnpjEntradaId?: string } | { ok: false; frase: string } {
  const r = cnpjDeEntradaDaMoto(moto, cnpjs, comprador)
  return r.ok ? { ok: true, cnpjEntradaId: r.cnpjGrupoId ?? undefined } : r
}

/**
 * Confere as motos de uma entrada tudo ou nada, sem gravar: chassi repetido, modelo que a
 * Conta da loja não usa, preço vazio e chassi já cadastrado viram erro. Conferido antes de
 * gravar porque um insert que falha dentro da transação a invalida inteira.
 */
export async function conferirMotosDaEntrada(
  exec: Pick<typeof db, 'select'>,
  lojaId: string,
  motosDaNota: MotoEntradaLote[],
  /** Quem dá a entrada. Na persona do admin_rede (#517), chassi fora do grupo liberado recebe a frase neutra. */
  usuario: QuemDaEntrada,
): Promise<{ prontas: MotoConferida[]; erros: string[] }> {
  return conferirComContexto(exec, await contextoDaEntrada(exec, lojaId), motosDaNota, usuario)
}

/** A conferência de `conferirMotosDaEntrada` com o contexto já lido: a nota com peças não lê a loja de novo. */
export async function conferirComContexto(
  exec: Pick<typeof db, 'select'>,
  ctx: ContextoDaEntrada,
  motosDaNota: MotoEntradaLote[],
  usuario: QuemDaEntrada,
  comprador?: string,
): Promise<{ prontas: MotoConferida[]; erros: string[] }> {
  const modelosValidos = await modelosUsaveisPelaConta(
    ctx.contaId,
    [...new Set(motosDaNota.map(m => m.modeloId).filter(Boolean))],
    exec,
  )
  const { prontas, erros } = separarMotosDaEntrada(motosDaNota, modelosValidos)
  if (!prontas.length) return { prontas, erros }

  const recusaDoPedido = recusaDoCnpjDoPedido(ctx.cnpjs, comprador, temMotoSemXml(prontas))
  if (recusaDoPedido.length) return { prontas: [], erros: [...erros, ...recusaDoPedido] }

  const { movimentos, recusas } = await planejarMotosDaEntrada(exec, ctx, prontas, usuario)
  return {
    prontas: prontas.map(p => {
      // Depois da recusa do pedido, toda moto resolve: o ok:false aqui não acontece.
      const cnpj = resolverCnpjDeEntrada(p.moto, ctx.cnpjs, comprador)
      const conferida: MotoConferida = { ...p, cnpjEntradaId: cnpj.ok ? cnpj.cnpjEntradaId : undefined }
      return movimentos.has(p.chassi) ? { ...conferida, movimento: movimentos.get(p.chassi) } : conferida
    }),
    erros: [...erros, ...recusas.values()],
  }
}

/** Chassi de outra Conta: a frase não diz que ele existe lá (#456). */
export const CHASSI_RECUSADO = 'não deu para registrar este chassi. Confira o número.'

const fraseDoChassiCadastrado = (m: { noEscopo: boolean; arquivada: boolean }) =>
  !m.noEscopo ? CHASSI_RECUSADO
    : m.arquivada ? CHASSI_ARQUIVADO
      : 'chassi já existe no sistema'

/**
 * A recusa de cada chassi da lista que já é moto, na ordem da lista. Fora do escopo de quem dá a
 * entrada (outra Conta, ou grupo não liberado na persona do admin_rede) recusa sem dizer que existe,
 * arquivado ou não (#456, #517); o arquivado do escopo orienta o RADAR (#691).
 */
export async function recusasDeChassiCadastrado(exec: Pick<typeof db, 'select'>, escopo: EscopoDoUsuario, chassis: string[]): Promise<string[]> {
  return [...(await recusasPorChassiCadastrado(exec, escopo, chassis)).values()]
}

/** A mesma recusa de `recusasDeChassiCadastrado`, indexada pelo chassi que já é moto. */
async function recusasPorChassiCadastrado(exec: Pick<typeof db, 'select'>, escopo: EscopoDoUsuario, chassis: string[]): Promise<Map<string, string>> {
  const recusas = new Map<string, string>()
  if (!chassis.length) return recusas
  const existentes = await exec.select({
    chassi: motos.chassi,
    arquivadaEm: motos.arquivadaEm,
    noEscopo: sql<boolean>`${inArray(motos.lojaId, lojasDoEscopo(escopo))}`,
  }).from(motos).where(inArray(motos.chassi, chassis))
  const porChassi = new Map(existentes.map(m => [m.chassi, m]))
  for (const chassi of chassis) {
    const m = porChassi.get(chassi)
    if (m) recusas.set(chassi, `${chassi}: ${fraseDoChassiCadastrado({ noEscopo: m.noEscopo, arquivada: m.arquivadaEm !== null })}`)
  }
  return recusas
}

/**
 * Planeja movimentos e recusas e junta a elas o chassi que já é moto no escopo de quem dá a entrada. Quem move
 * ou já tem recusa não passa pela checagem de chassi cadastrado. Vale para a conferência da nota e para a
 * gravação moto a moto: sem isso, moto de XML de fora (sem CNPJ de entrada) bate no NOT NULL do CNPJ de entrada,
 * em 2+ CNPJs, antes da unicidade do chassi (#630, N3).
 */
async function planejarMotosDaEntrada(exec: Pick<typeof db, 'select'>, ctx: ContextoDaEntrada, motos: MotoConferida[], usuario: QuemDaEntrada): Promise<Planejamento> {
  const { movimentos, recusas } = await planejarMovimentos(exec, ctx, motos, usuario)
  const cadastrados = await recusasPorChassiCadastrado(
    exec,
    { contaId: ctx.contaId, grupoLiberado: usuario.grupoLiberado },
    motos.map(m => m.chassi).filter(c => !movimentos.has(c) && !recusas.has(c)),
  )
  return { movimentos, recusas: new Map([...recusas, ...cadastrados]) }
}

/**
 * Frase do insert que falhou na Entrada manual ou por planilha, moto a moto. Chave duplicada
 * recebe a mesma recusa da conferência da nota (#456, #691); outro erro vai com a mensagem.
 */
async function recusaDoInsertDaMoto(exec: Pick<typeof db, 'select'>, destino: { contaId: string; usuario: QuemDaEntrada }, chassi: string, erro: unknown): Promise<string> {
  if (erro instanceof MotoMudouNaEntrada) return erro.message
  const e = (erro ?? {}) as { code?: string; cause?: { code?: string }; message?: string }
  if (!ehChaveDuplicada(e)) return `${chassi}: ${e.message}`
  const escopo = { contaId: destino.contaId, grupoLiberado: destino.usuario.grupoLiberado }
  const [recusa] = await recusasDeChassiCadastrado(exec, escopo, [chassi])
  return recusa ?? `${chassi}: ${CHASSI_RECUSADO}`
}

/**
 * Entrada manual e por planilha: grava moto a moto, cada uma num savepoint, e a que falha não
 * impede as outras. Devolve o id de cada moto que entrou e a recusa das outras, na frase do escopo
 * de quem dá a entrada.
 */
export async function inserirMotosUmaAUma(
  exec: Pick<typeof db, 'select' | 'transaction'>,
  e: { lojaId: string; usuario: QuemDaEntrada & { id: string }; status: StatusNaEntrada; motos: MotoConferida[]; comprador?: string; ctx?: ContextoDaEntrada },
): Promise<{ idPorChassi: Map<string, string>; erros: string[] }> {
  const idPorChassi = new Map<string, string>()
  const erros: string[] = []
  const ctx = e.ctx ?? await contextoDaEntrada(exec, e.lojaId)
  const { movimentos, recusas } = await planejarMotosDaEntrada(exec, ctx, e.motos, e.usuario)
  for (const m of e.motos) {
    const recusa = recusas.get(m.chassi)
    if (recusa) {
      erros.push(recusa)
      continue
    }
    const cnpj = resolverCnpjDeEntrada(m.moto, ctx.cnpjs, e.comprador)
    if (!cnpj.ok) {
      erros.push(`${m.chassi}: ${cnpj.frase}`)
      continue
    }
    const conferida: MotoConferida = { ...m, cnpjEntradaId: cnpj.cnpjEntradaId, movimento: movimentos.get(m.chassi) }
    try {
      const id = await exec.transaction(sp => gravarMotoConferida(sp, conferida, { lojaId: e.lojaId, usuarioId: e.usuario.id, status: e.status }))
      idPorChassi.set(m.chassi, id)
    } catch (erro) {
      erros.push(await recusaDoInsertDaMoto(exec, { contaId: ctx.contaId, usuario: e.usuario }, m.chassi, erro))
    }
  }
  return { idPorChassi, erros }
}

/** Grava as motos já conferidas e a ficha fiscal de cada uma. Devolve quantas fichas entraram. */
export async function gravarMotosConferidas(
  exec: Executor,
  e: { lojaId: string; usuarioId: string; status: StatusNaEntrada; prontas: MotoConferida[]; fiscais: FichaDaMoto[] },
): Promise<number> {
  const idPorChassi = new Map<string, string>()
  for (const p of e.prontas) {
    idPorChassi.set(p.chassi, await gravarMotoConferida(exec, p, { lojaId: e.lojaId, usuarioId: e.usuarioId, status: e.status }))
  }
  return gravarFichaFiscalDasMotos(exec, e.fiscais
    .map(f => ({ ...f, motoId: idPorChassi.get(f.chassi.trim().toUpperCase()) }))
    .filter((f): f is typeof f & { motoId: string } => !!f.motoId))
}

/**
 * Lote inteiro ou nada, para o onboarding de uma loja (scripts/importar-motos-xml.ts), com a
 * mesma conferência da nota com peças. Quem chama abre a transação. A loja precisa existir e
 * estar ativa; o usuário fica no histórico. O onboarding sempre entra como Caixa (#10).
 */
export async function gravarLoteDeEntrada(
  exec: Pick<typeof db, 'select' | 'insert' | 'update'>,
  e: {
    lojaId: string
    usuarioId: string
    motos: MotoEntradaLote[]
    fiscais: FichaDaMoto[]
  },
): Promise<{ motos: number; fichas: number }> {
  const [loja] = await exec.select({ id: lojas.id }).from(lojas)
    .where(and(eq(lojas.id, e.lojaId), eq(lojas.ativa, true))).limit(1)
  if (!loja) throw new Error('Loja não encontrada')
  if (!e.motos.length) return { motos: 0, fichas: 0 }

  // Onboarding pelo operador do MOVA, fora de persona.
  const { prontas, erros } = await conferirMotosDaEntrada(exec, e.lojaId, e.motos, { grupoLiberado: null })
  if (erros.length) throw new Error(`Nada foi gravado:\n${erros.join('\n')}`)
  const fichas = await gravarMotosConferidas(exec, { lojaId: e.lojaId, usuarioId: e.usuarioId, status: 'caixa', prontas, fiscais: e.fiscais })
  return { motos: prontas.length, fichas }
}
