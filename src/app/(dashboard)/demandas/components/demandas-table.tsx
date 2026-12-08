'use client'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { darBaixaAction } from '../actions'
import { MarcarSinalButton } from './marcar-sinal-button'

type Demanda = {
  id: string
  modelo: string
  cor: string
  lojaNome: string
  solicitanteNome: string
  criadoEm: Date
  sinalRecebido: boolean
  valorSinal: string | null
  qtdComprovantes: number
}

type Props = { demandas: Demanda[]; isAdmin: boolean }

export function DemandasTable({ demandas, isAdmin }: Props) {
  const [loadingId, setLoadingId] = useState<string | null>(null)

  async function handleBaixa(id: string) {
    setLoadingId(id)
    try {
      await darBaixaAction(id)
      toast.success('Baixa dada com sucesso')
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Erro ao dar baixa')
    } finally {
      setLoadingId(null)
    }
  }

  if (demandas.length === 0) {
    return (
      <p className="text-sm text-muted-foreground text-center py-12">
        Nenhuma demanda registrada.
      </p>
    )
  }

  return (
    <div className="bg-card border rounded-lg overflow-hidden">
      <table className="w-full text-sm">
        <thead className="bg-muted border-b">
          <tr>
            <th className="text-left px-4 py-3 font-medium text-muted-foreground">Modelo</th>
            <th className="text-left px-4 py-3 font-medium text-muted-foreground">Cor</th>
            <th className="text-left px-4 py-3 font-medium text-muted-foreground">Loja</th>
            <th className="text-left px-4 py-3 font-medium text-muted-foreground">Solicitante</th>
            <th className="text-left px-4 py-3 font-medium text-muted-foreground">Data</th>
            <th className="text-left px-4 py-3 font-medium text-muted-foreground">Prioridade</th>
            {isAdmin && <th className="px-4 py-3" />}
          </tr>
        </thead>
        <tbody className="divide-y">
          {demandas.map(d => (
            <tr key={d.id} className={`hover:bg-muted ${d.sinalRecebido ? 'bg-warning/10' : ''}`}>
              <td className="px-4 py-3 font-medium">{d.modelo}</td>
              <td className="px-4 py-3 text-muted-foreground">{d.cor}</td>
              <td className="px-4 py-3 text-muted-foreground">{d.lojaNome}</td>
              <td className="px-4 py-3 text-muted-foreground">{d.solicitanteNome}</td>
              <td className="px-4 py-3 text-muted-foreground whitespace-nowrap">
                {new Date(d.criadoEm).toLocaleDateString('pt-BR')}
              </td>
              <td className="px-4 py-3">
                <MarcarSinalButton
                  demandaId={d.id}
                  sinalRecebido={d.sinalRecebido}
                  valorSinal={d.valorSinal}
                  qtdComprovantes={d.qtdComprovantes}
                  isAdmin={isAdmin}
                />
              </td>
              {isAdmin && (
                <td className="px-4 py-3 text-right">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={loadingId === d.id}
                    onClick={() => handleBaixa(d.id)}
                  >
                    {loadingId === d.id ? 'Aguarde…' : 'Dar baixa'}
                  </Button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
