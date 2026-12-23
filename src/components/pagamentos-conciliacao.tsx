'use client'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { ChevronDown, Loader2, Search, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { PAGAMENTO_PIX, baseDaForcada, estornosDosPagamentos, matchPagamentos, pixDaForcada, precisaConciliar, type EstornoDoAlvo, type PgtoOS } from '@/lib/conciliacao-status'
import { avisoDeCustoAlto, coberturaComEstaVenda, custoDaForcadaQueConta, esperadoComTaxa, percentualDoPix, textoDoCustoDaForcada, type CoberturaDaVenda, type CustoDaBusca, type CustoDoPix } from '@/lib/custo-pix'
import { formatarNumeroBR, parseNumeroBR } from '@/lib/numero-br'
import { nomeOperadora } from '@/lib/operadoras'
import { podeGerirConciliacao } from '@/lib/conciliacao-papeis'
import {
  buscarConciliacoesDoAlvo,
  buscarEstornosDoAlvo,
  buscarPixDoAlvo,
  buscarConciliacoesPorValor,
  buscarConciliacoesLivres,
  buscarPixLivres,
  buscarPixParaOAlvo,
  buscarCoberturaDoPedido,
  vincularVendaAction,
  vincularPixAlvoAction,
  forcarConciliacaoAction,
  desfazerConciliacaoForcadaAction,
  type AlvoConciliacao,
  type PixLivre,
} from '@/app/(dashboard)/conciliacao/actions'
import { dataPuraBr } from '@/lib/data-venda'
import { LINHA_PIX, rotuloDaLinha } from '@/lib/conciliacao-cartao'
import { ContaDoPix } from '@/components/conta-do-pix'

type Conc      = Awaited<ReturnType<typeof buscarConciliacoesDoAlvo>>[number]
type PixRec    = Awaited<ReturnType<typeof buscarPixDoAlvo>>[number]
type Candidato = Awaited<ReturnType<typeof buscarConciliacoesPorValor>>[number]

const TIPO_LABEL: Record<string, string> = {
  pix: 'PIX', dinheiro: 'Dinheiro',
  cartao_credito: 'Cartão de Crédito', cartao_debito: 'Cartão de Débito',
  financiamento: 'Financiamento', link_pagamento: 'Link de Pagamento',
  transferencia: 'Transferência Bancária', cortesia: 'Cortesia / Garantia', gratuita: 'Gratuita',
  bonificacao: 'Bonificação', cupom_revisao: 'Cupom de revisão',
}

const fmt = (v: string | number) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

// Estado dos lançamentos de um alvo (venda de moto, peça ou OS). Fica num hook, e não
// escondido dentro do painel, porque o dialog de detalhes da venda também precisa dos
// `concs` por fora — é deles que sai o cálculo de taxas e valor líquido.
export function useConciliacaoAlvo(alvo: AlvoConciliacao, ativo: boolean) {
  const [concs, setConcs]     = useState<Conc[]>([])
  const [pixRecs, setPixRecs] = useState<PixRec[]>([])
  const [estornos, setEstornos] = useState<EstornoDoAlvo[]>([])
  // undefined: ainda não chegou. A falha dela não derruba o resto do painel, mas aparece na linha da forçada.
  const [cobertura, setCobertura] = useState<CoberturaDaVenda | null | undefined>(undefined)
  const [coberturaFalhou, setCoberturaFalhou] = useState(false)
  const [loading, setLoading] = useState(false)

  const { tipo, id } = alvo

  const recarregar = useCallback(async () => {
    setLoading(true)
    try {
      const [c, px, est] = await Promise.all([
        buscarConciliacoesDoAlvo({ tipo, id }),
        buscarPixDoAlvo({ tipo, id }),
        buscarEstornosDoAlvo({ tipo, id }),
        buscarCoberturaDoPedido({ tipo, id }).then(
          cob => { setCobertura(cob); setCoberturaFalhou(false) },
          () => setCoberturaFalhou(true),
        ),
      ])
      setConcs(c)
      setPixRecs(px)
      setEstornos(est)
    } finally {
      setLoading(false)
    }
  }, [tipo, id])

  useEffect(() => {
    if (ativo) recarregar()
  }, [ativo, recarregar])

  return { concs, pixRecs, estornos, cobertura, coberturaFalhou, loading, recarregar }
}

type Props = {
  alvo: AlvoConciliacao
  pagamentos: PgtoOS[]
  dados: ReturnType<typeof useConciliacaoAlvo>
  papel: string
  /** Forçar e desfazer forçada (#220): a página decide pela função pura, com a opção do grupo da loja. */
  podeForcar: boolean
  /** OS e peça mostram só o que precisa conciliar; a venda mostra o carrinho inteiro. */
  somenteConciliaveis?: boolean
}

export function PagamentosConciliacao({ alvo, pagamentos, dados, papel, podeForcar, somenteConciliaveis = false }: Props) {
  const { concs, pixRecs, loading, recarregar } = dados

  // Buscar e vincular: podeGerirConciliacao (a mesma regra das actions). Forçar e desfazer: a prop podeForcar (#220).
  const podeGerir = podeGerirConciliacao(papel)

  const [buscandoIdx, setBuscandoIdx]   = useState<number | null>(null)
  // A linha aberta manda o que buscar: cartão só nas linhas de cartão (`candidatos`); PIX nas linhas pix da
  // maquininha (`candidatos`) e no extrato do banco (`candidatosPix`), as duas ao mesmo tempo (#51).
  const [buscandoPix, setBuscandoPix]   = useState(false)
  const [candidatos, setCandidatos]     = useState<Candidato[]>([])
  const [candidatosPix, setCandidatosPix] = useState<PixLivre[]>([])
  const [buscaLoading, setBuscaLoading] = useState(false)
  // Só para PIX: o valor esperado no banco (sem o custo do PIX; sem ele se as contas têm custos diferentes, #634) e se o alvo é do grupo ativo.
  const [contextoPix, setContextoPix] = useState<{ esperado: number | null; taxa: number; custosDiferentes: boolean; taxaDasContas: boolean; noGrupoAtivo: boolean } | null>(null)
  const [vinculando, setVinculando]     = useState(false)

  const [buscaLivre, setBuscaLivre]         = useState('')
  const [livres, setLivres]                 = useState<Candidato[]>([])
  const [livresPix, setLivresPix]           = useState<PixLivre[]>([])
  const [livreLoading, setLivreLoading]     = useState(false)
  const [buscouLivre, setBuscouLivre]       = useState(false)

  const [forcandoIdx, setForcandoIdx] = useState<number | null>(null)
  const [motivo, setMotivo]           = useState('')
  // Forçar PIX (#92): o que entrou na conta, como digitado (padrão brasileiro).
  const [recebido, setRecebido]       = useState('')
  const [salvando, setSalvando]       = useState(false)

  const conciliados = matchPagamentos(pagamentos, concs, pixRecs)
  // Pagamento que voltou a pendente porque a linha da maquininha foi estornada no Mercado Pago (#51).
  const estornados = estornosDosPagamentos(pagamentos, conciliados, dados.estornos)
  // Custo da forçada de PIX que conta no líquido, pela mesma conta do servidor (decisão 11 do Luis, #93).
  const textoDoCusto = (custoGravado: number) =>
    textoDoCustoDaForcada(custoDaForcadaQueConta(custoGravado, coberturaComEstaVenda(dados.cobertura ?? null, pagamentos)))
  // Sem a cobertura, o custo gravado pode não ser o que conta: a linha espera por ela, e a falha aparece.
  const textoDaLinhaForcada = (custoGravado: number) =>
    custoGravado <= 0 ? null
    : dados.coberturaFalhou ? 'Não deu para carregar o custo do PIX.'
    : dados.cobertura === undefined ? null
    : textoDoCusto(custoGravado)

  function limparBusca() {
    setCandidatos([])
    setCandidatosPix([])
    setContextoPix(null)
    setLivres([])
    setLivresPix([])
    setBuscaLivre('')
    setBuscouLivre(false)
  }

  async function abrirBusca(idx: number, valor: number, ehPix: boolean) {
    if (buscandoIdx === idx) { setBuscandoIdx(null); return }
    setBuscandoIdx(idx)
    setBuscandoPix(ehPix)
    setBuscaLoading(true)
    limparBusca()
    try {
      // O alvo vai junto: o servidor devolve só as linhas do CNPJ da loja dele (#633).
      if (ehPix) {
        // PIX entra pela maquininha Mercado Pago (#51) ou pelo banco (#90): procura nas duas. Fora do grupo ativo
        // nenhuma lista: o servidor não vincula o alvo de outro grupo.
        const [maquininha, { esperado, taxa, custosDiferentes, taxaDasContas, noGrupoAtivo, pix }] = await Promise.all([
          buscarConciliacoesPorValor(valor, 'pix', alvo),
          buscarPixParaOAlvo(alvo, valor),
        ])
        setContextoPix({ esperado, taxa, custosDiferentes, taxaDasContas, noGrupoAtivo })
        setCandidatos(noGrupoAtivo ? maquininha : [])
        setCandidatosPix(pix)
      } else {
        setCandidatos(await buscarConciliacoesPorValor(valor, 'cartao', alvo))
      }
    } catch {
      toast.error(ehPix ? 'Erro ao buscar recebimentos PIX' : 'Erro ao buscar transações')
      setBuscandoIdx(null)
    } finally {
      setBuscaLoading(false)
    }
  }

  async function buscarLivre() {
    if (buscaLivre.trim().length < 2) return
    setLivreLoading(true)
    setBuscouLivre(false)
    try {
      // O alvo vai junto: o servidor devolve só as linhas do CNPJ da loja dele (#633).
      const [maquininha, banco] = await Promise.all([
        buscarConciliacoesLivres(buscaLivre, buscandoPix ? 'pix' : 'cartao', alvo),
        buscandoPix ? buscarPixLivres(buscaLivre) : [],
      ])
      setLivres(maquininha)
      setLivresPix(banco)
      setBuscouLivre(true)
    } catch {
      toast.error('Erro na busca')
    } finally {
      setLivreLoading(false)
    }
  }

  async function vincular(conciliacaoId: string) {
    setVinculando(true)
    try {
      const r = await vincularVendaAction(conciliacaoId, alvo)
      if (!r.ok) { toast.error(r.erro); return }
      await recarregar()
      setBuscandoIdx(null)
      limparBusca()
      toast.success('Pagamento conciliado')
    } catch {
      // A recusa com frase já voltou em `r.erro`; aqui só cai falha interna, sem frase legível.
      toast.error('Erro ao vincular')
    } finally {
      setVinculando(false)
    }
  }

  async function vincularPixSugerido(pixId: string) {
    setVinculando(true)
    try {
      const r = await vincularPixAlvoAction(pixId, alvo)
      if (!r.ok) { toast.error(r.erro); return }
      await recarregar()
      setBuscandoIdx(null)
      limparBusca()
      toast.success('PIX conciliado')
    } catch {
      // A recusa com frase já voltou em `r.erro`; aqui só cai falha interna, sem frase legível.
      toast.error('Erro ao vincular')
    } finally {
      setVinculando(false)
    }
  }

  // Forçar PIX parte do que falta (decisão do Luis registrada na #92); o campo vem com o esperado dessa parte.
  function abrirForcar(i: number, p: PgtoOS, coberto: number) {
    setForcandoIdx(i)
    setMotivo('')
    if (!PAGAMENTO_PIX.has(p.tipo)) return
    const base = baseDaForcada(p.valor, coberto)
    // Com custos diferentes entre as contas não há esperado único: o campo vem com o valor cheio e quem forçou digita o que entrou.
    setRecebido(formatarNumeroBR(contextoPix?.custosDiferentes ? base : esperadoComTaxa(base, contextoPix?.taxa ?? 0) ?? base))
  }

  // `baseVista`: a base que o formulário mostrou; o servidor recusa se os lançamentos mudaram desde então.
  async function forcar(baseVista?: number) {
    if (forcandoIdx === null) return
    const idx = forcandoIdx
    setSalvando(true)
    try {
      // Valor que não se lê vai vazio: o servidor recusa com a frase.
      const ehPix = PAGAMENTO_PIX.has(pagamentos[idx]?.tipo ?? '')
      const r = await forcarConciliacaoAction(alvo, idx, motivo, ehPix ? parseNumeroBR(recebido) ?? undefined : undefined, ehPix ? baseVista : undefined)
      if (!r.ok) { toast.error(r.erro); return }
      setForcandoIdx(null)
      setMotivo('')
      setBuscandoIdx(null)
      // Desfazer no próprio aviso: um toque errado não vira retrabalho.
      toast.success('Pagamento marcado como recebido', { action: { label: 'Desfazer', onClick: () => desfazer(idx) } })
    } catch {
      // A recusa com frase já voltou em `r.erro`; aqui só cai falha interna, sem frase legível.
      toast.error('Erro ao forçar conciliação')
    } finally {
      setSalvando(false)
    }
  }

  async function desfazer(idx: number) {
    setSalvando(true)
    try {
      const r = await desfazerConciliacaoForcadaAction(alvo, idx)
      if (!r.ok) { toast.error(r.erro); return }
      toast.success('Conciliação forçada desfeita')
    } catch {
      toast.error('Erro ao desfazer')
    } finally {
      setSalvando(false)
    }
  }

  function abrirOuFechar(i: number, p: PgtoOS) {
    if (buscandoIdx === i || forcandoIdx === i) { setBuscandoIdx(null); setForcandoIdx(null); return }
    setForcandoIdx(null)
    // Financiamento não tem o que buscar: o banco deposita e nada no sistema registra.
    if (podeGerir && p.tipo !== 'financiamento') abrirBusca(i, p.valor, PAGAMENTO_PIX.has(p.tipo))
    else setBuscandoIdx(i)
  }

  function renderCandidato(c: Candidato) {
    if (c.tipo === LINHA_PIX) return renderPixDaMaquininha(c)
    const raw = c.rawData as { bandeira?: string; portador?: string } | null
    const titulo = `${nomeOperadora(c.operadora)}${raw?.bandeira ? ` · ${raw.bandeira}` : ''} · ${rotuloDaLinha(c.tipo)}`
    const data = c.dataTransacao ? dataPuraBr(c.dataTransacao) : '—'
    return (
      <Sugestao
        key={c.id}
        titulo={titulo}
        detalhes={[raw?.portador ? `Portador: ${raw.portador}` : '', `${c.autorizacao ? `Aut. #${c.autorizacao}` : 'Sem autorização'} · ${data} · ${fmt(c.valorBruto)}`]}
        valor={c.valorBruto}
        onVincular={() => vincular(c.id)}
        vinculando={vinculando}
        rotulo={`Vincular ${titulo}, ${data}, ${fmt(c.valorBruto)}`}
      />
    )
  }

  // Linha pix da maquininha (#51, V1): mesmo Vincular das linhas de cartão, com o selo da origem.
  function renderPixDaMaquininha(c: Candidato) {
    const operadora = nomeOperadora(c.operadora)
    const data = dataPuraBr(c.dataTransacao)
    return (
      <Sugestao
        key={c.id}
        titulo="PIX na maquininha"
        selo={operadora}
        detalhes={[[data, c.nsu ? `NSU ${c.nsu.slice(-8)}` : '', fmt(c.valorBruto)].filter(Boolean).join(' · ')]}
        valor={c.valorBruto}
        onVincular={() => vincular(c.id)}
        vinculando={vinculando}
        rotulo={`Vincular PIX na maquininha ${operadora}, ${data}, ${fmt(c.valorBruto)}`}
      />
    )
  }

  function renderCandidatoPix(p: PixLivre) {
    const quando = new Date(p.data).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' })
    const quem = p.pagadorNome ?? 'Pagador não informado'
    return (
      <Sugestao
        key={p.id}
        titulo={quem}
        selo="Extrato do banco"
        detalhes={[[p.descricao, quando, fmt(p.valor)].filter(Boolean).join(' · ')]}
        valor={p.valor}
        onVincular={() => vincularPixSugerido(p.id)}
        vinculando={vinculando}
        rotulo={`Vincular PIX de ${quem}, ${quando}, ${fmt(p.valor)}`}
      />
    )
  }

  const modo = buscandoPix ? MODO.pix : MODO.cartao
  // PIX: fora do grupo ativo o servidor não vincula nem força; com custo no grupo, procura pelo esperado.
  const pixForaDoGrupo = buscandoPix && contextoPix !== null && !contextoPix.noGrupoAtivo
  const esperadoPix = buscandoPix ? contextoPix?.esperado ?? null : null
  // Uma lista só: maquininha primeiro (valor exato), depois o banco (valor próximo); cada item diz a origem.
  const sugestoes = [...candidatos.map(renderCandidato), ...candidatosPix.map(renderCandidatoPix)]
  const achadosLivres = [...livres.map(renderCandidato), ...livresPix.map(renderCandidatoPix)]

  // Situação de cada pagamento, já na ordem em que aparece: pendentes primeiro.
  const itens = pagamentos.map((p, i) => {
    const precisa    = precisaConciliar(p.tipo)
    const cobertura  = conciliados[i]
    const forcado    = Boolean(p.conciliadoManual)
    const conciliado = precisa && cobertura.conciliado
    const pendente   = precisa && !loading && !cobertura.conciliado
    // Achou dinheiro, mas menos do que foi lançado: nem verde nem vermelho.
    const parcial    = pendente && cobertura.coberto > 0.005
    const situacao = situacaoDe({ precisa, loading, forcado, conciliado, parcial })
    const pix = cobertura.pixId ? pixRecs.find(r => r.id === cobertura.pixId) : undefined
    const custoDaForcada = forcado && p.conciliadoManual?.pix ? textoDaLinhaForcada(p.conciliadoManual.pix.custoPix) : null
    return { p, i, situacao, coberto: cobertura.coberto, pix, pixDaMaquininha: cobertura.pixDaMaquininha, custoDaForcada }
  }).filter(l => !somenteConciliaveis || l.situacao !== 'livre')
  const ordem: Record<Situacao, number> = { pendente: 0, parcial: 1, carregando: 2, forcado: 3, conciliado: 4, livre: 5 }
  itens.sort((x, y) => ordem[x.situacao] - ordem[y.situacao] || x.i - y.i)

  const conciliaveis = itens.filter(l => l.situacao !== 'livre')
  const totalConc   = conciliaveis.reduce((a, l) => a + l.p.valor, 0)
  const totalOk     = conciliaveis.reduce((a, l) => a + (RESOLVIDA.has(l.situacao) ? l.p.valor : Math.min(l.coberto, l.p.valor)), 0)
  const nPendentes  = itens.filter(l => RESOLVIVEL.has(l.situacao)).length

  return (
    <div className="space-y-3">
      {totalConc > 0 && (
        <div>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="text-muted-foreground">Conciliado</span>
            <span><b className="tabular-nums">{fmt(totalOk)}</b> <span className="text-muted-foreground">de {fmt(totalConc)}</span></span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
            <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, (totalOk / totalConc) * 100)}%` }} />
          </div>
          {!loading && (
            <p className="mt-2 text-xs text-muted-foreground">
              {nPendentes > 0 ? `${nPendentes} de ${conciliaveis.length} pagamento${conciliaveis.length > 1 ? 's' : ''} pendente${nPendentes > 1 ? 's' : ''}` : 'Todos os pagamentos estão conciliados'}
            </p>
          )}
        </div>
      )}

      <ul className="space-y-2">
        {itens.map(({ p, i, situacao, coberto, pix, pixDaMaquininha, custoDaForcada }) => {
          const resolvivel = RESOLVIVEL.has(situacao)
          const mostraBusca = buscandoIdx === i && podeGerir && p.tipo !== 'financiamento'
          const aberto = resolvivel && (buscandoIdx === i || forcandoIdx === i)
          const detalhe = [p.operadora, p.parcelas ? `${p.parcelas}x` : '', p.autorizacao ? `#${p.autorizacao}` : ''].filter(Boolean).join(' · ')
          const estorno = situacao === 'pendente' && estornados[i]
          const complemento =
            estorno ? 'Estornado no Mercado Pago'
            : situacao === 'conciliado' && pixDaMaquininha ? `PIX na maquininha ${nomeOperadora(pixDaMaquininha)}`
            : situacao === 'forcado' && p.conciliadoManual
              ? `${p.conciliadoManual.porNome} · ${new Date(p.conciliadoManual.em).toLocaleDateString('pt-BR')} · ${p.conciliadoManual.motivo}`
              : situacao === 'parcial'
                ? `Coberto ${fmt(coberto)} · faltam ${fmt(p.valor - coberto)}`
                : situacao === 'conciliado' && pix?.pagadorNome
                  ? pix.pagadorNome
                  : detalhe
          return (
            <li key={i} className={cn('overflow-hidden rounded-xl border border-l-4 border-border', SITUACAO[situacao].borda, aberto && 'shadow-sm')}>
              <button
                type="button"
                disabled={!resolvivel || !podeGerir}
                aria-expanded={resolvivel ? aberto : undefined}
                onClick={() => abrirOuFechar(i, p)}
                className="flex min-h-14 w-full items-center gap-3 p-3 text-left disabled:cursor-default"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{TIPO_LABEL[p.tipo] ?? p.tipo}</p>
                  {/* O aviso do estorno quebra linha em vez de cortar: é a explicação do pendente. */}
                  <p className={cn('text-xs text-muted-foreground', !estorno && 'truncate')}>
                    <span className={cn('font-medium', SITUACAO[situacao].cor)}>{SITUACAO[situacao].rotulo}</span>
                    {complemento ? ` · ${complemento}` : ''}
                  </p>
                </div>
                <span className="text-sm font-semibold tabular-nums">{fmt(p.valor)}</span>
                {resolvivel && podeGerir && (
                  <ChevronDown aria-hidden className={cn('size-4 text-muted-foreground transition-transform', aberto && 'rotate-180')} />
                )}
              </button>

              {custoDaForcada && <p data-custo-forcada className="mx-3 mb-3 text-xs text-muted-foreground">{custoDaForcada}</p>}

              {situacao === 'conciliado' && pix && Number(pix.custoPixTaxa) > 0 && <ContaDoPixComCusto className="mx-3 mb-3" valorBruto={Number(pix.valorBruto ?? pix.valor)} custoPix={Number(pix.custoPix ?? 0)} custoPixTaxa={Number(pix.custoPixTaxa)} entrou={Number(pix.valor)} />}

              {situacao === 'forcado' && podeForcar && (
                <div className="flex justify-end border-t border-border px-3">
                  <button type="button" onClick={() => desfazer(i)} disabled={salvando} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground disabled:opacity-50">
                    {salvando && <Loader2 className="size-4 animate-spin" />} Desfazer forçado
                  </button>
                </div>
              )}

              {aberto && (
                <div className="space-y-3 border-t border-border p-3">
                  {forcandoIdx === i ? (
                    <FormularioDoForcado
                      p={p} i={i} coberto={coberto} taxa={contextoPix?.taxa ?? 0} origemDaTaxa={{ custosDiferentes: contextoPix?.custosDiferentes ?? false, taxaDasContas: contextoPix?.taxaDasContas ?? false }} custoQueConta={custo => (dados.cobertura?.pixDoPedido ?? 0) > 0 ? textoDoCusto(custo) : null} motivo={motivo} onMotivo={setMotivo} recebido={recebido} onRecebido={setRecebido}
                      salvando={salvando} onCancelar={() => setForcandoIdx(null)} onConfirmar={forcar}
                    />
                  ) : (
                    <>
                      {mostraBusca && pixForaDoGrupo ? (
                        <p className="text-sm text-muted-foreground">Este pagamento é de outro grupo. Troque o grupo ativo para procurar e vincular o PIX.</p>
                      ) : mostraBusca && (
                        <>
                          {esperadoPix !== null && !buscaLoading && (
                            <p className="text-xs text-muted-foreground">
                              O banco deposita sem o custo do PIX. Procurando perto de <b className="text-foreground">{fmt(esperadoPix)}</b>.
                            </p>
                          )}
                          {buscaLoading ? (
                            <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Procurando recebimentos…</p>
                          ) : sugestoes.length > 0 ? (
                            <div className="space-y-2">
                              {esperadoPix === null && (
                                <p className="text-xs text-muted-foreground">
                                  {modo.nome} de valor próximo a <b className="text-foreground">{fmt(p.valor)}</b> ainda sem vínculo:
                                </p>
                              )}
                              {sugestoes}
                            </div>
                          ) : (
                            <p className="text-sm text-muted-foreground">
                              {modo.vazio}
                            </p>
                          )}

                          <div className="relative">
                            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                            <input
                              type="search"
                              value={buscaLivre}
                              onChange={e => { setBuscaLivre(e.target.value); setBuscouLivre(false) }}
                              onKeyDown={e => e.key === 'Enter' && buscarLivre()}
                              aria-label={modo.procurar}
                              placeholder={modo.placeholder}
                              className="h-11 w-full rounded-lg border border-input bg-card pr-20 pl-9 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            />
                            <div className="absolute top-1/2 right-1 flex -translate-y-1/2 items-center">
                              {buscaLivre && (
                                <button type="button" onClick={() => { setBuscaLivre(''); setBuscouLivre(false); setLivres([]); setLivresPix([]) }} aria-label="Limpar busca" className="grid size-9 place-items-center text-muted-foreground hover:text-foreground">
                                  <X className="size-4" />
                                </button>
                              )}
                              <button type="button" onClick={buscarLivre} disabled={livreLoading || buscaLivre.trim().length < 2} className="h-9 rounded-md px-2.5 text-sm font-medium text-primary-text disabled:text-muted-foreground">
                                {livreLoading ? <Loader2 className="size-4 animate-spin" /> : 'Buscar'}
                              </button>
                            </div>
                          </div>

                          {buscouLivre && achadosLivres.length === 0 && <p className="text-sm text-muted-foreground">{modo.nada}</p>}
                          {achadosLivres.length > 0 && <div className="space-y-2">{achadosLivres}</div>}
                        </>
                      )}

                      {podeForcar && !(mostraBusca && pixForaDoGrupo) && (
                        <div className={cn('flex items-center gap-3', mostraBusca && 'border-t border-border pt-3')}>
                          <p className="min-w-0 flex-1 text-xs text-muted-foreground">
                            {p.tipo === 'financiamento'
                              ? 'O banco já depositou? Marque como recebido.'
                              : 'Não achou? Se o dinheiro entrou por outro caminho, marque como recebido.'}
                          </p>
                          <button
                            type="button"
                            onClick={() => abrirForcar(i, p, coberto)}
                            disabled={PAGAMENTO_PIX.has(p.tipo) && contextoPix === null}
                            className="inline-flex h-11 shrink-0 items-center rounded-lg border border-warning/40 bg-warning/10 px-4 text-sm font-medium text-warning hover:bg-warning/20 disabled:opacity-50"
                          >
                            Forçar
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

// O formulário do Forçar: motivo para todos; para PIX, também o valor que entrou e a conta do custo (#92).
function FormularioDoForcado({ p, i, coberto, taxa, origemDaTaxa, custoQueConta, motivo, onMotivo, recebido, onRecebido, salvando, onCancelar, onConfirmar }: {
  p: PgtoOS; i: number; coberto: number
  /** O custo do PIX que a busca devolveu (o do grupo ou o das contas que o têm igual); com `custosDiferentes`, o maior custo das contas. `origemDaTaxa` diz qual deles, para o aviso nomeá-lo. */
  taxa: number; origemDaTaxa: Pick<CustoDaBusca, 'custosDiferentes' | 'taxaDasContas'>
  /** Com PIX com custo no pedido: quanto do custo desta forçada conta no líquido (decisão 11 do Luis, #93). */
  custoQueConta: (custoPix: number) => string | null
  motivo: string; onMotivo: (v: string) => void
  recebido: string; onRecebido: (v: string) => void
  salvando: boolean; onCancelar: () => void; onConfirmar: (baseVista?: number) => void
}) {
  const ehPix = PAGAMENTO_PIX.has(p.tipo)
  const pixForcado = ehPix ? pixDaForcada(p.valor, { valorRecebido: parseNumeroBR(recebido), coberto }) : null
  const podeConfirmar = motivo.trim().length >= 3 && typeof pixForcado !== 'string'
  const avisoCusto = pixForcado && typeof pixForcado !== 'string' ? avisoDeCustoAlto(pixForcado, taxa, origemDaTaxa) : null
  const textoCusto = pixForcado && typeof pixForcado !== 'string' ? custoQueConta(pixForcado.custoPix) : null
  const confirmar = () => onConfirmar(pixForcado && typeof pixForcado !== 'string' ? pixForcado.valorBruto : undefined)
  return (
    <div className="space-y-2 rounded-lg bg-warning/10 p-3">
      <p className="text-sm font-medium text-warning">Marcar como recebido sem extrato</p>
      <p className="text-xs text-warning">
        {p.tipo === 'financiamento'
          ? 'Use quando o banco já depositou o financiamento. '
          : 'Use quando o dinheiro entrou de verdade, mas o lançamento não existe aqui. '}
        Fica registrado com seu nome e o motivo, e pode ser desfeito.
      </p>
      {ehPix && (
        <div className="space-y-2">
          <label htmlFor={`recebido-${i}`} className="block text-xs font-medium text-foreground">Valor que entrou na conta</label>
          <div className="flex h-11 items-center gap-2 rounded-md border border-input bg-card px-2 focus-within:ring-2 focus-within:ring-ring">
            <span className="text-sm text-muted-foreground">R$</span>
            <input
              id={`recebido-${i}`}
              type="text"
              inputMode="decimal"
              aria-label="Valor que entrou na conta"
              value={recebido}
              onChange={e => onRecebido(e.target.value)}
              disabled={salvando}
              autoFocus
              className="min-w-0 flex-1 bg-transparent text-sm tabular-nums outline-none"
            />
          </div>
          {typeof pixForcado === 'string' ? (
            <p role="alert" className="text-xs text-destructive">{pixForcado}</p>
          ) : pixForcado && (
            <>
              <ContaDoPixComCusto {...pixForcado} entrou={pixForcado.valorRecebido} />
              {pixForcado.valorRecebido > pixForcado.valorBruto && (
                <p className="text-xs text-warning">Entrou mais que o pagamento: fica sem custo do PIX.</p>
              )}
              {avisoCusto && <p className="text-xs text-warning">{avisoCusto}</p>}
              {textoCusto && <p className="text-xs text-muted-foreground">{textoCusto}</p>}
            </>
          )}
        </div>
      )}
      <textarea
        value={motivo}
        onChange={e => onMotivo(e.target.value)}
        // Enter envia, como no diálogo antigo; Shift+Enter quebra linha.
        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (podeConfirmar) confirmar() } }}
        placeholder="Por que está marcando? Ex.: PIX caiu na conta pessoal"
        aria-label="Motivo"
        rows={2}
        disabled={salvando}
        autoFocus={!ehPix}
        className="w-full rounded-md border border-input bg-card p-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <div className="flex gap-2">
        <button type="button" onClick={onCancelar} disabled={salvando} className="h-11 flex-1 rounded-lg border border-input bg-card text-sm font-medium">Cancelar</button>
        <button
          type="button"
          onClick={confirmar}
          disabled={salvando || !podeConfirmar}
          className="inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-lg bg-primary text-sm font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-40"
        >
          {salvando && <Loader2 className="size-4 animate-spin" />} Marcar como recebido
        </button>
      </div>
    </div>
  )
}

// Valor do PIX, custo com a taxa e o que entrou: no PIX conciliado (o que o vínculo gravou) e no forçar de PIX.
function ContaDoPixComCusto({ valorBruto, custoPix, custoPixTaxa, entrou, className }: CustoDoPix & { entrou: number; className?: string }) {
  return (
    <div className={cn('overflow-hidden rounded-lg border border-border bg-card', className)}>
      <ContaDoPix linhas={[
        { rotulo: 'Valor do PIX', valor: valorBruto },
        { rotulo: `Custo (${percentualDoPix(custoPixTaxa)})`, valor: custoPix, custo: true },
        { rotulo: 'Entrou', valor: entrou },
      ]} />
    </div>
  )
}

function Sugestao({ titulo, selo, detalhes, valor, onVincular, rotulo, vinculando }: { titulo: string; selo?: string; detalhes: string[]; valor: string | number; onVincular: () => void; rotulo: string; vinculando: boolean }) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-border px-3 py-2">
      <div className="min-w-0 flex-1">
        {/* O selo desce para a linha de baixo quando não cabe ao lado do título (celular). */}
        <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm font-medium">
          <span className="truncate">{titulo}</span>
          {selo && <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground">{selo}</span>}
        </p>
        {/* Celular: o valor vem aqui, acima dos detalhes (que cortam); a partir do sm, ao lado do Vincular. */}
        <p className="text-sm font-semibold tabular-nums sm:hidden">{fmt(valor)}</p>
        {detalhes.filter(Boolean).map(l => <p key={l} className="truncate text-xs text-muted-foreground">{l}</p>)}
      </div>
      <span className="hidden text-sm tabular-nums sm:block">{fmt(valor)}</span>
      <button
        type="button"
        onClick={onVincular}
        disabled={vinculando}
        aria-label={rotulo}
        className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
      >
        {vinculando && <Loader2 className="size-4 animate-spin" />} Vincular
      </button>
    </div>
  )
}

type Situacao = 'pendente' | 'parcial' | 'carregando' | 'forcado' | 'conciliado' | 'livre'
const RESOLVIDA  = new Set<Situacao>(['conciliado', 'forcado'])
const RESOLVIVEL = new Set<Situacao>(['pendente', 'parcial'])

// Sem ícone: a situação vem escrita e numa borda à esquerda.
const SITUACAO: Record<Situacao, { rotulo: string; cor: string; borda: string }> = {
  pendente:   { rotulo: 'Pendente',              cor: 'text-destructive',      borda: 'border-l-destructive' },
  parcial:    { rotulo: 'Parcial',               cor: 'text-warning',          borda: 'border-l-warning' },
  carregando: { rotulo: 'Conferindo…',           cor: 'text-muted-foreground', borda: 'border-l-border' },
  forcado:    { rotulo: 'Forçado',               cor: 'text-warning',          borda: 'border-l-warning' },
  conciliado: { rotulo: 'Conciliado',            cor: 'text-primary-text',     borda: 'border-l-primary' },
  livre:      { rotulo: 'Não precisa conciliar', cor: 'text-muted-foreground', borda: 'border-l-border' },
}

// Forçado vem antes do carregamento: é dado do próprio pagamento, não depende dos lançamentos.
function situacaoDe(s: { precisa: boolean; loading: boolean; forcado: boolean; conciliado: boolean; parcial: boolean }): Situacao {
  if (!s.precisa) return 'livre'
  if (s.forcado) return 'forcado'
  if (s.loading) return 'carregando'
  if (s.conciliado) return 'conciliado'
  return s.parcial ? 'parcial' : 'pendente'
}

// Textos da busca: PIX e cartão moram em tabelas diferentes.
const MODO = {
  pix: {
    nome: 'PIX', procurar: 'Procurar outro PIX', nada: 'Nenhum PIX encontrado.',
    placeholder: 'Pagador, descrição, NSU, data (AAAA-MM-DD) ou valor',
    vazio: 'Nenhum PIX livre com esse valor, nem na maquininha nem no extrato do banco. Importe da maquininha em /conciliacao ou sincronize o Open Finance em /pix-mcp, ou procure por outro valor ou data:',
  },
  cartao: {
    nome: 'Transações', procurar: 'Procurar outra transação', nada: 'Nenhuma transação encontrada.',
    placeholder: 'Autorização, NSU, data (AAAA-MM-DD) ou valor',
    vazio: 'Nenhuma transação com esse valor. Importe o relatório da operadora em /conciliacao, ou procure por outro valor ou data:',
  },
}
