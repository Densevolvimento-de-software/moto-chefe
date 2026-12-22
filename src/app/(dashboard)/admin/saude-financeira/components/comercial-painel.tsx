// Aba Comercial da Saúde financeira (#976): pendências e alertas. Só apresentação: os números e os casos vêm prontos do resumo.
import type { ComponentType } from 'react'
import { CircleAlert, Clock, FileSignature, TriangleAlert, Unlink } from 'lucide-react'
import { Card } from '@/components/ui/card'
import type { Alerta, Resumo } from '@/lib/saude-financeira/resumo'
import { Pendencias } from './pendencias'
import { TituloDoCartao } from './titulo-do-cartao'

const ALERTAS: Record<Alerta['tipo'], { icone: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>; cor: string }> = {
  cobranca_vencida: { icone: CircleAlert, cor: 'text-destructive' },
  primeira_cobranca_no_prazo: { icone: Clock, cor: 'text-muted-foreground' },
  ficha_nao_cobrada: { icone: Unlink, cor: 'text-warning' },
  adesao_pendente: { icone: FileSignature, cor: 'text-warning' },
}

function frase(a: Alerta): { quem: string; texto: string } {
  switch (a.tipo) {
    case 'cobranca_vencida': return { quem: a.loja, texto: 'cobrança vencida.' }
    case 'primeira_cobranca_no_prazo': return { quem: a.loja, texto: 'primeira cobrança em aberto, dentro do prazo.' }
    case 'adesao_pendente': return { quem: a.loja, texto: 'adesão pendente.' }
    case 'ficha_nao_cobrada':
      return { quem: a.ficha, texto: `ficha do grupo ${a.grupo} ${a.loja === null ? 'sem loja ligada' : `ligada à loja desativada ${a.loja}`}: não gera cobrança.` }
  }
}

function Alertas({ alertas }: { alertas: Alerta[] }) {
  return (
    <Card className="gap-5 py-5">
      <TituloDoCartao icone={TriangleAlert}>Alertas comerciais</TituloDoCartao>
      {alertas.length === 0 ? (
        <p className="px-6 text-sm text-muted-foreground">Nenhum alerta comercial.</p>
      ) : (
        <ul className="space-y-3 px-6 text-sm">
          {alertas.map((a, i) => {
            const { icone: Icone, cor } = ALERTAS[a.tipo]
            const { quem, texto } = frase(a)
            return (
              <li key={i} className="flex items-start gap-2">
                <Icone className={`mt-0.5 size-4 shrink-0 ${cor}`} aria-hidden />
                <span><b>{quem}</b> · {texto}</span>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}

export function ComercialPainel({ r }: { r: Resumo }) {
  const { mrrAdicional, adesoesPendentes } = r.visaoGeral
  return (
    <>
      <Pendencias linhas={r.pendencias.linhas} totais={{ recorrente: mrrAdicional, adesoes: adesoesPendentes, potencial: r.pendencias.potencialInicial }} />
      <Alertas alertas={r.alertas} />
    </>
  )
}
