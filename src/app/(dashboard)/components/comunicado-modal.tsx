'use client'
import { useState } from 'react'
import { marcarComoLidoAction, marcarTodosComoLidosAction } from '@/app/(dashboard)/admin/comunicados/actions'
import { JanelaDeAviso } from './janela-de-aviso'

export type Comunicado = { id: string; titulo: string; conteudo: string }

export function ComunicadoModal({ comunicados }: { comunicados: Comunicado[] }) {
  // Fila congelada: o LIDO recarrega o layout (revalidatePath) e a lista do pai encolhe; o índice
  // não pode apontar para um item que já saiu dela.
  const [fila] = useState(comunicados)
  const [indice, setIndice] = useState(0)
  const [aberto, setAberto] = useState(fila.length > 0)
  const [gravando, setGravando] = useState<'atual' | 'todos' | null>(null)
  const [erro, setErro] = useState<string>()

  if (!aberto || fila.length === 0) return null

  const atual = fila[indice]
  const haVarios = fila.length > 1

  async function handleLido() {
    setErro(undefined)
    setGravando('atual')
    try {
      await marcarComoLidoAction(atual.id)
      if (indice + 1 < fila.length) {
        setIndice(i => i + 1)
      } else {
        setAberto(false)
      }
    } catch {
      setErro('Não foi possível marcar como lido. Tente de novo.')
    }
    setGravando(null)
  }

  async function handleTodos() {
    setErro(undefined)
    setGravando('todos')
    try {
      await marcarTodosComoLidosAction(fila.map(c => c.id))
      setAberto(false)
    } catch {
      setErro('Não foi possível marcar todos. Tente de novo.')
    }
    setGravando(null)
  }

  const botaoDeTodos = {
    texto: gravando === 'todos' ? 'Marcando todos...' : 'Marcar todos como lidos',
    aoClicar: handleTodos,
  }

  return (
    <JanelaDeAviso
      titulo={atual.titulo}
      subtitulo={haVarios ? `${indice + 1} de ${fila.length}` : undefined}
      textoDoBotao={gravando === 'atual' ? 'Registrando...' : 'LIDO'}
      ocupado={gravando !== null}
      aoConfirmar={handleLido}
      botaoSecundario={haVarios ? botaoDeTodos : undefined}
      erro={erro}
    >
      <div className="whitespace-pre-wrap">{atual.conteudo}</div>
    </JanelaDeAviso>
  )
}
