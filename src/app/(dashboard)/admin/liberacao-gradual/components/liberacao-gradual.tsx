'use client'

// Tela Liberação gradual (#364, protótipo "função e folha" da #362). A lista das funções com filtro por estado e busca;
// tocar numa abre a folha, com "Ligar para todos" e "Desligar". Cada um pede confirmação que diz o efeito antes de gravar.
// Enquanto envia, tudo trava; se a action recusa ou falha, a faixa diz o motivo e "Tentar de novo" reabre a confirmação.
// Na folha, "Quem vê" (grupos-da-funcao.tsx) grava cada grupo no ato, sem confirmação, com "Salvando" e "Salvo" ao lado dele.
// Enquanto o estado da função envia, os botões e os interruptores de grupo travam.
import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { AREA_DE_TOQUE_NO_CELULAR } from '@/components/area-de-toque'
import { ConfirmarDialogo } from '@/components/confirmar-dialogo'
import { MensagemDeErro } from '@/components/mensagem-de-erro'
import {
  ESTADO_DO_PEDIDO, estadoNaTela, filtrarFuncoes, fraseDaFalha, NOME_DO_ESTADO, situacao, textoDaConfirmacao,
  type EstadoNaTela, type FuncaoDaTela, type GrupoDaTela, type SobraDaTela, type TipoDeConfirmacao,
} from '@/lib/liberacao-gradual-tela'
import { mudarEstadoAction } from '../actions'
import { CAMPO } from './estilos'
import { GruposDaFuncao } from './grupos-da-funcao'
import { SobrasDaLiberacao } from './sobras-da-liberacao'
import { useGravacaoDeGrupos } from './use-gravacao-de-grupos'

type Falha = { tipo: TipoDeConfirmacao; texto: string }
const SALVO: Record<TipoDeConfirmacao, string> = { todos: 'Salvo. Ligada para todos.', desligar: 'Salvo. Desligada.' }

export function LiberacaoGradual({ funcoes, grupos, sobras }: { funcoes: FuncaoDaTela[]; grupos: GrupoDaTela[]; sobras: SobraDaTela[] }) {
  const totalDeGrupos = grupos.length
  const [filtro, setFiltro] = useState<{ estado: EstadoNaTela | ''; busca: string }>({ estado: '', busca: '' })
  const [abertaChave, setAbertaChave] = useState<string | null>(null)
  const [confirmacao, setConfirmacao] = useState<TipoDeConfirmacao | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [falha, setFalha] = useState<Falha | null>(null)
  const [salvo, setSalvo] = useState('')
  const gravacao = useGravacaoDeGrupos(funcoes, () => setSalvo(''))

  const lista = filtrarFuncoes(funcoes, filtro)
  const aberta = funcoes.find(f => f.chave === abertaChave) ?? null

  function abrir(f: FuncaoDaTela) {
    setAbertaChave(f.chave); setConfirmacao(null); setFalha(null); setSalvo('')
  }

  async function enviar(tipo: TipoDeConfirmacao, f: FuncaoDaTela) {
    setEnviando(true); setFalha(null); setSalvo('')
    let motivo: string | undefined
    let deuCerto = false
    try {
      const r = await mudarEstadoAction({ chave: f.chave, estado: ESTADO_DO_PEDIDO[tipo] })
      deuCerto = r.ok
      if (!r.ok) motivo = r.erro
    } catch {
      deuCerto = false
    }
    setEnviando(false); setConfirmacao(null)
    if (deuCerto) setSalvo(SALVO[tipo])
    else setFalha({ tipo, texto: fraseDaFalha(motivo) })
  }

  // Layout: a folha é alta (grupos). No celular fica presa ao rodapé; no desktop é uma janela central de até
  // 100dvh - 2rem. A confirmação é outra janela, central nas duas larguras, então cai no meio da folha.
  // Enquanto um grupo grava, os dois botões da função esperam: não se muda o estado no meio de uma marcação.
  const ocupada = enviando || (aberta !== null && gravacao.gravando(aberta.chave))
  const texto = aberta && confirmacao ? textoDaConfirmacao(confirmacao, aberta, totalDeGrupos) : null

  return (
    <div className="space-y-4">
      <div className="grid gap-2 sm:grid-cols-[14rem_minmax(0,18rem)_1fr] sm:items-center">
        <select aria-label="Estado" className={CAMPO} value={filtro.estado} onChange={e => setFiltro(f => ({ ...f, estado: e.target.value as EstadoNaTela | '' }))}>
          <option value="">Todos os estados</option>
          {(Object.keys(NOME_DO_ESTADO) as EstadoNaTela[]).map(e => <option key={e} value={e}>{NOME_DO_ESTADO[e]}</option>)}
        </select>
        <Input type="search" aria-label="Buscar função" placeholder="Buscar função" className="h-9 max-md:h-11" value={filtro.busca} onChange={e => setFiltro(f => ({ ...f, busca: e.target.value }))} />
        <span role="status" className="text-muted-foreground text-sm sm:text-right">{lista.length} de {funcoes.length} funções</span>
      </div>

      <ul className="divide-y overflow-hidden rounded-lg border bg-card">
        {lista.map(f => (
          <li key={f.chave}>
            <button type="button" onClick={() => abrir(f)} className="hover:bg-muted focus-visible:ring-ring/50 flex w-full items-center justify-between gap-3 px-4 py-3 text-left outline-none focus-visible:ring-[3px]">
              <span className="min-w-0"><strong className="block">{f.nome}</strong><span className="text-muted-foreground block text-sm">{situacao(f, totalDeGrupos)}</span></span>
              <ChevronRight className="text-muted-foreground size-4 shrink-0" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      {lista.length === 0 && <p className="text-muted-foreground text-sm">Nada encontrado com esses filtros. Mude um filtro ou apague a busca.</p>}

      <SobrasDaLiberacao sobras={sobras} />

      <Dialog open={aberta !== null} onOpenChange={aberto => { if (!aberto) setAbertaChave(null) }} disablePointerDismissal>
        {aberta && (
          <DialogContent showCloseButton={false} className="flex max-h-[calc(100dvh-2rem)] flex-col max-sm:top-auto max-sm:bottom-0 max-sm:max-h-[92dvh] max-sm:max-w-full max-sm:translate-y-0 max-sm:rounded-b-none sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>{aberta.nome}</DialogTitle>
              <DialogDescription>{situacao(aberta, totalDeGrupos)}</DialogDescription>
            </DialogHeader>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
              {falha && <MensagemDeErro texto={falha.texto} onTentar={() => { setFalha(null); setConfirmacao(falha.tipo) }} />}
              {/* A região existe antes do "Salvo": o leitor de tela anuncia quando o texto entra. */}
              <p role="status" className="text-primary-text text-sm">{salvo}</p>
              <div className="flex flex-wrap gap-2">
                {estadoNaTela(aberta) !== 'todos' && <Button type="button" variant="outline" className={AREA_DE_TOQUE_NO_CELULAR} disabled={ocupada} onClick={() => setConfirmacao('todos')}>Ligar para todos</Button>}
                {estadoNaTela(aberta) !== 'ninguem' && <Button type="button" variant="outline" className={AREA_DE_TOQUE_NO_CELULAR} disabled={ocupada} onClick={() => setConfirmacao('desligar')}>Desligar</Button>}
              </div>
              <GruposDaFuncao funcao={aberta} grupos={grupos} gravacao={gravacao} travado={enviando} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" className={AREA_DE_TOQUE_NO_CELULAR} disabled={enviando} onClick={() => setAbertaChave(null)}>Fechar</Button>
            </DialogFooter>
            {confirmacao && texto && (
              <ConfirmarDialogo
                titulo={texto.titulo}
                texto={texto.texto}
                rotuloEnviar={texto.botao}
                rotuloEnviando={texto.enviando}
                variante={confirmacao === 'todos' ? 'default' : 'destructive'}
                ocupado={enviando}
                onCancelar={() => setConfirmacao(null)}
                onConfirmar={() => enviar(confirmacao, aberta)}
              />
            )}
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}
