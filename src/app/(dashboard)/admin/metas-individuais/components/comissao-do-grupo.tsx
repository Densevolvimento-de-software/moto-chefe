'use client'

// Partes da linha de cada grupo na tela Metas e comissão (#511, protótipo variante B): a forma de hoje com o
// botão que abre a escolha, e o interruptor do simulador. Quem decide e grava é a tela pai.
import { Button } from '@/components/ui/button'
import { AREA_DE_TOQUE_NO_CELULAR } from '@/components/area-de-toque'
import { Interruptor } from '@/components/interruptor'
import type { FormaComissao } from '@/lib/comissao-forma'
import type { FormaNaTela } from '@/lib/comissao-forma-tela'

export function FormaDoGrupo({ nome, forma, ocupado, onTrocar }: { nome: string; forma: FormaNaTela; ocupado: boolean; onTrocar: () => void }) {
  return (
    <div className="space-y-1 text-sm">
      <p>
        <span className="font-medium">{forma.atual}</span>{' '}
        <span className="text-muted-foreground">{forma.desde}</span>
      </p>
      {forma.pendente && <p className="text-muted-foreground">{forma.pendente}</p>}
      <Button type="button" variant="outline" size="sm" className={AREA_DE_TOQUE_NO_CELULAR} aria-haspopup="dialog"
        aria-label={`Trocar forma da comissão de ${nome}`} disabled={ocupado} onClick={onTrocar}>
        Trocar forma
      </Button>
    </div>
  )
}

export function SimuladorDoGrupo({ nome, ligado, salvando, travado, onMudar }: {
  nome: string
  ligado: boolean
  salvando: boolean
  travado: boolean
  onMudar: (ligado: boolean) => void
}) {
  return (
    <Interruptor
      checado={ligado}
      salvando={salvando}
      travado={travado}
      rotuloAcessivel={`Simulador de ganhos de ${nome}`}
      rotulos={{ ligado: 'Ligado', desligado: 'Desligado' }}
      onMudar={onMudar}
    />
  )
}

export function OpcoesDaForma({ nomeDoGrupo, opcoes, escolhida, onEscolher }: {
  nomeDoGrupo: string
  opcoes: { forma: FormaComissao; rotulo: string; descricao: string }[]
  escolhida: FormaComissao
  onEscolher: (forma: FormaComissao) => void
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="sr-only">Forma da comissão de {nomeDoGrupo}</legend>
      {opcoes.map(o => (
        <label key={o.forma} className="has-[:checked]:border-primary has-[:checked]:bg-primary-soft flex cursor-pointer items-start gap-3 rounded-md border p-3">
          <input type="radio" name="forma-da-comissao" value={o.forma} checked={escolhida === o.forma}
            onChange={() => onEscolher(o.forma)} className="accent-primary mt-1" />
          <span className="space-y-0.5">
            <strong className="block text-sm">{o.rotulo}</strong>
            <span className="text-muted-foreground block text-sm">{o.descricao}</span>
          </span>
        </label>
      ))}
    </fieldset>
  )
}
