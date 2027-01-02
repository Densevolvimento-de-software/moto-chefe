'use client'
import { useEffect, useRef, useState } from 'react'
import { Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { iguais, MENSAGEM_ANO_DA_ADMINISTRACAO } from '@/lib/nf-saida-vendedor'
import { tipoPessoaDoDocumento } from '@/lib/documento'
import { campoDaRecusa, recusaApontaIeDoCliente, type GrupoCorrecao } from '@/lib/notagateway/recusa'
import type { CorrecaoNf } from '@/lib/notagateway/correcao'
import type { EntradaDifal } from '@/lib/notagateway/difal'
import type { EdicaoGuardada } from '@/lib/notagateway/valores-da-nota'
import type { DadosRenave, OrigemRenave } from '@/lib/notagateway/veiculo'
import type { NotaResumo } from '../../vendas/nfe-propria-actions'
import {
  brl, ConferenciaEmAbas, ID_DO_MOTIVO, motivoDeNaoEmitir, nomeDaAba, type AbaId, type Faltas, type PropsDaConferencia,
} from './conferencia-em-abas'
import {
  AvisoSemReleitura, CabecalhoDaRecusa, CamposComprador, CartaoDaTributacaoNoReenvio, DetalhesTecnicosDaRecusa, Grupo, IeDoCliente, OQueFazerDaRecusa,
  regrasDaRecusa, useCorrecaoDaRecusa, type Previa,
} from './nfe-recusa'
import { AnoDaMotoForm, type AnoDaNota } from './ano-da-moto-form'
import { RenaveForm } from './renave-form'
import { lerRascunho, rotulosAPreencher, rotulosDosErros } from './rascunho-tributacao'

/** O que a conferência em abas já monta para a nota. A recusa o reaproveita; só o que a correção pede (DIFAL, veículo, rodapé) ela refaz. */
export type BaseDasAbas = Omit<
  PropsDaConferencia,
  'difal' | 'veiculo' | 'somenteLeitura' | 'pedeAdministracao' | 'conferiComo' | 'conferido' | 'onConferido' | 'faltas' | 'motivo' | 'historico' | 'outrasFormas' | 'erro' | 'acao' | 'recusa'
>

type Props = {
  nota: NotaResumo
  previa: Previa
  base: BaseDasAbas
  pending: boolean
  /** Erro da última correção (o envio em si volta como outro resultado). */
  erro: string | null
  /** A prévia não foi relida ao mostrar esta recusa: o formulário tem o cadastro de antes, e salvar o regravaria (#991). Daqui sai o aviso. */
  cadastroSemReler: boolean
  /** Dados do veículo (ciclomotor) como estão no painel; o reenvio leva o que ficar aqui. */
  renave: DadosRenave | null
  renaveOrigem: OrigemRenave
  onRenave: (atualizar: (prev: DadosRenave) => DadosRenave) => void
  anoDaNota: AnoDaNota
  /** DIFAL digitado no painel. Quem pede é esta tela, pelo comprador como ele está sendo corrigido (#247). */
  difal: EntradaDifal
  onDifal: (atualizar: (prev: EntradaDifal) => EntradaDifal) => void
  /** Tentativas anteriores da venda, como na conferência. */
  historico: React.ReactNode
  /** O segundo argumento é o DIFAL, só quando a venda corrigida o exige; o terceiro, o que esta tela mostra de diferente na nota (nada, sem mudança). */
  onSalvarEReenviar: (c: CorrecaoNf, difal: EntradaDifal | null, edicao?: EdicaoGuardada) => void
  /** Volta à conferência para emitir de novo, sem correção aqui. */
  onEmitirDeNovo: () => void
}

const mudouAlgum = (atual: object, original: object) => {
  const a = atual as Record<string, unknown>
  const o = original as Record<string, unknown>
  return [...new Set([...Object.keys(a), ...Object.keys(o)])].some(campo => !iguais(a[campo], o[campo]))
}

/**
 * Nota recusada com a chave `nf_tributacao_editavel` ligada (#842, PR3c): a mesma conferência em abas, com a faixa do motivo no alto,
 * o que corrigir dentro da aba a que pertence e "Salvar e reenviar" no rodapé. A conta da recusa é a de `NfeRecusa` (`regrasDaRecusa`);
 * esta tela só a mostra em abas. CFOP, imposto, NCM e CEST se corrigem na própria Tributação da nota (#847), pelo mesmo rascunho da
 * conferência; a ficha da moto não muda por aqui.
 */
export function RecusaEmAbas({
  nota, previa, base, pending, erro, cadastroSemReler, renave, renaveOrigem, onRenave, anoDaNota, difal, onDifal, historico, onSalvarEReenviar, onEmitirDeNovo,
}: Props) {
  const { podeAdministrar } = base
  const { comprador, setComprador, ie, setIe, correcao, correcaoIe } = useCorrecaoDaRecusa(previa)
  const regras = regrasDaRecusa({ nota, previa, podeAdministrar, comprador, ie, renave, difal })
  const { tela, n, faltamRenave, exigeDifal, interestadual, pedeDifal, faltaDifal, vendedorSemCampos, corrigidos, apontados } = regras

  // Uma leitura só da tributação alimenta a aba, o cartão e o envio: o padrão é o do destino do comprador como está na tela (a UF pode
  // mudar na correção), e o que a aba mostra é o que a nota leva. O servidor refaz o padrão com o comprador gravado, e os dois concordam.
  const padrao = base.tributacao.padraoPorDestino[interestadual ? 'interestadual' : 'interno']
  const leitura = lerRascunho(base.edicao.digitado, padrao, { exigeDifal, semRegra: base.tributacao.semRegra })
  const abas: BaseDasAbas = {
    ...base,
    resumo: { ...base.resumo, interestadual },
    tributacao: { ...base.tributacao, padrao },
    edicao: { ...base.edicao, leitura },
  }
  const [abertos, setAbertos] = useState<GrupoCorrecao[]>(tela.tipo === 'corrigir' ? tela.abertos : [])
  const abrir = (grupo: GrupoCorrecao) => setAbertos(a => [...a, grupo])

  // O foco vai ao título da faixa quando a recusa aparece: ao abrir a janela e ao voltar recusada do Emitir (o botão sumiu no "Enviando",
  // e sem isto o foco cairia no corpo da página). Não vai a um campo: no celular o teclado abriria e cobriria a faixa.
  const titulo = useRef<HTMLParagraphElement>(null)
  useEffect(() => { titulo.current?.focus() }, [])

  // A marca da aba some quando a pessoa muda um campo do grupo que a SEFAZ apontou (P4). O que trava o botão (RENAVE, DIFAL, ano) tem
  // a marca própria, que fica até resolver.
  const original = previa.correcao
  const compradorMudou = mudouAlgum(comprador, original.comprador)
  // A tributação mudou quando o que a nota leva (o padrão do destino com a edição por cima) difere do que foi na tentativa recusada.
  const naNota = { ...padrao, ...leitura.conferida }
  const [naNotaEnviada] = useState(naNota)
  const tributacaoMudou = mudouAlgum(naNota, naNotaEnviada)
  // O RENAVE do painel sobrevive ao reenvio: a releitura da prévia (#991) troca só a `previa`, não ele, e `previa.renave` é o que o servidor leu,
  // não o que foi enviado. Comparar com ela não mede o que mudou desde a tentativa recusada.
  // Esta tela remonta a cada recusa nova, então o que o painel tinha ao montar é o que foi enviado na tentativa que a SEFAZ acabou de recusar.
  const [renaveEnviado] = useState(renave)
  const veiculoMudou = !!renave && !!renaveEnviado && mudouAlgum(renave, renaveEnviado)
  const ieMudou = mudouAlgum(
    { indicador: ie.indicador, numero: ie.numero },
    { indicador: original.comprador.clienteIndicadorIe ?? '', numero: original.comprador.clienteInscricaoEstadual ?? '' },
  )
  const apontadas: AbaId[] = []
  if (tela.tipo === 'corrigir') {
    if (apontados.includes('comprador') && !compradorMudou) apontadas.push('comprador')
    if ((apontados.includes('tributacao') && !tributacaoMudou) || (apontados.includes('veiculo') && !veiculoMudou)) apontadas.push('moto')
  } else if (tela.tipo === 'denegada_cliente' && !ieMudou) {
    apontadas.push('comprador')
  }
  const abaInicial: AbaId = tela.tipo === 'denegada_cliente' || (tela.tipo === 'corrigir' && apontados.includes('comprador'))
    ? 'comprador'
    : tela.tipo === 'corrigir' && (apontados.includes('tributacao') || apontados.includes('veiculo')) ? 'moto' : 'venda'

  // A IE que a SEFAZ recusou ganha a dica no campo até a pessoa mudá-la (códigos 210, 728 e 690).
  const ieDoComprador = (c: typeof comprador) => ({ indicador: c.clienteIndicadorIe, numero: c.clienteInscricaoEstadual })
  const compradorPj = tipoPessoaDoDocumento(comprador.clienteCpf) === 'juridica'
  const dicaDaIe = recusaApontaIeDoCliente(nota.motivoStatus) && !mudouAlgum(ieDoComprador(comprador), ieDoComprador(original.comprador)) && compradorPj
    ? 'A SEFAZ recusou esta IE. Confira com o cliente.'
    : null
  // O vendedor só mexe na IE do comprador de PJ e responde a IE da denegada; tributação e veículo são da administração (#535).
  // Para o grupo que ele não edita a faixa não oferece "Corrigir em ...": o botão não teria campo para onde levar o foco.
  const temCampo = (aba: AbaId) => podeAdministrar || tela.tipo === 'denegada_cliente' || (aba === 'comprador' && compradorPj)
  const comCampo = apontadas.filter(temCampo)
  const semCampo = apontadas.some(aba => !temCampo(aba))

  // Mesmos bloqueios da tela de hoje: RENAVE e ano são da administração, o DIFAL espera a alíquota, e quem não administra espera por ela.
  // A tributação com campo inválido trava só o reenvio que a leva; "Reenviar" volta à conferência, que a confere de novo.
  const reenviaACorrecao = tela.tipo === 'corrigir' || tela.tipo === 'denegada_cliente'
  const faltas: Faltas = {
    veiculo: tela.tipo === 'corrigir' && podeAdministrar ? faltamRenave : 0, valores: reenviaACorrecao ? base.valores.leitura.erro : null,
    tributacao: reenviaACorrecao ? rotulosDosErros(leitura) : [], aPreencher: reenviaACorrecao ? rotulosAPreencher(leitura) : [], entrega: false, difal: faltaDifal,
    ano: tela.tipo === 'corrigir' && podeAdministrar && anoDaNota.falta,
    administracao: vendedorSemCampos, observacao: null,
  }
  const motivo = motivoDeNaoEmitir(faltas, true, nomeDaAba('moto'))
    ?? (tela.tipo === 'denegada_cliente' && !ie.indicador ? 'Diga se o cliente tem Inscrição Estadual.' : null)

  const { envio, valor } = base.valores.leitura
  const edicao = envio ? { ...leitura.edicao, valores: envio } : leitura.edicao
  const reenviar = (c: CorrecaoNf) => onSalvarEReenviar(c, pedeDifal ? difal : null, edicao)
  // Quem reenvia daqui vê o valor com que a nota vai.
  const comOValor = (texto: string) => (valor > 0 ? `${texto} · ${brl(valor)}` : texto)
  // Como na tela de hoje, a trava vale só para o botão que regrava o cadastro: "Reenviar" e "Emitir a nova nota" voltam à conferência, que relê.
  const travaOReenvio = cadastroSemReler && (tela.tipo === 'corrigir' || tela.tipo === 'denegada_cliente')
  const [rotulo, aoClicar] = tela.tipo === 'corrigir'
    ? [comOValor(`Salvar e reenviar${n ? ` nº ${n}` : ''}`), () => reenviar(correcao())]
    : tela.tipo === 'denegada_cliente'
      ? [comOValor('Salvar e emitir a nova nota'), () => reenviar(correcaoIe())]
      : [tela.tipo === 'empresa' || tela.tipo === 'duplicidade' ? `Reenviar${n ? ` nº ${n}` : ''}` : 'Emitir a nova nota', onEmitirDeNovo]

  const faixa = (irParaCampo: (aba: AbaId) => void) => (
    <div role="alert" aria-label="Recusa da nota" className="space-y-3 border-b border-border py-4">
      <CabecalhoDaRecusa regras={regras} vendaNumero={previa.vendaNumero} tituloRef={titulo} />
      <OQueFazerDaRecusa tela={tela} nota={nota} previa={previa} />
      {apontadas.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {comCampo.map(aba => (
            <Button key={aba} type="button" variant="outline" wrap className="min-h-11" onClick={() => irParaCampo(aba)}>Corrigir em {nomeDaAba(aba)}</Button>
          ))}
          {semCampo && <p className="text-sm text-muted-foreground">Para corrigir, peça à administração.</p>}
        </div>
      )}
      <DetalhesTecnicosDaRecusa motivo={nota.motivoStatus} />
    </div>
  )

  const extra: Partial<Record<AbaId, React.ReactNode>> = {
    comprador: tela.tipo === 'corrigir'
      ? (
        <div className="grid grid-cols-2 gap-2.5">
          <CamposComprador valor={comprador} onChange={patch => setComprador(prev => ({ ...prev, ...patch }))} podeAdministrar={podeAdministrar} dicaDaIe={dicaDaIe} />
        </div>
      )
      : tela.tipo === 'denegada_cliente' ? <IeDoCliente comprador={comprador} ie={ie} onChange={setIe} /> : undefined,
    moto: (
      <>
        {tela.tipo === 'corrigir' && previa.exigeRenave && renave && podeAdministrar && (
          <div className="pt-3">
            <Grupo
              titulo="Veículo"
              resumo={`Tipo ${renave.tipoVeiculo || 'vazio'} · Combustível ${renave.tipoCombustivel || 'vazio'}${faltamRenave ? ` · faltam ${faltamRenave}` : ''}`}
              apontado={apontados.includes('veiculo')}
              aberto={abertos.includes('veiculo')}
              onAbrir={() => abrir('veiculo')}
            >
              <div className="col-span-2"><RenaveForm dados={renave} origem={renaveOrigem} onChange={onRenave} /></div>
            </Grupo>
          </div>
        )}
        {tela.tipo === 'corrigir' && previa.nfAnoRevisao && !previa.exigeRenave && podeAdministrar && (
          <div className="mt-3 rounded-md border border-border p-3"><AnoDaMotoForm anoDaNota={anoDaNota} /></div>
        )}
        {vendedorSemCampos && (
          <p className="mt-3 border-l-2 border-border pl-2.5 text-sm text-muted-foreground">{MENSAGEM_ANO_DA_ADMINISTRACAO}</p>
        )}
      </>
    ),
  }

  return (
    <div className="flex min-h-full flex-col gap-4">
      <ConferenciaEmAbas
        {...abas}
        somenteLeitura={false} pedeAdministracao={!podeAdministrar} veiculo={null}
        difal={exigeDifal ? { dados: difal, onChange: onDifal } : null}
        conferiComo={null} conferido onConferido={() => {}} faltas={faltas} motivo={motivo}
        historico={historico}
        erro={cadastroSemReler || erro ? (
          <>
            {cadastroSemReler && <AvisoSemReleitura />}
            {erro && <p role="alert" className="border-l-2 border-l-destructive pl-3 text-sm text-destructive">{erro}</p>}
          </>
        ) : null}
        acao={(
          <Button onClick={aoClicar} disabled={pending || motivo != null || travaOReenvio} wrap aria-describedby={ID_DO_MOTIVO} className="min-h-12 flex-1 gap-2 text-base">
            <Send className="size-4" />
            {rotulo}
          </Button>
        )}
        recusa={{
          faixa, abaInicial, apontadas, extra,
          tributacao: { apontada: apontados.includes('tributacao') && !tributacaoMudou, campo: campoDaRecusa(nota.motivoStatus) },
          // O reenvio do vendedor não leva a tributação (o servidor reaplica a guardada, #846): o cartão é de quem a manda.
          cartao: podeAdministrar ? <CartaoDaTributacaoNoReenvio mudancas={leitura.mudados} /> : null,
          rodape: tela.tipo === 'corrigir'
            ? <p className="border-l-2 border-border pl-2.5 text-sm text-muted-foreground">Salvar corrige também {corrigidos}.</p>
            : null,
          difalSomenteLeitura: !pedeDifal,
        }}
      />
    </div>
  )
}
