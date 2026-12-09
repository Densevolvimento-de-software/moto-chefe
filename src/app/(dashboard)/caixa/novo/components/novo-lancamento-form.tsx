'use client'
import { useState } from 'react'
import { hojeBrt } from '@/lib/data-venda'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { CurrencyInput } from '@/components/ui/currency-input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { FileCheck, X } from 'lucide-react'
import { toast } from 'sonner'
import { useRouter } from 'next/navigation'
import { criarLancamentoAction } from '../../actions'
import { REGRA_COMPROVANTE } from '@/lib/comprovante-caixa'
import { prepararAnexo } from '@/lib/anexo-upload-navegador'
import Link from 'next/link'

type Loja = { id: string; nome: string }

export function NovoLancamentoForm({
  lojas,
  lojaUsuarioId,
  isAdmin,
  categoriasEntrada,
  categoriasSaida,
}: {
  lojas: Loja[]
  lojaUsuarioId: string | null
  isAdmin: boolean
  categoriasEntrada: string[]
  categoriasSaida: string[]
}) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)

  const [tipo, setTipo] = useState<'entrada' | 'saida'>('saida')
  const [categoria, setCategoria] = useState('')
  const [descricao, setDescricao] = useState('')
  const [valor, setValor] = useState('')
  const [data, setData] = useState(hojeBrt())
  const [lojaId, setLojaId] = useState(lojaUsuarioId ?? lojas[0]?.id ?? '')
  const [arquivo, setArquivo] = useState<File | null>(null)
  const [preparando, setPreparando] = useState(false)

  // Foto grande é comprimida aqui; PDF grande vira aviso antes de qualquer envio (#679).
  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setPreparando(true)
    const pronto = await prepararAnexo(file, REGRA_COMPROVANTE)
    setPreparando(false)
    if (!pronto.ok) { toast.error(pronto.erro); return }
    setArquivo(pronto.arquivo)
  }

  const categorias = tipo === 'entrada' ? categoriasEntrada : categoriasSaida
  const isSaida = tipo === 'saida'
  const comprovanteOk = !isSaida || arquivo !== null

  async function handleSalvar() {
    if (!categoria || !valor || !data || !lojaId) {
      toast.error('Preencha todos os campos obrigatórios')
      return
    }
    if (isSaida && !arquivo) {
      toast.error('Comprovante obrigatório para saídas')
      return
    }

    setLoading(true)
    try {
      // O arquivo vai junto: o servidor confere a loja e monta o caminho antes de subir (#153).
      const comprovante = arquivo ? new FormData() : undefined
      if (arquivo) comprovante!.append('file', arquivo)

      const r = await criarLancamentoAction({
        lojaId,
        tipo,
        categoria,
        descricao: descricao.trim() || undefined,
        valor,
        data,
      }, comprovante)
      if (!r.ok) { toast.error(r.erro); return }
      toast.success('Lançamento registrado!')
      router.push('/caixa')
    } catch {
      // 413 da Vercel chega como exceção com o texto cru do Next; a frase diz o que fazer (#679).
      toast.error('Não deu para registrar o lançamento. Tente de novo; se o comprovante for grande, tire a foto em resolução menor.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="bg-card rounded-lg border p-6 space-y-5">
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label>Tipo *</Label>
          <select
            value={tipo}
            onChange={e => { setTipo(e.target.value as 'entrada' | 'saida'); setCategoria(''); setArquivo(null) }}
            className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm outline-none"
          >
            <option value="entrada">Entrada</option>
            <option value="saida">Saída</option>
          </select>
        </div>
        <div className="space-y-2">
          <Label>Loja *</Label>
          <select
            value={lojaId}
            onChange={e => setLojaId(e.target.value)}
            disabled={!isAdmin}
            className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm outline-none disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {lojas.map(l => (
              <option key={l.id} value={l.id}>{l.nome}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="space-y-2">
        <Label>Categoria *</Label>
        <select
          value={categoria}
          onChange={e => setCategoria(e.target.value)}
          className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm outline-none"
        >
          <option value="">Selecione...</option>
          {categorias.map(c => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label>Valor (R$) *</Label>
          <CurrencyInput
            value={valor}
            onChange={setValor}
            placeholder="0,00"
          />
        </div>
        <div className="space-y-2">
          <Label>Data *</Label>
          <Input type="date" value={data} onChange={e => setData(e.target.value)} />
        </div>
      </div>

      <div className="space-y-2">
        <Label>Descrição</Label>
        <Textarea
          value={descricao}
          onChange={e => setDescricao(e.target.value)}
          placeholder="Detalhes do lançamento..."
          rows={2}
        />
      </div>

      <div className="space-y-2">
        <Label>
          Comprovante {isSaida && <span className="text-destructive">*</span>}
          {!isSaida && <span className="text-muted-foreground text-xs ml-1">(opcional)</span>}
        </Label>
        {arquivo ? (
          <div className="flex items-center gap-2 border rounded-md px-3 py-2 bg-success/10 border-success/30">
            <FileCheck size={16} className="text-success shrink-0" />
            <span className="text-sm text-success truncate flex-1">{arquivo.name}</span>
            <span className="text-xs text-success">{(arquivo.size / 1024).toFixed(0)} KB</span>
            <button
              type="button"
              onClick={() => setArquivo(null)}
              className="text-success hover:text-destructive p-0.5"
            >
              <X size={14} />
            </button>
          </div>
        ) : (
          <input
            type="file"
            accept={REGRA_COMPROVANTE.tipos.join(',')}
            onChange={handleFileChange}
            disabled={preparando}
            className="block w-full text-sm text-muted-foreground file:mr-4 file:py-2 file:px-4 file:rounded-md file:border-0 file:text-sm file:font-medium file:bg-muted file:text-foreground hover:file:bg-border cursor-pointer"
          />
        )}
        {preparando && <p className="text-sm text-muted-foreground">Preparando o arquivo...</p>}
      </div>

      <div className="flex justify-end gap-3 pt-2">
        <Link href="/caixa">
          <Button variant="outline">Cancelar</Button>
        </Link>
        <Button onClick={handleSalvar} disabled={loading || preparando || !comprovanteOk}>
          {loading ? 'Salvando...' : 'Salvar Lançamento'}
        </Button>
      </div>
    </div>
  )
}
