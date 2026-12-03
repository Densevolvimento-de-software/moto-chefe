'use client'

// Tela Metas e comissão (#441 e #511, protótipo da variante B): por grupo, metas individuais, forma da comissão e
// simulador de ganhos. Ligar ou desligar as metas e trocar a forma pedem confirmação; o simulador grava no ato.
// Tabela no desktop e cartões no celular, com o mesmo estado. A linha só muda quando a action confirma.
import { useEffect, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { AREA_DE_TOQUE_NO_CELULAR } from '@/components/area-de-toque'
import { ConfirmarDialogo } from '@/components/confirmar-dialogo'
import { MensagemDeErro } from '@/components/mensagem-de-erro'
import { linhaDoGrupo, textoDaConfirmacao, type LinhaDoGrupo } from '@/lib/metas-individuais-opcao-tela'
import { textoDaTrocaDeForma, textoDaTrocaPendente, trocasAposEscolha, type FormaNaTela, type GrupoComOpcoes } from '@/lib/comissao-forma-tela'
import type { FormaComissao } from '@/lib/comissao-forma'
import type { ResultadoAction } from '@/lib/resultado-action'
import { ligarDesligarMetasIndividuaisAction, ligarDesligarSimuladorComissaoAction, trocarFormaComissaoAction } from '../actions'
import { FormaDoGrupo, OpcoesDaForma, SimuladorDoGrupo } from './comissao-do-grupo'

type Pedido = { grupoId: string; ligar: boolean }
// O pedido que falhou fica guardado: o "Tentar de novo" reabre a confirmação dele, sem gravar direto.
type Erro = { texto: string; pedido: Pedido }
type PedidoDeForma = { grupoId: string; escolhida: FormaComissao }
type ErroDeForma = { texto: string; pedido: PedidoDeForma }
type ErroDeSimulador = { texto: string; grupoId: string; ligada: boolean }
type LinhaComOpcoes = LinhaDoGrupo & { forma: FormaNaTela; simuladorLigado: boolean }

const FALHA_AO_GRAVAR: ResultadoAction = { ok: false, erro: 'Não deu para gravar agora. Tente de novo.' }

export function MetasIndividuaisOpcao({ grupos, mesDaVigencia }: { grupos: GrupoComOpcoes[]; mesDaVigencia: string }) {
  const [valores, setValores] = useState<Record<string, boolean>>({})
  const [trocas, setTrocas] = useState<Record<string, FormaComissao>>({})
  const [simuladores, setSimuladores] = useState<Record<string, boolean>>({})
  const [pedido, setPedido] = useState<Pedido | null>(null)
  const [pedidoDeForma, setPedidoDeForma] = useState<PedidoDeForma | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [salvandoSimulador, setSalvandoSimulador] = useState<string | null>(null)
  const [erro, setErro] = useState<Erro | null>(null)
  const [erroDeForma, setErroDeForma] = useState<ErroDeForma | null>(null)
  const [erroDoSimulador, setErroDoSimulador] = useState<ErroDeSimulador | null>(null)

  // A página nova chegou: o valor que já foi gravado cede ao que veio do servidor.
  useEffect(() => { setValores({}); setTrocas({}); setSimuladores({}) }, [grupos])

  const linhas: LinhaComOpcoes[] = grupos.map(g => ({
    ...linhaDoGrupo({ ...g, ligada: valores[g.id] ?? g.ligada }),
    forma: trocas[g.id]
      ? { ...g.forma, pendente: textoDaTrocaPendente(trocas[g.id], mesDaVigencia), escolhaInicial: trocas[g.id] }
      : g.forma,
    simuladorLigado: simuladores[g.id] ?? g.simuladorLigado,
  }))
  const ocupado = enviando || salvandoSimulador !== null
  const doPedido = pedido && grupos.find(g => g.id === pedido.grupoId)
  const confirmacao = pedido && doPedido && textoDaConfirmacao(pedido.ligar, doPedido.nome)
  const doPedidoDeForma = pedidoDeForma && grupos.find(g => g.id === pedidoDeForma.grupoId)
  const textoDaTroca = doPedidoDeForma && textoDaTrocaDeForma(doPedidoDeForma.nome, mesDaVigencia)

  function pedir(l: LinhaDoGrupo) {
    setErro(null)
    setPedido({ grupoId: l.id, ligar: !l.ligada })
  }

  async function confirmar() {
    if (!pedido) return
    setEnviando(true)
    let r: ResultadoAction
    try {
      r = await ligarDesligarMetasIndividuaisAction({ grupoId: pedido.grupoId, ligada: pedido.ligar })
    } catch {
      r = FALHA_AO_GRAVAR
    }
    setEnviando(false)
    setPedido(null)
    if (r.ok) setValores(v => ({ ...v, [pedido.grupoId]: pedido.ligar }))
    else setErro({ texto: r.erro, pedido })
  }

  function abrirTroca(grupoId: string, escolhida: FormaComissao) {
    setErroDeForma(null)
    setPedidoDeForma({ grupoId, escolhida })
  }

  function escolherForma(forma: FormaComissao) {
    setPedidoDeForma(p => (p ? { ...p, escolhida: forma } : p))
  }

  async function confirmarTroca() {
    if (!pedidoDeForma) return
    const enviado = pedidoDeForma
    setEnviando(true)
    let r: ResultadoAction
    try {
      r = await trocarFormaComissaoAction({ grupoId: enviado.grupoId, forma: enviado.escolhida })
    } catch {
      r = FALHA_AO_GRAVAR
    }
    setEnviando(false)
    setPedidoDeForma(null)
    if (r.ok) setTrocas(t => trocasAposEscolha(t, enviado.grupoId, enviado.escolhida, grupos.find(g => g.id === enviado.grupoId)?.forma.escolhaInicial))
    else setErroDeForma({ texto: r.erro, pedido: enviado })
  }

  async function mudarSimulador(grupoId: string, ligada: boolean) {
    setErroDoSimulador(null)
    setSalvandoSimulador(grupoId)
    let r: ResultadoAction
    try {
      r = await ligarDesligarSimuladorComissaoAction({ grupoId, ligada })
    } catch {
      r = FALHA_AO_GRAVAR
    }
    setSalvandoSimulador(null)
    if (r.ok) setSimuladores(s => ({ ...s, [grupoId]: ligada }))
    else setErroDoSimulador({ texto: r.erro, grupoId, ligada })
  }

  const botao = (l: LinhaDoGrupo) => (
    <Button type="button" variant={l.ligada ? 'outline' : 'default'} className={AREA_DE_TOQUE_NO_CELULAR} disabled={ocupado} onClick={() => pedir(l)}>
      {l.acao}
    </Button>
  )
  const situacao = (l: LinhaDoGrupo) => l.ligada
    ? <Badge className="bg-primary-soft text-primary-text">{l.situacao}</Badge>
    : <Badge variant="outline" className="text-muted-foreground">{l.situacao}</Badge>
  const formaDoGrupo = (l: LinhaComOpcoes) => (
    <FormaDoGrupo nome={l.nome} forma={l.forma} ocupado={ocupado} onTrocar={() => abrirTroca(l.id, l.forma.escolhaInicial)} />
  )
  const simuladorDoGrupo = (l: LinhaComOpcoes) => (
    <SimuladorDoGrupo nome={l.nome} ligado={l.simuladorLigado} salvando={salvandoSimulador === l.id} travado={ocupado}
      onMudar={v => mudarSimulador(l.id, v)} />
  )

  return (
    <div className="space-y-4">
      {erro && <MensagemDeErro texto={erro.texto} onTentar={() => { setPedido(erro.pedido); setErro(null) }} />}
      {erroDeForma && <MensagemDeErro texto={erroDeForma.texto} onTentar={() => { setPedidoDeForma(erroDeForma.pedido); setErroDeForma(null) }} />}
      {erroDoSimulador && <MensagemDeErro texto={erroDoSimulador.texto} onTentar={() => mudarSimulador(erroDoSimulador.grupoId, erroDoSimulador.ligada)} />}

      <div className="bg-card hidden overflow-hidden rounded-md border md:block">
        <table aria-label="Metas individuais por grupo" className="w-full text-sm">
          <thead className="text-muted-foreground text-left">
            <tr>
              <th className="px-4 py-2 font-medium">Grupo</th>
              <th className="px-4 py-2 font-medium">Metas individuais</th>
              <th className="px-4 py-2 font-medium">Forma da comissão</th>
              <th className="px-4 py-2 font-medium">Simulador de ganhos</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {linhas.map(l => (
              <tr key={l.id}>
                <td className="px-4 py-3">
                  <strong className="block">{l.nome}</strong>
                  <span className="text-muted-foreground block text-sm">{l.conta}</span>
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">{situacao(l)}{botao(l)}</div>
                </td>
                <td className="px-4 py-3">{formaDoGrupo(l)}</td>
                <td className="px-4 py-3">{simuladorDoGrupo(l)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul aria-label="Metas individuais por grupo, no celular" className="bg-card divide-y rounded-md border md:hidden">
        {linhas.map(l => (
          <li key={l.id} className="space-y-3 px-4 py-3">
            <div className="min-w-0">
              <strong className="block">{l.nome}</strong>
              <span className="text-muted-foreground block text-sm">{l.conta}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">{situacao(l)}{botao(l)}</div>
            <div>{formaDoGrupo(l)}</div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-medium">Simulador de ganhos</span>
              {simuladorDoGrupo(l)}
            </div>
          </li>
        ))}
      </ul>

      {pedido && confirmacao && (
        <ConfirmarDialogo
          titulo={confirmacao.titulo}
          texto={confirmacao.texto}
          rotuloEnviar={confirmacao.rotuloEnviar}
          rotuloEnviando={pedido.ligar ? 'Ligando' : 'Desligando'}
          variante={pedido.ligar ? 'default' : 'destructive'}
          ocupado={enviando}
          onCancelar={() => setPedido(null)}
          onConfirmar={confirmar}
        />
      )}

      {pedidoDeForma && doPedidoDeForma && textoDaTroca && (
        <ConfirmarDialogo
          titulo={textoDaTroca.titulo}
          texto={textoDaTroca.aviso}
          rotuloEnviar={textoDaTroca.rotuloEnviar}
          rotuloEnviando="Trocando"
          variante="default"
          ocupado={enviando}
          onCancelar={() => setPedidoDeForma(null)}
          onConfirmar={confirmarTroca}
        >
          <OpcoesDaForma nomeDoGrupo={doPedidoDeForma.nome} opcoes={textoDaTroca.opcoes} escolhida={pedidoDeForma.escolhida} onEscolher={escolherForma} />
        </ConfirmarDialogo>
      )}
    </div>
  )
}
