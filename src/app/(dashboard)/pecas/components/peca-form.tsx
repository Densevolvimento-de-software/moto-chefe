'use client'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { CurrencyInput } from '@/components/ui/currency-input'
import { normalizarFiscalDoCadastro, type FiscalDigitado } from '@/lib/nfe-fiscal'
import { criarPecaAction, atualizarPecaAction, type PecaInput } from '../actions'

/** `ncm` e `cest` só existem na peça lida do catálogo (Editar); a recém-criada não os traz. */
type PecaInicial = { id: string; nome: string; valor: string; quantidadeEstoque: number; ncm?: string | null; cest?: string | null }

type Props = {
  /** Sem trigger o form vira controlado por quem chama — ver `open`/`onOpenChange`. */
  trigger?: React.ReactNode
  pecaInicial?: PecaInicial
  onSaved?: () => void
  /** Pré-preenche o nome — o que o balconista já digitou na busca da venda. */
  nomeInicial?: string
  /** Só no cadastro: devolve a peça criada pra quem chamou já poder usá-la. */
  onCriada?: (peca: PecaInicial) => void
  /** O wrapper do trigger é inline por padrão; item de menu precisa ocupar a linha. */
  triggerClassName?: string
  /**
   * Abertura controlada de fora. Existe porque dentro do PecaLookup o form NÃO pode
   * morar no mesmo bloco condicional da lista de resultados: o dialog do base-ui vai
   * pra um portal, o clique nele conta como "clique fora" da lista, a lista fecha e
   * levava o form junto — a janela de cadastro sumia antes de dar pra digitar.
   */
  open?: boolean
  onOpenChange?: (aberto: boolean) => void
  /** Loja onde o estoque grava (#195). Sem ela o campo de estoque não aparece. */
  lojaEstoque?: { id: string; nome: string } | null
  /**
   * Quem cadastra no balcão não informa estoque: a peça nasce zerada na loja da venda, e o estoque entra pela
   * entrada. Sem isso, a venda ganharia um jeito de criar unidade sem nota.
   */
  estoqueInicial?: boolean
}

type FormState = { nome: string; valor: string; quantidadeEstoque: string; ncm: string; cest: string }

const FORM_VAZIO: FormState = { nome: '', valor: '', quantidadeEstoque: '0', ncm: '', cest: '' }

function paraFormState(p?: PecaInicial, nomeInicial?: string): FormState {
  if (!p) return { ...FORM_VAZIO, nome: nomeInicial ?? '' }
  return { nome: p.nome, valor: p.valor, quantidadeEstoque: String(p.quantidadeEstoque), ncm: p.ncm ?? '', cest: p.cest ?? '' }
}

export function PecaForm({
  trigger,
  pecaInicial,
  onSaved,
  nomeInicial,
  onCriada,
  triggerClassName = 'inline-flex cursor-pointer',
  open,
  onOpenChange,
  lojaEstoque,
  estoqueInicial = true,
}: Props) {
  const [openInterno, setOpenInterno] = useState(false)
  const [loading, setLoading] = useState(false)
  const [form, setForm] = useState<FormState>(paraFormState(pecaInicial, nomeInicial))

  const isEdit = Boolean(pecaInicial)
  const controlado = open !== undefined
  const aberto = controlado ? open : openInterno

  function mudarAberto(v: boolean) {
    if (controlado) onOpenChange?.(v)
    else setOpenInterno(v)
  }

  // Relê o nome digitado a cada abertura — o `useState` só valeu na primeira, e no
  // modo controlado a abertura nem passa por aqui dentro.
  useEffect(() => {
    if (aberto) setForm(paraFormState(pecaInicial, nomeInicial))
  }, [aberto]) // eslint-disable-line react-hooks/exhaustive-deps

  function setCampo(campo: keyof FormState, valor: string) {
    setForm(prev => ({ ...prev, [campo]: valor }))
  }

  async function handleSalvar() {
    if (!form.nome.trim()) {
      toast.error('Nome é obrigatório')
      return
    }
    // Unidades inteiras: o servidor recusa decimal. Na edição só vai se mudou: regravar o
    // número lido na abertura apagaria uma venda feita nesse meio-tempo.
    const quantidadeEstoque = estoqueInicial && lojaEstoque && form.quantidadeEstoque ? Number(form.quantidadeEstoque) : 0
    const estoqueMudou = !pecaInicial || quantidadeEstoque !== pecaInicial.quantidadeEstoque
    // NCM e CEST: só no Editar e só o campo que mudou, pelo mesmo motivo do estoque (uma nota de entrada pode ter gravado o outro
    // desde a abertura; campo omitido o servidor mantém).
    const fiscal: FiscalDigitado = {}
    if (pecaInicial) {
      if (form.ncm !== (pecaInicial.ncm ?? '')) fiscal.ncm = form.ncm
      if (form.cest !== (pecaInicial.cest ?? '')) fiscal.cest = form.cest
    }
    const fiscalMudou = Object.keys(fiscal).length > 0
    if (fiscalMudou) {
      const conferido = normalizarFiscalDoCadastro(fiscal, { ncm: pecaInicial?.ncm ?? null, cest: pecaInicial?.cest ?? null })
      if (!conferido.ok) { toast.error(conferido.error); return }
    }
    const input: PecaInput = {
      nome: form.nome,
      valor: form.valor ? parseFloat(form.valor) : 0,
      quantidadeEstoque,
      lojaId: estoqueMudou ? lojaEstoque?.id ?? null : null,
      ...(fiscalMudou ? { fiscal } : {}),
    }
    setLoading(true)
    try {
      if (isEdit && pecaInicial) {
        const r = await atualizarPecaAction(pecaInicial.id, input)
        if (!r.ok) { toast.error(r.erro); return }
        toast.success('Peça atualizada!')
      } else {
        const r = await criarPecaAction(input)
        if (!r.ok) { toast.error(r.erro); return }
        toast.success('Peça cadastrada!')
        onCriada?.(r.dados)
      }
      mudarAberto(false)
      onSaved?.()
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Erro ao salvar')
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      {trigger && (
        <div onClick={() => mudarAberto(true)} className={triggerClassName}>
          {trigger}
        </div>
      )}
      <Dialog open={aberto} onOpenChange={(v) => { mudarAberto(v); if (!v && !pecaInicial) setForm(FORM_VAZIO) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{isEdit ? 'Editar Peça' : 'Nova Peça'}</DialogTitle>
          </DialogHeader>

          <div className="space-y-4 pt-2">
            <div className="space-y-1">
              <Label>Nome *</Label>
              <Input
                value={form.nome}
                onChange={e => setCampo('nome', e.target.value)}
                placeholder="Ex: Pastilha de freio dianteira"
              />
            </div>
            <div className="space-y-1">
              <Label>Valor (R$)</Label>
              <CurrencyInput
                value={form.valor}
                onChange={v => setCampo('valor', v)}
                placeholder="0,00"
              />
            </div>
            {estoqueInicial && lojaEstoque && <div className="space-y-1">
              <Label>Estoque em {lojaEstoque.nome} (unidades)</Label>
              <Input
                type="number"
                min="0"
                step="1"
                value={form.quantidadeEstoque}
                onChange={e => setCampo('quantidadeEstoque', e.target.value)}
              />
            </div>}
            {isEdit && <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="peca-ncm">NCM</Label>
                <Input id="peca-ncm" inputMode="numeric" value={form.ncm} onChange={e => setCampo('ncm', e.target.value)} placeholder="87141000" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="peca-cest">CEST (opcional)</Label>
                <Input id="peca-cest" inputMode="numeric" value={form.cest} onChange={e => setCampo('cest', e.target.value)} placeholder="2800100" />
              </div>
            </div>}
          </div>

          <DialogFooter showCloseButton>
            <Button onClick={handleSalvar} disabled={loading}>
              {loading ? 'Salvando...' : 'Salvar'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
