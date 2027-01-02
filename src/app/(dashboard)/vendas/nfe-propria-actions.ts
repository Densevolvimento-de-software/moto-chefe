'use server'
import { db } from '@/lib/db'
import { motos, modelos, motosFiscal, vendas, regrasFiscaisSaida, notasFiscaisDevolucao, notasFiscaisSaida, usuarios } from '@/lib/db/schema'
import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm'
import { revalidatePath } from 'next/cache'
import { unstable_rethrow } from 'next/navigation'
import { getUsuarioLogado } from '@/lib/auth'
import { registrarAcaoSensivelSemFalhar } from '@/lib/log-acoes'
import { getGrupoIdDaLoja, podeUsuarioVerGrupo } from '@/lib/grupo'
import { RecusaUsuario } from '@/lib/resultado-action'
import { emLista } from '@/lib/texto'
import { faltasParaEmitir, grupoEmissorDaVenda, SEM_CLASSIFICACAO_IBSCBS, SEM_EMPRESA_NOTA_GATEWAY, SEM_REGRA_FISCAL } from '@/lib/notagateway/grupo-emissor'
import { classificacaoIbsCbsValida } from '@/lib/notagateway/ibscbs'
import { avisoDoCnpjEmissor, fraseNaoPronto } from '@/lib/notagateway/frase-emissao'
import { recusaDaVendaNf } from './nf-saida-vendedor-acesso'
import { liberadaParaGrupo } from '@/lib/liberacao-gradual'
import { CHAVE_NF_TRIBUTACAO_EDITAVEL } from '@/lib/liberacao-gradual-lista'
import { MENSAGEM_LIBERACAO_DESLIGADA } from '@/lib/liberacao-gradual-regra'
import { complementoDeConfiguracao, MENSAGEM_TRIBUTACAO_DA_ADMINISTRACAO, mudancasDaTela, podeReceberPermissaoNfSaida, recusaCamposFiscaisDoVendedor, recusaCorrecaoDoVendedor, recusaDoAnoDoVendedor, type BaseDaTela, type CadastroDaVenda, type RecusaDaVendaNf } from '@/lib/nf-saida-vendedor'
import { configDaNotaExistente } from '@/lib/notagateway/emissor-da-nota'
import { configDaNotaDoPapel } from '@/lib/notagateway/config-da-nota'
import { lojaNoEscopo } from '@/lib/conta'
import { vendasComCertificadoBateria } from '@/lib/queries/certificado-bateria'
import { situacaoNfDaVenda } from '@/lib/assinatura/consulta'
import { motivoBloqueioNf } from '@/lib/assinatura/nf'
import { normalizarCest, normalizarNcm } from '@/lib/nfe-fiscal'
import { aplicarEdicao, camposMudados, conferirEdicaoDaNota, edicaoParaGuardar, ehOrigem, faltasDaNotaSemRegra, lerEdicao, padraoEditavel, ROTULO_DO_CAMPO, type EdicaoTributacao, type PadraoEditavel } from '@/lib/notagateway/tributacao-editada'
import { lerValores, mudancasDosValores, valoresDoPedido, valoresQueMudam, type EdicaoGuardada, type ValoresDaNota } from '@/lib/notagateway/valores-da-nota'
import type { RegimeDoIcms } from '@/lib/notagateway/avisos-cadastro'
import { anosDaObservacao, observacaoDaNota, observacaoDoPayload, observacoesVendaMoto, tentativaEditada, type DadosObservacaoMoto } from '@/lib/nfe-observacoes'
import { difalDaVenda, montarNfeVendaMoto, type DadosVendaMoto, type RegraSaida } from '@/lib/notagateway/payload'
import { REGRA_EM_BRANCO, tributacaoDaNota, tributacaoPorDestino, type VendaParaTributar } from '@/lib/notagateway/tributacao'
import { payloadDaVenda } from '@/lib/notagateway/devolucao'
import { compradorParaDifal, ehInterestadual, vendaExigeDifal, type EntradaDifal } from '@/lib/notagateway/difal'
import { formaPagamentoNfe, idExternoNfe, pendenciasDaVenda, tipoPessoa, type PagamentoMova } from '@/lib/notagateway/venda'
import { escolherTentativa, gravarEnvio, registrarEnvio } from '@/lib/notagateway/tentativa'
import { cancelarNfe, configNotaGatewayDoCnpj, consultarNfe, enviarNfe, ufDaEmpresa, ufERegimeDaEmpresa, CancelamentoRecusado, NfeRecusada, type NfeConsultada } from '@/lib/notagateway/client'
import { podeConfigurarFiscal, podeOperarNfSaida } from './papeis-nf-saida'
import { podeGravarCredencialNg } from '@/lib/notagateway/credencial'
import { condicoesDeNfVivaDeProducao, filtroDeNfDaConta, notasDaVendaOnde, ultimaNfDaVenda } from '@/lib/notagateway/nf-viva'
import { devolucoesDaNota, devolucoesDasNotas } from '@/lib/notagateway/devolucao-banco'
import { indiceDeUnicidade } from '@/lib/erro-pg'
import { motivoDoErro } from '@/lib/erro-motivo'
import { devolucaoLiberadora, nfDaVendaEhDevolvida, nfDaVendaEhDoBling, cancelamentoConcluido, efeitoNaVenda, ehRecusada, emCancelamento, recusaParaAbrir, limiteCancelamento, MARCA_DO_CANCELAMENTO, MENSAGEM_CANCELAMENTO_COM_DEVOLUCAO, MINUTOS_PARA_DESCARTAR, motivoDoStatus, motivoQueImpedeMarcar, normalizarContador, podeDescartarTentativa, statusQueFica, temDevolucaoViva, travaDoCancelamentoDaVenda, type RecusaDoCancelamento, type SituacaoCancelamento, type TravaDoCancelamento } from '@/lib/notagateway/status'
import { anoBrt, diaEHoraBrt } from '@/lib/data-venda'
import { acompanhar } from '@/lib/notagateway/acompanhar'
import { ambienteLiberado, divergenciaDeAmbiente, ForaDaProducao } from '@/lib/notagateway/ambiente'
import { mensagemVendaComNf, travaDoPapel } from '@/lib/cancelar-venda'
import { disponibilidadeDoGrupo, SEM_EMISSAO, type DisponibilidadeNf } from '@/lib/notagateway/disponibilidade'
import { isIndicadorIe } from '@/lib/documento'
import { conferirRenave, exigeRenave, montarVeiculoNovo, operacaoExigeEntrega, validarAnosDaNota, type AnosDaNota, type DadosRenave, type OrigemRenave } from '@/lib/notagateway/veiculo'
import { gravarRenaveDaMoto, renaveComOrigem, SEM_VENDA } from '@/lib/renave-da-moto'
import { gravarCorrecaoDaNf, type CorrecaoNf } from '@/lib/notagateway/correcao'
import { notaSaidaDoUsuario } from '@/lib/nota-saida-do-usuario'
import { ehUuid } from '@/lib/uuid'
import { fraseParaTela } from '@/lib/notagateway/erro-tela'
import { fraseDeErroNf } from './erro-nf-tela'
import { recusaSemVenda } from '@/lib/notas-emitidas'
import { vendaDoUsuarioParaNf } from '@/lib/venda-do-usuario'
import { transporteDoComprador, transporteDoPayload, validarDadosTransporte, type DadosTransporte } from '@/lib/notagateway/transporte'

/**
 * NF-e de venda de moto emitida pelo próprio MOVA (Nota Gateway).
 *
 * Fluxo da tela: pré-visualiza → confere → transmite. Nunca num clique só — a
 * conferência humana que o Bling dava continua. A trava do contrato assinado
 * vale igual aos outros caminhos de NF.
 *
 * Homologação emite de verdade na SEFAZ de teste, mas NUNCA fatura a venda:
 * serve para conferir a nota sem valor fiscal.
 */

async function exigirPapel(acao = 'emitir') {
  const u = await getUsuarioLogado()
  if (!podeOperarNfSaida(u.papel)) throw new RecusaUsuario(`Sem permissão para ${acao} NF de saída`)
  return u
}

/** Quem entra nas ações de emitir e ver a NF: o admin como antes, e o vendedor (#535), que passa pela checagem da venda. */
async function exigirPapelEmissao(acao = 'emitir') {
  const u = await getUsuarioLogado()
  if (!podeOperarNfSaida(u.papel) && !podeReceberPermissaoNfSaida(u.papel)) throw new RecusaUsuario(`Sem permissão para ${acao} NF de saída`)
  return u
}

/** Lança a recusa do vendedor. `naoEncontrada` é a frase da venda inexistente, que também responde a outra loja. */
function exigirVendaDoVendedor(usuario: Usuario, venda: { lojaId: string }, naoEncontrada: string, acao: string) {
  const recusa = recusaDaVendaNf(usuario, venda)
  if (recusa === null) return
  const mensagem: Record<RecusaDaVendaNf, string> = {
    fora_da_loja: naoEncontrada,
    sem_permissao: `Sem permissão para ${acao} NF de saída`,
  }
  throw new RecusaUsuario(mensagem[recusa])
}

export type NotaResumo = {
  id: string
  ambiente: string
  status: string
  motivoStatus: string | null
  numero: string | null
  serie: string | null
  linkDanfe: string | null
  linkXml: string | null
  criadoEm: string
  dataAutorizacao: string | null
  chave: string | null
  /** A NF tem o payload da venda, sem o qual a devolução não se monta. O payload não vai à tela. */
  temDadosDaVenda: boolean
  /** O último pedido de cancelamento, ou o descarte da tentativa: nosso motivo, quem pediu e quando. */
  cancelamento: { motivo: string; por: string | null; em: string; contador: string | null } | null
  /** Tem NF de devolução que ainda vale: a NF de venda não se cancela (#706). */
  devolucaoViva: boolean
}

export type FichaMoto = { xProd: string; ncm: string; cest: string; unidade: string; origem: string }

export type PreviaNfe =
  | { ok: false; error: string }
  | {
      ok: true
      vendaId: string
      vendaNumero: number
      ambiente: 'Homologacao' | 'Producao'
      jaFaturada: string | null
      /** A venda tem direito ao certificado de bateria (#235): a tela só abre a folha quando é true. */
      certificadoBateria: boolean
      pendencias: string[]
      /** Nulo = moto sem ficha fiscal; `sugestao` pré-preenche o formulário. */
      ficha: FichaMoto | null
      sugestao: FichaMoto
      /**
       * Ciclomotor: a nota leva o grupo veicProd (RENAVE). O formulário fica
       * aberto e vai junto com a transmissão; `renave` o pré-preenche com o
       * último envio desta moto ou, na primeira vez, com a sugestão.
       */
      exigeRenave: boolean
      renave: DadosRenave | null
      renaveOrigem: OrigemRenave
      /** Venda interestadual a não contribuinte: a tela pede a alíquota interna do destino e o FCP (#247). */
      exigeDifal: boolean
      /** UF do emitente na NG: a tela da recusa recalcula `exigeDifal` com o comprador corrigido (#247). Nulo sem prévia. */
      ufEmitente: string | null
      /** Frete e entrega da recusa em aberto, para corrigir sem digitar de novo. */
      transporteAnterior: DadosTransporte | null
      /** Observação editada que foi na recusa em aberto; nula quando foi o texto padrão. */
      observacaoAnterior: string | null
      /**
       * A tributação que a recusa em aberto levou diferente do padrão (#846): o rascunho da tela abre com ela. Nula com a chave desligada,
       * sem recusa aberta ou sem edição. Fica fora de `tributacao`, que o padrão da regra preenche.
       */
      tributacaoAnterior: EdicaoTributacao | null
      /** O valor e os pagamentos que a recusa em aberto levou diferentes da venda (#1037). Nulo como `tributacaoAnterior`. */
      valoresAnteriores: ValoresDaNota | null
      /** Os anos da tentativa recusada: o reenvio abre com eles preenchidos (#439). */
      anosAnteriores: AnosDaNota | null
      resumo: {
        cliente: { nome: string; documento: string; endereco: string; email: string | null }
        produto: { descricao: string; ncm: string; cest: string; cfop: string; cst: string; origemEntrada: string; origemSaida: string }
        valor: number
        pagamentos: { tipo: string; valor: number }[]
        /** As formas da venda no tipo do MOVA, que `pagamentos` traz já traduzido para a nota (#1037). */
        pagamentosDaVenda: ValoresDaNota['pagamentos']
        tributos: { pis: string; cofins: string; aproximado: number | null }
        observacao: string
        interestadual: boolean
      } | null
      notas: NotaResumo[]
      /** Valores atuais do cadastro, para corrigir a nota recusada (#347). */
      correcao: Required<Pick<CorrecaoNf, 'comprador' | 'moto'>>
      /** Só Admin Geral e Sócio gravam a configuração fiscal do grupo. */
      podeConfigurarFiscal: boolean
      /** Só o Admin Geral grava a numeração da NF-e (o sócio configura o fiscal, mas não a numeração). */
      podeGravarNumeracao: boolean
      /**
       * Edição da tributação só nesta nota (#842): o padrão que a regra e a ficha dão, de onde vem a origem e quem edita.
       * Nulo com a chave `nf_tributacao_editavel` desligada no grupo que emite, ou sem prévia da nota. `regime` é o da empresa na
       * Nota Gateway (#843): ordena os códigos do ICMS e decide o aviso de CST ou CSOSN; nulo quando ela não o diz.
       * `padraoPorDestino` é o padrão dos dois destinos: a recusa que troca a UF do comprador escolhe o dela (#847); `padrao` segue o destino da venda.
       */
      tributacao: {
        padrao: PadraoEditavel; padraoPorDestino: Record<'interno' | 'interestadual', PadraoEditavel>
        origemDaRegra: boolean; editavel: boolean; regime: RegimeDoIcms | null
        /** O CNPJ que emite não tem regra fiscal (#848): o padrão vem em branco e os obrigatórios só a edição preenche. */
        semRegra: boolean
      } | null
      /** A NF sai por outro CNPJ da Conta, o que comprou a moto (#552). */
      avisoEmissor: string | null
      /** Opção do grupo (#439): a tela pede o ano, e a observação mostra a linha do ano digitado. */
      nfAnoRevisao: boolean
      observacaoDados: DadosObservacaoMoto
    }

/** Valores atuais do cadastro, que a nota recusada corrige. A prévia e o reenvio leem daqui. */
const correcaoAtualDe = (e: Pick<Awaited<ReturnType<typeof montarEmissao>>, 'venda' | 'ficha'>): Required<Pick<CorrecaoNf, 'comprador' | 'moto'>> => ({
  comprador: {
    clienteNome: e.venda.clienteNome, clienteCpf: e.venda.clienteCpf,
    clienteCep: e.venda.clienteCep, clienteLogradouro: e.venda.clienteLogradouro, clienteNumero: e.venda.clienteNumero,
    clienteComplemento: e.venda.clienteComplemento, clienteBairro: e.venda.clienteBairro,
    clienteCidade: e.venda.clienteCidade, clienteEstado: e.venda.clienteEstado,
    clienteIndicadorIe: e.venda.clienteIndicadorIe, clienteInscricaoEstadual: e.venda.clienteInscricaoEstadual,
  },
  moto: { ncm: e.ficha?.ncm ?? '', cest: e.ficha?.cest ?? '' },
})

/** O cadastro que a recusa do vendedor compara: a prévia manda só o que a tela edita; a recusa precisa do comprador inteiro. */
const cadastroDaVenda = (e: Parameters<typeof correcaoAtualDe>[0]): CadastroDaVenda => {
  const c = correcaoAtualDe(e)
  return {
    comprador: {
      ...c.comprador,
      clienteEmail: e.venda.clienteEmail, clienteCelular: e.venda.clienteCelular,
      representanteNome: e.venda.representanteNome, representanteCpf: e.venda.representanteCpf,
    },
    moto: c.moto,
  }
}

const numOuNulo = (v: string | null) => (v == null ? null : v)

const mensagemFichaFaltando = (papel: string) =>
  podeOperarNfSaida(papel) ? 'Moto sem ficha fiscal. Preencha a ficha antes de transmitir.' : 'Moto sem ficha fiscal. Peça à administração.'

/** Pendências da emissão com a venda como está gravada: a prévia, a transmissão e a correção usam esta conta. */
function pendenciasDaVendaNaNf(v: typeof vendas.$inferSelect, temFicha: boolean): string[] {
  const pagamentos = ((v.pagamentos as PagamentoMova[] | null) ?? []).map(p => ({ ...p, valor: Number(p.valor) }))
  return pendenciasDaVenda({
    clienteNome: v.clienteNome, clienteCpf: v.clienteCpf,
    clienteLogradouro: v.clienteLogradouro, clienteNumero: v.clienteNumero,
    clienteBairro: v.clienteBairro, clienteCidade: v.clienteCidade,
    clienteEstado: v.clienteEstado, clienteCep: v.clienteCep,
    clienteIndicadorIe: v.clienteIndicadorIe, clienteInscricaoEstadual: v.clienteInscricaoEstadual,
    valor: Number(v.valor), pagamentos, temFicha,
  })
}

/** Frase para o vendedor quando a venda tem NF viva de outra Conta: não diz que a NF existe nem de quem é (#536). */
const MENSAGEM_NAO_EMITE_NA_VENDA = 'Não foi possível emitir a NF desta venda. Peça à administração.'

/** Colisões de unicidade da NF que o vendedor não vê: a NF viva da venda (migração 0114) e o id de envio, único no banco inteiro. */
const INDICES_DE_COLISAO_DA_NF: readonly string[] = ['notas_fiscais_saida_uma_viva_idx', 'notas_fiscais_saida_id_externo_key']

/** Junta tudo o que a nota precisa. Pré-visualização e transmissão usam a MESMA montagem. */
async function montarEmissao(motoId: string, usuario: Usuario) {
  // Id que não é UUID só chega forjado: a mesma frase da moto de outra Conta, antes do erro do Postgres com o SQL (#728).
  if (!ehUuid(motoId)) throw new RecusaUsuario(SEM_VENDA)
  const venda = await vendaDoUsuarioParaNf(usuario, eq(vendas.motoId, motoId))
  if (!venda) throw new RecusaUsuario(SEM_VENDA)

  const emissor = await grupoEmissorDaVenda(motoId, venda.lojaId)
  if (!emissor) throw new RecusaUsuario(SEM_VENDA)
  exigirVendaDoVendedor(usuario, venda, SEM_VENDA, 'emitir')
  // A permissão é na loja da venda; o grupo que emite é o que comprou a moto (#552).
  await exigirGrupo(usuario, emissor.grupoDaLojaId)
  const grupoId = emissor.grupoId
  // O que falta (A1, empresa na Nota Gateway, regra fiscal) é dito antes de qualquer gravação, para o grupo próprio também (#535, critério 8; #553).
  const podeAdministrar = podeConfigurarFiscal(usuario.papel)
  // Mesma regra da chave de `nf_ano_revisao`: decide o grupo que emite a NF (#552), não o da loja nem o da sessão (#842).
  const tributacaoEditavel = await liberadaParaGrupo(CHAVE_NF_TRIBUTACAO_EDITAVEL, grupoId)
  // Com a chave, quem edita emite por CNPJ sem regra fiscal e preenche a tributação na nota (#848); o vendedor continua parado nela. A1 e empresa param todos.
  const aceitaSemRegra = tributacaoEditavel && podeOperarNfSaida(usuario.papel)
  const faltas = (await faltasParaEmitir(grupoId, emissor.cnpjGrupoId)).filter(f => !(aceitaSemRegra && f === SEM_REGRA_FISCAL))
  if (faltas.length) throw new RecusaUsuario(fraseNaoPronto(emissor, faltas, podeAdministrar))
  // Corrida: a linha da config pode sumir entre a leitura das faltas e esta.
  const cfg = await configNotaGatewayDoCnpj(emissor.cnpjGrupoId)
  if (!cfg) throw new RecusaUsuario(fraseNaoPronto(emissor, [SEM_EMPRESA_NOTA_GATEWAY], podeAdministrar))

  const [moto] = await db
    .select({ chassi: motos.chassi, cor: motos.cor, motor: motos.motor, modeloId: motos.modeloId })
    .from(motos).where(eq(motos.id, motoId)).limit(1)
  if (!moto) throw new Error('Moto não encontrada')

  const [modelo] = await db
    .select({ marca: modelos.marca, modelo: modelos.modelo, categoria: modelos.categoria, potenciaW: modelos.potenciaW, motor: modelos.motor })
    .from(modelos).where(eq(modelos.id, moto.modeloId)).limit(1)

  const [ficha] = await db.select().from(motosFiscal).where(eq(motosFiscal.motoId, motoId)).limit(1)
  // A regra é do CNPJ que emite: a de outro CNPJ do mesmo grupo não vale para esta NF.
  const [regraRow] = await db.select().from(regrasFiscaisSaida)
    .where(and(eq(regrasFiscaisSaida.grupoId, grupoId), eq(regrasFiscaisSaida.cnpjGrupoId, emissor.cnpjGrupoId)))
    .limit(1)
  // Corrida: a regra pode sumir depois de `faltas`; sem ela a NF só sai pela edição de quem pode editar.
  if (!regraRow && !aceitaSemRegra) throw new RecusaUsuario(fraseNaoPronto(emissor, [SEM_REGRA_FISCAL], podeAdministrar))
  if (regraRow && !classificacaoIbsCbsValida(regraRow.classTribIbsCbs)) throw new RecusaUsuario(fraseNaoPronto(emissor, [SEM_CLASSIFICACAO_IBSCBS], podeAdministrar))
  const semRegra = !regraRow

  const pagamentosMova = ((venda.pagamentos as PagamentoMova[] | null) ?? []).map(p => ({ ...p, valor: Number(p.valor) }))
  const valor = Number(venda.valor)

  const pendencias = pendenciasDaVendaNaNf(venda, !!ficha)

  const regra: RegraSaida = !regraRow ? REGRA_EM_BRANCO : {
    naturezaOperacao: regraRow.naturezaOperacao,
    cfopInterno: regraRow.cfopInterno,
    cstIcmsInterno: regraRow.cstIcmsInterno,
    cfopInterestadual: regraRow.cfopInterestadual,
    cstIcmsInterestadual: regraRow.cstIcmsInterestadual,
    aliquotaIcmsInterestadual: numOuNulo(regraRow.aliquotaIcmsInterestadual),
    cstPis: regraRow.cstPis,
    aliquotaPis: numOuNulo(regraRow.aliquotaPis),
    cstCofins: regraRow.cstCofins,
    aliquotaCofins: numOuNulo(regraRow.aliquotaCofins),
    cstIpi: regraRow.cstIpi,
    cstIbsCbs: regraRow.cstIbsCbs,
    classTribIbsCbs: regraRow.classTribIbsCbs,
    crt: regraRow.crt,
    origemFixa: regraRow.origemFixa,
    ibptFederal: numOuNulo(regraRow.ibptFederal),
    ibptEstadual: numOuNulo(regraRow.ibptEstadual),
  }

  const dadosObservacao: DadosObservacaoMoto = {
    marca: modelo?.marca ?? null,
    modeloNome: modelo?.modelo ?? null,
    chassi: moto.chassi,
    motor: moto.motor,
    tipoMotor: modelo?.motor ?? null,
    categoria: modelo?.categoria ?? null,
    potencia: modelo?.potenciaW ?? null,
    cor: moto.cor,
  }
  // A opção vem da chave do grupo que emite a NF (`grupoEmissorDaVenda`, #552), não da coluna da regra (#498).
  const nfAnoRevisao = await liberadaParaGrupo('nf_ano_revisao', grupoId)

  const sugestao: FichaMoto = {
    xProd: ficha?.xProd ?? `${modelo?.marca ?? ''} ${modelo?.modelo ?? ''}`.trim().toUpperCase(),
    ncm: ficha?.ncm ?? '87116000',
    cest: ficha?.cest ?? '',
    unidade: ficha?.unidade ?? 'UN',
    origem: ficha?.origem ?? '0',
  }

  // RENAVE: só ciclomotor. Preenchido no ato do envio; aqui só se monta o que
  // abre o formulário. Chassi e motor vêm do cadastro da moto, editáveis.
  const renaveExigido = exigeRenave(modelo?.categoria)
  const comOrigem = renaveExigido
    ? await renaveComOrigem({
        motoId, grupoId, modeloId: moto.modeloId, chassi: moto.chassi, cor: moto.cor, motor: moto.motor,
        potenciaW: modelo?.potenciaW ?? null, anoAtual: anoBrt(),
      })
    : null
  const renave: DadosRenave | null = comOrigem?.dados ?? null
  const renaveOrigem: OrigemRenave = comOrigem?.origem ?? {}
  // Opção do grupo (#439): o ano do RENAVE, quando existe, já é o da nota; sem ele, a tela pede.
  const observacao = observacoesVendaMoto(dadosObservacao, nfAnoRevisao
    ? { anoRevisao: true, anos: renave ? { anoFabricacao: renave.anoFabricacao, anoModelo: renave.anoModelo } : null }
    : undefined)

  return {
    venda, grupoId, emissor, cfg, regra, ficha: ficha ?? null, sugestao, observacao, pagamentosMova, valor, pendencias,
    renaveExigido, renave, renaveOrigem, dadosObservacao, nfAnoRevisao, tributacaoEditavel, semRegra,
  }
}

type Emissao = Awaited<ReturnType<typeof montarEmissao>>

/**
 * O texto que sai na nota. Com a opção do grupo, o ano vem do RENAVE (ciclomotor, já digitado)
 * ou do formulário, e é conferido aqui: o navegador não manda o texto com o ano pronto.
 * O texto editado na prévia continua valendo no lugar do padrão.
 */
function textoDaObservacao(
  e: Emissao, renave: DadosRenave | null, anoNota: unknown, editada: string | null | undefined,
): { ok: true; texto: string } | { ok: false; error: string } {
  if (!e.nfAnoRevisao) return observacaoDaNota(editada, e.observacao)
  const entrada = renave ? { anoFabricacao: renave.anoFabricacao, anoModelo: renave.anoModelo } : anosDoPedido(anoNota)
  if (!entrada) return { ok: false, error: 'Informe o ano de fabricação e o ano do modelo da moto' }
  const anos = validarAnosDaNota(entrada, anoBrt())
  if (!anos.ok) return anos
  return observacaoDaNota(editada, observacoesVendaMoto(e.dadosObservacao, { anoRevisao: true, anos: anos.anos }))
}

/** O ano vem do navegador: só vale se for texto; outro tipo cai como "sem ano" (#891). */
function anosDoPedido(anos: unknown): AnosDaNota | null {
  const a = anos as Partial<AnosDaNota> | null | undefined
  return typeof a?.anoFabricacao === 'string' && typeof a.anoModelo === 'string' ? { anoFabricacao: a.anoFabricacao, anoModelo: a.anoModelo } : null
}

const cfgDaNota = (cnpjGrupoIdDaNota: string | null, e: Pick<Emissao, 'emissor' | 'cfg'>, complemento: string) =>
  configDaNotaExistente(cnpjGrupoIdDaNota, { cnpjGrupoId: e.emissor.cnpjGrupoId, cfg: e.cfg }, configNotaGatewayDoCnpj, complemento)

/** NCM, CEST e origem da ficha como a tributação da nota os lê. */
const motoParaTributar = (f: NonNullable<Emissao['ficha']>) => ({ ncm: f.ncm, cest: f.cest ?? '', origem: f.origem ?? '0' })

function dadosDaVenda(e: Emissao, ufEmitente: string, idExterno: string, transporte?: DadosTransporte): DadosVendaMoto {
  const v = e.venda
  const f = e.ficha!
  const { indicadorIe, uf: ufCliente } = compradorParaDifal(v)
  return {
    idExterno,
    ambiente: e.cfg.ambiente,
    ufEmitente,
    cliente: {
      tipoPessoa: tipoPessoa(v.clienteCpf),
      nome: v.clienteNome.trim().toUpperCase(),
      cpfCnpj: v.clienteCpf,
      email: v.clienteEmail?.trim() || undefined,
      telefone: v.clienteCelular?.trim() || undefined,
      indicadorIe,
      inscricaoEstadual: v.clienteInscricaoEstadual?.trim() || undefined,
      endereco: {
        uf: ufCliente,
        cidade: (v.clienteCidade ?? '').trim(),
        logradouro: (v.clienteLogradouro ?? '').trim(),
        numero: (v.clienteNumero ?? '').trim(),
        complemento: v.clienteComplemento?.trim() || undefined,
        bairro: (v.clienteBairro ?? '').trim(),
        cep: v.clienteCep ?? '',
      },
    },
    moto: {
      xProd: f.xProd ?? '',
      codigo: f.cProd ?? f.xProd ?? '',
      ...motoParaTributar(f),
      unidade: f.unidade ?? 'UN',
      ...(e.renaveExigido && e.renave ? { veiculo: montarVeiculoNovo(e.renave) } : {}),
    },
    valor: e.valor,
    pagamentos: e.pagamentosMova.map(formaPagamentoNfe),
    informacoesAdicionais: e.observacao,
    ...(transporte ? { transporte } : {}),
  }
}

/** O valor e os pagamentos como a venda os tem: o que a nota leva sem edição. */
const valoresDaVenda = (e: Emissao): ValoresDaNota => ({ valor: e.valor, pagamentos: e.pagamentosMova.map(({ tipo, valor }) => ({ tipo, valor })) })

/** `valores` só vem preenchido quando difere da venda. */
type EdicaoDoPedido = { ok: true; edicao: EdicaoTributacao; valores: ValoresDaNota | null } | { ok: false; error: string }

/**
 * A edição que o pedido traz, da tributação (#842) e, em `valores`, do valor do item e dos pagamentos (#1037), conferida antes de qualquer
 * gravação ou envio à Nota Gateway. Chave desligada com edição recusa, em vez de emitir pela regra e pela venda calada (a tela pode ter
 * ficado aberta antes de desligar). O vendedor só vê: a edição dele que muda a nota é recusada, a que repete o que ela já levaria não conta.
 * A recusa do papel vem antes da do campo: a edição inválida do vendedor é recusada como da administração, sem precisar da UF do emitente
 * para achar o padrão. O vendedor também não manda a edição que a administração fez na recusa em aberto: o servidor a reaplica (#846), como
 * faz com a observação, e o que ele manda é conferido contra o padrão, ou a venda, com ela por cima. Chave desligada ignora a guardada.
 */
async function edicaoDoPedido(e: Emissao, usuario: Usuario, entrada: unknown): Promise<EdicaoDoPedido> {
  const lida = lerEdicao(entrada)
  const pedidos = valoresDoPedido(entrada)
  const valores = lerValores(pedidos)
  const venda = valoresDaVenda(e)
  // Só quem edita, com a chave ligada, chega aqui sem regra (`montarEmissao`). O padrão em branco não traz os obrigatórios: sem a edição deles a nota não sai (#848).
  if (e.semRegra) {
    if (!lida.ok) return { ok: false, error: lida.erro }
    if (!valores.ok) return { ok: false, error: valores.erro }
    const faltam = faltasDaNotaSemRegra(lida.edicao)
    if (faltam.length) return { ok: false, error: `Preencha a tributação desta nota: ${emLista(faltam.map(campo => ROTULO_DO_CAMPO[campo]))}.` }
    return { ok: true, edicao: lida.edicao, valores: valoresQueMudam(venda, valores.valores) }
  }
  const edita = podeOperarNfSaida(usuario.papel)
  const aberta = !edita && e.tributacaoEditavel ? await recusaAberta(e.venda.id, e.grupoId, e.cfg.ambiente) : null
  const guardada = { edicao: aberta?.edicao ?? {}, valores: valoresQueMudam(venda, aberta?.valores ?? null) }
  // Pedido só com `valores` também é edição: sem olhar para ele, a nota sairia com o valor da venda, calada.
  if (lida.ok && semCampo(lida.edicao) && pedidos == null) return { ok: true, ...guardada }
  if (!e.tributacaoEditavel) return { ok: false, error: MENSAGEM_LIBERACAO_DESLIGADA }
  const recusa = (erro: string) => ({ ok: false as const, error: edita ? erro : MENSAGEM_TRIBUTACAO_DA_ADMINISTRACAO })
  if (!lida.ok) return recusa(lida.erro)
  if (!valores.ok) return recusa(valores.erro)
  if (edita) return { ok: true, edicao: lida.edicao, valores: valoresQueMudam(venda, valores.valores) }
  if (mudancasDosValores(guardada.valores ?? venda, valores.valores).length) return recusa(MENSAGEM_TRIBUTACAO_DA_ADMINISTRACAO)
  if (semCampo(lida.edicao)) return { ok: true, ...guardada }
  const padrao = tributacaoDaNota(dadosDaVenda({ ...e, renave: null }, await ufDaEmpresa(e.cfg), 'edicao'), e.regra)
  return camposMudados(aplicarEdicao(padrao, guardada.edicao), lida.edicao).length ? recusa(MENSAGEM_TRIBUTACAO_DA_ADMINISTRACAO) : { ok: true, ...guardada }
}

const semCampo = (edicao: EdicaoTributacao) => Object.keys(edicao).length === 0

/**
 * A tributação que a nota leva e o DIFAL dela, na ordem que vale (#843): a edição é conferida primeiro (o código que não pede
 * alíquota a zera dentro da edição; o que pede e veio sem ela recusa) e o DIFAL se confere pela alíquota da NOTA, não pela da regra.
 * Quem decide se há DIFAL é a UF (`vendaExigeDifal`), nunca o CFOP. A recusa vem antes de qualquer gravação ou envio. O registro do
 * que mudou (#845) lê `edicao` daqui, a já conferida, e não a que chegou no pedido.
 */
function tributacaoEDifalDaVenda(venda: VendaParaTributar, regra: RegraSaida, edicao: EdicaoTributacao, difal: unknown, complemento: string) {
  const padrao = tributacaoDaNota(venda, regra)
  const conferida = conferirEdicaoDaNota(padraoEditavel(padrao), edicao, { exigeDifal: vendaExigeDifal(venda) })
  if (!conferida.ok) return { ok: false as const, erro: conferida.erro }
  const nota = aplicarEdicao(padrao, conferida.edicao)
  const d = difalDaVenda(venda, nota.aliquotaIcms, difal, complemento)
  return d.ok ? { ok: true as const, padrao, edicao: conferida.edicao, nota, difal: d.difal } : { ok: false as const, erro: d.erro }
}

async function resumos(filtro: SQL | undefined): Promise<NotaResumo[]> {
  const rows = await db.select({ r: notasFiscaisSaida, pedidoPor: usuarios.nome })
    .from(notasFiscaisSaida)
    .leftJoin(usuarios, eq(usuarios.id, notasFiscaisSaida.cancelamentoPor))
    .where(filtro)
    .orderBy(desc(notasFiscaisSaida.criadoEm))
  // Lê só as devoluções das notas já carregadas acima, pelo id delas, e devolve só sim ou não por nota.
  const devolucoes = rows.length === 0 ? [] : await db.select({ notaId: notasFiscaisDevolucao.notaOriginalId, status: notasFiscaisDevolucao.status })
    .from(notasFiscaisDevolucao).where(inArray(notasFiscaisDevolucao.notaOriginalId, rows.map(({ r }) => r.id)))
  return rows.map(({ r, pedidoPor }) => ({
    id: r.id, ambiente: r.ambiente, status: r.status, motivoStatus: r.motivoStatus,
    numero: r.numero, serie: r.serie, linkDanfe: r.linkDanfe, linkXml: r.linkXml,
    criadoEm: r.criadoEm.toISOString(),
    dataAutorizacao: r.dataAutorizacao?.toISOString() ?? null,
    chave: r.chave,
    temDadosDaVenda: payloadDaVenda(r.payload) !== null,
    cancelamento: r.cancelamentoEm
      ? { motivo: r.cancelamentoMotivo ?? '', por: pedidoPor, em: r.cancelamentoEm.toISOString(), contador: r.cancelamentoContador }
      : null,
    devolucaoViva: temDevolucaoViva(devolucoes.filter(d => d.notaId === r.id)),
  }))
}

const notasDaVenda = (vendaId: string, filtroDaConta?: SQL) => resumos(notasDaVendaOnde(vendaId, filtroDaConta))

/**
 * Só a última tentativa, e só se ainda está recusada: é a que o reenvio reaproveita. Procura em toda a Conta do grupo
 * que emite: se o emissor mudou entre duas tentativas, a edição da recusada não se perde (#628). NF de outra Conta fica de fora (#536).
 * A tributação editada (#846) e o valor e os pagamentos (#1037) saem da mesma linha, pela mesma leitura do pedido (`lerEdicao`,
 * `lerValores`), sem espalhar a coluna: o que a leitura não aceita mais vale como sem edição, e o motivo vai ao log do servidor.
 */
async function recusaAberta(
  vendaId: string, grupoId: string, ambiente: 'Homologacao' | 'Producao',
): Promise<{ payload: unknown; edicao: EdicaoTributacao; valores: ValoresDaNota | null } | null> {
  const ultima = await ultimaNfDaVenda(db, { vendaId, grupoId, ambiente })
  if (!ultima || !ehRecusada(ultima.status)) return null
  const lida = lerEdicao(ultima.tributacaoEditada)
  if (!lida.ok) console.error('[nf-recusa] a tributação guardada na recusa não vale mais e foi ignorada:', lida.erro)
  const valores = lerValores(valoresDoPedido(ultima.tributacaoEditada))
  if (!valores.ok) console.error('[nf-recusa] o valor e os pagamentos guardados na recusa não valem mais e foram ignorados:', valores.erro)
  return { payload: ultima.payload, edicao: lida.ok ? lida.edicao : {}, valores: valores.ok ? valores.valores : null }
}

/**
 * O que a tela do vendedor mostra antes de ele mexer, pelo mesmo caminho da prévia (#535). Ciclomotor não chega
 * aqui: o RENAVE do vendedor é recusado antes, então o transporte anterior da nota não entra na base.
 */
async function baseDaTelaDoVendedor(e: Emissao): Promise<BaseDaTela> {
  const recusa = (await recusaAberta(e.venda.id, e.grupoId, e.cfg.ambiente))?.payload ?? null
  return {
    transporte: transporteDoComprador(cadastroDaVenda(e).comprador),
    observacao: tentativaEditada(observacaoDoPayload(recusa), e.dadosObservacao, e.observacao),
    anoNota: anosDaObservacao(observacaoDoPayload(recusa)) ?? { anoFabricacao: '', anoModelo: '' },
  }
}

/** A frase da IE para o que o vendedor mudou na tela (#535). Na correção, a IE também é conferida contra o cadastro. Venda que exige ano recusa antes. */
async function recusaDaTelaDoVendedor(
  e: Emissao, enviados: Parameters<typeof mudancasDaTela>[0], correcao?: CorrecaoNf,
): Promise<string | null> {
  return (correcao ? recusaCorrecaoDoVendedor(correcao, cadastroDaVenda(e)) : null)
    ?? recusaDoAnoDoVendedor(e.nfAnoRevisao)
    ?? recusaCamposFiscaisDoVendedor(mudancasDaTela(enviados, await baseDaTelaDoVendedor(e)))
}

export async function previsualizarNfePropriaAction(motoId: string): Promise<PreviaNfe> {
  let papel: string | null = null
  try {
    const usuario = await exigirPapelEmissao()
    papel = usuario.papel
    const e = await montarEmissao(motoId, usuario)
    const filtroDaConta = filtroDeNfDaConta(usuario)
    const notas = await notasDaVenda(e.venda.id, filtroDaConta)
    const aberta = await recusaAberta(e.venda.id, e.grupoId, e.cfg.ambiente)
    const recusa = aberta?.payload ?? null

    let resumo: Extract<PreviaNfe, { ok: true }>['resumo'] = null
    let exigeDifal = false
    let ufEmitente: string | null = null
    let tributacao: Extract<PreviaNfe, { ok: true }>['tributacao'] = null
    if (e.ficha && !e.pendencias.length) {
      const { uf, regime } = await ufERegimeDaEmpresa(e.cfg)
      ufEmitente = uf
      // O veículo ainda vai ser preenchido na tela: a prévia é o resto da nota.
      const dados = dadosDaVenda({ ...e, renave: null }, uf, 'previa')
      exigeDifal = vendaExigeDifal(dados)
      const padrao = tributacaoDaNota(dados, e.regra)
      const p = montarNfeVendaMoto(dados, padrao)
      if (e.tributacaoEditavel) {
        const doDestino = (interestadual: boolean) => padraoEditavel(tributacaoPorDestino(dados, e.regra, interestadual))
        tributacao = {
          padrao: padraoEditavel(padrao), padraoPorDestino: { interno: doDestino(false), interestadual: doDestino(true) },
          origemDaRegra: e.regra.origemFixa != null, editavel: podeOperarNfSaida(usuario.papel), regime, semRegra: e.semRegra,
        }
      }
      const item = p.itens[0]
      const v = e.venda
      resumo = {
        cliente: {
          nome: p.cliente.nome,
          documento: p.cliente.cpfCnpj,
          endereco: [
            `${p.cliente.endereco.logradouro}, ${p.cliente.endereco.numero}`,
            v.clienteComplemento?.trim(),
            p.cliente.endereco.bairro,
            `${p.cliente.endereco.cidade}/${p.cliente.endereco.uf}`,
            `CEP ${p.cliente.endereco.cep}`,
          ].filter(Boolean).join(' — '),
          email: p.cliente.email ?? null,
        },
        produto: {
          descricao: item.descricao,
          ncm: item.ncm,
          cest: item.cest ?? '—',
          cfop: item.cfop,
          cst: item.impostos.icms.situacaoTributaria,
          origemEntrada: e.ficha.origem ?? '0',
          origemSaida: String(item.impostos.icms.origem),
        },
        valor: e.valor,
        pagamentos: p.pedido.pagamento.formas.map(f => ({ tipo: f.descricao ?? f.tipo, valor: f.valor })),
        pagamentosDaVenda: valoresDaVenda(e).pagamentos,
        tributos: {
          pis: `${item.impostos.pis.situacaoTributaria} · ${item.impostos.pis.porAliquota?.aliquota ?? 0}%`,
          cofins: `${item.impostos.cofins.situacaoTributaria} · ${item.impostos.cofins.porAliquota?.aliquota ?? 0}%`,
          aproximado: item.impostos.percentualAproximadoTributos?.detalhado.valorTotal ?? null,
        },
        observacao: e.observacao,
        interestadual: ehInterestadual(dados),
      }
    }

    // O vendedor só vê o número da NF da venda quando é de nota da própria Conta (#536).
    const jaFaturada = filtroDaConta && !notas.some(n => n.numero === e.venda.notaFiscalSaida) ? null : e.venda.notaFiscalSaida
    return {
      ok: true,
      vendaId: e.venda.id,
      vendaNumero: e.venda.numero,
      ambiente: e.cfg.ambiente,
      jaFaturada,
      certificadoBateria: (await vendasComCertificadoBateria([e.venda.id])).has(e.venda.id),
      pendencias: e.pendencias,
      ficha: e.ficha
        ? { xProd: e.ficha.xProd ?? '', ncm: e.ficha.ncm, cest: e.ficha.cest ?? '', unidade: e.ficha.unidade ?? 'UN', origem: e.ficha.origem ?? '0' }
        : null,
      sugestao: e.sugestao,
      exigeRenave: e.renaveExigido,
      exigeDifal,
      ufEmitente,
      renave: e.renave,
      renaveOrigem: e.renaveOrigem,
      transporteAnterior: e.renaveExigido ? transporteDoPayload(recusa) : null,
      observacaoAnterior: tentativaEditada(observacaoDoPayload(recusa), e.dadosObservacao, e.observacao),
      tributacaoAnterior: e.tributacaoEditavel && aberta && !semCampo(aberta.edicao) ? aberta.edicao : null,
      valoresAnteriores: e.tributacaoEditavel ? valoresQueMudam(valoresDaVenda(e), aberta?.valores ?? null) : null,
      anosAnteriores: anosDaObservacao(observacaoDoPayload(recusa)),
      resumo,
      notas,
      correcao: correcaoAtualDe(e),
      podeConfigurarFiscal: podeConfigurarFiscal(usuario.papel),
      podeGravarNumeracao: podeGravarCredencialNg(usuario.papel),
      tributacao,
      avisoEmissor: e.emissor.outroCnpj ? avisoDoCnpjEmissor(e.emissor) : null,
      nfAnoRevisao: e.nfAnoRevisao,
      observacaoDados: e.dadosObservacao,
    }
  } catch (err) {
    return { ok: false, error: fraseDeErroNf(err, papel, '[nf-previa]') }
  }
}

/**
 * Completa a ficha fiscal na hora de emitir — para as motos cuja nota de
 * entrada nunca foi importada. Não bloqueia a venda: preenche e segue.
 */
export async function salvarFichaMotoAction(motoId: string, f: FichaMoto): Promise<{ ok: true } | { ok: false; error: string }> {
  let papel: string | null = null
  try {
    const usuario = await exigirPapel()
    papel = usuario.papel
    const lojaDaMoto = await exigirGrupoDaMoto(motoId, usuario)
    const n = normalizarNcm(f.ncm)
    if (!n.ok) return n
    const c = normalizarCest(f.cest)
    if (!c.ok) return c
    if (!f.xProd.trim()) return { ok: false, error: 'Informe a descrição fiscal do produto' }
    if (!ehOrigem(f.origem)) return { ok: false, error: 'Origem inválida' }

    const valores = {
      xProd: f.xProd.trim().toUpperCase(),
      ncm: n.ncm,
      cest: c.cest,
      unidade: f.unidade.trim().toUpperCase() || 'UN',
      origem: f.origem,
    }
    const nova = { motoId, emitenteCnpj: 'MANUAL', ...valores }
    if (await tributacaoEditavelDaMoto(usuario, motoId, lojaDaMoto)) {
      // Com a edição por nota, a ficha que já existe vale para todas as notas da moto: só se cria, nunca se sobrescreve (#847).
      const criada = await db.insert(motosFiscal).values(nova).onConflictDoNothing().returning({ id: motosFiscal.motoId })
      return criada.length ? { ok: true } : { ok: false, error: 'A ficha desta moto já existe: com a tributação editável, mude só nesta nota.' }
    }
    await db.insert(motosFiscal).values(nova).onConflictDoUpdate({ target: motosFiscal.motoId, set: valores })
    return { ok: true }
  } catch (err) {
    return { ok: false, error: fraseDeErroNf(err, papel, '[nf-ficha]') }
  }
}

/**
 * Corrige só o CEST da ficha na hora de emitir: a nota de entrada de algumas
 * motos vem sem ele e a SEFAZ recusa a saída com ICMS-ST (806).
 */
export async function salvarCestMotoAction(motoId: string, cestBruto: string): Promise<{ ok: true } | { ok: false; error: string }> {
  let papel: string | null = null
  try {
    const usuario = await exigirPapel()
    papel = usuario.papel
    const lojaDaMoto = await exigirGrupoDaMoto(motoId, usuario)
    // Com a edição por nota ligada no grupo que emite, o CEST muda só na nota (#842): a ficha vale para todas as notas da moto.
    if (await tributacaoEditavelDaMoto(usuario, motoId, lojaDaMoto)) {
      return { ok: false, error: 'Com a tributação editável, o CEST muda só nesta nota: use Editar tributação.' }
    }
    const c = normalizarCest(cestBruto)
    if (!c.ok) return c
    const atualizadas = await db.update(motosFiscal).set({ cest: c.cest }).where(eq(motosFiscal.motoId, motoId)).returning({ id: motosFiscal.motoId })
    if (!atualizadas.length) return { ok: false, error: 'Moto sem ficha fiscal' }
    return { ok: true }
  } catch (err) {
    return { ok: false, error: fraseDeErroNf(err, papel, '[nf-cest]') }
  }
}

/**
 * "Salvar e reenviar nº N" (#347): grava a correção no cadastro de origem e a nota é
 * remontada dele. Não há salvar sem enviar: deixaria a venda sem nota.
 */
export async function corrigirEReenviarNfAction(
  motoId: string, correcao: CorrecaoNf, renave?: DadosRenave | null, transporte?: DadosTransporte, observacao?: string | null,
  difal?: EntradaDifal | null, anoNota?: AnosDaNota | null, tributacao?: unknown,
): Promise<ResultadoTransmissao> {
  let papel: string | null = null
  try {
    const usuario = await exigirPapelEmissao('corrigir')
    papel = usuario.papel
    const e = await montarEmissao(motoId, usuario)
    const complemento = complementoDeConfiguracao(podeConfigurarFiscal(usuario.papel))
    // Quem não é administração corrige só a IE do comprador (#535). Os campos fiscais que a tela
    // do vendedor não manda (RENAVE, transporte, observação, DIFAL, ano) também recusam se vierem.
    // Sem observação no pedido, o vendedor reenvia a da tentativa anterior: sem isso a NF sairia com o padrão.
    const obs = podeOperarNfSaida(usuario.papel) ? observacao : (observacao ?? (await baseDaTelaDoVendedor(e)).observacao)
    if (!podeOperarNfSaida(usuario.papel)) {
      const recusa = await recusaDaTelaDoVendedor(e, { renave, transporte, observacao: obs, difal, anoNota }, correcao)
      if (recusa) return { ok: false, error: recusa }
    }
    // Com a edição por nota, NCM e CEST mudam só na nota (#847): a ficha vale para todas as notas da moto, e a tela os manda pela edição.
    // O vendedor só vê a Tributação: a frase que o manda "corrigir" lá não serve a ele, a de `edicaoDoPedido` sim.
    if (correcao.moto && e.tributacaoEditavel) {
      return { ok: false, error: podeOperarNfSaida(usuario.papel) ? 'Com a tributação editável, NCM e CEST mudam só nesta nota: corrija na Tributação.' : MENSAGEM_TRIBUTACAO_DA_ADMINISTRACAO }
    }
    // Antes de gravar a correção: o que não depende dela. A pendência de cadastro é conferida na
    // transação, com o cadastro já corrigido, para que a correção que resolve a pendência passe.
    const bloqueio = motivoBloqueioNf(await situacaoNfDaVenda(e.venda.id))
    if (bloqueio) return { ok: false, error: bloqueio }
    if (!e.ficha) return { ok: false, error: mensagemFichaFaltando(usuario.papel) }
    const r = conferirRenave(e.renaveExigido, renave)
    if (!r.ok) return r
    const t = operacaoExigeEntrega(r.dados?.tipoOperacao) ? validarDadosTransporte(transporte) : null
    if (t && !t.ok) return { ok: false, error: t.erro }
    const o = textoDaObservacao(e, r.dados, anoNota, obs)
    if (!o.ok) return o
    // Edição recusada não pode deixar a correção gravada no cadastro (#842).
    const lida = await edicaoDoPedido(e, usuario, tributacao)
    if (!lida.ok) return lida
    const ufEmitente = await ufDaEmpresa(e.cfg)
    // O comprador vem da venda já corrigida, dentro da transação; a moto não muda a alíquota da nota.
    const moto = motoParaTributar(e.ficha)
    await db.transaction(async tx => {
      // A IE do vendedor vai só para a venda; o cadastro do cliente (da Conta) é da administração (a confirmar com o Luis, #535).
      await gravarCorrecaoDaNf(tx, usuario, motoId, e.cfg.ambiente, correcao, podeOperarNfSaida(usuario.papel))
      // A correção pode trocar o cadastro, a UF ou o indicador do comprador: pendência e DIFAL são
      // conferidos com o cadastro já corrigido. Qualquer recusa desfaz a correção inteira (#247).
      const [depois] = await tx.select().from(vendas).where(eq(vendas.id, e.venda.id)).limit(1)
      const pendenciasDepois = pendenciasDaVendaNaNf(depois, !!e.ficha)
      if (pendenciasDepois.length) throw new RecusaUsuario(pendenciasDepois.join('\n'))
      const { indicadorIe, uf } = compradorParaDifal(depois)
      const trib = tributacaoEDifalDaVenda({ ufEmitente, cliente: { indicadorIe, endereco: { uf } }, moto }, e.regra, lida.edicao, difal, complemento)
      if (!trib.ok) throw new RecusaUsuario(trib.erro)
    })
    return transmitirNfePropriaAction(motoId, r.dados, t?.ok ? t.dados : undefined, obs, difal, anoNota, tributacao)
  } catch (err) {
    return { ok: false, error: fraseDeErroNf(err, papel, '[nf-corrigir]') }
  }
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/**
 * O "Confirmar NF" ao contrário, só se a venda ainda tem o número desta nota:
 * uma nota nova já pode ter faturado a venda de novo.
 */
async function desfazerFaturamento(tx: Tx, vendaId: string, motoId: string, numero: string) {
  const venda = await tx.update(vendas).set({ notaFiscalSaida: null })
    .where(and(eq(vendas.id, vendaId), eq(vendas.notaFiscalSaida, numero)))
    .returning({ id: vendas.id })
  if (!venda.length) return false
  await tx.update(motos).set({ disponibilidade: null })
    .where(and(eq(motos.id, motoId), eq(motos.disponibilidade, 'vendida')))
  return true
}


/**
 * Grava o retorno da API. Em PRODUÇÃO, nota autorizada fatura a venda e nota
 * cancelada na SEFAZ desfaz o faturamento, na mesma transação: a nota nunca
 * fica num status final com a venda pela metade.
 */
async function aplicarRetorno(notaId: string, n: NfeConsultada, ambiente: string, vendaId: string, motoId: string, pedido?: { statusAntes: string; em: Date }) {
  const mexeuNaVenda = await db.transaction(async tx => {
    // Trava a NF: sem ela, a consulta leria o status de antes e apagaria a marca que o pedido grava no meio (#720).
    const [antes] = await tx.select({
      status: notasFiscaisSaida.status, numero: notasFiscaisSaida.numero, dataAutorizacao: notasFiscaisSaida.dataAutorizacao,
      cancelamentoEm: notasFiscaisSaida.cancelamentoEm,
    }).from(notasFiscaisSaida).where(eq(notasFiscaisSaida.id, notaId)).limit(1).for('update')
    // Com a marca, a NG ainda pode dizer o estado de antes do pedido: a marca só sai quando ela mostra o cancelamento (#720).
    const status = antes?.status === MARCA_DO_CANCELAMENTO ? statusQueFica(n, antes.cancelamentoEm ?? null, new Date(), pedido) : n.status

    await tx.update(notasFiscaisSaida).set({
      status,
      motivoStatus: motivoDoStatus(n),
      numero: n.numero, serie: n.serie, chave: n.chave, protocolo: n.protocolo,
      linkDanfe: n.linkDanfe, linkXml: n.linkXml,
      // Resposta sem data não apaga a que já está gravada.
      ...(n.dataAutorizacao ? { dataAutorizacao: new Date(n.dataAutorizacao) } : {}),
      atualizadoEm: sql`now()` as unknown as Date,
    }).where(eq(notasFiscaisSaida.id, notaId))

    const dataAutorizacao = n.dataAutorizacao ?? antes?.dataAutorizacao?.toISOString() ?? null
    const efeito = efeitoNaVenda(antes?.status ?? null, { status, ambiente, dataAutorizacao })
    if (efeito === 'faturar' && n.numero) {
      // O mesmo efeito do "Confirmar NF" manual: número na venda, moto vendida.
      await tx.update(vendas).set({ notaFiscalSaida: n.numero }).where(eq(vendas.id, vendaId))
      await tx.update(motos).set({ disponibilidade: 'vendida' as any }).where(eq(motos.id, motoId))
      return true
    }

    const numero = n.numero ?? antes?.numero
    if (efeito !== 'desfazer' || !numero) return false
    return desfazerFaturamento(tx, vendaId, motoId, numero)
  })
  if (mexeuNaVenda) {
    revalidatePath('/vendas')
    revalidatePath('/estoque')
  }
}

export type ResultadoTransmissao = { ok: true; nota: NotaResumo } | { ok: false; error: string; nota?: NotaResumo }

async function resumoDaNota(id: string): Promise<NotaResumo> {
  const [nota] = await resumos(eq(notasFiscaisSaida.id, id))
  return nota
}

/**
 * `renave`: o formulário do veículo como está na tela (só ciclomotor).
 * `observacao`: o texto editado na prévia; vazio ou ausente, sai o padrão.
 * `difal`: o que a tela digitou; só vale (e só é exigido) na venda interestadual a não contribuinte (#247).
 * `tributacao`: os campos que quem emite mudou só nesta nota (`lerEdicao`); a regra e a ficha não mudam (#842). Em `valores`, o valor do
 * item e os pagamentos da nota (`lerValores`); a venda e o caixa não mudam (#1037).
 */
export async function transmitirNfePropriaAction(
  motoId: string, renave?: DadosRenave | null, transporte?: DadosTransporte, observacao?: string | null,
  difal?: EntradaDifal | null, anoNota?: AnosDaNota | null, tributacao?: unknown,
): Promise<ResultadoTransmissao> {
  let notaId: string | null = null
  let papel: string | null = null
  // O envio com valor ou pagamentos diferentes da venda que ainda não foi ao registro (#1037).
  let semRegistro: Parameters<typeof registrarEnvio>[1] | null = null
  try {
    const usuario = await exigirPapelEmissao()
    papel = usuario.papel
    const e = await montarEmissao(motoId, usuario)
    // O vendedor só decide pelas notas da própria Conta (#536); o admin segue como antes.
    const filtroDaConta = filtroDeNfDaConta(usuario)

    const bloqueio = motivoBloqueioNf(await situacaoNfDaVenda(e.venda.id))
    if (bloqueio) return { ok: false, error: bloqueio }
    if (e.pendencias.length) return { ok: false, error: e.pendencias.join('\n') }
    if (!e.ficha) return { ok: false, error: mensagemFichaFaltando(usuario.papel) }
    const r = conferirRenave(e.renaveExigido, renave)
    if (!r.ok) return r
    const renaveValidado = r.dados
    const o = textoDaObservacao(e, renaveValidado, anoNota, observacao)
    if (!o.ok) return o
    const eDaNota = { ...e, renave: renaveValidado, observacao: o.texto }
    let transporteValidado: DadosTransporte | undefined
    if (operacaoExigeEntrega(renaveValidado?.tipoOperacao)) {
      const t = validarDadosTransporte(transporte)
      if (!t.ok) return { ok: false, error: t.erro }
      transporteValidado = t.dados
    }
    // A mesma recusa aberta que a tela usa: a última tentativa, não uma antiga já seguida de outra (#535).
    if (!podeOperarNfSaida(usuario.papel)) {
      const notas = await db.select({ status: notasFiscaisSaida.status, motivoStatus: notasFiscaisSaida.motivoStatus, ambiente: notasFiscaisSaida.ambiente })
        .from(notasFiscaisSaida).where(and(
          eq(notasFiscaisSaida.vendaId, e.venda.id), eq(notasFiscaisSaida.ambiente, e.cfg.ambiente), filtroDaConta))
        .orderBy(desc(notasFiscaisSaida.criadoEm))
      const recusa = recusaParaAbrir(notas, e.cfg.ambiente)
        ? await recusaDaTelaDoVendedor(e, { renave, transporte, observacao, difal, anoNota })
        : null
      if (recusa) return { ok: false, error: recusa }
    }
    // A edição vale ou recusa já aqui: antes de escolher a tentativa, gravar ou enviar qualquer coisa (#842).
    const lida = await edicaoDoPedido(e, usuario, tributacao)
    if (!lida.ok) return lida

    if (e.cfg.ambiente === 'Producao') {
      // Admin vê o número da NF da venda. O vendedor só vê NF da própria Conta: a de outra vira a frase genérica (#536).
      if (!filtroDaConta && e.venda.notaFiscalSaida) return { ok: false, error: `Esta venda já tem a NF ${e.venda.notaFiscalSaida}` }
      // Nota viva de produção: não emite outra, acompanha a que existe na Conta do usuário (#536).
      const [viva] = await db.select().from(notasFiscaisSaida).where(and(
        eq(notasFiscaisSaida.vendaId, e.venda.id),
        ...condicoesDeNfVivaDeProducao(),
        filtroDaConta,
      )).limit(1)
      if (viva) {
        const n = await acompanhar(await cfgDaNota(viva.cnpjGrupoId, e, complementoDeConfiguracao(podeConfigurarFiscal(usuario.papel))), viva.idExterno, 3)
        if (n) await aplicarRetorno(viva.id, n, viva.ambiente, e.venda.id, motoId)
        return { ok: true, nota: await resumoDaNota(viva.id) }
      }
      // Sem NF viva da própria Conta: o número da venda só aparece se for de uma NF dela. Número legado, sem linha na Conta, cai na genérica (#536).
      if (e.venda.notaFiscalSaida) {
        const daConta = (await notasDaVenda(e.venda.id, filtroDaConta)).some(n => n.numero === e.venda.notaFiscalSaida)
        return { ok: false, error: daConta ? `Esta venda já tem a NF ${e.venda.notaFiscalSaida}` : MENSAGEM_NAO_EMITE_NA_VENDA }
      }
      // Tentativa descartada que aparece depois na Nota Gateway volta a valer
      // (#88): emitir outra seria a segunda NF da venda. O vendedor só consulta as da
      // própria Conta, com a credencial dela (#536); a de outra Conta não entra aqui.
      const descartadas = await db.select().from(notasFiscaisSaida).where(and(
        eq(notasFiscaisSaida.vendaId, e.venda.id),
        eq(notasFiscaisSaida.ambiente, 'Producao'),
        eq(notasFiscaisSaida.status, 'Descartada'),
        filtroDaConta,
      ))
      for (const d of descartadas) {
        const n = await consultarNfe(await cfgDaNota(d.cnpjGrupoId, e, complementoDeConfiguracao(podeConfigurarFiscal(usuario.papel))), d.idExterno)
        if (!n) continue
        await aplicarRetorno(d.id, n, d.ambiente, e.venda.id, motoId)
        return { ok: true, nota: await resumoDaNota(d.id) }
      }
    }

    const escolha = await escolherTentativa(db, { vendaId: e.venda.id, grupoId: e.grupoId, cnpjGrupoId: e.emissor.cnpjGrupoId, numeroVenda: e.venda.numero, ambiente: e.cfg.ambiente })
    if (escolha.notaId) {
      // A recusa pode ter mudado na Nota Gateway depois da última consulta: só
      // reenvia o mesmo id se lá ela ainda estiver recusada ou nem existir (4xx).
      const naApi = await consultarNfe(e.cfg, escolha.idExterno)
      if (naApi && !ehRecusada(naApi.status)) {
        await aplicarRetorno(escolha.notaId, naApi, e.cfg.ambiente, e.venda.id, motoId)
        return { ok: true, nota: await resumoDaNota(escolha.notaId) }
      }
    } else {
      // O id pode existir na API sem existir aqui (linha apagada, falha antes de
      // gravar). Reusar um id da API devolveria a nota ANTIGA como se fosse nova.
      let tentativa = escolha.tentativa
      while (await consultarNfe(e.cfg, idExternoNfe(e.venda.numero, tentativa, e.cfg.ambiente))) {
        tentativa++
        if (tentativa > 50) throw new Error('Não achei um número de controle livre para esta nota')
      }
      escolha.idExterno = idExternoNfe(e.venda.numero, tentativa, e.cfg.ambiente)
    }
    const idExterno = escolha.idExterno

    // Confere o ICMS editado e o DIFAL antes de gravar qualquer coisa: sem o DIFAL a nota sairia recusada (697, #247).
    const uf = await ufDaEmpresa(e.cfg)
    const daVenda = dadosDaVenda(eDaNota, uf, idExterno, transporteValidado)
    // O único ponto em que o valor e os pagamentos da nota deixam de ser os da venda (#1037): item, ICMS, DIFAL e IBPT leem daqui.
    const dados = lida.valores ? { ...daVenda, valor: lida.valores.valor, pagamentos: lida.valores.pagamentos.map(formaPagamentoNfe) } : daVenda
    const t = tributacaoEDifalDaVenda(dados, e.regra, lida.edicao, difal, complementoDeConfiguracao(podeConfigurarFiscal(usuario.papel)))
    if (!t.ok) return { ok: false, error: t.erro }

    const payload = montarNfeVendaMoto({ ...dados, ...(t.difal ? { difal: t.difal } : {}) }, t.nota)
    // O que a nota levou de diferente do padrão deste envio: sai da edição já conferida (a que foi para `aplicarEdicao`), não da que chegou no pedido.
    // O log (#845) lista só o que mudou. A coluna da NF (#846) é o que a recusa devolve ao reabrir e o servidor reaplica no reenvio do vendedor:
    // leva também a alíquota do código trocado, para a edição guardada passar de novo pela conferência.
    const alteracoes = [...camposMudados(t.padrao, t.edicao), ...mudancasDosValores(valoresDaVenda(e), lida.valores)]
    const guardada = edicaoParaGuardar(t.padrao, t.edicao, { exigeDifal: vendaExigeDifal(dados) })
    const tributacaoEditada: EdicaoGuardada | null = semCampo(guardada) && !lida.valores ? null
      : { ...guardada, ...(lida.valores ? { valores: lida.valores } : {}) }

    // A linha da NF e o RENAVE gravam na mesma transação, antes do envio à Nota Gateway: a recusa do
    // índice não deixa RENAVE, e uma falha do RENAVE não deixa NF pendente sem envio (#536).
    try {
      notaId = await db.transaction(async tx => {
        const id = await gravarEnvio(tx, escolha, {
          vendaId: e.venda.id, vendaNumero: e.venda.numero, grupoId: e.grupoId, cnpjGrupoId: e.emissor.cnpjGrupoId, ambiente: e.cfg.ambiente, payload, emitidaPor: usuario.id,
          tributacaoEditada,
        })
        if (e.renaveExigido && renaveValidado) {
          const g = await gravarRenaveDaMoto(usuario, motoId, renaveValidado, usuario.id, tx)
          // Lança dentro da transação: a recusa do RENAVE desfaz a linha da NF junto.
          if (!g.ok) throw new RecusaUsuario(g.erro)
        }
        return id
      })
    } catch (err) {
      // Colisão com uma NF que o vendedor não vê (de outra Conta, viva que chegou depois da leitura, ou com o mesmo id de envio):
      // o banco barra o INSERT antes de qualquer envio à Nota Gateway. Nessa colisão a frase é a genérica (#536); outro erro segue para o throw, como antes.
      const indice = indiceDeUnicidade(err)
      if (filtroDaConta && indice && INDICES_DE_COLISAO_DA_NF.includes(indice)) return { ok: false, error: MENSAGEM_NAO_EMITE_NA_VENDA }
      if (err instanceof RecusaUsuario) return { ok: false, error: err.message }
      throw err
    }
    const envio = { usuarioId: usuario.id, grupoId: e.grupoId, vendaId: e.venda.id, numeroVenda: e.venda.numero, ambiente: e.cfg.ambiente, alteracoes }
    if (lida.valores) semRegistro = envio

    try {
      await enviarNfe(e.cfg, payload)
    } catch (err) {
      const msg = (err as Error).message
      // Recusa de validação (4xx) é definitiva e libera nova tentativa. Rede
      // ou 5xx fica "Enviando": a nota pode ter chegado, e a consulta descobre
      // — reenviar às cegas é que duplicaria.
      if (err instanceof NfeRecusada) {
        await db.update(notasFiscaisSaida)
          .set({ status: 'Negada', motivoStatus: msg, atualizadoEm: sql`now()` as unknown as Date })
          .where(eq(notasFiscaisSaida.id, notaId))
        const recusada = await resumoDaNota(notaId)
        semRegistro = null
        await registrarEnvioSemFalhar(envio, recusada)
        return { ok: false, error: msg, nota: recusada }
      }
      throw err
    }

    await db.update(notasFiscaisSaida)
      .set({ status: 'Processando', atualizadoEm: sql`now()` as unknown as Date })
      .where(eq(notasFiscaisSaida.id, notaId))

    const n = await acompanhar(e.cfg, idExterno)
    if (n) await aplicarRetorno(notaId, n, e.cfg.ambiente, e.venda.id, motoId)

    const nota = await resumoDaNota(notaId)
    // Um registro por envio, com o motivo da recusa (#347).
    semRegistro = null
    await registrarEnvioSemFalhar(envio, nota)
    if (ehRecusada(nota.status)) {
      return { ok: false, error: `A SEFAZ não autorizou: ${nota.motivoStatus ?? 'sem motivo informado'}`, nota }
    }
    return { ok: true, nota }
  } catch (err) {
    const nota = notaId ? await resumoDaNota(notaId).catch(() => undefined) : undefined
    // O envio ou a consulta caiu e a nota pode ter saído: o valor diferente do da venda não fica sem registro (#1037).
    if (semRegistro && notaId) await registrarEnvioSemFalhar(semRegistro, nota ?? { id: notaId, numero: null, status: 'Enviando', motivoStatus: null })
    return { ok: false, error: fraseDeErroNf(err, papel, '[nf-emitir]'), nota }
  }
}

/** Erro no log não desfaz a resposta da emissão. */
async function registrarEnvioSemFalhar(envio: Parameters<typeof registrarEnvio>[1], nota: Parameters<typeof registrarEnvio>[2]) {
  try {
    await registrarEnvio(db, envio, nota)
  } catch (e) {
    console.error('[log-acoes] falha ao registrar nf_emitida:', e instanceof Error ? e.message : e)
  }
}

type Usuario = Awaited<ReturnType<typeof exigirPapel>>

/** O grupo é o do CNPJ do registro; o grupo ativo da sessão não conta. */
async function exigirGrupo(usuario: Usuario, grupoId: string) {
  if (!(await podeUsuarioVerGrupo(usuario, grupoId))) throw new RecusaUsuario('Sem permissão para NF de saída deste grupo')
}

/** Confere a moto no escopo do usuário e devolve a loja dela. */
async function exigirGrupoDaMoto(motoId: string, usuario: Usuario): Promise<string> {
  // Moto de outra Conta responde como inexistente (#404); id que não é UUID só chega forjado, e recebe a mesma frase (#728).
  if (!ehUuid(motoId)) throw new RecusaUsuario('Moto não encontrada')
  const daConta = lojaNoEscopo(usuario, motos.lojaId)
  if (daConta === null) throw new RecusaUsuario('Moto não encontrada')
  const [moto] = await db.select({ lojaId: motos.lojaId }).from(motos)
    .where(and(eq(motos.id, motoId), daConta))
    .limit(1)
  if (!moto || !(await podeUsuarioVerGrupo(usuario, await getGrupoIdDaLoja(moto.lojaId)))) throw new RecusaUsuario('Moto não encontrada')
  return moto.lojaId
}

/**
 * A edição da tributação por nota está ligada no grupo que emite a NF desta moto (#842)? Com venda, vale a loja da venda, a mesma da
 * montagem da nota; moto sem venda emite pela loja dela, e a chave não some por falta da venda (#847).
 */
async function tributacaoEditavelDaMoto(usuario: Usuario, motoId: string, lojaDaMoto: string) {
  const venda = await vendaDoUsuarioParaNf(usuario, eq(vendas.motoId, motoId))
  const emissor = await grupoEmissorDaVenda(motoId, venda?.lojaId ?? lojaDaMoto)
  return emissor !== null && (await liberadaParaGrupo(CHAVE_NF_TRIBUTACAO_EDITAVEL, emissor.grupoId))
}

/** A nota, a configuração do CNPJ dela e a moto da venda, com a permissão no grupo da nota. */
async function carregarNota(notaId: string, usuario: Usuario) {
  // Id que não é UUID só chega forjado: a mesma frase da nota de outra Conta, em vez do erro do Postgres com o SQL.
  if (!ehUuid(notaId)) throw new RecusaUsuario('Nota não encontrada')
  const r = await notaSaidaDoUsuario(usuario, notaId)
  if (!r) throw new RecusaUsuario('Nota não encontrada')
  // Sem venda: cancelada ou removida (venda_id nulo), ou apagada entre a leitura da nota e esta.
  const [v] = r.vendaId ? await db.select({ id: vendas.id, motoId: vendas.motoId, lojaId: vendas.lojaId }).from(vendas).where(eq(vendas.id, r.vendaId)).limit(1) : []
  if (!v) throw new RecusaUsuario(recusaSemVenda(r.vendaNumero))
  // A permissão vem antes da configuração: nota de outra loja responde como inexistente (#535).
  exigirVendaDoVendedor(usuario, v, 'Nota não encontrada', 'consultar')
  const cfg = await configDaNotaDoPapel(r.cnpjGrupoId, usuario.papel)
  return { r: { ...r, vendaId: v.id }, cfg, motoId: v.motoId }
}

type NotaCarregada = Awaited<ReturnType<typeof carregarNota>>

/** Consulta a API e grava o que ela disser. */
async function reconsultar({ r, cfg, motoId }: NotaCarregada, opcoes: { estrito?: boolean } = {}) {
  const n = await consultarNfe(cfg, r.idExterno, opcoes)
  if (n) await aplicarRetorno(r.id, n, r.ambiente, r.vendaId, motoId)
  return n
}

/** Reconsulta uma nota que ficou em processamento. */
export async function consultarNfePropriaAction(notaId: string): Promise<ResultadoTransmissao> {
  let papel: string | null = null
  try {
    const usuario = await exigirPapelEmissao('consultar')
    papel = usuario.papel
    const nota = await carregarNota(notaId, usuario)
    await reconsultar(nota)
    return { ok: true, nota: await resumoDaNota(nota.r.id) }
  } catch (err) {
    return { ok: false, error: fraseDeErroNf(err, papel, '[nf-consultar]') }
  }
}

/** A permissão é no grupo da loja da venda. */
async function exigirGrupoDaVenda(vendaId: string, usuario: Usuario) {
  // Id que não é UUID só chega forjado: a mesma frase da venda de outra Conta, antes do erro do Postgres com o SQL.
  if (!ehUuid(vendaId)) throw new RecusaUsuario('Venda não encontrada')
  const venda = await vendaDoUsuarioParaNf(usuario, eq(vendas.id, vendaId))
  if (!venda) throw new RecusaUsuario('Venda não encontrada')
  return venda
}

/** As notas do MOVA de uma venda, para o diálogo aberto pelo número da NF. */
export async function notasDaVendaAction(vendaId: string): Promise<{ ok: true; notas: NotaResumo[] } | { ok: false; error: string }> {
  let papel: string | null = null
  try {
    const usuario = await exigirPapelEmissao('consultar')
    papel = usuario.papel
    const venda = await exigirGrupoDaVenda(vendaId, usuario)
    exigirVendaDoVendedor(usuario, venda, 'Venda não encontrada', 'consultar')
    return { ok: true, notas: await notasDaVenda(vendaId, filtroDeNfDaConta(usuario)) }
  } catch (err) {
    return { ok: false, error: fraseDeErroNf(err, papel, '[nf-notas]') }
  }
}

const prazo = (n: NotaResumo) => (n.dataAutorizacao ? diaEHoraBrt(limiteCancelamento(n.dataAutorizacao).toISOString()) : 'o fim do prazo')

const ORIENTACAO_CANCELAR_VENDA: Record<TravaDoCancelamento, (n: NotaResumo) => string> = {
  emissao_em_andamento: () => `Há uma NF de saída em emissão para esta venda. Consulte pelo botão "NF Saída"; se ela estiver parada em "Enviando" há ${MINUTOS_PARA_DESCARTAR} minutos ou mais, dá para descartar a tentativa por lá. Depois, cancele a venda.`,
  devolucao_em_andamento: n => `A devolução da NF ${n.numero} está em andamento. Consulte a devolução; quando ela for autorizada, cancele a venda.`,
  cancelar_nf: n => `A NF ${n.numero} está autorizada na SEFAZ. Cancele a NF antes, até ${prazo(n)}, pelo número dela na coluna "NF Saída"; depois, cancele a venda.`,
  cancelamento_em_andamento: n => `O cancelamento da NF ${n.numero} está em andamento na SEFAZ. Consulte pelo número da NF e cancele a venda depois que ele terminar.`,
  tentar_de_novo: n => `A SEFAZ recusou o cancelamento da NF ${n.numero}${n.motivoStatus ? ` (${n.motivoStatus})` : ''}, e a nota continua valendo. Peça de novo pelo número da NF, até ${prazo(n)}; com a nota cancelada, a venda fica livre.`,
  fora_do_prazo: n => `A NF ${n.numero} passou do prazo de 24h para cancelar: o caminho é o cancelamento extemporâneo na SEFAZ, pedido pela contabilidade. Quando o contador confirmar que a SEFAZ liberou, cancele a NF pelo card dela; depois disso a venda fica livre.`,
  sem_data: n => `Não deu para confirmar o prazo de cancelamento da NF ${n.numero}. Abra a NF pelo número dela, consulte e tente de novo.`,
}

/** A NF devolvida e a NF de devolução que liberam o "Cancelar venda" (#713), com o número de cada uma. */
export type DevolucaoLiberada = { notaNumero: string | null; devolucaoNumero: string | null }

/** A orientação da trava do "Cancelar venda" (ADR-0014 e, para o aux_adm, #191), ou null se a venda pode ser cancelada, para a tela. */
export async function travaDoCancelamentoDaVendaAction(vendaId: string): Promise<{ ok: true; trava: string | null; devolucaoQueLibera: DevolucaoLiberada | null; nfDoBling: boolean } | { ok: false; error: string }> {
  let papel: string | null = null
  try {
    const usuario = await exigirPapel('consultar')
    papel = usuario.papel
    const venda = await exigirGrupoDaVenda(vendaId, usuario)
    let notas = await notasDaVenda(vendaId)
    const devolucoes = await devolucoesDasNotas(db, usuario, notas.map(n => n.id))
    let r = travaDoCancelamentoDaVenda(notas, new Date(), devolucoes)
    if (r?.trava === 'sem_data') {
      // Sem a data de autorização, o prazo não se calcula: a consulta traz e grava. Nota de outra Conta não passa daqui (#536).
      await carregarNota(r.nota.id, usuario).then(reconsultar).catch(() => null)
      notas = await notasDaVenda(vendaId)
      r = travaDoCancelamentoDaVenda(notas, new Date(), devolucoes)
    }
    const liberadora = devolucaoLiberadora(notas, devolucoes)
    // O bloqueio vale com a NF de qualquer Conta (ADR-0014). Número e prazo só saem das notas da Conta de quem pergunta (#536).
    const daConta = await notasDaVenda(vendaId, filtroDeNfDaConta(usuario))
    const numeroDaConta = venda.notaFiscalSaida !== null && daConta.some(n => n.numero === venda.notaFiscalSaida)
    // A NF do MOVA autorizada também preenche notaFiscalSaida; a orientação dela
    // (cancelar a NF) vem antes da recusa pelo papel.
    const travada = r
    // NF viva da própria Conta trava com a orientação dela, e aí o aviso do Bling não entra junto (#746). NF de outra Conta não muda o aviso (#536).
    const travadaPelaNfDaConta = !!travada && daConta.some(n => n.id === travada.nota.id)
    // A devolução só libera a NF que é a da venda (#746). Com a NF do Bling, o aviso do Bling vale mesmo com a devolução.
    const devolvida = nfDaVendaEhDevolvida(venda.notaFiscalSaida, liberadora?.nota.numero ?? null, venda.blingNfeId)
    const trava = travada
      ? (travadaPelaNfDaConta ? ORIENTACAO_CANCELAR_VENDA[travada.trava](travada.nota) : mensagemVendaComNf(null))
      : travaDoPapel(usuario.papel, venda.notaFiscalSaida, numeroDaConta, devolvida)
    const nfDoBling = !travadaPelaNfDaConta && nfDaVendaEhDoBling(venda.notaFiscalSaida, venda.blingNfeId, daConta)
    return {
      ok: true, trava, nfDoBling,
      devolucaoQueLibera: devolvida && liberadora ? { notaNumero: liberadora.nota.numero, devolucaoNumero: liberadora.devolucao.numero } : null,
    }
  } catch (err) {
    return { ok: false, error: fraseDeErroNf(err, papel, '[nf-cancelar-venda]') }
  }
}

const SEM_CANCELAMENTO: Record<Exclude<SituacaoCancelamento, 'disponivel'>, string> = {
  fora_do_prazo: 'Passou o prazo de 24h para cancelar esta nota',
  em_andamento: 'O cancelamento desta nota já está em andamento — consulte em instantes',
  indisponivel: 'Só nota autorizada pode ser cancelada',
  sem_data: 'Não deu para confirmar a data de autorização desta nota — consulte e tente de novo',
}

type RegistroDoPedido = { motivo: string; por: string; contador: string | null }

const PEDIDO_ENVIADO = 'Pedido de cancelamento enviado. A NF fica em cancelamento até a consulta confirmar.'

/** Frase de cada recusa do pedido (#706 para a devolução viva, #720 para a marca). */
const RECUSA_DO_CANCELAMENTO: Record<RecusaDoCancelamento, string> = {
  devolucao_viva: MENSAGEM_CANCELAMENTO_COM_DEVOLUCAO,
  extemporaneo: 'Só nota de produção autorizada, depois do prazo de 24h, cancela por pedido extemporâneo',
  ...SEM_CANCELAMENTO,
}

/** Tira a marca, só se ela ainda está na NF: a consulta que chegou antes já pode ter gravado outro status (#720). */
async function desfazerMarca(usuario: Usuario, notaId: string, statusAntes: string) {
  await db.update(notasFiscaisSaida).set({ status: statusAntes, atualizadoEm: sql`now()` as unknown as Date })
    .where(and(eq(notasFiscaisSaida.id, notaId), eq(notasFiscaisSaida.status, MARCA_DO_CANCELAMENTO), filtroDeNfDaConta(usuario)))
}

/**
 * A marca do pedido de cancelamento (#720). Sob o FOR UPDATE da NF, confere a devolução viva e a situação com o que o banco
 * tem agora, e grava `SolicitandoCancelamento` junto do motivo. A devolução que entrar depois espera a trava e vê a marca;
 * a que já gravou aparece aqui e recusa o pedido. O commit sai antes do DELETE, que fica fora desta transação.
 */
async function marcarCancelamento(usuario: Usuario, notaId: string, registro: RegistroDoPedido, extemporaneo: boolean): Promise<{ ok: true; statusAntes: string } | { ok: false; error: string }> {
  return db.transaction(async tx => {
    const [nota] = await tx.select({ status: notasFiscaisSaida.status, ambiente: notasFiscaisSaida.ambiente, dataAutorizacao: notasFiscaisSaida.dataAutorizacao })
      .from(notasFiscaisSaida).where(and(eq(notasFiscaisSaida.id, notaId), filtroDeNfDaConta(usuario))).for('update')
    if (!nota) return { ok: false, error: 'Nota não encontrada' }
    const recusa = motivoQueImpedeMarcar(
      { status: nota.status, ambiente: nota.ambiente, dataAutorizacao: nota.dataAutorizacao?.toISOString() ?? null },
      await devolucoesDaNota(tx, usuario, notaId), extemporaneo, new Date(),
    )
    if (recusa) return { ok: false, error: RECUSA_DO_CANCELAMENTO[recusa] }
    await tx.update(notasFiscaisSaida).set({
      status: MARCA_DO_CANCELAMENTO,
      cancelamentoMotivo: registro.motivo,
      cancelamentoPor: registro.por,
      cancelamentoContador: registro.contador,
      cancelamentoEm: sql`now()` as unknown as Date,
      atualizadoEm: sql`now()` as unknown as Date,
    }).where(and(eq(notasFiscaisSaida.id, notaId), filtroDeNfDaConta(usuario)))
    return { ok: true, statusAntes: nota.status }
  })
}

/**
 * NF de venda com devolução viva da Conta não se cancela: recusa antes de qualquer chamada à Nota Gateway, nem a consulta (#706).
 * Volta com a nota, como as outras recusas, para o cartão trocar o botão pela frase sem recarregar.
 */
async function recusaSeTemDevolucaoViva(usuario: Usuario, notaId: string): Promise<ResultadoTransmissao | null> {
  if (!temDevolucaoViva(await devolucoesDaNota(db, usuario, notaId))) return null
  return { ok: false, error: MENSAGEM_CANCELAMENTO_COM_DEVOLUCAO, nota: await resumoDaNota(notaId) }
}

/**
 * Pede o cancelamento de uma NF autorizada. O motivo fica só no nosso registro:
 * a Nota Gateway manda à SEFAZ sempre "Pedido cancelado". A recusa da SEFAZ volta
 * com ok, porque o bloco da nota mostra o motivo; o erro fica para o que ele não
 * mostra (pedido não aceito, prazo, falta de resposta).
 */
export async function cancelarNfePropriaAction(notaId: string, motivo: string): Promise<ResultadoTransmissao> {
  let papel: string | null = null
  try {
    const usuario = await exigirPapel('cancelar')
    papel = usuario.papel
    const texto = motivo.trim()
    if (!texto) return { ok: false, error: 'Informe o motivo do cancelamento' }

    const carregada = await carregarNota(notaId, usuario)
    const { r, cfg } = carregada
    const recusa = await recusaSeTemDevolucaoViva(usuario, r.id)
    if (recusa) return recusa
    const divergencia = divergenciaDeAmbiente(r.ambiente, cfg.ambiente, 'cancelá-la')
    if (divergencia) return { ok: false, error: divergencia }
    // Nota de antes de a data ser gravada: a consulta traz e grava antes da trava (a Nota Gateway não entra na transação).
    if (!r.dataAutorizacao) await reconsultar(carregada)

    return await pedirCancelamento(usuario, carregada, { motivo: texto, por: usuario.id, contador: null }, false)
  } catch (err) {
    return { ok: false, error: fraseDeErroNf(err, papel, '[nf-cancelar]') }
  }
}

/**
 * Marca a NF (#720), manda o DELETE e acompanha até a SEFAZ responder.
 * Recusa da SEFAZ volta com ok: o card da nota mostra o motivo.
 */
async function pedirCancelamento(usuario: Usuario, carregada: NotaCarregada, registro: RegistroDoPedido, extemporaneo: boolean): Promise<ResultadoTransmissao> {
  const { r, cfg } = carregada
  // Antes da marca: o gate do client barra o DELETE fora da produção, e a marca gravada sem ele prenderia a NF sem pedido (#715).
  if (!ambienteLiberado(cfg.ambiente, process.env.VERCEL_ENV)) throw new ForaDaProducao()
  const marca = await marcarCancelamento(usuario, r.id, registro, extemporaneo)
  if (!marca.ok) return { ok: false, error: marca.error, nota: await resumoDaNota(r.id) }
  const statusAntes = marca.statusAntes
  // Só depois de a Nota Gateway aceitar o pedido (cancelada ou em cancelamento).
  const registrar = (status: string) => registrarAcaoSensivelSemFalhar({
    tipo: 'nf_cancelada', usuarioId: registro.por, grupoId: r.grupoId,
    detalhe: { notaId: r.id, vendaId: r.vendaId, numeroNf: r.numero, ambiente: r.ambiente, motivo: registro.motivo, extemporaneo: registro.contador !== null, status },
  })

  const pedido = { statusAntes, em: new Date() }
  try {
    await cancelarNfe(cfg, r.idExterno)
  } catch (err) {
    // Pedido recusado ou sem resposta: a consulta diz em que pé a nota ficou
    // (a nota que já estava cancelada, por exemplo, volta como Cancelada).
    const n = await reconsultar(carregada).catch(() => null)
    // A NG mostra o cancelamento: a marca tem o mesmo nome, então não se desfaz o que a consulta já gravou.
    const ngMostraCancelamento = !!n && (n.status === 'Cancelada' || emCancelamento(n.status))
    // A 4xx é a NG dizendo não: a marca sai, com ou sem a consulta. Em 5xx ou rede a NG pode ter aceito, então a marca fica para a consulta.
    if (err instanceof CancelamentoRecusado && !ngMostraCancelamento) await desfazerMarca(usuario, r.id, statusAntes)
    const atual = await resumoDaNota(r.id)
    if (ngMostraCancelamento) {
      await registrar(atual.status)
      return { ok: true, nota: atual }
    }
    // Só a frase documentada (5xx, ambiente) vai entre parênteses; a causa de rede ou de banco fica no log.
    const detalhe = err instanceof CancelamentoRecusado ? null : fraseParaTela(err, podeOperarNfSaida(usuario.papel), '[nf-cancelar]')
    const naoConfirmado = `Não deu para confirmar o pedido de cancelamento${detalhe ? ` (${detalhe})` : ''}`
    const msg = err instanceof CancelamentoRecusado
      ? `A Nota Gateway não aceitou o pedido: ${err.message}`
      : atual.status === MARCA_DO_CANCELAMENTO
        ? `${naoConfirmado} — a NF fica em cancelamento até a consulta confirmar`
        : `${naoConfirmado} — consulte e, se a nota continuar autorizada, peça de novo`
    return { ok: false, error: msg, nota: atual }
  }

  // Depois do DELETE aceito, a queda na consulta não vira erro na tela: sem consulta, a marca segura a NF (#715).
  try {
    const n = await acompanhar(cfg, r.idExterno, 8, c => cancelamentoConcluido(c, pedido))
    if (n) await aplicarRetorno(r.id, n, r.ambiente, r.vendaId, carregada.motoId, pedido)
  } catch (err) {
    console.error('[nf-cancelar]', motivoDoErro(err))
  }
  const atual = await resumoDaNota(r.id)
  // DELETE aceito e a NG ainda sem o cancelamento: a marca segura a NF até a consulta, e não há o que pedir de novo (#720 B2).
  if (atual.status === MARCA_DO_CANCELAMENTO) {
    return { ok: false, error: PEDIDO_ENVIADO, nota: atual }
  }
  await registrar(atual.status)
  return { ok: true, nota: atual }
}

/**
 * Cancelamento extemporâneo (#176): passadas as 24h, o contador pede à SEFAZ que
 * libere o cancelamento; liberado, o pedido segue pela Nota Gateway como no prazo.
 */
export async function cancelarNfeExtemporaneaAction(notaId: string, motivo: string, contadorBruto: string): Promise<ResultadoTransmissao> {
  let papel: string | null = null
  try {
    const usuario = await exigirPapel('cancelar')
    papel = usuario.papel
    const c = normalizarContador(contadorBruto)
    if (!c.ok) return c
    const texto = motivo.trim()
    if (!texto) return { ok: false, error: 'Informe o motivo do cancelamento' }

    const carregada = await carregarNota(notaId, usuario)
    const { r, cfg } = carregada
    const recusa = await recusaSeTemDevolucaoViva(usuario, r.id)
    if (recusa) return recusa
    const divergencia = divergenciaDeAmbiente(r.ambiente, cfg.ambiente, 'cancelá-la')
    if (divergencia) return { ok: false, error: divergencia }
    return await pedirCancelamento(usuario, carregada, { motivo: texto, por: usuario.id, contador: c.contador }, true)
  } catch (err) {
    return { ok: false, error: fraseDeErroNf(err, papel, '[nf-cancelar]') }
  }
}

/**
 * Descarta a tentativa presa em Enviando (#88) só depois de a Nota Gateway
 * confirmar que não conhece a nota. Se ela tiver a nota, vale o status dela, e
 * nada é descartado: emitir de novo duplicaria a NF.
 */
export async function descartarTentativaAction(notaId: string): Promise<ResultadoTransmissao> {
  let papel: string | null = null
  try {
    const usuario = await exigirPapel('descartar')
    papel = usuario.papel
    const carregada = await carregarNota(notaId, usuario)
    const { r, cfg } = carregada
    if (!podeDescartarTentativa({ status: r.status, criadoEm: r.criadoEm.toISOString() }, new Date())) {
      return { ok: false, error: `Só a tentativa parada em "Enviando" há ${MINUTOS_PARA_DESCARTAR} minutos ou mais pode ser descartada`, nota: await resumoDaNota(r.id) }
    }
    // Consultar com a configuração de outro ambiente pode dar um "não encontrada" falso.
    const divergencia = divergenciaDeAmbiente(r.ambiente, cfg.ambiente, 'descartá-la')
    if (divergencia) return { ok: false, error: divergencia, nota: await resumoDaNota(r.id) }
    if (await reconsultar(carregada, { estrito: true })) {
      return { ok: false, error: 'A Nota Gateway tem esta nota: nada foi descartado, e o status foi atualizado', nota: await resumoDaNota(r.id) }
    }
    const descartada = await db.update(notasFiscaisSaida).set({
      status: 'Descartada',
      cancelamentoMotivo: 'Tentativa descartada: não chegou à Nota Gateway',
      cancelamentoPor: usuario.id,
      cancelamentoEm: sql`now()` as unknown as Date,
      atualizadoEm: sql`now()` as unknown as Date,
    }).where(and(eq(notasFiscaisSaida.id, r.id), eq(notasFiscaisSaida.status, r.status)))
      .returning({ id: notasFiscaisSaida.id })
    if (!descartada.length) {
      return { ok: false, error: 'A nota mudou de status enquanto era conferida — consulte de novo', nota: await resumoDaNota(r.id) }
    }
    return { ok: true, nota: await resumoDaNota(r.id) }
  } catch (err) {
    return { ok: false, error: fraseDeErroNf(err, papel, '[nf-descartar]') }
  }
}

/** Para o diálogo de NF decidir se mostra a opção — sem montar a nota. */
export async function nfePropriaDisponivelAction(motoId: string): Promise<DisponibilidadeNf> {
  // Antes do try: id que não é UUID viraria erro do banco e o aviso de falha, em vez do "não é de ninguém".
  if (!ehUuid(motoId)) return SEM_EMISSAO
  try {
    const usuario = await getUsuarioLogado()
    // Papel sem NF de saída nem vê o botão: não há o que avisar.
    if (!podeOperarNfSaida(usuario.papel) && !podeReceberPermissaoNfSaida(usuario.papel)) return SEM_EMISSAO
    const v = await vendaDoUsuarioParaNf(usuario, eq(vendas.motoId, motoId))
    if (!v) return SEM_EMISSAO
    // Permissão no grupo da loja; configuração e faltas pelo CNPJ que emite (#552).
    const emissor = await grupoEmissorDaVenda(motoId, v.lojaId)
    if (!emissor || !(await podeUsuarioVerGrupo(usuario, emissor.grupoDaLojaId))) return SEM_EMISSAO
    if (recusaDaVendaNf(usuario, v)) return SEM_EMISSAO
    const emissao = await disponibilidadeDoGrupo(
      emissor, () => configNotaGatewayDoCnpj(emissor.cnpjGrupoId), () => faltasParaEmitir(emissor.grupoId, emissor.cnpjGrupoId),
      podeReceberPermissaoNfSaida(usuario.papel), emissor.outroCnpj,
    )
    // A forma da janela segue a chave do grupo que emite, a mesma que `montarEmissao` lê para a prévia (#842): janela e conferência não discordam.
    return { ...emissao, tributacaoEditavel: emissao.disponivel && await liberadaParaGrupo(CHAVE_NF_TRIBUTACAO_EDITAVEL, emissor.grupoId) }
  } catch (err) {
    unstable_rethrow(err)
    console.error('[nf-disponivel]', motivoDoErro(err))
    return { ...SEM_EMISSAO, aviso: 'Não deu para conferir a emissão pelo MOVA agora. Feche e abra de novo.' }
  }
}
