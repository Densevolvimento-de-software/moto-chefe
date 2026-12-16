'use client'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { dataEHoraBrt } from '@/lib/data-venda'
import { formatarCpfCnpj } from '@/lib/documento'
import type { LinhaCnpj } from '@/lib/notagateway/notas-fiscais-tela'
import { enviarLogoDanfeAction, previaLogoDanfeAction } from '../actions'

type Previa = { dataUrl: string; kb: number; original: { kb: number } }

/**
 * A logo do DANFE do CNPJ aberto no painel: a atual (`logoUrl` é o link assinado de vida curta da cópia no bucket privado), quando e
 * por quem foi enviada, e o botão do diálogo com prévia. O diálogo vive aqui, fora do botão: o revalidatePath do envio não o desmonta.
 */
export function LogoDanfeSecao({ grupoId, c, logoUrl }: { grupoId: string; c: LinhaCnpj; logoUrl: string | null }) {
  const [aberto, setAberto] = useState(false)

  return (
    <div className="px-6 py-5 space-y-3">
      <div>
        <h3 className="font-medium text-foreground text-sm">Logo no DANFE</h3>
        <p className="text-xs text-muted-foreground mt-0.5">Sai no quadro do emitente das notas emitidas depois do envio.</p>
      </div>
      {c.ng ? (<>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span>Logo atual:</span>
          {logoUrl
            ? <img src={logoUrl} alt={`Logo de ${formatarCpfCnpj(c.cnpj)}`} className="h-8 w-auto" />
            : <span className="text-muted-foreground">Nenhuma</span>}
          {c.logoEnviadaEm && (
            <span className="text-xs text-muted-foreground">Enviada em {dataEHoraBrt(c.logoEnviadaEm)}{c.logoEnviadaPor ? ` por ${c.logoEnviadaPor}` : ''}</span>
          )}
        </div>
        <Button size="sm" variant={logoUrl ? 'secondary' : 'default'} onClick={() => setAberto(true)}>
          {logoUrl ? 'Trocar logo' : 'Enviar logo'}
        </Button>
        {aberto && <EnviarLogoForm grupoId={grupoId} c={c} onFechar={() => setAberto(false)} />}
      </>) : (
        <p className="text-sm text-muted-foreground">Configure a Nota Gateway antes. Depois disso, o envio do logo fica disponível.</p>
      )}
    </div>
  )
}

function EnviarLogoForm({ grupoId, c, onFechar }: { grupoId: string; c: LinhaCnpj; onFechar: () => void }) {
  const [site, setSite] = useState(c.siteDanfe ?? '')
  const [arquivo, setArquivo] = useState<File | null>(null)
  const [previa, setPrevia] = useState<Previa | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [pendente, iniciar] = useTransition()
  // `pendente` vale também para a prévia, que não grava nada e pode ser abandonada: ali `previa` ainda é nula.
  const enviando = pendente && previa !== null

  function fechar() {
    setArquivo(null); setPrevia(null); setErro(null)
    onFechar()
  }

  function form(f: File) {
    const fd = new FormData()
    fd.set('grupoId', grupoId)
    fd.set('cnpjGrupoId', c.cnpjGrupoId)
    fd.set('arquivo', f)
    fd.set('site', site)
    return fd
  }

  function escolher(f: File | undefined) {
    if (!f) return
    setArquivo(f); setPrevia(null); setErro(null)
    iniciar(async () => {
      const r = await previaLogoDanfeAction(form(f))
      if (!r.ok) { setErro(r.erro); return }
      setPrevia({ dataUrl: r.dataUrl, kb: r.kb, original: { kb: Math.round(f.size / 1024) } })
    })
  }

  function enviar() {
    if (!arquivo) return
    iniciar(async () => {
      const r = await enviarLogoDanfeAction(form(arquivo))
      if (!r.ok) { setErro(r.erro); return }
      toast.success(`Logo de ${formatarCpfCnpj(c.cnpj)} enviada. Vale para as próximas notas.`)
      fechar()
    })
  }

  return (
    <Dialog open onOpenChange={aberto => { if (!aberto && !enviando) fechar() }} disablePointerDismissal>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Enviar logo do DANFE · {formatarCpfCnpj(c.cnpj)}</DialogTitle>
          <DialogDescription>O MOVA monta a imagem do quadro do emitente com a logo e os dados da empresa cadastrados na Nota Gateway. Confira antes de enviar.</DialogDescription>
        </DialogHeader>

        <div className="space-y-1">
          <Label htmlFor="site-danfe" className="text-xs">Site (opcional)</Label>
          <Input
            id="site-danfe" value={site} disabled={pendente} placeholder="www.sualoja.com.br"
            onChange={e => setSite(e.target.value)}
            onBlur={() => { if (arquivo) escolher(arquivo) }}
          />
        </div>

        <input
          type="file"
          accept="image/png,image/jpeg"
          disabled={pendente}
          onChange={e => escolher(e.target.files?.[0])}
          className="text-sm file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1.5 file:text-foreground"
        />

        {pendente && !previa && <p className="text-sm text-muted-foreground">Ajustando a imagem...</p>}
        {erro && <p className="text-sm text-destructive">{erro}</p>}

        {previa && (
          <div className="space-y-4">
            <figure className="space-y-1.5">
              <figcaption className="text-xs text-muted-foreground">Imagem que vai para o quadro do emitente no DANFE</figcaption>
              <div className="overflow-x-auto rounded-md border">
                <img src={previa.dataUrl} alt="Imagem do quadro do emitente" width={488} height={158} />
              </div>
              <p className="text-xs text-muted-foreground">{previa.kb} KB · arquivo enviado com {previa.original.kb} KB</p>
            </figure>
            <p className="rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-sm">
              Vale para notas emitidas depois do envio. Não dá para apagar; para trocar, envie outra.
            </p>
          </div>
        )}

        <DialogFooter>
          <Button variant="secondary" onClick={fechar} disabled={pendente}>Cancelar</Button>
          <Button onClick={enviar} disabled={!previa || pendente}>Enviar para a nota fiscal</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
