'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import { CepInput } from '@/components/ui/cep-input'
import { Pencil, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { editarLojaAction, trocarCnpjDaLojaAction } from '../actions'
import { CnpjDaLojaSelect, type CnpjDoGrupo } from './cnpj-da-loja-campo'

type Loja = {
  id: string
  nome: string
  cidade: string
  endereco: string
  cep: string | null
  fabricaEmail: string | null
  temFabricaSenha: boolean
  cnpjGrupoId: string | null
}

/** `cnpjs`: os CNPJs do grupo, só quando a loja pode trocar de CNPJ (chave `grupo_varios_cnpjs` ligada para o grupo e tipo loja). O servidor recusa o resto. */
export function EditarLojaDialog({ loja, cnpjs }: { loja: Loja; cnpjs?: CnpjDoGrupo[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [nome, setNome] = useState(loja.nome)
  const [cidade, setCidade] = useState(loja.cidade)
  const [endereco, setEndereco] = useState(loja.endereco)
  const [cep, setCep] = useState(loja.cep ?? '')
  const [fabricaEmail, setFabricaEmail] = useState(loja.fabricaEmail ?? '')
  const [fabricaSenha, setFabricaSenha] = useState('')
  const [cnpjId, setCnpjId] = useState(loja.cnpjGrupoId ?? '')
  // Recusa do servidor: fica à vista no diálogo, que não fecha. Mudar o CNPJ da loja a tira: a frase era sobre a escolha de antes.
  const [erro, setErro] = useState<string | null>(null)
  // Um CNPJ só no grupo: não há para onde trocar.
  const opcoes = cnpjs ?? []
  const podeTrocar = !!loja.cnpjGrupoId && opcoes.length > 1

  function handleOpen() {
    setNome(loja.nome)
    setCidade(loja.cidade)
    setEndereco(loja.endereco)
    setCep(loja.cep ?? '')
    setFabricaEmail(loja.fabricaEmail ?? '')
    setFabricaSenha('')
    setCnpjId(loja.cnpjGrupoId ?? '')
    setErro(null)
    setOpen(true)
  }

  async function handleSalvar() {
    if (!nome.trim() || !cidade.trim() || !endereco.trim()) {
      toast.error('Preencha todos os campos')
      return
    }
    setLoading(true)
    setErro(null)
    try {
      const formData = new FormData()
      formData.set('nome', nome)
      formData.set('cidade', cidade)
      formData.set('endereco', endereco)
      formData.set('cep', cep)
      formData.set('fabricaEmail', fabricaEmail)
      formData.set('fabricaSenha', fabricaSenha)
      // A recusa volta como valor: lançada, a frase some no build de produção (#404).
      const r = await editarLojaAction(loja.id, formData)
      if (!r.ok) {
        setErro(r.erro)
        return
      }
      // A troca é uma ação à parte, depois da edição: se ela recusar, a edição já gravada aparece na lista.
      if (podeTrocar && cnpjId !== loja.cnpjGrupoId) {
        const troca = await trocarCnpjDaLojaAction(loja.id, cnpjId)
        if (!troca.ok) {
          setErro(troca.erro)
          router.refresh()
          return
        }
      }
      const { geocodificado } = r.dados
      if (cep.trim() && !geocodificado) {
        toast.warning('Loja atualizada, mas não foi possível localizar o CEP no mapa. O frete não poderá ser calculado até ajustar o endereço.')
      } else {
        toast.success('Loja atualizada!')
      }
      setOpen(false)
      router.refresh()
    } catch {
      setErro('Não deu para salvar agora. Tente de novo.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <Button onClick={handleOpen} size="sm" variant="outline" className="gap-1.5">
        <Pencil size={14} /> Editar
      </Button>
      {/* Enquanto salva (editar e, se mudou o CNPJ, trocar), Esc e clique fora não fecham: a resposta que chegasse depois cairia no diálogo reaberto. */}
      <Dialog open={open} onOpenChange={aberto => { if (aberto || !loading) setOpen(aberto) }}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
          <DialogHeader><DialogTitle>Editar Loja</DialogTitle></DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="loja-nome" className="text-xs">Nome *</Label>
              <Input id="loja-nome" value={nome} onChange={e => setNome(e.target.value)} className="h-9 text-sm" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="loja-cidade" className="text-xs">Cidade *</Label>
              <Input id="loja-cidade" value={cidade} onChange={e => setCidade(e.target.value)} className="h-9 text-sm" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="loja-endereco" className="text-xs">Endereço *</Label>
              <Input id="loja-endereco" value={endereco} onChange={e => setEndereco(e.target.value)} className="h-9 text-sm" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="loja-cep" className="text-xs">CEP</Label>
              <CepInput id="loja-cep" value={cep} onChange={setCep} className="h-9 text-sm" />
              <p className="text-[11px] text-muted-foreground">Usado pra calcular frete no Simulador.</p>
            </div>
            {podeTrocar && (
              <>
                <CnpjDaLojaSelect cnpjs={opcoes} valor={cnpjId} onChange={id => { setErro(null); setCnpjId(id) }} />
                <p role="note" className="flex gap-2 rounded-md border border-warning/40 bg-warning/10 px-2.5 py-2 text-xs text-warning">
                  <TriangleAlert size={14} className="mt-px shrink-0" aria-hidden />
                  Trocar o CNPJ serve para corrigir o cadastro da loja. As motos já compradas continuam com o CNPJ de entrada que tinham.
                </p>
              </>
            )}
            <details className="space-y-3 rounded-lg border px-3 py-2" open={!!loja.fabricaEmail || loja.temFabricaSenha}>
              <summary className="cursor-pointer text-sm font-medium">Portal da fábrica <span className="ml-1 text-xs font-normal text-muted-foreground">e-mail e senha</span></summary>
              <div className="space-y-1.5">
                <Label htmlFor="loja-fabrica-email" className="text-xs">E-mail</Label>
                <Input id="loja-fabrica-email" value={fabricaEmail} onChange={e => setFabricaEmail(e.target.value)} className="h-9 text-sm" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="loja-fabrica-senha" className="text-xs">Senha</Label>
                <Input
                  id="loja-fabrica-senha"
                  type="password"
                  autoComplete="new-password"
                  value={fabricaSenha}
                  onChange={e => setFabricaSenha(e.target.value)}
                  placeholder={loja.temFabricaSenha ? '•••••• (deixe vazio para manter)' : 'senha do portal'}
                  className="h-9 text-sm"
                />
              </div>
              <p className="text-[11px] text-muted-foreground">
                Cada loja tem o cadastro dela no portal. Em branco, esta loja fica
                de fora da sincronização de garantias e do aviso de pedidos.
              </p>
            </details>
          </div>
          {erro && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{erro}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setOpen(false)} disabled={loading}>Cancelar</Button>
            <Button onClick={handleSalvar} disabled={loading}>{loading ? 'Salvando...' : 'Salvar'}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
