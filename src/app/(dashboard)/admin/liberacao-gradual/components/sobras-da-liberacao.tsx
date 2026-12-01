'use client'

// "Funções que já saíram daqui" (#365, protótipo "função e folha" da #362): as linhas do banco que a lista do código já não
// tem, com Excluir. Excluir pede confirmação que diz o efeito; enquanto envia tudo trava; se falha, a faixa diz o motivo e a
// linha continua. O componente fica sempre montado (só o bloco some quando não há sobra): o aviso "excluída" vive aqui,
// e o diálogo não pode desmontar no meio da action que muda a lista (revalidatePath).
import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { AREA_DE_TOQUE_NO_CELULAR } from '@/components/area-de-toque'
import { ConfirmarDialogo } from '@/components/confirmar-dialogo'
import { MensagemDeErro } from '@/components/mensagem-de-erro'
import {
  EXPLICACAO_DAS_SOBRAS, fraseDaFalha, textoDaExclusao, TITULO_DAS_SOBRAS, type SobraDaTela,
} from '@/lib/liberacao-gradual-tela'
import { excluirSobraAction } from '../actions'

export function SobrasDaLiberacao({ sobras }: { sobras: SobraDaTela[] }) {
  const [pedindo, setPedindo] = useState<SobraDaTela | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [falha, setFalha] = useState<{ sobra: SobraDaTela; texto: string } | null>(null)
  const [aviso, setAviso] = useState('')

  async function excluir(sobra: SobraDaTela) {
    setEnviando(true); setFalha(null); setAviso('')
    let motivo: string | undefined
    let deuCerto = false
    try {
      const r = await excluirSobraAction({ chave: sobra.chave })
      deuCerto = r.ok
      if (!r.ok) motivo = r.erro
    } catch {
      deuCerto = false
    }
    setEnviando(false); setPedindo(null)
    if (deuCerto) setAviso(textoDaExclusao(sobra).salvo)
    else setFalha({ sobra, texto: fraseDaFalha(motivo) })
  }

  const texto = pedindo ? textoDaExclusao(pedindo) : null

  return (
    <div className="space-y-3">
      {/* A região existe antes do aviso: o leitor de tela anuncia quando o texto entra. */}
      <p role="status" className="text-primary-text text-sm">{aviso}</p>
      {sobras.length > 0 && (
        <section className="space-y-3" aria-labelledby="sobras-titulo">
          <div>
            <h2 id="sobras-titulo" className="text-lg font-semibold">{TITULO_DAS_SOBRAS}</h2>
            <p className="text-muted-foreground text-sm">{EXPLICACAO_DAS_SOBRAS}</p>
          </div>
          {falha && <MensagemDeErro texto={falha.texto} onTentar={() => { setFalha(null); setPedindo(falha.sobra) }} />}
          <ul className="divide-y overflow-hidden rounded-lg border bg-card">
            {sobras.map(s => (
              <li key={s.chave} className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="min-w-0">
                  <strong className="block truncate">{s.nome}</strong>
                  <code className="text-muted-foreground block truncate text-xs">{s.chave}</code>
                </span>
                <Button type="button" variant="outline" className={`text-destructive shrink-0 ${AREA_DE_TOQUE_NO_CELULAR}`} disabled={enviando} onClick={() => { setFalha(null); setPedindo(s) }}>
                  <Trash2 className="size-3.5" aria-hidden />Excluir
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {pedindo && texto && (
        <ConfirmarDialogo
          titulo={texto.titulo}
          texto={texto.texto}
          rotuloEnviar={texto.botao}
          rotuloEnviando={texto.enviando}
          ocupado={enviando}
          onCancelar={() => setPedindo(null)}
          onConfirmar={() => excluir(pedindo)}
        />
      )}
    </div>
  )
}
