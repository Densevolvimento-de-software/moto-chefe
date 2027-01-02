'use client'
import { useEffect, useState, useTransition } from 'react'
import { ChevronDown, ExternalLink, Loader2, Pencil, RefreshCw, Send } from 'lucide-react'
import { MarcadorDePassos } from '@/components/marcador-de-passos'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { LIMITE_OBSERVACAO_NF, observacaoDaNota, observacoesVendaMoto, textoTemOAno } from '@/lib/nfe-observacoes'
import { anoBrt } from '@/lib/data-venda'
import { ehFinal, recusaParaAbrir, ehRecusada, emCancelamento, podeDescartarTentativa } from '@/lib/notagateway/status'
import { NfSaidaCard } from './nf-saida-card'
import { RenaveForm } from './renave-form'
import { AnoDaMotoForm, type AnoDaNota } from './ano-da-moto-form'
import { camposFaltando, faltandoPorParte, PARTES_RENAVE, operacaoExigeEntrega, validarAnosDaNota, type AnosDaNota, type DadosRenave, type OrigemRenave } from '@/lib/notagateway/veiculo'
import { NfeRecusa } from './nfe-recusa'
import { RecusaEmAbas, type BaseDasAbas } from './recusa-em-abas'
import { TransporteForm } from './transporte-form'
import { DifalForm } from './difal-form'
import type { EntradaDifal } from '@/lib/notagateway/difal'
import { DADOS_TRANSPORTE_VAZIOS, transporteDoComprador, validarDadosTransporte, type DadosTransporte } from '@/lib/notagateway/transporte'
import type { CorrecaoNf } from '@/lib/notagateway/correcao'
import { ORIGENS, PARES_DE_CODIGO, type CampoEditavel } from '@/lib/notagateway/tributacao-editada'
import {
  previsualizarNfePropriaAction, transmitirNfePropriaAction, corrigirEReenviarNfAction, consultarNfePropriaAction, salvarFichaMotoAction, salvarCestMotoAction,
  type PreviaNfe, type NotaResumo, type FichaMoto,
} from '../../vendas/nfe-propria-actions'
import { LinksDaNf } from '../../vendas/components/links-da-nf'
import { brl, ConferenciaEmAbas, ID_DO_MOTIVO, motivoDeNaoEmitir, ROTULO_PAGAMENTO, type Faltas } from './conferencia-em-abas'
import { lerRascunho, rascunhoDaEdicao, rotulosAPreencher, rotulosDosErros, type MudancaDeCampo, type RascunhoDaTributacao } from './rascunho-tributacao'
import { lerRascunhoDosValores, rascunhoDosValores, type RascunhoDosValores } from './rascunho-valores'
import type { EdicaoGuardada } from '@/lib/notagateway/valores-da-nota'

type Props = {
  motoId: string
  onVoltar: () => void
  /** Outros caminhos (Bling, nota já emitida), mostrados abaixo da conferência. */
  outrasFormas?: React.ReactNode
  /** Avisa quem abriu o diálogo que há envio em curso (não deixa fechar). */
  onOcupado?: (ocupado: boolean) => void
  /** Cancelar, descartar e carta só para a administração; quem não é, vê as notas sem essas ações (#535). */
  podeAdministrar: boolean
  papel: string
}

type Previa = Extract<PreviaNfe, { ok: true }>

/**
 * Emissão da NF-e pelo próprio MOVA: pré-visualiza → confere → transmite.
 *
 * Em PRODUÇÃO a autorização fatura a venda, e o revalidate desmonta este
 * painel (o botão só existe para venda sem NF). Por isso o DANFE, o checklist
 * e o certificado abrem logo que a action volta — antes do desmonte.
 */
export function NfePropriaPainel({ motoId, onVoltar, outrasFormas, onOcupado, podeAdministrar, papel }: Props) {
  const [previa, setPrevia] = useState<Previa | null>(null)
  const [erro, setErro] = useState('')
  const [resultado, setResultado] = useState<{ nota: NotaResumo; erro?: string } | null>(null)
  const [conferido, setConferido] = useState(false)
  const [ficha, setFicha] = useState<FichaMoto | null>(null)
  const [cestEdicao, setCestEdicao] = useState<string | null>(null)
  // Observação editada só para esta nota; nula = sai o texto padrão.
  const [observacao, setObservacao] = useState<string | null>(null)
  // Tributação digitada só para esta nota (#842): o que a pessoa escreveu, por campo. Nada vai ao banco antes do envio, e "Tentar de novo" não a apaga.
  const [rascunho, setRascunho] = useState<RascunhoDaTributacao>({})
  // Valor e pagamentos só desta nota (#1037), como o rascunho da tributação. Indefinido = nada mexido: vale o que a recusa em aberto levou,
  // senão o da venda. Nulo = a pessoa voltou ao da venda.
  const [valoresDigitados, setValoresDigitados] = useState<RascunhoDosValores | null>()
  // Se o digitado diferia da venda quando se digitou: com pendência a prévia relida não traz a venda para comparar.
  const [digitouDiferente, setDigitouDiferente] = useState(false)
  // Ciclomotor: os dados do veículo se preenchem aqui e vão junto com a transmissão.
  const [renave, setRenave] = useState<DadosRenave | null>(null)
  const [renaveOrigem, setRenaveOrigem] = useState<OrigemRenave>({})
  const [transporte, setTransporte] = useState<DadosTransporte>(DADOS_TRANSPORTE_VAZIOS)
  // #439: moto que não é ciclomotor com a opção do grupo. O ano vai na observação da nota.
  const [anoNota, setAnoNota] = useState<AnosDaNota>({ anoFabricacao: '', anoModelo: '' })
  // Venda para outro estado a não contribuinte: alíquota interna do destino e FCP, digitados aqui (#247).
  const [difal, setDifal] = useState<EntradaDifal>({ aliquotaInterna: '', fcp: '' })
  // Ciclomotor: uma etapa por vez (Desta moto, Do modelo, Da operação) e depois a conferência.
  const [passo, setPasso] = useState(0)
  const [pending, startTransition] = useTransition()
  const [transmitindo, setTransmitindo] = useState(false)
  const exigeEntrega = operacaoExigeEntrega(renave?.tipoOperacao)
  useEffect(() => {
    onOcupado?.(pending || transmitindo)
    return () => onOcupado?.(false)
  }, [pending, transmitindo, onOcupado])
  const [erroCorrecao, setErroCorrecao] = useState<string | null>(null)
  // Quem não edita lê a tributação da prévia, derivada a cada render: o servidor reaplica a edição guardada da recusa em aberto, e a prévia relida
  // (recusa nova, "Reenviar") traz a que ele vai reaplicar. O rascunho é a verdade da sessão só de quem edita (#846).
  const rascunhoDaTela = previa?.tributacao?.editavel ? rascunho : (previa?.tributacaoAnterior ?? {})
  const leitura = previa?.tributacao ? lerRascunho(rascunhoDaTela, previa.tributacao.padrao, { exigeDifal: previa.exigeDifal, semRegra: previa.tributacao.semRegra }) : null
  // A recusa em aberto traz o que a nota levou. Sem partir dele, o reenvio de quem edita sairia com o valor da venda, calado, e o vendedor
  // não veria o que o servidor reaplica.
  const valoresGuardados = previa?.valoresAnteriores ? rascunhoDosValores(previa.valoresAnteriores) : null
  const valoresDaNota = previa?.tributacao && previa.resumo
    ? lerRascunhoDosValores(
      previa.tributacao.editavel && valoresDigitados !== undefined ? valoresDigitados : valoresGuardados,
      { valor: previa.resumo.valor, pagamentos: previa.resumo.pagamentosDaVenda },
    )
    : null
  // Sem mudança, o pedido é o de hoje (sem o argumento da tributação), com a chave ligada ou não. Só quem administra envia edição.
  const edicaoDoEnvio: EdicaoGuardada | undefined = !previa?.tributacao?.editavel ? undefined
    : valoresDaNota?.envio ? { ...leitura?.edicao, valores: valoresDaNota.envio } : leitura?.edicao
  // A tela de hoje da recusa não mostra nem envia valores: dali a nota de quem edita sairia com o valor da venda, calada (#1037).
  const notaDifereDaVenda = podeAdministrar && (valoresDigitados === undefined ? !!valoresGuardados : digitouDiferente)
  // A releitura da prévia falhou ao mostrar uma recusa: o formulário ainda tem o cadastro de antes e reenviá-lo o regravaria (#991).
  const [cadastroSemReler, setCadastroSemReler] = useState(false)

  function carregar(abrirRecusa: boolean) {
    setErro('')
    startTransition(async () => {
      const r = await previsualizarNfePropriaAction(motoId)
      if (!r.ok) { setErro(r.error); return }
      setPrevia(r)
      setCadastroSemReler(false)
      setFicha(r.ficha ? null : r.sugestao)
      setRenave(r.exigeRenave ? r.renave : null)
      setRenaveOrigem(r.renaveOrigem)
      setTransporte(r.transporteAnterior ?? transporteDoComprador(r.correcao.comprador))
      setObservacao(r.observacaoAnterior)
      setAnoNota(r.anosAnteriores ?? { anoFabricacao: '', anoModelo: '' })
      setPasso(0)
      // "Reenviar" volta à conferência: ali não reabre a recusa.
      const recusa = abrirRecusa ? recusaParaAbrir(r.notas, r.ambiente) : null
      if (recusa) setResultado({ nota: recusa })
      // A recusa reabre, para quem edita, com a tributação que foi editada (#846). Só na abertura: depois, o rascunho é a verdade da sessão, e "Reenviar" não o refaz.
      if (abrirRecusa && r.tributacao?.editavel && r.tributacaoAnterior) setRascunho(rascunhoDaEdicao(r.tributacaoAnterior))
    })
  }

  useEffect(() => carregar(true), [motoId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Só a prévia: o que a pessoa digitou no painel (RENAVE, frete, observação, ano, DIFAL) fica como está, ao contrário do `carregar`.
  async function relerPrevia() {
    const p = await previsualizarNfePropriaAction(motoId)
    if (p.ok) setPrevia(p)
    return p
  }

  // A recusa na tela parte do cadastro gravado: se a releitura falha, a trava impede reenviar o de antes (#991).
  async function relerOuTravar() {
    setCadastroSemReler(!await relerPrevia().then(p => p.ok, () => false))
  }

  // Toda nota que chega depois da abertura (envio, reenvio, consulta) entra no resultado por aqui; só o `carregar` não, porque acabou de ler a prévia.
  // A recusa mostrada parte do cadastro gravado, e o servidor pode tê-lo mudado desde a abertura: o reenvio grava a correção antes de transmitir,
  // e a recusa pode chegar só depois, por consulta (#991).
  async function mostrarNota(nota: NotaResumo, erro?: string) {
    if (ehRecusada(nota.status)) await relerOuTravar()
    else setCadastroSemReler(false)
    setResultado({ nota, erro })
  }

  function salvarFicha() {
    if (!ficha) return
    setErro('')
    startTransition(async () => {
      const r = await salvarFichaMotoAction(motoId, ficha)
      if (!r.ok) { setErro(r.error); return }
      const p = await relerPrevia()
      if (!p.ok) { setErro(p.error); return }
      setFicha(p.ficha ? null : p.sugestao)
    })
  }

  function salvarCest() {
    if (cestEdicao == null) return
    setErro('')
    startTransition(async () => {
      const r = await salvarCestMotoAction(motoId, cestEdicao)
      if (!r.ok) { setErro(r.error); return }
      const p = await relerPrevia()
      if (!p.ok) { setErro(p.error); return }
      setCestEdicao(null)
    })
  }

  function transmitir() {
    setErro('')
    setTransmitindo(true)
    startTransition(async () => {
      const difalDoEnvio = previa?.exigeDifal ? difal : null
      const r = edicaoDoEnvio
        ? await transmitirNfePropriaAction(motoId, renave, transporte, observacao, difalDoEnvio, anoNota, edicaoDoEnvio)
        : await transmitirNfePropriaAction(motoId, renave, transporte, observacao, difalDoEnvio, anoNota)
      if (r.nota) {
        if (r.nota.status === 'Autorizada' && r.nota.ambiente === 'Producao') {
          if (r.nota.linkDanfe) window.open(r.nota.linkDanfe, '_blank')
          if (previa) {
            window.open(`/vendas/${previa.vendaId}/checklist-entrega`, '_blank')
            if (previa.certificadoBateria) window.open(`/vendas/${previa.vendaId}/certificado-bateria`, '_blank')
          }
        }
        await mostrarNota(r.nota, r.ok ? undefined : r.error)
      } else if (!r.ok) {
        setErro(r.error)
      }
      setTransmitindo(false)
    })
  }

  function reconsultar(notaId: string) {
    setErro('')
    startTransition(async () => {
      const r = await consultarNfePropriaAction(notaId)
      if (!r.ok) { setErro(r.error); return }
      await mostrarNota(r.nota)
    })
  }

  function atualizarNota(nota: NotaResumo) {
    setPrevia(p => p && { ...p, notas: p.notas.map(n => (n.id === nota.id ? nota : n)) })
  }

  // `edicaoDaRecusa` é o que a recusa mostra de diferente: a tributação, lida contra o padrão do comprador em correção, que pode ter outra
  // UF (#847), e o valor e os pagamentos (#1037).
  function salvarEReenviar(c: CorrecaoNf, difalDaRecusa: EntradaDifal | null, edicaoDaRecusa?: EdicaoGuardada) {
    setErroCorrecao(null)
    setTransmitindo(true)
    startTransition(async () => {
      // O vendedor reenvia só a IE do comprador: os campos fiscais da administração nem saem da tela (#535).
      const r = !podeAdministrar
        ? await corrigirEReenviarNfAction(motoId, c)
        : edicaoDaRecusa
          ? await corrigirEReenviarNfAction(motoId, c, renave, transporte, observacao, difalDaRecusa, anoNota, edicaoDaRecusa)
          : await corrigirEReenviarNfAction(motoId, c, renave, transporte, observacao, difalDaRecusa, anoNota)
      if (r.nota) await mostrarNota(r.nota, r.ok ? undefined : r.error)
      else if (!r.ok) {
        setErroCorrecao(r.error)
        // Sem nota, a correção pode já estar gravada (a transação fecha antes de transmitir): a recusa que fica na tela parte dela.
        await relerOuTravar()
      }
      setTransmitindo(false)
    })
  }

  // Mudar a tributação desmarca o Conferi: quem confirmou conferiu a nota de antes.
  function mudarTributacao(campo: CampoEditavel, texto: string) {
    setRascunho(r => ({ ...r, [campo]: texto }))
    setConferido(false)
  }

  // Voltar ao código da regra leva a alíquota digitada para outro código junto: a que sobrasse era de um código que a nota já não leva.
  function voltarTributacao(campo: CampoEditavel) {
    const doPar = PARES_DE_CODIGO.find(par => par.cst === campo)?.aliquota
    setRascunho(r => { const resto = { ...r }; delete resto[campo]; if (doPar) delete resto[doPar]; return resto })
    setConferido(false)
  }

  const atualizarRenave = (atualizar: (prev: DadosRenave) => DadosRenave) => setRenave(prev => (prev ? atualizar(prev) : prev))

  function avancarDoRenave() {
    setErro('')
    setPasso(passo + 1)
  }

  function avancarDoTransporte() {
    const validacao = validarDadosTransporte(transporte)
    if (!validacao.ok) { setErro(validacao.erro); return }
    setErro('')
    setPasso(PARTES_RENAVE.length + 1)
  }

  function tentarDeNovo() {
    setResultado(null)
    setConferido(false)
    carregar(false)
  }

  if (!previa) {
    return erro ? (
      <div className="space-y-4 py-2">
        <p className="border-l-2 border-l-destructive pl-3 text-sm text-destructive">{erro}</p>
        {/* A emissão pelo MOVA falhou: o Bling e a nota já emitida continuam à mão. */}
        {outrasFormas}
        <Button variant="outline" onClick={onVoltar} className="h-11 w-full">Voltar</Button>
      </div>
    ) : (
      <p className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Montando a nota…
      </p>
    )
  }

  const teste = previa.ambiente === 'Homologacao'
  const faltaDifal = previa.exigeDifal && !difal.aliquotaInterna.trim()
  const r = previa.resumo
  const bloqueadaProducao = !teste && !!previa.jaFaturada
  const validacaoAno = validarAnosDaNota(anoNota, anoBrt())
  const anoPreenchido = anoNota.anoFabricacao.trim() !== '' || anoNota.anoModelo.trim() !== ''
  // Quem não administra, com recusa aberta, não edita RENAVE, ano, observação nem DIFAL: quem corrige é a administração (#535).
  const pedeAdministracao = !podeAdministrar && recusaParaAbrir(previa.notas, previa.ambiente) !== null
  const bloqueiaPelaAdministracao = pedeAdministracao && !!(previa.exigeRenave || previa.nfAnoRevisao || previa.exigeDifal)
  const comAno = !!previa.nfAnoRevisao && !renave && !bloqueadaProducao && !pedeAdministracao
  const faltaAno = comAno && !validacaoAno.ok
  const erroAno = anoPreenchido && !validacaoAno.ok ? validacaoAno.error : null
  const anoDaNota: AnoDaNota = {
    anos: anoNota, erro: erroAno, falta: faltaAno,
    onChange: patch => { setErro(''); setAnoNota(prev => ({ ...prev, ...patch })) },
  }
  const passosAno = comAno && (
    <Passos nomes={['Ano do veículo', 'Conferir']} faltam={[faltaAno ? 1 : 0, faltaAno ? 1 : 0]} atual={passo} onIr={setPasso} />
  )
  // Com a opção, o texto da observação mostra o ano digitado (o servidor confere de novo ao enviar).
  const anoDoEnvio = renave ? { anoFabricacao: renave.anoFabricacao, anoModelo: renave.anoModelo } : validacaoAno.ok ? validacaoAno.anos : null
  const padraoTela = previa.nfAnoRevisao ? observacoesVendaMoto(previa.observacaoDados, { anoRevisao: true, anos: anoDoEnvio }) : (r?.observacao ?? '')
  // Texto editado que não traz o ano em uso: a nota sai com o texto editado; o aviso só mostra isso.
  const avisoAno = previa.nfAnoRevisao && observacao != null && anoDoEnvio && !textoTemOAno(observacao, anoDoEnvio)
    ? 'O texto foi editado e não traz o ano informado'
    : null

  // O que as abas mostram da nota é o mesmo na conferência e na recusa (#842): monta-se uma vez, antes de saber qual das duas vai à tela.
  const baseDasAbas: BaseDasAbas | null = r && previa.tributacao && leitura && valoresDaNota ? {
    resumo: r, vendaNumero: previa.vendaNumero, comprador: previa.correcao.comprador, chassi: previa.observacaoDados.chassi,
    tributacao: previa.tributacao, edicao: { digitado: rascunhoDaTela, leitura, onMudar: mudarTributacao, onVoltar: voltarTributacao },
    teste, podeAdministrar, ano: previa.nfAnoRevisao ? anoDoEnvio : null,
    exigeEntrega, transporte, onTransporte: atualizar => setTransporte(prev => atualizar(prev)),
    // Mudar a nota desmarca o Conferi: quem confirmou conferiu a nota de antes.
    observacao: { padrao: padraoTela, editada: observacao, aviso: avisoAno, onMudar: texto => { setObservacao(texto); setConferido(false) } },
    valores: {
      leitura: valoresDaNota,
      onMudar: digitado => {
        setValoresDigitados(digitado)
        setDigitouDiferente(lerRascunhoDosValores(digitado, valoresDaNota.venda).mudancas.length > 0)
        setConferido(false)
      },
    },
  } : null
  const historico = previa.notas.length > 0 && <Historico notas={previa.notas} onAtualizada={atualizarNota} podeAdministrar={podeAdministrar} papel={papel} />

  if (transmitindo) {
    return (
      <div className="flex flex-col items-center gap-2 py-12 text-center">
        <Loader2 className="size-6 animate-spin text-primary-text" />
        <p className="font-medium">Enviando à SEFAZ…</p>
        <p className="text-sm text-muted-foreground">Costuma levar poucos segundos. Não feche esta tela.</p>
      </div>
    )
  }

  if (resultado) {
    return (
      <>
      {/* O reenvio do vendedor não manda transporte: o formulário só existe para quem administra (#535). Com abas, ele mora na aba Entrega. */}
      {podeAdministrar && ehRecusada(resultado.nota.status) && exigeEntrega && !baseDasAbas && (
        <TransporteForm dados={transporte} onChange={atualizar => setTransporte(prev => atualizar(prev))} />
      )}
      <Resultado
        podeAdministrar={podeAdministrar}
        papel={papel}
        r={resultado} teste={teste} previa={previa} erroCorrecao={erroCorrecao} cadastroSemReler={cadastroSemReler} pending={pending}
        tributacaoAlterada={podeAdministrar && edicaoDoEnvio ? (leitura?.mudados ?? []) : []}
        difal={difal} onDifal={atualizar => setDifal(prev => atualizar(prev))}
        renave={renave} renaveOrigem={renaveOrigem} onRenave={atualizarRenave} anoDaNota={anoDaNota}
        onReconsultar={reconsultar} onAtualizada={nota => startTransition(() => mostrarNota(nota))} onTentarDeNovo={tentarDeNovo}
        onSalvarEReenviar={salvarEReenviar} onVoltar={onVoltar}
        abas={baseDasAbas} historico={historico} notaDifereDaVenda={notaDifereDaVenda}
      />
      </>
    )
  }

  const faltamRenave = renave ? camposFaltando(renave).length : 0
  const faltamTransporte = exigeEntrega && !validarDadosTransporte(transporte).ok
  const porParte = renave ? faltandoPorParte(renave) : null
  const comEtapas = !!(r && renave && porParte && !bloqueadaProducao && !pedeAdministracao)
  const passos = comEtapas && porParte && (
    <Passos
      nomes={[...PARTES_RENAVE.map(p => p.nome), ...(exigeEntrega ? ['Entrega'] : []), 'Conferir']}
      faltam={[...PARTES_RENAVE.map(p => porParte[p.id]), ...(exigeEntrega ? [faltamTransporte ? 1 : 0] : []), faltamRenave]}
      atual={passo}
      onIr={setPasso}
    />
  )

  // Chave `nf_tributacao_editavel` no grupo que emite (#842): a conferência vira abas. Sem a tributação na prévia, é a tela de hoje.
  const emAbas = !!(r && previa.tributacao)
  const deHoje = !emAbas
  const observacaoLida = observacaoDaNota(observacao, padraoTela)
  const faltas: Faltas = {
    veiculo: faltamRenave, valores: valoresDaNota?.erro ?? null, entrega: faltamTransporte, difal: faltaDifal && !bloqueadaProducao && !pedeAdministracao,
    tributacao: leitura ? rotulosDosErros(leitura) : [], aPreencher: leitura ? rotulosAPreencher(leitura) : [],
    ano: faltaAno, administracao: bloqueiaPelaAdministracao, observacao: observacaoLida.ok ? null : observacaoLida.error,
  }
  const motivo = emAbas ? motivoDeNaoEmitir(faltas, conferido) : null

  function avancarDoAno() {
    if (!validacaoAno.ok) { setErro(anoPreenchido ? validacaoAno.error : 'Informe o ano de fabricação e o ano do modelo da moto.'); return }
    setErro('')
    setPasso(1)
  }

  if (comAno && passo === 0) {
    return (
      <div className="flex min-h-full flex-col gap-4">
        {passosAno}
        <AnoDaMotoForm anoDaNota={anoDaNota} />
        {erro && <p className="whitespace-pre-line border-l-2 border-l-destructive pl-3 text-sm text-destructive">{erro}</p>}
        <div className="sticky bottom-0 -mx-4 mt-auto flex gap-2 border-t border-border bg-background px-4 py-3">
          <Button variant="outline" onClick={onVoltar} className="h-11">Voltar</Button>
          <Button onClick={avancarDoAno} className="h-11 flex-1">Avançar</Button>
        </div>
      </div>
    )
  }

  if (comEtapas && renave && porParte && passo < PARTES_RENAVE.length) {
    const parte = PARTES_RENAVE[passo]
    return (
      <div className="flex min-h-full flex-col gap-4">
        {passos}
        <RenaveForm dados={renave} origem={renaveOrigem} parte={parte.id} onChange={atualizarRenave} />
        {erro && <p className="whitespace-pre-line border-l-2 border-l-destructive pl-3 text-sm text-destructive">{erro}</p>}
        <div className="sticky bottom-0 -mx-4 mt-auto flex gap-2 border-t border-border bg-background px-4 py-3">
          <Button variant="outline" onClick={() => (passo === 0 ? onVoltar() : setPasso(passo - 1))} wrap className="min-h-11">Voltar</Button>
          <Button wrap onClick={avancarDoRenave} className="min-h-11 flex-1">
            Avançar{porParte[parte.id] ? ` (faltam ${porParte[parte.id]} aqui)` : ''}
          </Button>
        </div>
      </div>
    )
  }

  if (comEtapas && renave && exigeEntrega && passo === PARTES_RENAVE.length) {
    return (
      <div className="flex min-h-full flex-col gap-4">
        {passos}
        <TransporteForm dados={transporte} onChange={atualizar => setTransporte(prev => atualizar(prev))} />
        {erro && <p className="whitespace-pre-line border-l-2 border-l-destructive pl-3 text-sm text-destructive">{erro}</p>}
        <div className="sticky bottom-0 -mx-4 mt-auto flex gap-2 border-t border-border bg-background px-4 py-3">
          <Button variant="outline" onClick={() => setPasso(PARTES_RENAVE.length - 1)} wrap className="min-h-11">Voltar</Button>
          <Button wrap onClick={avancarDoTransporte} className="min-h-11 flex-1">Conferir nota</Button>
        </div>
      </div>
    )
  }

  // O botão de baixo (e o que o acompanha) vai ao fim da janela em toda aba: a raiz ocupa a altura toda e o rodapé usa `mt-auto`, como os passos acima.
  // Sem abas (chave desligada) a tela é a de hoje.
  const avisoDeErro = erro && cestEdicao == null
    ? <p className="whitespace-pre-line border-l-2 border-l-destructive pl-3 text-sm text-destructive">{erro}</p>
    : null
  // Com o campo do valor apagado o botão não promete valor nenhum.
  const valorDoBotao = emAbas && valoresDaNota ? valoresDaNota.valor : r?.valor ?? 0
  const botaoDeBaixo = !r || bloqueadaProducao ? (
    <Button variant="outline" onClick={onVoltar} disabled={pending} className="h-11 flex-1">Voltar</Button>
  ) : (
    <Button
      onClick={transmitir} wrap className="min-h-12 flex-1 gap-2 text-base"
      disabled={pending || (emAbas ? motivo != null : !conferido || faltamRenave > 0 || faltamTransporte || faltaDifal || faltaAno || bloqueiaPelaAdministracao)}
      aria-describedby={emAbas ? ID_DO_MOTIVO : undefined}
    >
      <Send className="size-4" /> {teste ? 'Transmitir teste' : 'Emitir pelo MOVA'}{valorDoBotao > 0 && ` · ${brl(valorDoBotao)}`}
    </Button>
  )

  return (
    <div className={emAbas ? 'flex min-h-full flex-col gap-4' : 'space-y-4'}>
      {passos || passosAno}
      {teste && (
        <div className="border-l-2 border-l-warning pl-3 text-sm">
          <p className="font-medium">Ambiente de teste (homologação)</p>
          <p className="text-muted-foreground">
            A nota vai para a SEFAZ de teste, sai sem valor fiscal e a venda <b>não</b> é faturada. Para valer,
            {previa.podeConfigurarFiscal ? ' troque o ambiente em Admin → Notas fiscais.' : ' peça à administração para trocar o ambiente.'}
          </p>
        </div>
      )}

      {previa.avisoEmissor && (
        <p className="border-l-2 border-l-warning pl-3 text-sm font-medium">{previa.avisoEmissor}, que comprou a moto.</p>
      )}

      {bloqueadaProducao && (
        <p className="border-l-2 border-l-border pl-3 text-sm">Esta venda já tem a NF <b>{previa.jaFaturada}</b>.</p>
      )}

      {previa.pendencias.length > 0 && (
        <div className="border-l-2 border-l-destructive pl-3 text-sm">
          <p className="font-medium text-destructive">Corrija antes de emitir</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {previa.pendencias.map(p => <li key={p}>{p}</li>)}
          </ul>
        </div>
      )}

      {ficha && !podeAdministrar && (
        <p className="text-sm text-muted-foreground">Esta moto está sem ficha fiscal. Peça à administração.</p>
      )}
      {ficha && podeAdministrar && (
        <div className="space-y-3 rounded-lg border border-border p-4">
          <div>
            <p className="font-medium">Esta moto está sem ficha fiscal</p>
            <p className="text-sm text-muted-foreground">
              A nota de entrada dela não foi importada. Preencha com os dados da nota do fornecedor — ficam
              gravados na moto.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="ficha-xprod">Descrição fiscal (como na nota de entrada)</Label>
              <Input id="ficha-xprod" value={ficha.xProd} onChange={e => setFicha({ ...ficha, xProd: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ficha-ncm">NCM</Label>
              <Input id="ficha-ncm" inputMode="numeric" value={ficha.ncm} onChange={e => setFicha({ ...ficha, ncm: e.target.value })} placeholder="87116000" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ficha-cest">CEST</Label>
              <Input id="ficha-cest" inputMode="numeric" value={ficha.cest} onChange={e => setFicha({ ...ficha, cest: e.target.value })} placeholder="2600100" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ficha-un">Unidade</Label>
              <Input id="ficha-un" value={ficha.unidade} onChange={e => setFicha({ ...ficha, unidade: e.target.value })} placeholder="UN" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ficha-origem">Origem na nota de entrada</Label>
              <select
                id="ficha-origem"
                value={ficha.origem}
                onChange={e => setFicha({ ...ficha, origem: e.target.value })}
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-base sm:text-sm"
              >
                {ORIGENS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
          </div>
          <Button wrap onClick={salvarFicha} disabled={pending} className="min-h-11 w-full">
            {pending ? 'Salvando…' : 'Salvar ficha e continuar'}
          </Button>
        </div>
      )}

      {deHoje && r && (
        <div>
          <p className="text-sm text-muted-foreground">Confira antes de enviar. Toque num bloco para ver tudo.</p>
          <Bloco titulo="Cliente" resumo={r.cliente.nome}>
            <p>{r.cliente.nome}</p>
            <p className="text-muted-foreground">{r.cliente.documento}</p>
            <p className="text-muted-foreground">{r.cliente.endereco}</p>
            {r.cliente.email && !teste && <p className="text-muted-foreground wrap-anywhere">DANFE vai para {r.cliente.email}</p>}
          </Bloco>
          <Bloco titulo="Moto" resumo={r.produto.descricao}>
            <p>{r.produto.descricao}</p>
            <p className="text-muted-foreground">
              NCM {r.produto.ncm} · CEST {r.produto.cest} · CFOP {r.produto.cfop} · CST {r.produto.cst}
            </p>
            <p className="text-muted-foreground">
              Origem {r.produto.origemSaida}
              {r.produto.origemEntrada !== r.produto.origemSaida && ` (entrou como ${r.produto.origemEntrada})`}
              {r.interestadual && ' · venda para fora do estado'}
            </p>
            {podeAdministrar && previa.ficha && cestEdicao == null && (
              <Button type="button" size="sm" variant="outline" className="mt-2 h-11" onClick={() => setCestEdicao(previa.ficha?.cest ?? '')}>
                Editar CEST
              </Button>
            )}
            {cestEdicao != null && (
              <div className="flex flex-wrap items-end gap-2 pt-1">
                <div className="space-y-1">
                  <Label htmlFor="cest-edicao" className="text-xs">CEST (7 dígitos)</Label>
                  <Input id="cest-edicao" inputMode="numeric" className="w-36" value={cestEdicao} onChange={e => setCestEdicao(e.target.value)} placeholder="2600100" />
                </div>
                <Button size="sm" className="h-11" onClick={salvarCest} disabled={pending}>{pending ? 'Salvando…' : 'Salvar CEST'}</Button>
                <Button size="sm" variant="outline" className="h-11" onClick={() => { setCestEdicao(null); setErro('') }} disabled={pending}>Cancelar</Button>
              </div>
            )}
            {cestEdicao != null && !cestEdicao.trim() && (
              <p className="text-xs text-muted-foreground">
                CEST vazio: venda com ICMS-ST (CST 60) é recusada pela SEFAZ (erro 806). Dá para salvar assim mesmo.
              </p>
            )}
            {cestEdicao != null && erro && <p className="text-sm text-destructive">{erro}</p>}
          </Bloco>
          <Bloco titulo="Valor" resumo={brl(r.valor)}>
            {r.pagamentos.map((p, i) => (
              <p key={i} className="flex justify-between text-muted-foreground">
                <span>{ROTULO_PAGAMENTO[p.tipo] ?? p.tipo}</span><span className="tabular-nums">{brl(p.valor)}</span>
              </p>
            ))}
          </Bloco>
          <ObservacaoEditavel padrao={padraoTela} editada={observacao} onMudar={setObservacao} aviso={avisoAno} editavel={!pedeAdministracao}>
            <p className="text-muted-foreground">PIS {r.tributos.pis} · COFINS {r.tributos.cofins}</p>
            {r.tributos.aproximado != null && <p className="text-muted-foreground">Aprox. (IBPT): {brl(r.tributos.aproximado)}</p>}
          </ObservacaoEditavel>
        </div>
      )}

      {emAbas && baseDasAbas && (
        <ConferenciaEmAbas
          {...baseDasAbas}
          somenteLeitura={bloqueadaProducao} pedeAdministracao={pedeAdministracao}
          veiculo={comEtapas && porParte ? { faltamPorParte: porParte, onIr: setPasso } : null}
          difal={previa.exigeDifal ? { dados: difal, onChange: atualizar => setDifal(prev => atualizar(prev)) } : null}
          conferiComo={renave ? 'veiculo' : comAno ? 'ano' : null}
          conferido={conferido} onConferido={setConferido} faltas={faltas} motivo={motivo}
          historico={historico} outrasFormas={outrasFormas} erro={avisoDeErro} acao={botaoDeBaixo}
        />
      )}

      {deHoje && comEtapas && porParte && (
        <div className="space-y-1 text-sm">
          <p className="font-medium">Dados do veículo (RENAVE)</p>
          {PARTES_RENAVE.map((p, i) => (
            <button key={p.id} type="button" onClick={() => setPasso(i)} className="flex w-full justify-between rounded-md px-2 py-1 text-left hover:bg-muted">
              <span>{p.nome}</span>
              <span className={porParte[p.id] ? 'text-destructive' : 'text-success'}>{porParte[p.id] ? `faltam ${porParte[p.id]}` : 'completo'}</span>
            </button>
          ))}
        </div>
      )}
      {deHoje && comEtapas && faltamRenave > 0 && (
        <p className="border-l-2 border-l-destructive pl-3 text-sm text-destructive">
          {faltamRenave === 1 ? 'Falta 1 campo' : `Faltam ${faltamRenave} campos`} nos dados do veículo: volte à etapa marcada.
        </p>
      )}
      {deHoje && comEtapas && faltamTransporte && (
        <p className="border-l-2 border-l-destructive pl-3 text-sm text-destructive">
          Complete o frete e o endereço de entrega na etapa Entrega antes de transmitir.
        </p>
      )}

      {deHoje && r && !bloqueadaProducao && previa.exigeDifal && !pedeAdministracao && (
        <DifalForm dados={difal} onChange={atualizar => setDifal(prev => atualizar(prev))} />
      )}
      {deHoje && faltaDifal && !bloqueadaProducao && !pedeAdministracao && (
        <p className="border-l-2 border-l-destructive pl-3 text-sm text-destructive">
          Informe a alíquota interna do estado do comprador antes de transmitir.
        </p>
      )}

      {deHoje && comAno && faltaAno && (
        <p className="border-l-2 border-l-destructive pl-3 text-sm text-destructive">
          Informe o ano de fabricação e do modelo no passo Ano do veículo antes de transmitir.
        </p>
      )}
      {deHoje && bloqueiaPelaAdministracao && (
        <p className="border-l-2 border-l-destructive pl-3 text-sm text-destructive">
          Peça à administração para o RENAVE, o ano ou o DIFAL desta nota.
        </p>
      )}

      {deHoje && avisoDeErro}

      {deHoje && r && !bloqueadaProducao && (
        <label className="flex cursor-pointer items-start gap-3 py-1">
          <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-primary" checked={conferido} onChange={e => setConferido(e.target.checked)} />
          {renave ? 'Conferi cliente, moto, dados do veículo, valor e pagamentos.' : comAno ? 'Conferi cliente, moto, ano, valor e pagamentos.' : 'Conferi cliente, moto, valor e pagamentos.'}
        </label>
      )}

      {deHoje && outrasFormas}

      {deHoje && historico}

      {/* Fica preso no rodapé: com os blocos abertos a conferência passa da tela no celular. */}
      {deHoje && (
        <div className="sticky bottom-0 -mx-4 flex gap-2 border-t border-border bg-background px-4 py-3">
          {botaoDeBaixo}
        </div>
      )}
    </div>
  )
}

/** As etapas do ciclomotor, com quantos campos faltam em cada uma. Clicar leva à etapa. */
function Passos({ nomes, faltam, atual, onIr }: { nomes: string[]; faltam: number[]; atual: number; onIr: (i: number) => void }) {
  const ultimo = nomes.length - 1
  return (
    <MarcadorDePassos nomes={nomes} atual={atual} onIr={onIr} legenda={i => (
      <span className={cn('block text-[11px]', faltam[i] && i !== atual && 'text-destructive')}>
        {faltam[i] ? (i === ultimo ? `faltam ${faltam[i]} no total` : `faltam ${faltam[i]}`) : (i === ultimo ? 'pronto' : 'completo')}
      </span>
    )} />
  )
}

/** Bloco da conferência: fechado mostra só o resumo, para a nota caber na tela. */
function Bloco({ titulo, resumo, acao, abertoFixo, children }: {
  titulo: string; resumo?: string
  /** Botão ao lado do título (fora do botão que abre e fecha). */
  acao?: React.ReactNode
  /** Enquanto verdadeiro, o bloco fica aberto (edição em andamento). */
  abertoFixo?: boolean
  children: React.ReactNode
}) {
  const [abertoPeloUsuario, setAberto] = useState(false)
  const aberto = abertoPeloUsuario || !!abertoFixo
  return (
    <div className="border-b border-border">
      <div className="flex items-center gap-1">
        <button type="button" onClick={() => setAberto(!aberto)} aria-expanded={aberto} className="flex min-w-0 flex-1 items-center gap-3 py-3 text-left">
          <span className="w-20 shrink-0 font-medium">{titulo}</span>
          <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{aberto ? '' : resumo}</span>
          {!acao && <Seta aberto={aberto} />}
        </button>
        {acao && (
          <>
            {acao}
            {/* A seta fica depois do lápis; o clique nela abre e fecha como o título. */}
            <span aria-hidden onClick={() => setAberto(!aberto)} className="cursor-pointer py-3"><Seta aberto={aberto} /></span>
          </>
        )}
      </div>
      {aberto && <div className="space-y-0.5 pb-3 text-sm">{children}</div>}
    </div>
  )
}

const Seta = ({ aberto }: { aberto: boolean }) => (
  <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform', !aberto && '-rotate-90')} />
)

/**
 * Bloco Tributos com a observação da nota (#849): o lápis abre o texto para
 * editar. O texto vale só para esta nota; o padrão não muda.
 */
function ObservacaoEditavel({ padrao, editada, onMudar, aviso, editavel, children }: {
  padrao: string
  editada: string | null
  onMudar: (texto: string | null) => void
  aviso: string | null
  editavel: boolean
  children: React.ReactNode
}) {
  const [edicao, setEdicao] = useState<string | null>(null)
  const tamanho = edicao?.trim().length ?? 0
  const passou = tamanho > LIMITE_OBSERVACAO_NF
  const fechar = (texto: string | null) => { onMudar(texto); setEdicao(null) }
  function salvar() {
    const r = observacaoDaNota(edicao, padrao)
    if (r.ok) fechar(r.texto === padrao ? null : r.texto)
  }
  const lapis = editavel && edicao == null && (
    <Button type="button" variant="ghost" size="icon" aria-label="Editar observação da nota" onClick={() => setEdicao(editada ?? padrao)}>
      <Pencil size={14} />
    </Button>
  )
  return (
    <Bloco titulo="Tributos" resumo={editada == null ? 'e observação da nota' : 'e observação editada'} acao={lapis} abertoFixo={edicao != null || editada != null}>
      {children}
      {!editavel && <p className="pt-1 text-xs text-muted-foreground">Para mudar a observação, peça à administração.</p>}
      {edicao == null ? (
        <>
          {editada != null && <p className="pt-1 text-xs font-medium text-foreground">Texto editado para esta nota</p>}
          {aviso && <p className="pt-1 text-xs text-destructive">{aviso}</p>}
          <p className="whitespace-pre-line pt-1 text-xs text-muted-foreground">{editada ?? padrao}</p>
        </>
      ) : (
        <div className="space-y-2 pt-2">
          <Label htmlFor="observacao-edicao" className="text-xs">Observação da nota (vale só para esta nota)</Label>
          <Textarea id="observacao-edicao" rows={8} value={edicao} onChange={e => setEdicao(e.target.value)} aria-invalid={passou || undefined} />
          <p className={cn('text-xs', passou ? 'text-destructive' : 'text-muted-foreground')}>
            {tamanho.toLocaleString('pt-BR')} de {LIMITE_OBSERVACAO_NF.toLocaleString('pt-BR')} caracteres
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" className="h-11" onClick={salvar} disabled={passou}>Salvar</Button>
            <Button type="button" size="sm" variant="outline" className="h-11" onClick={() => setEdicao(null)}>Cancelar</Button>
            <Button type="button" size="sm" variant="ghost" className="h-11" onClick={() => fechar(null)}>Voltar ao texto padrão</Button>
          </div>
        </div>
      )}
    </Bloco>
  )
}

function Links({ nota }: { nota: NotaResumo }) {
  return (
    <div className="space-y-2">
      <LinksDaNf linkDanfe={nota.linkDanfe} linkXml={nota.linkXml} rotuloDanfe="Abrir DANFE" IconeDanfe={ExternalLink} />
    </div>
  )
}

/** Recolhido: a conferência da nota nova vem antes das tentativas antigas. */
function Historico({ notas, onAtualizada, podeAdministrar, papel }: { notas: NotaResumo[]; onAtualizada: (nota: NotaResumo) => void; podeAdministrar: boolean; papel: string }) {
  const [aberto, setAberto] = useState(false)
  return (
    <div className="border-t border-border">
      <button type="button" onClick={() => setAberto(!aberto)} aria-expanded={aberto} className="flex w-full items-center justify-between gap-2 py-3 text-left text-sm text-muted-foreground">
        Tentativas anteriores ({notas.length})
        <Seta aberto={aberto} />
      </button>
      {aberto && <div className="space-y-2 pb-3">{notas.map(n => <NfSaidaCard key={n.id} nota={n} podeAdministrar={podeAdministrar} papel={papel} onAtualizada={onAtualizada} />)}</div>}
    </div>
  )
}

function Resultado({ r, teste, previa, erroCorrecao, cadastroSemReler, tributacaoAlterada, pending, difal, onDifal, renave, renaveOrigem, onRenave, anoDaNota, onReconsultar, onAtualizada, onTentarDeNovo, onSalvarEReenviar, onVoltar, podeAdministrar, papel, abas, historico, notaDifereDaVenda }: {
  r: { nota: NotaResumo; erro?: string }
  podeAdministrar: boolean
  papel: string
  teste: boolean
  previa: Previa | null
  erroCorrecao: string | null
  cadastroSemReler: boolean
  /** A tributação editada nesta nota, que o reenvio leva junto (só leitura aqui). */
  tributacaoAlterada: MudancaDeCampo[]
  difal: EntradaDifal
  onDifal: (atualizar: (prev: EntradaDifal) => EntradaDifal) => void
  renave: DadosRenave | null
  renaveOrigem: OrigemRenave
  onRenave: (atualizar: (prev: DadosRenave) => DadosRenave) => void
  anoDaNota: AnoDaNota
  onSalvarEReenviar: (c: CorrecaoNf, difal: EntradaDifal | null, edicao?: EdicaoGuardada) => void
  pending: boolean
  onReconsultar: (id: string) => void
  onAtualizada: (nota: NotaResumo) => void
  onTentarDeNovo: () => void
  onVoltar: () => void
  /** Com a chave `nf_tributacao_editavel` ligada, as abas da nota: a recusa se corrige nelas. Nulo, a tela de hoje. */
  abas: BaseDasAbas | null
  historico: React.ReactNode
  notaDifereDaVenda: boolean
}) {
  const { nota } = r
  if (nota.status === 'Autorizada') {
    return (
      <div className="space-y-4 py-2">
        <div className="border-l-4 border-l-primary pl-3">
          <p className="text-lg font-semibold">NF-e {nota.numero} (série {nota.serie}) autorizada</p>
          <p className="text-sm text-muted-foreground">
            {teste ? 'Nota de teste — sem valor fiscal, a venda não foi faturada.' : 'A venda foi faturada e a moto marcada como vendida.'}
          </p>
        </div>
        <Links nota={nota} />
        <Button variant="ghost" onClick={onVoltar} className="h-11 w-full">Fechar</Button>
      </div>
    )
  }

  if (!ehFinal(nota.status) && !emCancelamento(nota.status) && !podeDescartarTentativa(nota, new Date())) {
    return (
      <div className="space-y-4 py-2">
        <div className="border-l-4 border-l-warning pl-3">
          <p className="text-lg font-semibold">A SEFAZ ainda não respondeu</p>
          <p className="text-sm text-muted-foreground">
            A nota está em processamento — consulte de novo em instantes. Não transmita outra: a nota pode já
            ter sido recebida.
          </p>
        </div>
        <Button onClick={() => onReconsultar(nota.id)} disabled={pending} className="h-11 w-full gap-2">
          <RefreshCw className={cn('size-4', pending && 'animate-spin')} /> Consultar agora
        </Button>
        <Button variant="outline" onClick={onVoltar} className="h-11 w-full">Fechar</Button>
      </div>
    )
  }

  if (!ehRecusada(nota.status)) {
    // Cancelada, com cancelamento recusado ou em andamento, parada em Enviando ou já
    // descartada: o card mostra o que dá para fazer.
    return (
      <div className="space-y-4 py-2">
        <NfSaidaCard nota={nota} podeAdministrar={podeAdministrar} papel={papel} onAtualizada={onAtualizada} />
        {nota.status === 'Descartada' && <Button onClick={onTentarDeNovo} className="h-11 w-full">Tentar de novo</Button>}
        <Button variant="outline" onClick={onVoltar} className="h-11 w-full">Fechar</Button>
      </div>
    )
  }

  // previa nulo só antes da primeira carga, e o Resultado nunca abre antes dela.
  if (abas) {
    return (
      <RecusaEmAbas
        // Recusa nova depois do reenvio: a tela remonta (a do envio a desmonta) e os campos partem da prévia relida, com o cadastro gravado (#991).
        key={`${nota.id}-${nota.motivoStatus}`}
        nota={nota} previa={previa!} base={abas} pending={pending} erro={erroCorrecao} cadastroSemReler={cadastroSemReler}
        renave={renave} renaveOrigem={renaveOrigem} onRenave={onRenave} anoDaNota={anoDaNota} difal={difal} onDifal={onDifal}
        historico={historico} onSalvarEReenviar={onSalvarEReenviar} onEmitirDeNovo={onTentarDeNovo}
      />
    )
  }

  return (
    <NfeRecusa
      // Recusa nova depois do reenvio: a tela remonta (a do envio a desmonta) e os campos partem da prévia relida, com o cadastro gravado (#991).
      key={`${nota.id}-${nota.motivoStatus}`}
      nota={nota} previa={previa!} pending={pending} erro={erroCorrecao} cadastroSemReler={cadastroSemReler} podeAdministrar={podeAdministrar} tributacaoAlterada={tributacaoAlterada}
      renave={renave} renaveOrigem={renaveOrigem} onRenave={onRenave} anoDaNota={anoDaNota} difal={difal} onDifal={onDifal}
      onSalvarEReenviar={onSalvarEReenviar} onEmitirDeNovo={onTentarDeNovo} onVoltar={onVoltar} notaDifereDaVenda={notaDifereDaVenda}
    />
  )
}
