'use client'

import { useEffect, useState } from 'react'
import { Printer } from 'lucide-react'
import { listarImportacoesEntrada } from '../importacoes-actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { diaBrt, horaBrt } from '@/lib/data-venda'
import type { Importacao } from '@/lib/entrada-importacoes-regras'
import { MotosDaNota } from './importacoes-motos'

type Loja = { id: string; nome: string }
type Periodo = { de: string; ate: string }
type Resultado = { importacoes: Importacao[] } | { error: string }

// Só a tabela no papel: o resto da página (menu, cabeçalho, abas) fica invisível na impressão.
// visibility e não display: o display escondido no pai levaria a tabela junto; visible na tabela o traz de volta.
const CSS_IMPRESSAO = `
  @media print {
    body * { visibility: hidden; }
    #importacoes-impressao, #importacoes-impressao * { visibility: visible; }
    #importacoes-impressao { position: absolute; top: 0; left: 0; width: 100%; }
  }
`

export function ImportacoesTab({ lojas, lojaInicial, periodoInicial }: { lojas: Loja[]; lojaInicial: string; periodoInicial: Periodo }) {
  const [lojaId, setLojaId] = useState(lojaInicial)
  const [periodo, setPeriodo] = useState(periodoInicial)
  const [resultado, setResultado] = useState<Resultado | null>(null)
  // A NF escolhida some quando a loja ou o período muda: ela pode não estar na lista nova.
  const [nfSelecionada, setNfSelecionada] = useState<string | null>(null)

  // Sai junto com a troca do filtro: a próxima renderização já mostra o carregamento, não a tabela antiga.
  function trocarLoja(id: string) {
    setLojaId(id)
    setResultado(null)
    setNfSelecionada(null)
  }

  function trocarPeriodo(campo: keyof Periodo, valor: string) {
    setPeriodo(p => ({ ...p, [campo]: valor }))
    setResultado(null)
    setNfSelecionada(null)
  }

  useEffect(() => {
    if (!lojaId) return
    // Resposta de uma escolha antiga não pode sobrescrever a atual.
    let atual = true
    listarImportacoesEntrada({ lojaId, ...periodo }).then(r => { if (atual) setResultado(r) })
    return () => { atual = false }
  }, [lojaId, periodo])

  const temLinhas = resultado !== null && 'importacoes' in resultado && resultado.importacoes.length > 0

  return (
    <div className="space-y-4">
      <style>{CSS_IMPRESSAO}</style>
      <div className="flex flex-wrap items-end gap-4 print:hidden">
        <label className="grid gap-1 text-sm">
          Loja
          <select value={lojaId} onChange={e => trocarLoja(e.target.value)} className="w-56 border rounded-md px-3 py-2 text-sm">
            <option value="">Selecione a loja...</option>
            {lojas.map(l => <option key={l.id} value={l.id}>{l.nome}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          De
          <Input type="date" value={periodo.de} onChange={e => trocarPeriodo('de', e.target.value)} className="w-44" />
        </label>
        <label className="grid gap-1 text-sm">
          Até
          <Input type="date" value={periodo.ate} onChange={e => trocarPeriodo('ate', e.target.value)} className="w-44" />
        </label>
        <Button variant="outline" onClick={() => window.print()} disabled={!temLinhas} className="gap-1.5">
          <Printer size={15} />
          Imprimir
        </Button>
      </div>

      {!lojaId && <p className="text-sm text-muted-foreground">Escolha a loja para ver as entradas.</p>}
      {lojaId && !resultado && <p className="text-sm text-muted-foreground">Carregando…</p>}
      {lojaId && resultado && 'error' in resultado && <p className="text-sm text-destructive">{resultado.error}</p>}
      {lojaId && resultado && 'importacoes' in resultado && (resultado.importacoes.length === 0
        ? <p className="text-sm text-muted-foreground">Nenhuma entrada no período</p>
        : (
          <div id="importacoes-impressao" className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Data</TableHead>
                  <TableHead>Hora</TableHead>
                  <TableHead>Quem registrou</TableHead>
                  <TableHead>NF</TableHead>
                  <TableHead className="text-right">Entradas</TableHead>
                  <TableHead className="text-right">Movidas</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {resultado.importacoes.map(i => (
                  <TableRow
                    key={i.nf}
                    onClick={() => setNfSelecionada(i.nf)}
                    className={`cursor-pointer hover:bg-muted ${i.nf === nfSelecionada ? 'bg-muted' : ''}`}
                  >
                    <TableCell>{diaBrt(i.data)}</TableCell>
                    <TableCell>{horaBrt(i.data)}</TableCell>
                    <TableCell>{i.quemRegistrou}</TableCell>
                    {/* Botão para o teclado (Enter e Espaço); a linha inteira continua clicável com o mouse. */}
                    <TableCell>
                      <button
                        type="button"
                        onClick={() => setNfSelecionada(i.nf)}
                        aria-expanded={i.nf === nfSelecionada}
                        className="rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {i.nf}
                      </button>
                    </TableCell>
                    <TableCell className="text-right">{i.entradas}</TableCell>
                    <TableCell className="text-right">{i.movidas}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )
      )}
      {lojaId && resultado && 'importacoes' in resultado && nfSelecionada !== null && (
        <MotosDaNota key={nfSelecionada} lojaId={lojaId} nf={nfSelecionada} />
      )}
    </div>
  )
}
