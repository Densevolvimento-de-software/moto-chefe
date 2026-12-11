'use server'
import { and, eq, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { grupos, motos, notasFiscaisDevolucao, notasFiscaisSaida, vendas } from '@/lib/db/schema'
import { getUsuarioLogado } from '@/lib/auth'
import { registrarAcaoSensivel, registrarAcaoSensivelSemFalhar } from '@/lib/log-acoes'
import { motivoDoErro } from '@/lib/erro-motivo'
import { RecusaUsuario } from '@/lib/resultado-action'
import { ehUuid } from '@/lib/uuid'
import { diaBrt } from '@/lib/data-venda'
import { notaSaidaDoUsuario } from '@/lib/nota-saida-do-usuario'
import { complementoDeConfiguracao } from '@/lib/nf-saida-vendedor'
import { acompanhar } from '@/lib/notagateway/acompanhar'
import { ambienteDaNg, divergenciaDeAmbiente, ForaDaProducao, mensagemDeErroDaNg } from '@/lib/notagateway/ambiente'
import { configNotaGateway, consultarNfe, enviarNfe, NfeRecusada, type ConfigNotaGateway, type NfeConsultada } from '@/lib/notagateway/client'
import {
  camposIniciais, JA_EXISTE_DEVOLUCAO, montarNfeDevolucao, payloadDaVenda, SEM_DADOS_DA_VENDA, validarCampos, validarMotivo,
  type CamposFiscaisTela, type NfeVendaPayload,
} from '@/lib/notagateway/devolucao'
import {
  aplicarRetornoDevolucao, CancelamentoEmAndamento, DevolucaoJaExiste, DevolucaoMudou, devolucaoDoUsuario, devolucoesDaNota, escolherDevolucao,
  gravarDevolucao, type ResultadoGravacao,
} from '@/lib/notagateway/devolucao-banco'
import { filtroDeNfDaConta } from '@/lib/notagateway/nf-viva'
import { ehDevolucaoViva, ehFinal, ehRecusada, MINUTOS_PARA_DESCARTAR, podeDescartarTentativa, STATUS_QUE_VALEM_NA_SEFAZ } from '@/lib/notagateway/status'
import { podeConfigurarFiscal, podeDevolverNf, podeDevolverNota } from './papeis-nf-saida'

/**
 * NF de devolução de uma NF de saída do MOVA. Só quem opera a NF de saída (admin_geral, admin_socio, aux_adm).
 * Do navegador vêm só o id, o motivo e os campos fiscais; chave, valor, cliente e CNPJ saem do banco.
 * Nenhuma chamada à Nota Gateway acontece dentro de transação. Nunca mexe em venda, moto nem pedido.
 */

export type DevolucaoResumo = {
  id: string; ambiente: string; status: string; motivoStatus: string | null; numero: string | null; serie: string | null
  linkDanfe: string | null; linkXml: string | null; criadoEm: string; dataAutorizacao: string | null
  /** Desde quando está nesta tentativa (ISO): o reenvio renova; é daqui que se conta o descarte. */
  enviandoDesde: string
  /** Pode descartar agora: a mesma regra de descartarDevolucaoAction, calculada no servidor. */
  podeDescartar: boolean
}
export type PreviaDevolucao =
  | {
    ok: true
    original: { numero: string; serie: string | null; data: string; cliente: string; chassi: string | null; valor: number; emitente: string }
    campos: CamposFiscaisTela
    interestadual: boolean
    ciclomotor: boolean
    devolucoes: DevolucaoResumo[]
    /** null quando pode; senão, a frase do porquê. */
    podeEmitir: string | null
  }
  | { ok: false; error: string }
export type ResultadoDevolucao = { ok: true; devolucao: DevolucaoResumo } | { ok: false; error: string; devolucao?: DevolucaoResumo }

type Usuario = Awaited<ReturnType<typeof getUsuarioLogado>>
type Linha = typeof notasFiscaisDevolucao.$inferSelect

const NAO_ACHOU_NOTA = 'Nota não encontrada'
const NAO_ACHOU_DEVOLUCAO = 'Devolução não encontrada'
const ERRO_GENERICO = 'Não foi possível concluir. Tente de novo.'

async function exigirPapel(acao: string): Promise<Usuario> {
  const u = await getUsuarioLogado()
  if (!podeDevolverNf(u.papel)) throw new RecusaUsuario(`Sem permissão para ${acao} NF de devolução`)
  return u
}

const idValido = (id: unknown): id is string => typeof id === 'string' && ehUuid(id)

/** A nota do usuário; id inválido, inexistente e de outra Conta recebem a mesma frase. */
async function notaDoUsuario(usuario: Usuario, notaId: unknown) {
  if (!idValido(notaId)) throw new RecusaUsuario(NAO_ACHOU_NOTA)
  const nota = await notaSaidaDoUsuario(usuario, notaId)
  if (!nota) throw new RecusaUsuario(NAO_ACHOU_NOTA)
  return nota
}

async function devolucaoDoUsuarioOuErro(usuario: Usuario, devolucaoId: unknown): Promise<Linha> {
  if (!idValido(devolucaoId)) throw new RecusaUsuario(NAO_ACHOU_DEVOLUCAO)
  const d = await devolucaoDoUsuario(usuario, devolucaoId)
  if (!d) throw new RecusaUsuario(NAO_ACHOU_DEVOLUCAO)
  return d
}

/** Começos das frases que o cliente da Nota Gateway monta só com as mensagens documentadas (client.ts); o resto do erro de lá pode ecoar dado interno. */
const FRASES_DA_NG = ['Falha ao consultar a nota: ', 'Nota Gateway com erro interno (']

/**
 * Só chega à tela o que é nosso (RecusaUsuario), a recusa da Nota Gateway (NfeRecusada), a frase de ambiente e as
 * frases documentadas do cliente. Qualquer outro erro (banco, pool, rede) vira a frase genérica, e o motivo vai ao log.
 */
function erroParaTela(err: unknown, papel: string | null): string {
  const conhecido = err instanceof RecusaUsuario || err instanceof ForaDaProducao || err instanceof NfeRecusada
    || (err instanceof Error && FRASES_DA_NG.some(f => err.message.startsWith(f)))
  if (!conhecido) {
    console.error('[nf-devolucao]', motivoDoErro(err))
    return ERRO_GENERICO
  }
  return mensagemDeErroDaNg(err, papel !== null && podeDevolverNf(papel))
}

async function configDoGrupo(grupoId: string, papel: string): Promise<ConfigNotaGateway> {
  const cfg = await configNotaGateway(grupoId)
  if (!cfg) throw new RecusaUsuario(`Emissão pelo MOVA não configurada para este grupo. ${complementoDeConfiguracao(podeConfigurarFiscal(papel))}`)
  return cfg
}

const resumoDe = (l: Linha): DevolucaoResumo => ({
  id: l.id, ambiente: l.ambiente, status: l.status, motivoStatus: l.motivoStatus, numero: l.numero, serie: l.serie,
  linkDanfe: l.linkDanfe, linkXml: l.linkXml, criadoEm: l.criadoEm.toISOString(), dataAutorizacao: l.dataAutorizacao?.toISOString() ?? null,
  enviandoDesde: l.atualizadoEm.toISOString(),
  podeDescartar: podeDescartarTentativa({ status: l.status, criadoEm: l.atualizadoEm.toISOString() }, new Date()),
})

async function resumoPorId(id: string): Promise<DevolucaoResumo> {
  const [l] = await db.select().from(notasFiscaisDevolucao).where(eq(notasFiscaisDevolucao.id, id)).limit(1)
  return resumoDe(l)
}

/** A devolução que ainda vale para a nota (a mesma condição do índice de uma viva por nota e ambiente). */
async function devolucaoViva(usuario: Usuario, notaId: string, ambiente: string): Promise<Linha | null> {
  return (await devolucoesDaNota(db, usuario, notaId)).find(d => d.ambiente === ambiente && ehDevolucaoViva(d.status)) ?? null
}

/** Resposta de uma devolução já gravada: recusada pela SEFAZ é erro com a linha; o resto é a situação atual. */
function desfecho(devolucao: DevolucaoResumo): ResultadoDevolucao {
  if (ehRecusada(devolucao.status)) {
    return { ok: false, error: `A devolução não foi autorizada: ${devolucao.motivoStatus ?? 'sem motivo informado'}`, devolucao }
  }
  return { ok: true, devolucao }
}

/**
 * Uma linha no log nf_devolucao com o estado atual da devolução. Lê a linha e o número da nota original do banco, e nunca
 * falha: o que já aconteceu na Nota Gateway não pode virar erro por causa do log. `etapa` marca o que não é o envio.
 */
async function registrarDevolucao(usuarioId: string, devolucaoId: string, etapa?: 'consulta' | 'descarte') {
  try {
    const t = notasFiscaisDevolucao
    const [l] = await db.select({ d: t, notaNumero: notasFiscaisSaida.numero }).from(t)
      .innerJoin(notasFiscaisSaida, eq(notasFiscaisSaida.id, t.notaOriginalId)).where(eq(t.id, devolucaoId)).limit(1)
    if (!l) return
    await registrarAcaoSensivelSemFalhar({
      tipo: 'nf_devolucao', usuarioId, grupoId: l.d.grupoId,
      detalhe: {
        origem: 'mova', ...(etapa ? { etapa } : {}), devolucaoId, notaId: l.d.notaOriginalId, notaOriginalNumero: l.notaNumero,
        vendaId: l.d.vendaId, numeroVenda: l.d.vendaNumero, numeroNf: l.d.numero, ambiente: l.d.ambiente,
        status: l.d.status, motivoStatus: l.d.motivoStatus,
      },
    })
  } catch (e) {
    console.error('[log-acoes] falha ao registrar nf_devolucao:', motivoDoErro(e))
  }
}

/** Grava o que a Nota Gateway disse. A devolução que passa a Autorizada ganha a sua linha no log (só na troca de status). */
async function aplicarConsultada(l: Pick<Linha, 'id' | 'status'>, n: NfeConsultada, usuarioId: string) {
  await aplicarRetornoDevolucao(db, l.id, n)
  if (n.status === 'Autorizada' && l.status !== 'Autorizada') await registrarDevolucao(usuarioId, l.id, 'consulta')
}

/** Consulta a Nota Gateway pelo id da devolução e grava o que ela disser. */
async function reconsultar(l: Linha, cfg: ConfigNotaGateway, usuarioId: string, opcoes: { estrito?: boolean } = {}) {
  const n = await consultarNfe(cfg, l.idExterno, opcoes)
  if (n) await aplicarConsultada(l, n, usuarioId)
  return n
}

async function chassiDaNota(nota: { vendaId: string | null }, payload: NfeVendaPayload): Promise<string | null> {
  const doPayload = payload.itens[0].veiculoNovo?.chassi
  if (doPayload) return doPayload
  if (!nota.vendaId) return null
  const [m] = await db.select({ chassi: motos.chassi }).from(vendas).innerJoin(motos, eq(motos.id, vendas.motoId))
    .where(eq(vendas.id, nota.vendaId)).limit(1)
  return m?.chassi ?? null
}

type NotaDaDevolucao = Awaited<ReturnType<typeof notaDoUsuario>>

/** A decisão de "pode devolver" sobre o que o banco guarda da nota; a mesma função que a tela usa (papeis-nf-saida.ts). */
const podeDevolverANota = (papel: string, nota: NotaDaDevolucao) => podeDevolverNota(papel, {
  status: nota.status, ambiente: nota.ambiente, numero: nota.numero, chave: nota.chave,
  dataAutorizacao: nota.dataAutorizacao ? nota.dataAutorizacao.toISOString() : null,
  temDadosDaVenda: payloadDaVenda(nota.payload) !== null,
}, new Date())

export async function previsualizarDevolucaoAction(notaId: string): Promise<PreviaDevolucao> {
  let papel: string | null = null
  try {
    const usuario = await exigirPapel('emitir')
    papel = usuario.papel
    const nota = await notaDoUsuario(usuario, notaId)
    const payload = payloadDaVenda(nota.payload)
    if (!payload) return { ok: false, error: SEM_DADOS_DA_VENDA }

    const campos = camposIniciais(payload)
    const item = payload.itens[0]
    const [grupo] = await db.select({ nome: grupos.nome }).from(grupos).where(eq(grupos.id, nota.grupoId)).limit(1)
    const devolucoes = (await devolucoesDaNota(db, usuario, nota.id)).map(resumoDe)

    const pode = podeDevolverANota(usuario.papel, nota)
    let podeEmitir: string | null = pode.ok ? null : pode.erro
    if (!podeEmitir && (await devolucaoViva(usuario, nota.id, nota.ambiente))) podeEmitir = JA_EXISTE_DEVOLUCAO

    return {
      ok: true,
      original: {
        numero: nota.numero ?? '', serie: nota.serie,
        data: nota.dataAutorizacao ? diaBrt(nota.dataAutorizacao.toISOString()) : '',
        cliente: payload.cliente.nome,
        chassi: await chassiDaNota(nota, payload),
        valor: item.valorUnitario * item.quantidade,
        emitente: grupo?.nome ?? '',
      },
      campos,
      interestadual: String(item.cfop).startsWith('6') || Object.keys(campos.difal).length > 0,
      ciclomotor: !!item.veiculoNovo,
      devolucoes,
      podeEmitir,
    }
  } catch (err) {
    return { ok: false, error: erroParaTela(err, papel) }
  }
}

export async function transmitirDevolucaoAction(notaId: string, motivo: string, campos: CamposFiscaisTela): Promise<ResultadoDevolucao> {
  let papel: string | null = null
  let devolucaoId: string | null = null
  try {
    const usuario = await exigirPapel('emitir')
    papel = usuario.papel
    const nota = await notaDoUsuario(usuario, notaId)

    const pode = podeDevolverANota(usuario.papel, nota)
    if (!pode.ok) return { ok: false, error: pode.erro }
    const m = validarMotivo(motivo)
    if (!m.ok) return { ok: false, error: m.erro }
    const c = validarCampos(campos)
    if (!c.ok) return { ok: false, error: c.erro }
    const payloadOriginal = payloadDaVenda(nota.payload)
    if (!payloadOriginal) return { ok: false, error: SEM_DADOS_DA_VENDA }

    // A credencial é a do grupo da nota original, e o ambiente dela tem de ser o da nota.
    const cfg = await configDoGrupo(nota.grupoId, usuario.papel)
    const divergencia = divergenciaDeAmbiente(nota.ambiente, cfg.ambiente, 'devolvê-la')
    if (divergencia) return { ok: false, error: divergencia }

    // Devolução que ainda vale: nunca um segundo POST. Em andamento, consulta e responde; final, recusa.
    const viva = await devolucaoViva(usuario, nota.id, nota.ambiente)
    if (viva) {
      if (ehFinal(viva.status)) return { ok: false, error: JA_EXISTE_DEVOLUCAO, devolucao: resumoDe(viva) }
      await reconsultar(viva, cfg, usuario.id)
      return desfecho(await resumoPorId(viva.id))
    }
    // Tentativa descartada que aparece depois na Nota Gateway volta a valer: emitir outra seria a segunda devolução.
    const descartadas = await db.select().from(notasFiscaisDevolucao).where(and(
      eq(notasFiscaisDevolucao.notaOriginalId, nota.id), eq(notasFiscaisDevolucao.ambiente, nota.ambiente), eq(notasFiscaisDevolucao.status, 'Descartada')))
    for (const d of descartadas) {
      // Estrito: só o "não encontrada" da Nota Gateway prova que a tentativa não chegou; um 404 solto não.
      if (await reconsultar(d, cfg, usuario.id, { estrito: true })) return desfecho(await resumoPorId(d.id))
    }

    // A original tem de seguir valendo na Nota Gateway: cancelada lá, não há o que devolver.
    const naNg = await consultarNfe(cfg, nota.idExterno)
    if (!naNg) return { ok: false, error: 'A Nota Gateway não encontrou a NF original: não dá para devolver' }
    if (!STATUS_QUE_VALEM_NA_SEFAZ.includes(naNg.status)) {
      return { ok: false, error: naNg.status === 'Cancelada' ? 'Esta NF foi cancelada: não há o que devolver' : 'Só se devolve NF autorizada. Consulte a NF e tente de novo' }
    }

    const ambiente = ambienteDaNg(nota.ambiente)
    const original = {
      numero: nota.numero!, chave: nota.chave!, dataAutorizacao: nota.dataAutorizacao!.toISOString(), payload: payloadOriginal,
    }
    const chassi = await chassiDaNota(nota, payloadOriginal)

    // Antes de gravar e de enviar, pergunta à Nota Gateway pelo id que vai sair (como a NF de saída), fora da transação.
    // Falha de rede aqui recusa sem linha e sem POST.
    const chaveDaEscolha = { grupoId: nota.grupoId, vendaNumero: nota.vendaNumero, ambiente, notaOriginalId: nota.id }
    let aPartirDe = 1
    let escolha = await escolherDevolucao(db, chaveDaEscolha, aPartirDe)
    for (;;) {
      const conhecida = await consultarNfe(cfg, escolha.idExterno)
      if (!conhecida) break
      if (escolha.reenvia) {
        // Reenvio de uma recusa que lá ainda está recusada: segue. Se lá a nota já não está recusada (um Negada velho
        // pode ter coberto o Enviando enquanto o POST real autorizava), vale o que a Nota Gateway diz, e não há POST.
        if (ehRecusada(conhecida.status)) break
        await aplicarConsultada(escolha.reenvia, conhecida, usuario.id)
        return desfecho(await resumoPorId(escolha.reenvia.id))
      }
      // Id novo que a Nota Gateway já conhece (bancos que dividem a conta dela): não se reusa, passa para o próximo.
      aPartirDe = escolha.sufixo + 1
      if (aPartirDe > 50) throw new RecusaUsuario('Não achei um número de controle livre para esta devolução')
      escolha = await escolherDevolucao(db, chaveDaEscolha, aPartirDe)
    }

    let gravada: ResultadoGravacao
    try {
      gravada = await db.transaction(async tx => {
        const g = await gravarDevolucao(tx, {
          notaOriginalId: nota.id, grupoId: nota.grupoId, vendaId: nota.vendaId, vendaNumero: nota.vendaNumero,
          clienteNome: payloadOriginal.cliente.nome, chassi, ambiente, motivo: m.motivo, emitidaPor: usuario.id, aPartirDe,
          filtroDaConta: filtroDeNfDaConta(usuario),
          esperado: { idExterno: escolha.idExterno, reenviaId: escolha.reenvia?.id ?? null },
          montar: idExterno => montarNfeDevolucao({ idExterno, ambiente, original, campos: c.campos, motivo: m.motivo }),
        })
        // O reenvio apagou o motivo da recusa anterior: ele fica no log, na mesma transação (como gravarEnvio, #347).
        // Se o log falhar, o reenvio cai antes de qualquer envio à Nota Gateway.
        if (g.anterior) {
          await registrarAcaoSensivel({
            tipo: 'nf_devolucao', usuarioId: usuario.id, grupoId: nota.grupoId,
            detalhe: {
              origem: 'mova', etapa: 'reenvio', devolucaoId: g.id, notaId: nota.id, notaOriginalNumero: nota.numero,
              vendaId: nota.vendaId, numeroVenda: nota.vendaNumero, numeroNf: g.anterior.numero, ambiente,
              statusAnterior: g.anterior.status, motivoAnterior: g.anterior.motivoStatus,
            },
          }, tx).catch(e => {
            console.error('[nf-devolucao] o log do reenvio não gravou; o reenvio foi cancelado:', motivoDoErro(e))
            throw new RecusaUsuario('Não foi possível registrar o reenvio. Tente de novo.')
          })
        }
        return g
      })
    } catch (err) {
      if (err instanceof DevolucaoJaExiste || err instanceof DevolucaoMudou || err instanceof CancelamentoEmAndamento) return { ok: false, error: err.message }
      throw err
    }
    devolucaoId = gravada.id

    const registrar = async () => {
      await registrarDevolucao(usuario.id, gravada.id)
      return resumoPorId(gravada.id)
    }

    try {
      await enviarNfe(cfg, gravada.payload)
    } catch (err) {
      // 4xx é definitivo e libera nova tentativa. Rede ou 5xx fica "Enviando": a nota pode ter chegado,
      // e a consulta descobre; reenviar às cegas é que duplicaria.
      if (err instanceof NfeRecusada) {
        await db.update(notasFiscaisDevolucao)
          .set({ status: 'Negada', motivoStatus: err.message, atualizadoEm: new Date() })
          .where(and(eq(notasFiscaisDevolucao.id, gravada.id), eq(notasFiscaisDevolucao.status, 'Enviando')))
        return { ok: false, error: err.message, devolucao: await registrar() }
      }
      throw err
    }

    await db.update(notasFiscaisDevolucao).set({ status: 'Processando', atualizadoEm: new Date() })
      .where(and(eq(notasFiscaisDevolucao.id, gravada.id), eq(notasFiscaisDevolucao.status, 'Enviando')))

    const n = await acompanhar(cfg, gravada.idExterno)
    if (n) await aplicarRetornoDevolucao(db, gravada.id, n)
    return desfecho(await registrar())
  } catch (err) {
    const devolucao = devolucaoId ? await resumoPorId(devolucaoId).catch(() => undefined) : undefined
    return { ok: false, error: erroParaTela(err, papel), ...(devolucao ? { devolucao } : {}) }
  }
}

/** Reconsulta uma devolução que ficou em processamento. */
export async function consultarDevolucaoAction(devolucaoId: string): Promise<ResultadoDevolucao> {
  let papel: string | null = null
  try {
    const usuario = await exigirPapel('consultar')
    papel = usuario.papel
    const d = await devolucaoDoUsuarioOuErro(usuario, devolucaoId)
    const cfg = await configDoGrupo(d.grupoId, usuario.papel)
    const divergencia = divergenciaDeAmbiente(d.ambiente, cfg.ambiente, 'consultá-la')
    if (divergencia) return { ok: false, error: divergencia, devolucao: resumoDe(d) }
    await reconsultar(d, cfg, usuario.id)
    return { ok: true, devolucao: await resumoPorId(d.id) }
  } catch (err) {
    return { ok: false, error: erroParaTela(err, papel) }
  }
}

/**
 * Descarta a tentativa presa em Enviando só depois de a Nota Gateway confirmar que não conhece o id
 * (consulta estrita). Se ela tiver a nota, vale o status dela e nada é descartado: emitir de novo duplicaria a NF.
 */
export async function descartarDevolucaoAction(devolucaoId: string): Promise<ResultadoDevolucao> {
  let papel: string | null = null
  try {
    const usuario = await exigirPapel('descartar')
    papel = usuario.papel
    const d = await devolucaoDoUsuarioOuErro(usuario, devolucaoId)
    if (!podeDescartarTentativa({ status: d.status, criadoEm: d.atualizadoEm.toISOString() }, new Date())) {
      return { ok: false, error: `Só a tentativa parada em "Enviando" há ${MINUTOS_PARA_DESCARTAR} minutos ou mais pode ser descartada`, devolucao: resumoDe(d) }
    }
    const cfg = await configDoGrupo(d.grupoId, usuario.papel)
    // Consultar com a configuração de outro ambiente pode dar um "não encontrada" falso.
    const divergencia = divergenciaDeAmbiente(d.ambiente, cfg.ambiente, 'descartá-la')
    if (divergencia) return { ok: false, error: divergencia, devolucao: resumoDe(d) }
    if (await reconsultar(d, cfg, usuario.id, { estrito: true })) {
      return { ok: false, error: 'A Nota Gateway tem esta devolução: nada foi descartado, e o status foi atualizado', devolucao: await resumoPorId(d.id) }
    }
    const t = notasFiscaisDevolucao
    const descartada = await db.update(t)
      .set({ status: 'Descartada', motivoStatus: 'Tentativa descartada: não chegou à Nota Gateway', atualizadoEm: new Date() })
      // A idade é conferida de novo no banco: um reenvio entre a leitura e aqui renova atualizado_em, e a tentativa nova não se descarta.
      .where(and(eq(t.id, d.id), eq(t.status, 'Enviando'), sql`${t.atualizadoEm} <= now() - make_interval(mins => ${MINUTOS_PARA_DESCARTAR}::int)`))
      .returning({ id: t.id })
    if (!descartada.length) {
      return { ok: false, error: 'A devolução mudou de status enquanto era conferida — consulte de novo', devolucao: await resumoPorId(d.id) }
    }
    await registrarDevolucao(usuario.id, d.id, 'descarte')
    return { ok: true, devolucao: await resumoPorId(d.id) }
  } catch (err) {
    return { ok: false, error: erroParaTela(err, papel) }
  }
}
