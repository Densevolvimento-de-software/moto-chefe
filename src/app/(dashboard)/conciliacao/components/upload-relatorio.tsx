'use client'
import { useRef, useState } from 'react'
import type { MaquininhaDoGrupo } from '@/lib/maquininhas'
import type { CnpjDaTela } from '@/lib/cnpj-na-tela'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Upload, Loader2 } from 'lucide-react'
import { importarRelatorioAction } from '../actions'
import { separarPorRelatorio } from '@/lib/operadoras'

/**
 * `podeImportar`: o mesmo `podeGerirConciliacao` com que `importarRelatorio` recusa; sem ele, nada aparece.
 * `cnpjs`: só em grupo de 2 CNPJs (#633); com eles cada maquininha mostra o CNPJ e a escolha começa em branco, porque a
 * primeira da lista seria a de um CNPJ qualquer.
 */
export function UploadRelatorio({ maquininhas: doGrupo, cnpjs, podeImportar }: { maquininhas: MaquininhaDoGrupo[]; cnpjs: CnpjDaTela[] | null; podeImportar: boolean }) {
  const { comRelatorio: maquininhas, manuais } = separarPorRelatorio(doGrupo)
  const semOpcao = manuais.length > 0 ? 'Nenhuma com relatório' : 'Nenhuma maquininha cadastrada'
  const semEscolha = maquininhas.length > 0 ? 'Escolha a maquininha' : semOpcao
  const rotulo = (m: MaquininhaDoGrupo) => {
    const cnpj = cnpjs?.find(c => c.id === m.cnpjGrupoId)
    return cnpj ? `${m.nome} · ${cnpj.rotulo}` : m.nome
  }
  const fileRef = useRef<HTMLInputElement>(null)
  const [maquininhaId, setMaquininhaId] = useState(cnpjs ? '' : maquininhas[0]?.id ?? '')
  const [loading, setLoading] = useState(false)

  if (!podeImportar) return null

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    // Com 2+ CNPJs a escolha começa em branco: avisa antes de subir o arquivo, que o servidor recusaria do mesmo jeito.
    if (!maquininhaId) { toast.error('Escolha a maquininha.'); return }
    const file = fileRef.current?.files?.[0]
    if (!file) { toast.error('Selecione um arquivo CSV'); return }

    setLoading(true)
    try {
      const fd = new FormData()
      fd.set('maquininhaId', maquininhaId)
      fd.set('file', file)
      const r = await importarRelatorioAction(fd)
      if (!r.ok) { toast.error(r.erro); return }
      const result = r.dados
      const partes = [`${result.importadas} importadas`]
      if (result.conciliadas) partes.push(`${result.conciliadas} conciliadas automaticamente`)
      if (result.duplicadas)  partes.push(`${result.duplicadas} duplicatas ignoradas`)
      if (result.semCodigo)   partes.push(`${result.semCodigo} ${result.semCodigo === 1 ? 'linha sem Código da venda ficou' : 'linhas sem Código da venda ficaram'} de fora`)
      if (result.incompletas) partes.push(`${result.incompletas} ${result.incompletas === 1 ? 'venda com parcela faltando no arquivo ficou' : 'vendas com parcela faltando no arquivo ficaram'} de fora`)
      if (result.naoPagas) partes.push(`${result.naoPagas} ${result.naoPagas === 1 ? 'venda ainda não paga pela Rede ficou' : 'vendas ainda não pagas pela Rede ficaram'} de fora`)
      toast.success(partes.join(' · '))
      if (fileRef.current) fileRef.current.value = ''
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Erro ao importar')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="space-y-2">
      {/* Celular: maquininha e Importar na 1ª linha, arquivo na 2ª; desktop: tudo numa linha. Com CNPJs o rótulo da maquininha
          é longo: o celular usa uma linha para cada campo e o desktop alarga o select. */}
      <form onSubmit={handleSubmit} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 lg:flex lg:gap-3">
        <Select value={maquininhaId} onValueChange={v => v && setMaquininhaId(v)}>
          <SelectTrigger className={cn('w-full', cnpjs ? 'col-span-2 lg:w-88' : 'lg:w-44')}>
            <SelectValue placeholder={semEscolha}>
              {(v: string | null) => { const m = maquininhas.find(m => m.id === v); return m ? rotulo(m) : semEscolha }}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {maquininhas.map(m => <SelectItem key={m.id} value={m.id}>{rotulo(m)}</SelectItem>)}
          </SelectContent>
        </Select>

        <input
          ref={fileRef}
          type="file"
          accept=".csv,.txt"
          className="col-span-2 row-start-2 min-w-0 text-sm text-muted-foreground file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-border file:text-xs file:font-medium file:bg-card file:text-foreground hover:file:bg-muted cursor-pointer"
        />

        <Button type="submit" size="sm" disabled={loading}
          className={cnpjs ? 'col-span-2 row-start-3 h-11 w-full text-sm lg:h-7 lg:w-auto lg:text-[0.8rem]' : 'col-start-2 row-start-1'}>
          {loading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
          <span className="ml-1.5">{loading ? 'Importando...' : 'Importar'}</span>
        </Button>
      </form>
      {manuais.length > 0 && (
        <p className="text-xs text-warning">
          Conciliação manual (o relatório não é importado): {manuais.map(rotulo).join(', ')}.
        </p>
      )}
    </div>
  )
}
