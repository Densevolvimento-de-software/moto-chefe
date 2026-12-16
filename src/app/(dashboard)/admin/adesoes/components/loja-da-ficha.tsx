'use client'
import { useState, useTransition } from 'react'
import { Store } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { motivoBloqueioVinculo } from '@/lib/adesao-grupo'
import { diaBrt } from '@/lib/data-venda'
import { adesaoACobrar } from '@/lib/mensalidade/regras'
import { formatarNumeroBR } from '@/lib/numero-br'
import { ligarFichaALojaAction, type AdesaoLinha, type GrupoOpcao } from '../actions'

const reais = (valor: string | number | null) => `R$ ${formatarNumeroBR(valor ?? 0)}`
const DICA = 'text-xs text-muted-foreground'

/** A loja que a ficha cobra (#704): sem a ligação a loja não paga. Só oferece o que o servidor mandou; o servidor confere de novo. */
export function LojaDaFicha({ adesao: a, grupos }: { adesao: AdesaoLinha; grupos: GrupoOpcao[] }) {
  const [pendente, iniciar] = useTransition()
  const [lojaId, setLojaId] = useState('')
  const ligada = a.lojas.find(l => l.id === a.lojaId)
  const cobraAdesao = adesaoACobrar({ versaoAssinada: a.contrato?.versaoCobranca ?? null, taxaFicha: a.taxaImplantacao, isento: false })
  const unica = a.lojas.filter(l => l.paga).length === 1
  // A mesma regra e a mesma frase do servidor: ficha recusada não escolhe loja.
  const bloqueio = a.grupoId ? motivoBloqueioVinculo({ grupoId: a.grupoId, statusAdesao: a.status, contratoAssinado: true }) : null

  function ligar() {
    iniciar(async () => {
      const r = await ligarFichaALojaAction(a.id, lojaId)
      if (r.ok) toast.success('Loja ligada à adesão')
      else toast.error(r.erro)
    })
  }

  return (
    <div className="space-y-2 rounded-lg border p-3">
      <p className="text-sm font-medium">Loja cobrada por esta ficha</p>
      {!a.grupoId ? <p className={DICA}>A loja se liga depois que o grupo for ligado.</p> : ligada ? (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Store aria-hidden className="size-[18px] text-muted-foreground" />
            <span className="font-semibold">{ligada.nome}</span>
            <Badge variant="outline" className="border-primary text-primary-text">Ligada</Badge>
            {a.lojaLigadaEm && <span className="text-muted-foreground">em {diaBrt(a.lojaLigadaEm)}</span>}
          </div>
          <p className={DICA}>
            {!ligada.paga ? 'A loja está desativada: esta ficha não gera cobrança.'
              : !a.lojaLigadaEm && unica
              ? `O ${grupos.find(g => g.id === a.grupoId)?.nome ?? 'grupo'} tem 1 loja pagante: ela foi ligada a esta ficha na hora, sem escolher.`
              : `A cobrança desta loja segue os valores desta ficha: ${cobraAdesao ? `adesão de ${reais(cobraAdesao)} e ` : ''}mensalidade de ${reais(a.valorMensal)}${cobraAdesao ? ', a 1ª 30 dias depois do pagamento da adesão' : ''}.`}
          </p>
        </>
      ) : bloqueio ? <p className={DICA}>{bloqueio}</p> : (
        <>
          <div className="flex flex-wrap items-start gap-2">
            {/* select nativo: o value é o id da loja, e o Select do design system mostraria o UUID. */}
            <select aria-label="Loja cobrada por esta ficha" value={lojaId} disabled={pendente} onChange={e => setLojaId(e.target.value)}
              className="min-w-[200px] flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm">
              <option value="">Escolha a loja</option>
              {a.lojas.filter(l => l.paga && !l.adesaoId).map(l => <option key={l.id} value={l.id}>{l.nome}</option>)}
            </select>
            <Button disabled={!lojaId || pendente} onClick={ligar}>Ligar à loja</Button>
          </div>
          <p className={DICA}>Só aparecem as lojas do grupo que pagam e ainda não têm ficha. O CD não paga.</p>
          <p className={DICA}>Ligar não manda link nem e-mail agora: a cobrança sai pelo cron do dia seguinte ou pelo &quot;Pagar&quot; do sócio.</p>
        </>
      )}
      {a.grupoId && (
        <p className={DICA}>
          Lojas do grupo: {a.lojas.map(l => `${l.nome} (${l.adesaoId === a.id ? 'esta ficha' : !l.paga ? 'não paga' : l.adesaoId ? 'ficha própria' : 'sem ficha'})`).join(', ')}.
        </p>
      )}
    </div>
  )
}
