'use client'
import { useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { rodarTesteLiberacao } from '../actions'

export function BotaoTeste() {
  const [mensagem, setMensagem] = useState<{ texto: string; erro: boolean } | null>(null)
  const [pending, start] = useTransition()

  function rodar() {
    start(async () => {
      const r = await rodarTesteLiberacao()
      setMensagem(r.ok ? { texto: `Teste rodou no grupo ${r.dados}.`, erro: false } : { texto: r.erro, erro: true })
    })
  }

  return (
    <div className="space-y-2">
      <Button onClick={rodar} disabled={pending}>Rodar teste</Button>
      {mensagem && <p role="status" className={mensagem.erro ? 'text-destructive text-sm' : 'text-sm'}>{mensagem.texto}</p>}
    </div>
  )
}
