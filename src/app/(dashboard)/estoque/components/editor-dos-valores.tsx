'use client'
import { useEffect, useRef } from 'react'
import { Check, Plus, Trash2, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CurrencyInput } from '@/components/ui/currency-input'
import { Label } from '@/components/ui/label'
import { moeda } from '@/lib/moeda'
import { emCentavos } from '@/lib/notagateway/valores-da-nota'
import { ehFormaDaNota } from '@/lib/notagateway/venda'
import { somaPagamentos } from '@/lib/pagamentos-entrada'
import { cn } from '@/lib/utils'
import {
  comMaisUmPagamento, comPagamento, comValor, FORMAS_DA_NOTA, nomeDaForma, semPagamento, type LeituraDosValores, type RascunhoDosValores,
} from './rascunho-valores'

/** As colunas de uma linha de pagamento: forma, valor e lixeira. Com uma forma só não há lixeira. */
const COLUNAS = 'grid grid-cols-[minmax(0,1fr)_8.5rem_2.75rem] items-center gap-2 max-sm:grid-cols-[minmax(0,1fr)_7.5rem_2.75rem] max-sm:gap-1'
const SEM_LIXEIRA = 'grid-cols-[minmax(0,1fr)_8.5rem] max-sm:grid-cols-[minmax(0,1fr)_7.5rem]'

function CampoDeDinheiro({ className, ...props }: React.ComponentProps<typeof CurrencyInput>) {
  return (
    <div className="relative">
      <span aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground max-sm:left-2">R$</span>
      <CurrencyInput {...props} autoComplete="off" className={cn('h-11 pl-9 text-right tabular-nums max-sm:pr-2 max-sm:pl-8', className)} />
    </div>
  )
}

/**
 * Valor do item e pagamentos só desta nota (#1037, variante 1 do protótipo): o valor da venda fica à vista, uma linha por pagamento,
 * e com uma forma só o pagamento acompanha o valor. O estado mora no painel; `onMudar(null)` volta ao da venda.
 */
export function EditorDosValores({ leitura, onMudar, naRecusa }: {
  leitura: LeituraDosValores
  onMudar: (r: RascunhoDosValores | null) => void
  /** Na recusa não há "Desfazer" no cartão: a volta fica junto do aviso. */
  naRecusa: boolean
}) {
  const { tela, venda, valor, mudancas, falta } = leitura
  const raiz = useRef<HTMLDivElement>(null)
  // A linha incluída ou tirada leva junto o botão que tinha o foco: o próximo alvo só existe depois do novo desenho.
  const proximoFoco = useRef<string | null>(null)
  const desenhado = JSON.stringify(tela)
  useEffect(() => {
    if (!proximoFoco.current) return
    raiz.current?.querySelector<HTMLElement>(`#${proximoFoco.current}`)?.focus()
    proximoFoco.current = null
  }, [desenhado])
  // O aviso e o cartão empurram o campo em edição para trás do rodapé. Dois quadros: a folga de rolagem só acompanha o rodapé que cresceu
  // depois do desenho do primeiro (ResizeObserver da conferência).
  useEffect(() => {
    let quadro = requestAnimationFrame(() => {
      quadro = requestAnimationFrame(() => {
        const foco = document.activeElement
        if (foco && raiz.current?.contains(foco)) foco.scrollIntoView?.({ block: 'nearest' })
      })
    })
    return () => cancelAnimationFrame(quadro)
  }, [desenhado])

  const unico = tela.pagamentos.length === 1
  const diferenca = (emCentavos(valor) - emCentavos(venda.valor)) / 100
  const soma = somaPagamentos(tela.pagamentos.map(p => ({ tipo: p.tipo, valor: Number(p.valor) })))
  const naVenda = mudancas.find(m => m.campo === 'pagamentos')?.de
  const linhas = tela.pagamentos.length

  const tirar = (i: number) => {
    // A lixeira some quando sobra uma linha só.
    proximoFoco.current = linhas > 2 ? `nota-tirar-${Math.min(i, linhas - 2)}` : 'nota-incluir'
    onMudar(semPagamento(tela, i))
  }
  // O botão some junto com o aviso: o foco vai ao valor.
  const voltarAoDaVenda = () => {
    proximoFoco.current = 'nota-valor'
    onMudar(null)
  }
  const incluir = () => {
    proximoFoco.current = `nota-forma-${linhas}`
    onMudar(comMaisUmPagamento(tela, falta))
  }

  return (
    <div ref={raiz}>
      <div className="grid grid-cols-2 items-start gap-3 pt-3">
        <div className="space-y-1">
          <p className="font-medium">Valor da venda</p>
          <p className="flex min-h-11 items-center text-base tabular-nums">{moeda(venda.valor)}</p>
        </div>
        <div className="space-y-1">
          <Label htmlFor="nota-valor" className="leading-5">Valor da nota</Label>
          <CampoDeDinheiro
            id="nota-valor" value={tela.valor} onChange={v => onMudar(comValor(tela, v))} className="font-semibold md:text-base [@media(min-height:30rem)]:scroll-mt-8"
            // Tocar num campo já à vista não rola, e o rótulo pode estar atrás da barra das abas: o foco pede a rolagem, e a margem guarda o lugar dele.
            // Só com altura para os dois entre a barra e o rodapé: em tela baixa o que se digita vem antes do rótulo.
            onFocus={e => e.currentTarget.scrollIntoView?.({ block: 'nearest' })}
            aria-invalid={valor > 0 ? undefined : true} aria-describedby={valor > 0 ? undefined : 'nota-valor-erro'}
          />
          {!(valor > 0) && <p id="nota-valor-erro" className="text-xs text-destructive">Informe o valor da nota.</p>}
        </div>
      </div>

      {/* A região existe antes do aviso: só assim o leitor de tela o anuncia quando ele aparece. */}
      <div role="status">
        {valor > 0 && mudancas.length > 0 && (
          <div className="mt-3 flex gap-2.5 rounded-lg border border-warning/45 bg-warning/5 p-3">
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
            <div>
              <p className="font-medium">
                {diferenca ? `A nota sai com ${moeda(Math.abs(diferenca))} a ${diferenca < 0 ? 'menos' : 'mais'} que a venda.` : 'Os pagamentos da nota estão diferentes dos da venda.'}
              </p>
              <p>Só a nota muda. A venda e o caixa ficam iguais. A mudança fica registrada com o nome de quem emitiu.</p>
              {naRecusa && (
                <Button type="button" variant="link" className="min-h-11 px-0 text-primary-text underline" onClick={voltarAoDaVenda}>Voltar ao que está na venda</Button>
              )}
            </div>
          </div>
        )}
      </div>

      <div role="group" aria-labelledby="nota-pagamentos">
        <h3 id="nota-pagamentos" className="pt-5 pb-1.5 font-semibold">Pagamentos na nota</h3>
        {naVenda && <p className="pb-2 text-xs text-muted-foreground">Na venda: {naVenda}</p>}
        <div aria-hidden="true" className={cn(COLUNAS, unico && SEM_LIXEIRA, 'pb-1 text-xs text-muted-foreground')}><span>Forma</span><span>Valor</span></div>
        {tela.pagamentos.map((pagamento, i) => {
          // Sem mudança o pedido não leva valores, e a forma que a nota não conhece sai como "Outros", como hoje.
          const formaRecusada = mudancas.length > 0 && !ehFormaDaNota(pagamento.tipo)
          // Como a forma recusada: o que veio assim da venda, sem mudança, sai como hoje.
          const semValor = mudancas.length > 0 && !unico && !(Number(pagamento.valor) > 0)
          const erro = formaRecusada ? 'A nota não aceita esta forma. Escolha outra.' : semValor ? 'Informe o valor ou tire este pagamento.' : null
          const descrito = erro ? `nota-pagamento-${i}-erro` : undefined
          return (
            <div key={i} className={cn(COLUNAS, unico && SEM_LIXEIRA, 'mb-2')}>
              {/* <select> nativo, como os da tributação: o Select do design system mostra o valor cru quando difere do texto. */}
              <select
                id={`nota-forma-${i}`} aria-label={`Forma do pagamento ${i + 1}`} value={pagamento.tipo}
                onChange={e => onMudar(comPagamento(tela, i, { tipo: e.target.value }))}
                aria-invalid={formaRecusada || undefined} aria-describedby={descrito}
                className="h-11 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 text-base aria-invalid:border-destructive max-sm:px-1.5 sm:text-sm dark:bg-input/30"
              >
                {!ehFormaDaNota(pagamento.tipo) && <option value={pagamento.tipo}>{nomeDaForma(pagamento.tipo)}</option>}
                {FORMAS_DA_NOTA.map(tipo => <option key={tipo} value={tipo}>{nomeDaForma(tipo)}</option>)}
              </select>
              {unico ? (
                <p className="flex h-11 items-center justify-end rounded-lg border border-border bg-muted px-2.5 tabular-nums">
                  <span className="sr-only">Valor do pagamento: </span>{moeda(valor)}
                </p>
              ) : (
                <>
                  <CampoDeDinheiro
                    id={`nota-pagamento-${i}`} aria-label={`Valor do pagamento ${i + 1}`} value={pagamento.valor}
                    onChange={v => onMudar(comPagamento(tela, i, { valor: v }))} aria-invalid={semValor || undefined} aria-describedby={descrito}
                  />
                  <Button type="button" variant="ghost" size="icon" className="size-11" id={`nota-tirar-${i}`} aria-label={`Tirar o pagamento ${i + 1}, ${nomeDaForma(pagamento.tipo)}`} onClick={() => tirar(i)}>
                    <Trash2 aria-hidden="true" />
                  </Button>
                </>
              )}
              {unico && <p className="col-span-full text-xs text-muted-foreground">Com uma forma só, o valor acompanha o da nota.</p>}
              {erro && <p id={descrito} className="col-span-full text-xs text-destructive">{erro}</p>}
            </div>
          )
        })}
        <Button type="button" variant="outline" id="nota-incluir" className="min-h-11 gap-2" onClick={incluir}>
          <Plus aria-hidden="true" />Incluir pagamento
        </Button>
        {!unico && (
          <div role="status" className="mt-2 space-y-1 border-t border-border pt-2.5">
            <p className="flex justify-between gap-3"><span>Soma dos pagamentos</span> <b className="tabular-nums">{moeda(soma)}</b></p>
            {valor > 0 && (falta === 0 ? (
              <p className="flex items-center gap-1.5 text-success"><Check aria-hidden="true" className="size-4" />Fecha com o valor da nota.</p>
            ) : mudancas.length > 0 && (
              <p className="border-l-2 border-l-destructive pl-3 text-destructive">
                <b>{falta > 0 ? 'Faltam' : 'Sobram'} {moeda(Math.abs(falta) / 100)}</b> para fechar com a nota de {moeda(valor)}.{' '}
                {falta > 0 ? 'Aumente um pagamento ou inclua outro.' : 'Diminua ou tire um pagamento.'}
              </p>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
