'use client'

import { useEffect, useState } from 'react'
import { listarMotosDaImportacaoEntrada } from '../importacoes-actions'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { MotoDaImportacao } from '@/lib/entrada-importacoes-regras'

type Resultado = { motos: MotoDaImportacao[] } | { error: string }

// A aba monta este componente com key = NF: a resposta de outra NF nunca aparece sob o título desta.
export function MotosDaNota({ lojaId, nf, periodo }: { lojaId: string; nf: string; periodo: { de: string; ate: string } }) {
  const [resultado, setResultado] = useState<Resultado | null>(null)
  const { de, ate } = periodo

  useEffect(() => {
    let atual = true
    listarMotosDaImportacaoEntrada({ lojaId, nf, de, ate }).then(r => { if (atual) setResultado(r) })
    return () => { atual = false }
  }, [lojaId, nf, de, ate])

  return (
    <section className="rounded-lg border p-4 space-y-3">
      <h2 className="font-semibold">NF {nf}</h2>
      {!resultado && <p className="text-sm text-muted-foreground">Carregando...</p>}
      {resultado && 'error' in resultado && <p className="text-sm text-destructive">{resultado.error}</p>}
      {resultado && 'motos' in resultado && (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Chassi</TableHead>
                <TableHead>Modelo</TableHead>
                <TableHead>Situação</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {resultado.motos.map(m => (
                <TableRow key={m.chassi}>
                  <TableCell className="whitespace-nowrap font-mono text-xs">{m.chassi}</TableCell>
                  <TableCell>{m.modelo}</TableCell>
                  <TableCell>{m.situacao}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  )
}
