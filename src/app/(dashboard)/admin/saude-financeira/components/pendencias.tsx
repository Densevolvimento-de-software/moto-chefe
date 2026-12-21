'use client'

import { useState } from 'react'
import { ClipboardList, Search } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { contem } from '@/lib/blocos-seletor'
import { moeda } from '@/lib/moeda'
import type { MotivoPendencia, Pendencia } from '@/lib/saude-financeira/resumo'
import { TituloDoCartao } from './titulo-do-cartao'

const ATENCAO = 'border-warning text-warning'
const ESPERA = 'border-border text-muted-foreground'
const SITUACAO: Record<MotivoPendencia, { texto: string; classes: string }> = {
  sem_ficha: { texto: 'Sem ficha de adesão', classes: ATENCAO },
  sem_valor: { texto: 'Sem valor na ficha', classes: ATENCAO },
  contrato_nao_assinado: { texto: 'Contrato não assinado', classes: ATENCAO },
  outro: { texto: 'Fora do critério de cobrança', classes: ATENCAO },
  sem_primeiro_acesso: { texto: 'Aguardando o 1º acesso', classes: ESPERA },
  aguardando_cobranca: { texto: 'Aguardando a 1ª cobrança', classes: ESPERA },
  adesao_aberta: { texto: 'Adesão em aberto', classes: ESPERA },
}

/** Pendências comerciais: a tabela (com busca por loja) e os totais de todas as pendências, que são os da Visão geral. */
export function Pendencias({ linhas, totais }: { linhas: Pendencia[]; totais: { recorrente: number; adesoes: number; potencial: number } }) {
  const [busca, setBusca] = useState('')
  const visiveis = linhas.filter(l => contem(l.nome, busca))
  return (
    <Card className="gap-5 py-5">
      <TituloDoCartao icone={ClipboardList}>Pendências comerciais</TituloDoCartao>
      {linhas.length === 0 ? (
        <p className="px-6 text-sm text-muted-foreground">Nenhuma pendência comercial.</p>
      ) : (
        <div className="space-y-4 px-6">
          <div className="relative sm:max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input aria-label="Buscar loja" placeholder="Buscar loja" value={busca} onChange={e => setBusca(e.target.value)} className="h-11 pl-8 md:h-9" />
          </div>
          <div className="rounded-lg border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Loja</TableHead>
                  <TableHead className="text-right">Adesão</TableHead>
                  <TableHead className="text-right">Mensalidade</TableHead>
                  <TableHead>Situação</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visiveis.map(l => (
                  <TableRow key={l.lojaId}>
                    <TableCell className="font-medium">{l.nome}</TableCell>
                    <TableCell className="text-right tabular-nums">{moeda(l.adesao)}</TableCell>
                    <TableCell className="text-right tabular-nums">{l.mensalidade !== null && moeda(l.mensalidade)}</TableCell>
                    <TableCell><Badge variant="outline" className={SITUACAO[l.motivo].classes}>{SITUACAO[l.motivo].texto}</Badge></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {visiveis.length === 0 && <p role="status" className="text-sm text-muted-foreground">Nenhuma loja encontrada para “{busca.trim()}”.</p>}
          <dl className="flex flex-wrap gap-x-8 gap-y-3 border-t border-border pt-4 text-sm">
            <div><dt className="text-xs text-muted-foreground">Recorrente adicional</dt><dd className="font-semibold tabular-nums">{moeda(totais.recorrente)}/mês</dd></div>
            <div><dt className="text-xs text-muted-foreground">Taxas de adesão</dt><dd className="font-semibold tabular-nums">{moeda(totais.adesoes)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Potencial inicial</dt><dd className="font-semibold tabular-nums text-primary-text">{moeda(totais.potencial)}</dd></div>
          </dl>
        </div>
      )}
    </Card>
  )
}
