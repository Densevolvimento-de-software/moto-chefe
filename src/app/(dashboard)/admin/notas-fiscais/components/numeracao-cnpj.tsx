'use client'
import { useId, useState } from 'react'
import { AREA_DE_TOQUE_NO_CELULAR } from '@/components/area-de-toque'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { dataPuraBr } from '@/lib/data-venda'
import type { ConfigNotaGateway } from '@/lib/notagateway/client'
import type { LinhaCnpj } from '@/lib/notagateway/notas-fiscais-tela'
import type { NumeracaoNoPainel, UltimaDoBling } from '@/lib/notagateway/numeracao'
import type { SituacaoNaNg } from '@/lib/notagateway/situacao-na-ng'
import { NOME_DO_AMBIENTE } from './resumo-cnpj'

type Ambiente = ConfigNotaGateway['ambiente']
const AMBIENTES: readonly Ambiente[] = ['Producao', 'Homologacao']

const linhaDoBling = (u: UltimaDoBling) =>
  `Última nota do Bling guardada no MOVA, série ${u.serie}: nº ${u.numero}${u.data ? `, de ${dataPuraBr(u.data)}` : ''}. Pode haver outra depois.`

/**
 * Numeração da NF-e do CNPJ aberto no painel, só para o admin_geral: o que a Nota Gateway tem em cada ambiente, ao lado do que o MOVA já usou.
 * Os números são os da leitura do servidor; sem ela, não há campo nenhum, porque sem o que a NG tem não há o que conferir na gravação.
 */
export function NumeracaoCnpj({ c, situacao }: { grupoId: string; c: LinhaCnpj; situacao: SituacaoNaNg | null }) {
  const numeracao = situacao?.ok ? situacao.numeracao : null
  return (
    <div className="space-y-3 border-t pt-4">
      <h4 className="font-medium text-foreground text-sm">Numeração da NF-e</h4>
      <p className="text-xs text-muted-foreground">Só o Admin Geral altera a numeração. O número fica na Nota Gateway: o MOVA lê ao abrir esta tela e grava lá.</p>
      {!c.ng ? <p className="text-sm">Cadastre a empresa na Nota Gateway acima para ler e gravar a numeração.</p>
        : !situacao ? <p className="text-sm">Lendo a numeração na Nota Gateway...</p>
        : !numeracao ? <p className="text-sm text-warning">Sem a leitura da Nota Gateway, não dá para mostrar nem gravar a numeração. Feche e abra o painel para tentar de novo.</p>
        : AMBIENTES.map(a => <CartaoDeNumeracao key={a} ambiente={a} dados={numeracao[a]} />)}
    </div>
  )
}

function CartaoDeNumeracao({ ambiente, dados }: { ambiente: Ambiente; dados: NumeracaoNoPainel }) {
  const id = useId()
  const nome = NOME_DO_AMBIENTE[ambiente]
  const { atual } = dados
  const [serie, setSerie] = useState(atual?.serie ?? dados.sugestao?.serie ?? '')
  const [proximo, setProximo] = useState(atual ? '' : String(dados.sugestao?.proximoNumero ?? ''))
  return (
    <form role="group" aria-labelledby={`${id}-nome`} className="space-y-3 rounded-lg border bg-muted/60 p-3">
      <p id={`${id}-nome`} className="text-xs font-medium text-muted-foreground">{nome}</p>
      <div className="space-y-1 text-sm">
        <p>
          Na Nota Gateway:{' '}
          {atual ? `série ${atual.serie}, próximo número ${atual.proximoNumero}` : <Badge variant="outline" className="text-warning border-warning/50">não configurada</Badge>}
        </p>
        {atual && <p className="text-xs text-muted-foreground">{`Último número usado pelo MOVA na série ${atual.serie}: ${dados.ultimaDoMova ?? 'sem informação'}`}</p>}
        {ambiente === 'Producao' && (dados.ultimasDoBling.length
          ? dados.ultimasDoBling.map(u => <p key={u.serie} className="text-xs text-muted-foreground">{linhaDoBling(u)}</p>)
          : <p className="text-xs text-muted-foreground">Última nota do Bling guardada no MOVA: sem informação</p>)}
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-serie`} className="text-xs">Série</Label>
        <Input id={`${id}-serie`} inputMode="numeric" autoComplete="off" value={serie} onChange={e => setSerie(e.target.value)} className="h-10 font-mono" />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-proximo`} className="text-xs">Próximo número</Label>
        <Input id={`${id}-proximo`} inputMode="numeric" autoComplete="off" value={proximo} onChange={e => setProximo(e.target.value)} className="h-10 font-mono" />
      </div>
      <Button type="submit" size="sm" wrap className={AREA_DE_TOQUE_NO_CELULAR}>{`Salvar numeração de ${nome.toLowerCase()}`}</Button>
    </form>
  )
}
