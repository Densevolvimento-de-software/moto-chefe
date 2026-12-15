import { diaEHoraBrt } from '@/lib/data-venda'

/**
 * Duas peças separadas porque o cartão põe DANFE, XML e carta de correção entre a data e o status da Nota Gateway.
 */
export function AutorizadaEmDaNf({ dataAutorizacao }: { dataAutorizacao: string | null }) {
  return dataAutorizacao ? <span>Autorizada em {diaEHoraBrt(dataAutorizacao)}</span> : null
}

export function StatusNotaGatewayDaNf({ status }: { status: string }) {
  return (
    <span className="text-[0.625rem] text-muted-foreground wrap-anywhere" title="Status como a Nota Gateway devolve">
      Nota Gateway: <span className="font-mono">{status}</span>
    </span>
  )
}
