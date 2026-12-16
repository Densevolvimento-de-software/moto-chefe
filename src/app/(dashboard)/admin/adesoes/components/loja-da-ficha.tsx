'use client'
import { useState, useTransition } from 'react'
import { Store } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { motivoBloqueioVinculo } from '@/lib/adesao-grupo'
import { diaBrt } from '@/lib/data-venda'
import { adesaoACobrar } from '@/lib/mensalidade/regras'
import { moeda } from '@/lib/moeda'
import { ligarFichaALojaAction, type AdesaoLinha, type GrupoOpcao } from '../actions'

const DICA = 'text-xs text-muted-foreground'

/** A loja que a ficha cobra (#704): sem a ligação a loja não paga. Só oferece o que o servidor mandou; o servidor confere de novo. */
export function LojaDaFicha({ adesao: a, grupos }: { adesao: AdesaoLinha; grupos: GrupoOpcao[] }) {
  const [pendente, iniciar] = useTransition()
  const [lojaId, setLojaId] = useState('')
  const ligada = a.lojas.find(l => l.id === a.lojaId)
  // O servidor só lê a versão do contrato assinado: contrato enviado e ainda não assinado conta como regime antigo.
  const versao = a.contrato?.status === 'assinado' ? a.contrato.versaoCobranca : null
  const cobraAdesao = adesaoACobrar({ versaoAssinada: versao, taxaFicha: a.taxaImplantacao, isento: a.isento })
  // Com taxa e sem adesão a cobrar (e o grupo não isento), o contrato é o antigo: a taxa vai na 1ª mensalidade.
  const taxa = Number(a.taxaImplantacao ?? 0)
  const unica = a.lojas.filter(l => l.paga).length === 1
  const escolhida = a.lojas.find(l => l.id === lojaId)
  // A mesma regra e a mesma frase do servidor: ficha recusada não escolhe loja. Sem loja no grupo também não há o que escolher.
  const bloqueio = a.grupoId ? motivoBloqueioVinculo({ grupoId: a.grupoId, statusAdesao: a.status, contratoAssinado: true }) : null
  const semCampo = bloqueio ?? (a.lojas.length === 0 ? 'O grupo ainda não tem loja: crie a loja primeiro.' : null)

  function ligar() {
    // Ligar não se desfaz aqui e, se o grupo já usa o MOVA, a adesão a cobrar bloqueia a loja e o sócio na hora: o admin confirma antes.
    const bloqueia = cobraAdesao ? ` Se o grupo já usa o MOVA, a loja e o sócio ficam bloqueados até o pagamento da adesão de ${moeda(cobraAdesao)}.` : ''
    if (!escolhida || !window.confirm(`Ligar esta ficha à loja ${escolhida.nome}? A loja não se troca depois.${bloqueia}`)) return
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
            {/* Só o que o servidor cobra: a loja desativada e o grupo isento não geram cobrança; a ficha sem valor mensal não gera mensalidade, mas a adesão sai mesmo assim. */}
            {!ligada.paga ? 'A loja está desativada: esta ficha não gera cobrança.'
              : a.isento ? 'O grupo é isento: esta ficha não gera cobrança.'
              : a.valorMensal === null ? 'A ficha está sem valor mensal: preencha na aba Contrato.'
              : !a.lojaLigadaEm && unica
              ? `O ${grupos.find(g => g.id === a.grupoId)?.nome ?? 'grupo'} tem 1 loja pagante: ela foi ligada a esta ficha na hora, sem escolher.`
              : `A cobrança desta loja segue os valores desta ficha: ${cobraAdesao ? `adesão de ${moeda(cobraAdesao)} e ` : ''}mensalidade de ${moeda(a.valorMensal)}${
                cobraAdesao ? ', a 1ª 30 dias depois do pagamento da adesão' : taxa > 0 ? `, e a 1ª mensalidade leva a taxa de ${moeda(taxa)}` : ''}.`}
          </p>
        </>
      ) : semCampo ? <p className={DICA}>{semCampo}</p> : (
        <>
          <div className="flex flex-wrap items-start gap-2">
            {/* select nativo: o value é o id da loja, e o Select do design system mostraria o UUID. */}
            <select aria-label="Loja cobrada por esta ficha" value={lojaId} disabled={pendente} onChange={e => setLojaId(e.target.value)}
              className="min-w-[200px] flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm">
              <option value="">Escolha a loja</option>
              {a.lojas.filter(l => l.paga && !l.adesaoId).map(l => <option key={l.id} value={l.id}>{l.nome}</option>)}
            </select>
            <Button disabled={!escolhida || pendente} onClick={ligar}>Ligar à loja</Button>
          </div>
          <p className={DICA}>Só aparecem as lojas do grupo que pagam e ainda não têm ficha. O CD não paga.</p>
          <p className={DICA}>Se o grupo já usa o MOVA e a ficha tem adesão a cobrar, a loja e o sócio ficam bloqueados assim que ela for ligada, até o pagamento. Nesse caso, o link vai por e-mail na próxima rodada da cobrança, às 8h, ou sai na hora quando o sócio clicar em &quot;Pagar&quot;.</p>
        </>
      )}
      {a.grupoId && a.lojas.length > 0 && (
        <p className={DICA}>
          Lojas do grupo: {a.lojas.map(l => `${l.nome} (${l.adesaoId === a.id ? 'esta ficha' : !l.paga ? 'não paga' : l.adesaoId ? 'ficha própria' : 'sem ficha'})`).join(', ')}.
        </p>
      )}
    </div>
  )
}
