'use client'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { desativarLojaAction } from '../actions'

export function DesativarLojaButton({ lojaId }: { lojaId: string }) {
  const [loading, setLoading] = useState(false)

  async function handleDesativar() {
    if (!confirm('Desativar esta loja?')) return
    setLoading(true)
    try {
      // A recusa volta como valor: lançada, a frase some no build de produção (#404).
      const r = await desativarLojaAction(lojaId)
      if (r.ok) toast.success('Loja desativada.')
      else toast.error(r.erro)
    } catch {
      toast.error('Não deu para desativar agora. Tente de novo.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Button variant="destructive" size="sm" onClick={handleDesativar} disabled={loading}>
      {loading ? 'Desativando...' : 'Desativar'}
    </Button>
  )
}
