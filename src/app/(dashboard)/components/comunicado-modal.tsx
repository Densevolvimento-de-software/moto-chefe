'use client'
import { useState } from 'react'
import { marcarComoLidoAction } from '@/app/(dashboard)/admin/comunicados/actions'
import { JanelaDeAviso } from './janela-de-aviso'

export type Comunicado = { id: string; titulo: string; conteudo: string }

export function ComunicadoModal({ comunicados }: { comunicados: Comunicado[] }) {
  // Fila congelada: o LIDO recarrega o layout (revalidatePath) e a lista do pai encolhe; o índice
  // não pode apontar para um item que já saiu dela.
  const [fila] = useState(comunicados)
  const [indice, setIndice] = useState(0)
  const [aberto, setAberto] = useState(fila.length > 0)
  const [loading, setLoading] = useState(false)

  if (!aberto || fila.length === 0) return null

  const atual = fila[indice]

  async function handleLido() {
    setLoading(true)
    await marcarComoLidoAction(atual.id)
    if (indice + 1 < fila.length) {
      setIndice(i => i + 1)
    } else {
      setAberto(false)
    }
    setLoading(false)
  }

  return (
    <JanelaDeAviso
      titulo={atual.titulo}
      subtitulo={fila.length > 1 ? `${indice + 1} de ${fila.length}` : undefined}
      textoDoBotao={loading ? 'Registrando...' : 'LIDO'}
      ocupado={loading}
      aoConfirmar={handleLido}
    >
      <div className="whitespace-pre-wrap">{atual.conteudo}</div>
    </JanelaDeAviso>
  )
}
