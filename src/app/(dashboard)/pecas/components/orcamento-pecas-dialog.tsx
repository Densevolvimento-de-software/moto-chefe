'use client'
import { useMemo, useState } from 'react'
import { FileText, Lock, Minus, Plus, Printer, Trash2, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CurrencyInput } from '@/components/ui/currency-input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useItensPeca } from '@/components/use-itens-peca'
import { abrirImpressao, comPaletaClara } from '@/lib/abrir-impressao'
import { hojeBrt } from '@/lib/data-venda'
import { soDigitosDoc } from '@/lib/documento'
import { estoqueInsuficiente, precoAjustado, quantidadeDaLinha } from '@/lib/itens-peca'
import { DIAS_VALIDADE_ORCAMENTO_PECAS, folhaOrcamentoPecas, linhasDoOrcamento, totalDoOrcamento, type DadosDaFolha } from '@/lib/orcamento-pecas'
import { fmtBRL } from '@/lib/preco-minimo'
import { PecaLookup, type PecaOpcao } from './peca-lookup'

type Props = {
  pecas: PecaOpcao[]
  /** Só gestor muda o preço; o papel vem do servidor. O orçamento não grava nada, então não há o que revalidar. */
  podeDefinirPreco: boolean
  emitente: Pick<DadosDaFolha, 'razaoSocial' | 'loja'>
}

const QUANTIDADE_MAXIMA = 9999
const valorDoCatalogo = (p: PecaOpcao) => Number(p.valor).toFixed(2)
// Campo apagado: o preço que vale (o do catálogo) fica à vista, como no protótipo.
const valorDoCatalogoNaTela = (p: PecaOpcao) => valorDoCatalogo(p).replace('.', ',')

export function OrcamentoPecasDialog({ pecas, podeDefinirPreco, emitente }: Props) {
  const [open, setOpen] = useState(false)
  const [cliente, setCliente] = useState('')
  // A folha só existe no 2º passo; é o mesmo HTML da prévia e do papel.
  const [folha, setFolha] = useState<string | null>(null)
  const [alturaPrevia, setAlturaPrevia] = useState(480)
  const { itens, adicionar, atualizar, escolherPeca, remover, limpar } = useItensPeca()

  const pecaPorId = useMemo(() => new Map(pecas.map(p => [p.id, p])), [pecas])
  const linhas = linhasDoOrcamento(itens, pecas, { podeDefinirPreco })
  const total = totalDoOrcamento(linhas)

  function fechar() { setOpen(false); setFolha(null); setCliente(''); limpar() }

  function escolher(id: string, peca: PecaOpcao | null) {
    escolherPeca(id, peca?.id ?? null)
    // Gestor vê o preço do catálogo no campo; apagar o campo volta a ele.
    if (peca && podeDefinirPreco) atualizar(id, 'valor', valorDoCatalogo(peca))
  }

  const mudarQuantidade = (id: string, atual: number, delta: number) =>
    atualizar(id, 'quantidade', String(Math.min(QUANTIDADE_MAXIMA, Math.max(1, atual + delta))))

  const gerarFolha = () => setFolha(folhaOrcamentoPecas({ ...emitente, hoje: hojeBrt(), cliente, linhas }))

  return (
    <>
      <Button variant="outline" className="h-10 w-full gap-2 lg:h-9 lg:w-auto" onClick={() => setOpen(true)}>
        <FileText className="size-4" /> Orçamento
      </Button>
      <Dialog open={open} onOpenChange={v => { if (v) setOpen(true); else fechar() }}>
        <DialogContent className="flex max-h-[90dvh] flex-col gap-4 overflow-hidden sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{folha ? 'Folha do orçamento' : 'Novo orçamento de peças'}</DialogTitle>
            <DialogDescription>
              {folha ? 'É isto que o cliente recebe. Confira antes de imprimir.' : 'Para o cliente ver os preços antes de comprar. Não é uma venda e não mexe no estoque.'}
            </DialogDescription>
            {emitente.loja && <p className="text-xs text-muted-foreground">Loja: {emitente.loja.nome}</p>}
          </DialogHeader>

          <div className="min-h-0 flex-1 overflow-y-auto">
          {folha ? (
            <iframe
              title="Folha do orçamento"
              sandbox="allow-same-origin"
              srcDoc={comPaletaClara(folha)}
              onLoad={e => { const h = e.currentTarget.contentDocument?.documentElement.scrollHeight; if (h) setAlturaPrevia(h) }}
              style={{ height: alturaPrevia }}
              className="w-full rounded-lg border border-border bg-card"
            />
          ) : (
            <div className="space-y-4 text-sm">
              <div className="space-y-1.5">
                <Label>Cliente (opcional)</Label>
                <Input value={cliente} onChange={e => setCliente(e.target.value)} placeholder="Nome do cliente" />
              </div>
              <div className="flex items-center justify-between">
                <p className="font-semibold text-foreground">Itens</p>
                <Button variant="outline" size="sm" onClick={adicionar} className="h-7 gap-1 text-xs"><Plus size={12} /> Adicionar item</Button>
              </div>
              {itens.map(item => {
                const peca = pecaPorId.get(item.pecaId)
                const subtotal = linhasDoOrcamento([item], pecas, { podeDefinirPreco })[0]?.subtotal ?? 0
                const quantidade = quantidadeDaLinha(item)
                return (
                  <div key={item.id} className="space-y-2 rounded-lg border border-border bg-muted p-3">
                    <div className="flex items-end gap-2">
                      <div className="min-w-0 flex-1 space-y-1">
                        <Label className="text-xs">Peça</Label>
                        <PecaLookup pecas={pecas} selecionada={peca ?? null} onSelecionar={p => escolher(item.id, p)} />
                      </div>
                      {itens.length > 1 && (
                        <button type="button" onClick={() => remover(item.id)} aria-label="Remover item" className="p-2 text-muted-foreground hover:text-destructive">
                          <Trash2 className="size-4" />
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-[1fr_auto] items-end gap-2">
                      <div className="space-y-1">
                        <Label className="text-xs">Valor unit.</Label>
                        {podeDefinirPreco ? (
                          <CurrencyInput value={item.valor} onChange={v => atualizar(item.id, 'valor', v)} maxLength={10} placeholder={peca ? valorDoCatalogoNaTela(peca) : "0,00"} className="h-8 text-xs" />
                        ) : (
                          <p aria-label="Valor travado no preço do catálogo" className="flex h-8 items-center gap-1.5 rounded-md border border-input bg-background px-2.5 text-xs text-muted-foreground">
                            <Lock className="size-3" /> {peca ? fmtBRL(Number(peca.valor)) : 'Escolha a peça'}
                          </p>
                        )}
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">Qtd</Label>
                        <div className="flex items-center gap-1">
                          <Button type="button" variant="outline" size="icon" aria-label="Diminuir quantidade" disabled={quantidade <= 1} onClick={() => mudarQuantidade(item.id, quantidade, -1)}><Minus /></Button>
                          <Input inputMode="numeric" value={item.quantidade} onChange={e => atualizar(item.id, 'quantidade', soDigitosDoc(e.target.value).slice(0, 4))} className="h-8 w-14 text-center text-xs" />
                          <Button type="button" variant="outline" size="icon" aria-label="Aumentar quantidade" disabled={quantidade >= QUANTIDADE_MAXIMA} onClick={() => mudarQuantidade(item.id, quantidade, 1)}><Plus /></Button>
                        </div>
                      </div>
                    </div>
                    {peca && (
                      <p className="text-right text-xs text-muted-foreground">
                        {podeDefinirPreco && precoAjustado(item, peca) && <span>Preço ajustado (catálogo: {fmtBRL(Number(peca.valor))}) · </span>}
                        Subtotal <span className="font-semibold text-foreground">{fmtBRL(subtotal)}</span>
                      </p>
                    )}
                    {peca && estoqueInsuficiente(item, peca) && (
                      <p className="flex items-start gap-1.5 text-xs text-warning">
                        <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                        Sem saldo na loja (disponível: {peca.quantidadeEstoque}). O orçamento sai igual e o saldo não muda.
                      </p>
                    )}
                  </div>
                )
              })}
              <p className="hidden items-center justify-between font-semibold text-foreground sm:flex"><span>Total</span><span>{fmtBRL(total)}</span></p>
              <p className="text-xs text-muted-foreground">
                {linhas.length === 0 ? 'Nenhum item ainda. Escolha uma peça para começar.' : `A folha sai com validade de ${DIAS_VALIDADE_ORCAMENTO_PECAS} dias.`}
              </p>
            </div>
          )}
          </div>

          <DialogFooter className="flex-row flex-wrap">
            {/* Celular: o total fica na barra fixa, fora da área que rola. */}
            {!folha && <p className="flex w-full items-center justify-between text-sm font-semibold text-foreground sm:hidden"><span>Total</span><span>{fmtBRL(total)}</span></p>}
            {folha ? (
              <>
                <Button variant="outline" className="flex-1 sm:flex-none" onClick={() => setFolha(null)}>Voltar e editar</Button>
                <Button className="flex-1 gap-1.5 sm:flex-none" onClick={() => abrirImpressao(folha, { imprimirSozinho: true })}><Printer /> Imprimir / Salvar PDF</Button>
              </>
            ) : (
              <>
                <Button variant="outline" className="flex-1 sm:flex-none" onClick={fechar}>Cancelar</Button>
                <Button className="flex-1 gap-1.5 sm:flex-none" disabled={linhas.length === 0} onClick={gerarFolha}><FileText /> Gerar folha</Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
