'use client'
import { MENSAGEM_ANO_DA_ADMINISTRACAO } from '@/lib/nf-saida-vendedor'
import { useState } from 'react'
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatarCpfCnpj, tipoPessoaDoDocumento } from '@/lib/documento'
import { emLista } from '@/lib/texto'
import { fraseDaRecusa, telaDaRecusa, type GrupoCorrecao } from '@/lib/notagateway/recusa'
import { camposFaltando, type DadosRenave, type OrigemRenave } from '@/lib/notagateway/veiculo'
import { ambienteDaNg, NOME_DO_AMBIENTE } from '@/lib/notagateway/ambiente'
import type { CorrecaoNf } from '@/lib/notagateway/correcao'
import type { NotaResumo, PreviaNfe } from '../../vendas/nfe-propria-actions'
import { compradorParaDifal, ehInterestadual, vendaExigeDifal, type EntradaDifal } from '@/lib/notagateway/difal'
import { DifalForm } from './difal-form'
import { RenaveForm } from './renave-form'
import { AnoDaMotoForm, type AnoDaNota } from './ano-da-moto-form'
import { DePara, SeloCorrigirAqui } from './conferencia-em-abas'
import type { MudancaDeCampo } from './rascunho-tributacao'

export type Previa = Extract<PreviaNfe, { ok: true }>

export type Comprador = NonNullable<CorrecaoNf['comprador']>
export type IeEmCorrecao = { indicador: string; numero: string }

/**
 * Os campos que a recusa corrige, como o cadastro os tem: o comprador, a ficha da moto e a IE da denegada pelo cliente.
 * Com a tributação editável (`previa.tributacao`), a ficha não se corrige aqui: NCM e CEST mudam só na nota, pela Tributação (#847).
 */
export function useCorrecaoDaRecusa(previa: Previa) {
  const [comprador, setComprador] = useState<Comprador>(() => ({ ...previa.correcao.comprador }))
  const [moto, setMoto] = useState(previa.correcao.moto)
  const [ie, setIe] = useState<IeEmCorrecao>({
    indicador: previa.correcao.comprador.clienteIndicadorIe ?? '',
    numero: previa.correcao.comprador.clienteInscricaoEstadual ?? '',
  })
  // Moto sem ficha não se corrige aqui: a ficha nasce na conferência.
  const correcao = (): CorrecaoNf => ({
    comprador,
    ...(previa.ficha && !previa.tributacao ? { moto } : {}),
  })
  const correcaoIe = (): CorrecaoNf => ({
    ieComprador: { clienteIndicadorIe: ie.indicador || null, clienteInscricaoEstadual: ie.indicador === 'contribuinte' ? ie.numero : null },
  })
  return { comprador, setComprador, moto, setMoto, ie, setIe, correcao, correcaoIe }
}

/**
 * Tudo o que a recusa decide a partir da nota, da prévia e do que está sendo corrigido: a tela, o texto do "Por quê?", se pede DIFAL e
 * quando o reenvio fica à espera da administração. Uma conta só para a tela de hoje e para a recusa em abas.
 */
export function regrasDaRecusa({ nota, previa, podeAdministrar, comprador, ie, renave, difal }: {
  nota: NotaResumo
  previa: Previa
  podeAdministrar: boolean
  comprador: Comprador
  ie: IeEmCorrecao
  renave: DadosRenave | null
  difal: EntradaDifal
}) {
  // `previa.tributacao` é a chave `nf_tributacao_editavel` no grupo que emite: a recusa de CFOP, imposto, NCM e CEST abre a Tributação da nota.
  const comTributacaoEditavel = !!previa.tributacao
  const tela = telaDaRecusa(nota, previa.exigeRenave, comTributacaoEditavel)
  const bloqueada = tela.tipo === 'denegada_cliente' || tela.tipo === 'denegada_empresa' || tela.tipo === 'denegada'
  const n = nota.numero
  const porque = tela.tipo === 'duplicidade' && n
    ? `O número ${n} já foi usado em outra nota da empresa (em geral, uma nota emitida fora do MOVA, como no Bling).`
    : fraseDaRecusa(nota.motivoStatus, comTributacaoEditavel) ?? nota.motivoStatus ?? 'A SEFAZ não informou o motivo.'
  const faltamRenave = renave ? camposFaltando(renave).length : 0
  // A correção pode trocar a UF ou o indicador do comprador, e o DIFAL depende dos dois: recalcula com o que está na tela.
  const corrigido = compradorParaDifal({
    clienteEstado: comprador.clienteEstado,
    clienteIndicadorIe: tela.tipo === 'denegada_cliente' ? ie.indicador : comprador.clienteIndicadorIe,
  })
  const exigeDifal = previa.ufEmitente
    ? vendaExigeDifal({ ufEmitente: previa.ufEmitente, cliente: { indicadorIe: corrigido.indicadorIe, endereco: { uf: corrigido.uf } } })
    : previa.exigeDifal
  // O destino da nota com o comprador como está na tela: o padrão de CFOP e de ICMS da Tributação depende dele (#847).
  const interestadual = previa.ufEmitente
    ? ehInterestadual({ ufEmitente: previa.ufEmitente, cliente: { endereco: { uf: corrigido.uf } } })
    : previa.resumo?.interestadual ?? false
  // RENAVE, ano e DIFAL são da administração no reenvio: quem não administra não preenche (#535).
  const pedeDifal = podeAdministrar && exigeDifal && (tela.tipo === 'corrigir' || tela.tipo === 'denegada_cliente')
  const faltaDifal = pedeDifal && !difal.aliquotaInterna.trim()
  // Venda que pede RENAVE, ano ou DIFAL e quem não administra: não há campo para preencher, então o reenvio espera a administração.
  const vendedorSemCampos = !podeAdministrar && (exigeDifal || previa.nfAnoRevisao || previa.exigeRenave)
  const semQuemPreenche = vendedorSemCampos && (tela.tipo === 'corrigir' || tela.tipo === 'denegada_cliente')
  // Empresa, duplicidade e denegadas reenviam sem formulário de correção: o mesmo bloqueio vale para o botão.
  const reenviaSemCorrecao = tela.tipo === 'empresa' || tela.tipo === 'duplicidade' || tela.tipo === 'denegada_empresa' || tela.tipo === 'denegada'
  const corrigidos = emLista([
    // Nas abas o cartão do valor fica ao lado: "corrige a venda" pareceria levar o valor para a venda (#1037).
    comTributacaoEditavel ? `os dados do comprador na venda nº ${previa.vendaNumero}` : `a venda nº ${previa.vendaNumero}`,
    ...(previa.ficha && podeAdministrar && !comTributacaoEditavel ? ['a ficha fiscal da moto'] : []),
    ...(previa.exigeRenave && podeAdministrar ? ['os dados do veículo'] : []),
    ...(previa.nfAnoRevisao && !previa.exigeRenave && podeAdministrar ? ['o ano do veículo'] : []),
  ])
  const apontados = tela.tipo === 'corrigir' ? tela.abertos : []
  return {
    tela, bloqueada, n, porque, faltamRenave, exigeDifal, interestadual, pedeDifal, faltaDifal,
    vendedorSemCampos, semQuemPreenche, reenviaSemCorrecao, corrigidos, apontados,
  }
}
export type RegrasDaRecusa = ReturnType<typeof regrasDaRecusa>

type Props = {
  nota: NotaResumo
  previa: Previa
  pending: boolean
  /** Administração corrige NCM, CEST e o comprador; o vendedor corrige só a IE do comprador (#535). */
  podeAdministrar: boolean
  /** Erro da última correção (o envio em si volta como outro resultado). */
  erro: string | null
  /** A tributação editada só nesta nota (#842): não se muda aqui, mas o reenvio a leva junto. */
  tributacaoAlterada: MudancaDeCampo[]
  /** A prévia não foi relida ao mostrar esta recusa: o formulário tem o cadastro de antes, e salvar o regravaria (#991). Daqui sai o aviso. */
  cadastroSemReler: boolean
  /** Dados do veículo (ciclomotor) como estão no painel; o reenvio leva o que ficar aqui. */
  renave: DadosRenave | null
  renaveOrigem: OrigemRenave
  onRenave: (atualizar: (prev: DadosRenave) => DadosRenave) => void
  /** Ano da moto que não é ciclomotor, quando a opção do grupo está ligada (#439). */
  anoDaNota: AnoDaNota
  /** DIFAL digitado no painel. Quem pede é esta tela, pelo comprador como ele está sendo corrigido (#247). */
  difal: EntradaDifal
  onDifal: (atualizar: (prev: EntradaDifal) => EntradaDifal) => void
  /** O segundo argumento é o DIFAL, só quando a venda corrigida o exige. */
  onSalvarEReenviar: (c: CorrecaoNf, difal: EntradaDifal | null) => void
  /** Volta à conferência para emitir de novo, sem correção aqui. */
  onEmitirDeNovo: () => void
  onVoltar: () => void
  /** Quem edita, com valor ou pagamentos diferentes dos da venda: esta tela não os leva no pedido, então não emite (#1037). */
  notaDifereDaVenda: boolean
}

/**
 * Tela da nota recusada (#347). Um só padrão de texto: título simples, "Por quê?",
 * "E o número N?", "O que fazer" quando couber, e o código só em "Detalhes técnicos".
 * A correção grava no cadastro de origem e a nota é remontada dele.
 */
export function NfeRecusa({ nota, previa, pending, podeAdministrar, erro, cadastroSemReler, tributacaoAlterada, renave, renaveOrigem, onRenave, anoDaNota, difal, onDifal, onSalvarEReenviar, onEmitirDeNovo, onVoltar, notaDifereDaVenda }: Props) {
  const { comprador, setComprador, moto, setMoto, ie, setIe, correcao, correcaoIe } = useCorrecaoDaRecusa(previa)
  const regras = regrasDaRecusa({ nota, previa, podeAdministrar, comprador, ie, renave, difal })
  const { tela, n, faltamRenave, exigeDifal, pedeDifal, faltaDifal, vendedorSemCampos, semQuemPreenche, reenviaSemCorrecao, corrigidos, apontados } = regras
  const [abertos, setAbertos] = useState<GrupoCorrecao[]>(tela.tipo === 'corrigir' ? tela.abertos : [])
  const reenviar = (c: CorrecaoNf) => onSalvarEReenviar(c, pedeDifal ? difal : null)
  const travaDoValor = notaDifereDaVenda && (tela.tipo === 'corrigir' || tela.tipo === 'denegada_cliente')
  const descritoPelaTrava = travaDoValor ? ID_DO_VALOR_DIFERENTE : undefined

  return (
    <div className="space-y-4 py-2">
      <CabecalhoDaRecusa regras={regras} vendaNumero={previa.vendaNumero} />

      {tela.tipo === 'corrigir' && (
        <>
          <Grupo
            titulo="Cliente"
            resumo={`${comprador.clienteNome} · ${formatarCpfCnpj(comprador.clienteCpf)}`}
            apontado={apontados.includes('comprador')}
            aberto={abertos.includes('comprador')}
            onAbrir={() => setAbertos(a => [...a, 'comprador'])}
          >
            <CamposComprador valor={comprador} onChange={patch => setComprador(prev => ({ ...prev, ...patch }))} podeAdministrar={podeAdministrar} />
          </Grupo>
          {previa.ficha && (
            <Grupo
              titulo="Moto"
              resumo={`NCM ${moto.ncm || 'vazio'} · CEST ${moto.cest || 'vazio'}`}
              apontado={apontados.includes('moto')}
              aberto={abertos.includes('moto')}
              onAbrir={() => setAbertos(a => [...a, 'moto'])}
            >
              {/* NCM e CEST são do cadastro do produto: quem não é administração só lê (a confirmar com o Luis, #535). */}
              <fieldset disabled={!podeAdministrar} className="contents">
                <Campo id="corr-ncm" rotulo="NCM" valor={moto.ncm} onChange={v => setMoto(m => ({ ...m, ncm: v }))} inputMode="numeric" />
                <Campo id="corr-cest" rotulo="CEST" valor={moto.cest} onChange={v => setMoto(m => ({ ...m, cest: v }))} inputMode="numeric" />
              </fieldset>
            </Grupo>
          )}
          {previa.exigeRenave && renave && podeAdministrar && (
            <Grupo
              titulo="Veículo"
              resumo={`Tipo ${renave.tipoVeiculo || 'vazio'} · Combustível ${renave.tipoCombustivel || 'vazio'}${faltamRenave ? ` · faltam ${faltamRenave}` : ''}`}
              apontado={apontados.includes('veiculo')}
              aberto={abertos.includes('veiculo')}
              onAbrir={() => setAbertos(a => [...a, 'veiculo'])}
            >
              <div className="col-span-2"><RenaveForm dados={renave} origem={renaveOrigem} onChange={onRenave} /></div>
            </Grupo>
          )}
          {previa.nfAnoRevisao && !previa.exigeRenave && podeAdministrar && (
            <div className="rounded-md border border-border p-3"><AnoDaMotoForm anoDaNota={anoDaNota} /></div>
          )}
          {!podeAdministrar && (previa.exigeRenave || previa.nfAnoRevisao || exigeDifal) && (
            <p className="border-l-2 border-border pl-2.5 text-sm text-muted-foreground">
              {MENSAGEM_ANO_DA_ADMINISTRACAO}
            </p>
          )}
          <OQueFazerDaRecusa tela={tela} nota={nota} previa={previa} />
          <p className="border-l-2 border-border pl-2.5 text-sm text-muted-foreground">
            Salvar corrige também {corrigidos}.
          </p>
          {podeAdministrar && faltamRenave > 0 && (
            <p className="border-l-2 border-l-destructive pl-2.5 text-sm text-destructive">
              {faltamRenave === 1 ? 'Falta 1 campo' : `Faltam ${faltamRenave} campos`} nos dados do veículo. Abra o grupo Veículo e preencha.
            </p>
          )}
        </>
      )}

      {tela.tipo !== 'corrigir' && <OQueFazerDaRecusa tela={tela} nota={nota} previa={previa} />}

      {tela.tipo === 'denegada_cliente' && (
        <IeDoCliente comprador={comprador} ie={ie} onChange={setIe} />
      )}

      {pedeDifal && <DifalForm dados={difal} onChange={onDifal} />}

      {/* O aviso sai da trava na hora de mostrar: desligá-la o apaga, sem estado próprio para limpar. */}
      {cadastroSemReler && <AvisoSemReleitura />}
      {erro && <p role="alert" className="border-l-2 border-l-destructive pl-3 text-sm text-destructive">{erro}</p>}

      <DetalhesTecnicosDaRecusa motivo={nota.motivoStatus} />

      {vendedorSemCampos && tela.tipo !== 'corrigir' && (
        <p className="border-l-2 border-border pl-2.5 text-sm text-muted-foreground">{MENSAGEM_ANO_DA_ADMINISTRACAO}</p>
      )}
      <CartaoDaTributacaoNoReenvio mudancas={tributacaoAlterada} />
      <div className="space-y-2">
        {travaDoValor && (
          <div id={ID_DO_VALOR_DIFERENTE} className="space-y-1 border-l-2 border-l-destructive pl-2.5 text-sm text-destructive">
            <p>Esta nota tem valor ou pagamentos diferentes dos da venda, e daqui sairia com os da venda. Não mude o valor da venda.</p>
            {previa.pendencias.length > 0 && (
              <>
                <p>O que falta na venda:</p>
                <ul className="list-disc space-y-0.5 pl-5">{previa.pendencias.map(p => <li key={p}>{p}</li>)}</ul>
              </>
            )}
            <p>{previa.pendencias.length > 0 ? 'Corrija em Vendas, Editar, e abra a nota de novo.' : 'Feche e abra a nota de novo.'}</p>
          </div>
        )}
        {tela.tipo === 'corrigir' && (
          <>
            <Button onClick={() => reenviar(correcao())} disabled={pending || (podeAdministrar && (faltamRenave > 0 || anoDaNota.falta)) || faltaDifal || semQuemPreenche || cadastroSemReler || travaDoValor} aria-describedby={descritoPelaTrava} wrap className="min-h-11 w-full">Salvar e reenviar{n ? ` nº ${n}` : ''}</Button>
            <Button variant="outline" onClick={onVoltar} className="h-11 w-full">Fechar</Button>
          </>
        )}
        {tela.tipo === 'denegada_cliente' && (
          <>
            <Button onClick={() => reenviar(correcaoIe())} disabled={pending || !ie.indicador || faltaDifal || semQuemPreenche || cadastroSemReler || travaDoValor} aria-describedby={descritoPelaTrava} wrap className="min-h-11 w-full">Salvar e emitir a nova nota</Button>
            <Button variant="outline" onClick={onVoltar} className="h-11 w-full">Fechar</Button>
          </>
        )}
        {reenviaSemCorrecao && (
          <>
            <Button onClick={onEmitirDeNovo} disabled={pending || vendedorSemCampos} className="h-11 w-full">
              {tela.tipo === 'empresa' || tela.tipo === 'duplicidade' ? `Reenviar${n ? ` nº ${n}` : ''}` : 'Emitir a nova nota'}
            </Button>
            <Button variant="outline" onClick={onVoltar} className="h-11 w-full">Fechar</Button>
          </>
        )}
      </div>
    </div>
  )
}

const ID_DO_VALOR_DIFERENTE = 'recusa-valor-diferente'

/** O título da recusa e as duas caixas de texto (o motivo e o número da nota). */
export function CabecalhoDaRecusa({ regras: { tela, bloqueada, n, porque }, vendaNumero, tituloRef }: {
  regras: RegrasDaRecusa
  vendaNumero: number
  /** Dá ao título um `tabindex=-1` para a recusa em abas levar o foco até ele (o leitor de tela lê a faixa de cima). */
  tituloRef?: React.Ref<HTMLParagraphElement>
}) {
  return (
    <>
      <div className="flex items-center gap-3">
        <span className={cn(
          'flex size-9 shrink-0 items-center justify-center rounded-full text-lg font-bold',
          bloqueada ? 'bg-warning/10 text-warning' : 'bg-destructive/10 text-destructive',
        )}>!</span>
        <div>
          <p ref={tituloRef} tabIndex={tituloRef ? -1 : undefined} className="text-lg font-semibold focus:outline-none">{bloqueada ? 'A SEFAZ bloqueou esta nota' : 'A SEFAZ recusou esta nota'}</p>
          <p className="text-sm text-muted-foreground">{n ? `Nota nº ${n} · ` : ''}venda nº {vendaNumero}</p>
        </div>
      </div>

      <div className={cn('space-y-2 rounded-lg px-3.5 py-3 text-sm leading-relaxed', bloqueada ? 'bg-warning/10' : 'bg-destructive/10')}>
        <p className="wrap-anywhere"><b>Por quê?</b> {porque}</p>
        {n && (
          <p>
            <b>E o número {n}?</b>{' '}
            {bloqueada
              ? 'Fica bloqueado e não volta. A nova nota sai com outro número. Isso é normal.'
              : tela.tipo === 'duplicidade'
                ? `Já é de outra nota. Acertar a numeração vale para as próximas; no reenvio, esta pode continuar com o nº ${n}.`
              : tela.tipo === 'corrigir'
                ? `Continua o mesmo. Corrija abaixo e reenvie: a nota sai de novo com o nº ${n}.`
                : `Continua o mesmo. Depois da correção, a nota sai de novo com o nº ${n}.`}
          </p>
        )}
      </div>
    </>
  )
}

/** Os passos das recusas que não se corrigem no cadastro da venda: configuração da empresa, número repetido e IE da empresa denegada. */
export function OQueFazerDaRecusa({ tela, nota, previa }: { tela: RegrasDaRecusa['tela']; nota: NotaResumo; previa: Previa }) {
  if (tela.tipo === 'corrigir') return tela.empresa ? <OQueFazerEmpresa podeConfigurar={previa.podeConfigurarFiscal} /> : null
  if (tela.tipo === 'empresa') return <OQueFazerEmpresa podeConfigurar={previa.podeConfigurarFiscal} />
  if (tela.tipo === 'duplicidade') {
    // Sem número sugerido: o MOVA não vê as notas emitidas fora dele (Bling), e "maior número nosso + 1" poderia repetir a recusa.
    // Nenhum passo promete que gravar resolve esta nota: o reenvio mantém o número dela (a numeração nova vale para as próximas).
    return (
      <div className="space-y-2">
        <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">O que fazer</p>
        {previa.podeGravarNumeracao && previa.avisoEmissor && <p className="text-sm">{previa.avisoEmissor}, que comprou a moto.</p>}
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          {previa.podeGravarNumeracao ? (
            <>
              <li>Em <Link href="/admin/notas-fiscais" className="text-primary-text underline">Admin › Notas fiscais</Link>, abra o CNPJ que emite esta nota e vá até Numeração da NF-e, em {NOME_DO_AMBIENTE[ambienteDaNg(nota.ambiente)]}.</li>
              <li>Grave o número seguinte ao da última nota emitida pela empresa nesta série, somando as do MOVA e as de outro sistema, como o Bling.</li>
              <li>Depois, volte aqui e reenvie.</li>
              <li>Se voltar a mesma recusa, peça à Nota Gateway para acertar o número desta nota.</li>
            </>
          ) : (
            <>
              <li>Peça a um Admin Geral para acertar a numeração da NF-e em Admin › Notas fiscais.</li>
              <li>Depois, volte aqui e reenvie.</li>
              <li>Se voltar a mesma recusa, avise o Admin Geral: ele precisa pedir à Nota Gateway para acertar o número desta nota.</li>
            </>
          )}
        </ol>
      </div>
    )
  }
  if (tela.tipo === 'denegada_empresa') {
    return (
      <div className="space-y-2">
        <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">O que fazer</p>
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          <li>Consulte a Inscrição Estadual da empresa no SINTEGRA.</li>
          <li>Regularize com a SEFAZ (em geral, pelo contador).</li>
          {previa.podeConfigurarFiscal
            ? <li>Confira a configuração em <Link href="/admin/notas-fiscais" className="text-primary-text underline">Admin › Notas fiscais</Link>.</li>
            : <li>Peça a um Admin Geral ou Sócio para conferir a configuração fiscal.</li>}
          <li>Depois, volte aqui e emita a nova nota.</li>
        </ol>
      </div>
    )
  }
  return null
}

export function DetalhesTecnicosDaRecusa({ motivo }: { motivo: string | null }) {
  return (
    <details className="text-xs text-muted-foreground">
      <summary className="cursor-pointer">Detalhes técnicos</summary>
      <p className="mt-1 whitespace-pre-line wrap-anywhere">{motivo ?? 'Sem motivo informado.'}</p>
    </details>
  )
}

/** A frase da trava `cadastroSemReler` (#991): a tela de hoje e a recusa em abas mostram a mesma, derivada da prop, sem estado próprio. */
export function AvisoSemReleitura() {
  return (
    <p role="alert" className="border-l-2 border-l-destructive pl-3 text-sm text-destructive">
      A nota voltou recusada, mas a tela não conseguiu reler o cadastro corrigido. Feche e abra a nota antes de corrigir de novo.
    </p>
  )
}

/** A tributação editada só nesta nota (#842): não se muda na recusa, mas o reenvio a leva junto. */
export function CartaoDaTributacaoNoReenvio({ mudancas }: { mudancas: MudancaDeCampo[] }) {
  if (mudancas.length === 0) return null
  return (
    <div role="group" aria-label="Tributação alterada nesta nota" className="rounded-lg border border-warning/45 bg-warning/5 p-3 text-sm">
      <p className="font-medium">Tributação alterada nesta nota, vai junto no reenvio</p>
      {mudancas.map(m => (
        <p key={m.campo} className="pt-2 wrap-anywhere"><span className="text-muted-foreground">{m.rotulo}:</span> {m.preenchido ? <b>{m.para}</b> : <DePara de={m.de} para={m.para} />}</p>
      ))}
    </div>
  )
}

export function Grupo({ titulo, resumo, apontado, aberto, onAbrir, children }: {
  titulo: string; resumo: string; apontado: boolean; aberto: boolean; onAbrir: () => void; children: React.ReactNode
}) {
  return (
    <div className={cn('rounded-lg border', apontado ? 'border-primary' : 'border-border')}>
      {aberto ? (
        <>
          <p className="flex items-center gap-2 px-3 py-2.5 text-sm font-semibold">
            {titulo}
            {apontado && <SeloCorrigirAqui />}
          </p>
          <div className="grid grid-cols-2 gap-2.5 px-3 pb-3">{children}</div>
        </>
      ) : (
        <button type="button" onClick={onAbrir} className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm">
          <span className="font-semibold">{titulo}</span>
          <span className="min-w-0 flex-1 truncate text-right text-muted-foreground">{resumo}</span>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
        </button>
      )}
    </div>
  )
}

export function Campo({ id, rotulo, valor, onChange, inteiro, inputMode, descritoPor }: {
  id: string; rotulo: string; valor: string | null | undefined; onChange: (v: string) => void
  inteiro?: boolean; inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode']
  /** Id da dica que descreve o campo para o leitor de tela. */
  descritoPor?: string
}) {
  return (
    <div className={cn('space-y-1', inteiro && 'col-span-2')}>
      <Label htmlFor={id} className="text-muted-foreground">{rotulo}</Label>
      <Input id={id} value={valor ?? ''} onChange={e => onChange(e.target.value)} inputMode={inputMode} aria-describedby={descritoPor} className="h-10" />
    </div>
  )
}

export const ID_DA_DICA_DA_IE = 'corr-ie-dica'

/**
 * Quem não é administração corrige só a IE do comprador: o resto do cadastro fica só para leitura (a confirmar com o Luis, #535).
 * `dicaDaIe`: a SEFAZ apontou a IE do cliente (210, 728, 690); a frase fica vermelha sob o campo e descreve a IE, até ela mudar.
 */
export function CamposComprador({ valor: v, onChange, podeAdministrar, dicaDaIe }: {
  valor: Comprador; onChange: (patch: Partial<Comprador>) => void; podeAdministrar: boolean; dicaDaIe?: string | null
}) {
  const juridica = tipoPessoaDoDocumento(v.clienteCpf) === 'juridica'
  const descritoPor = dicaDaIe ? ID_DA_DICA_DA_IE : undefined
  return (
    <>
      <fieldset disabled={!podeAdministrar} className="contents">
        <Campo id="corr-doc" rotulo="CPF ou CNPJ" valor={v.clienteCpf} onChange={x => onChange({ clienteCpf: x })} inteiro inputMode="numeric" />
        <Campo id="corr-nome" rotulo="Nome" valor={v.clienteNome} onChange={x => onChange({ clienteNome: x })} inteiro />
        <Campo id="corr-cep" rotulo="CEP" valor={v.clienteCep} onChange={x => onChange({ clienteCep: x })} inputMode="numeric" />
        <Campo id="corr-numero" rotulo="Número" valor={v.clienteNumero} onChange={x => onChange({ clienteNumero: x })} />
        <Campo id="corr-rua" rotulo="Rua" valor={v.clienteLogradouro} onChange={x => onChange({ clienteLogradouro: x })} inteiro />
        <Campo id="corr-bairro" rotulo="Bairro" valor={v.clienteBairro} onChange={x => onChange({ clienteBairro: x })} />
        <Campo id="corr-complemento" rotulo="Complemento" valor={v.clienteComplemento} onChange={x => onChange({ clienteComplemento: x })} />
        <Campo id="corr-cidade" rotulo="Cidade" valor={v.clienteCidade} onChange={x => onChange({ clienteCidade: x })} />
        <Campo id="corr-uf" rotulo="UF" valor={v.clienteEstado} onChange={x => onChange({ clienteEstado: x.toUpperCase().slice(0, 2) })} />
      </fieldset>
      {juridica && (
        <>
          <div className="space-y-1">
            <Label htmlFor="corr-ind-ie" className="text-muted-foreground">Inscrição Estadual</Label>
            {/* <select> nativo: o Select do design system mostra o valor cru quando difere do texto. */}
            <select
              id="corr-ind-ie"
              value={v.clienteIndicadorIe ?? 'nao_contribuinte'}
              onChange={e => onChange({ clienteIndicadorIe: e.target.value })}
              aria-describedby={descritoPor}
              className="h-10 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm"
            >
              <option value="contribuinte">Tem</option>
              <option value="nao_contribuinte">Não tem</option>
              <option value="isento">É isento</option>
            </select>
          </div>
          {v.clienteIndicadorIe === 'contribuinte' && (
            <Campo id="corr-ie" rotulo="Número da IE" valor={v.clienteInscricaoEstadual} onChange={x => onChange({ clienteInscricaoEstadual: x })} inputMode="numeric" descritoPor={descritoPor} />
          )}
          {dicaDaIe && <p id={ID_DA_DICA_DA_IE} className="col-span-2 border-l-2 border-l-destructive pl-2.5 text-sm text-destructive">{dicaDaIe}</p>}
        </>
      )}
    </>
  )
}

export function IeDoCliente({ comprador, ie, onChange }: {
  comprador: Comprador
  ie: IeEmCorrecao
  onChange: (ie: IeEmCorrecao) => void
}) {
  const opcoes: [string, string, string | null][] = [
    ['contribuinte', 'Sim', 'Informe a inscrição correta abaixo'],
    ['nao_contribuinte', 'Não tem', 'Cliente consumidor final'],
    ['isento', 'É isento', null],
  ]
  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-border px-3 py-2.5">
        <p className="text-sm font-semibold">{comprador.clienteNome}</p>
        <p className="text-sm text-muted-foreground">CNPJ {formatarCpfCnpj(comprador.clienteCpf)}</p>
      </div>
      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm font-semibold">O cliente tem Inscrição Estadual?</legend>
        {opcoes.map(([valor, rotulo, dica]) => (
          <label
            key={valor}
            className={cn(
              'flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2.5 text-sm',
              ie.indicador === valor ? 'border-primary bg-primary/10' : 'border-border',
            )}
          >
            <input
              type="radio"
              name="corr-ie-indicador"
              value={valor}
              checked={ie.indicador === valor}
              onChange={() => onChange({ ...ie, indicador: valor })}
              className="size-4 accent-primary"
            />
            <span>{rotulo}{dica && <span className="block text-xs text-muted-foreground">{dica}</span>}</span>
          </label>
        ))}
      </fieldset>
      {ie.indicador === 'contribuinte' && (
        <div className="space-y-1">
          <Label htmlFor="corr-ie-numero" className="text-muted-foreground">Inscrição Estadual</Label>
          <Input id="corr-ie-numero" value={ie.numero} onChange={e => onChange({ ...ie, numero: e.target.value })} inputMode="numeric" className="h-10" />
          <p className="text-xs text-muted-foreground">Confira com o cliente antes de salvar.</p>
        </div>
      )}
    </div>
  )
}

function OQueFazerEmpresa({ podeConfigurar }: { podeConfigurar: boolean }) {
  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">O que fazer</p>
      <ol className="list-decimal space-y-1 pl-5 text-sm">
        {podeConfigurar ? (
          <li>Corrija em <Link href="/admin/notas-fiscais" className="text-primary-text underline">Admin › Notas fiscais</Link> (configuração fiscal do grupo).</li>
        ) : (
          <>
            <li>Isso se corrige na configuração fiscal da empresa, não na venda.</li>
            <li>Peça a um Admin Geral ou Sócio para corrigir.</li>
          </>
        )}
        <li>Depois, volte aqui e reenvie.</li>
      </ol>
    </div>
  )
}
