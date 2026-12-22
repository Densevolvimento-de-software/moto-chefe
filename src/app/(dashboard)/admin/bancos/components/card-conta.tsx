import type { ContaBancaria, ContaDeOutroTitular } from '@/lib/mcpai'
import { moeda } from '@/lib/moeda'
import { diaCurtoBrt, horaBrt } from '@/lib/data-venda'
import { titularParaTela } from '@/lib/documento'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'

// Um card por conta. Na conta de outro titular (#577), o documento dele (o mcp.ai não devolve o nome): CNPJ, CPF escondido nas pontas, ou a frase (#918).
export function CardConta({ c }: { c: ContaBancaria | ContaDeOutroTitular }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{c.banco}</CardTitle>
        <p className="text-xs text-muted-foreground">Conta Corrente — {c.numero}</p>
        {'titularDocumento' in c && (
          <p className="text-xs text-muted-foreground">{titularParaTela(c.titularDocumento)}</p>
        )}
      </CardHeader>
      <CardContent>
        {c.saldo != null ? (
          <>
            <p className="text-xl font-bold">{moeda(c.saldo.valor)}</p>
            {!c.saldo.tempoReal && (
              <p className="text-xs text-muted-foreground">
                Saldo da última sincronização em {diaCurtoBrt(c.saldo.atualizadoEm)} {horaBrt(c.saldo.atualizadoEm)}
              </p>
            )}
          </>
        ) : (
          <p className="text-sm text-warning">Saldo indisponível no momento — tente recarregar.</p>
        )}
      </CardContent>
    </Card>
  )
}
