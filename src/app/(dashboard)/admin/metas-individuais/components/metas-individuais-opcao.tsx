'use client'

// Tela Metas individuais (#441, protótipo liga-desliga-opcao.html): tabela no desktop e cartões no celular, com o
// mesmo estado. Ligar ou desligar pede confirmação; a linha só muda quando a action confirma.
import { useEffect, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { AREA_DE_TOQUE_NO_CELULAR } from '@/components/area-de-toque'
import { ConfirmarDialogo } from '@/components/confirmar-dialogo'
import { MensagemDeErro } from '@/components/mensagem-de-erro'
import { linhaDoGrupo, textoDaConfirmacao, type GrupoNaTela, type LinhaDoGrupo } from '@/lib/metas-individuais-opcao-tela'
import type { ResultadoAction } from '@/lib/resultado-action'
import { ligarDesligarMetasIndividuaisAction } from '../actions'

type Pedido = { grupoId: string; ligar: boolean }
// O pedido que falhou fica guardado: o "Tentar de novo" reabre a confirmação dele, sem gravar direto.
type Erro = { texto: string; pedido: Pedido }

export function MetasIndividuaisOpcao({ grupos }: { grupos: GrupoNaTela[] }) {
  const [valores, setValores] = useState<Record<string, boolean>>({})
  const [pedido, setPedido] = useState<Pedido | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState<Erro | null>(null)

  // A página nova chegou: o valor que já foi gravado cede ao que veio do servidor.
  useEffect(() => { setValores({}) }, [grupos])

  const linhas = grupos.map(g => linhaDoGrupo({ ...g, ligada: valores[g.id] ?? g.ligada }))
  const doPedido = pedido && grupos.find(g => g.id === pedido.grupoId)
  const confirmacao = pedido && doPedido && textoDaConfirmacao(pedido.ligar, doPedido.nome)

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
      r = { ok: false, erro: 'Não deu para gravar agora. Tente de novo.' }
    }
    setEnviando(false)
    setPedido(null)
    if (r.ok) setValores(v => ({ ...v, [pedido.grupoId]: pedido.ligar }))
    else setErro({ texto: r.erro, pedido })
  }

  const botao = (l: LinhaDoGrupo) => (
    <Button type="button" variant={l.ligada ? 'outline' : 'default'} className={AREA_DE_TOQUE_NO_CELULAR} disabled={enviando} onClick={() => pedir(l)}>
      {l.acao}
    </Button>
  )
  const situacao = (l: LinhaDoGrupo) => l.ligada
    ? <Badge className="bg-primary-soft text-primary-text">{l.situacao}</Badge>
    : <Badge variant="outline" className="text-muted-foreground">{l.situacao}</Badge>

  return (
    <div className="space-y-4">
      {erro && <MensagemDeErro texto={erro.texto} onTentar={() => { setPedido(erro.pedido); setErro(null) }} />}

      <div className="bg-card hidden overflow-hidden rounded-md border md:block">
        <table aria-label="Metas individuais por grupo" className="w-full text-sm">
          <thead className="text-muted-foreground text-left">
            <tr>
              <th className="px-4 py-2 font-medium">Grupo</th>
              <th className="px-4 py-2 font-medium">Metas individuais</th>
              <th className="px-4 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y">
            {linhas.map(l => (
              <tr key={l.id}>
                <td className="px-4 py-3">
                  <strong className="block">{l.nome}</strong>
                  <span className="text-muted-foreground block text-sm">{l.conta}</span>
                </td>
                <td className="px-4 py-3">{situacao(l)}</td>
                <td className="px-4 py-3 text-right">{botao(l)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul aria-label="Metas individuais por grupo, no celular" className="bg-card divide-y rounded-md border md:hidden">
        {linhas.map(l => (
          <li key={l.id} className="space-y-3 px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <strong className="block">{l.nome}</strong>
                <span className="text-muted-foreground block text-sm">{l.conta}</span>
              </div>
              {situacao(l)}
            </div>
            {botao(l)}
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
    </div>
  )
}
