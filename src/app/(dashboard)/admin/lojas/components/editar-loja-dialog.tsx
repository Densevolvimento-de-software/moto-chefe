'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import { CepInput } from '@/components/ui/cep-input'
import { Pencil } from 'lucide-react'
import { toast } from 'sonner'
import { diaBrt } from '@/lib/data-venda'
import { editarLojaAction } from '../actions'

type Loja = {
  id: string
  nome: string
  cidade: string
  endereco: string
  cep: string | null
  fabricaEmail: string | null
  temFabricaSenha: boolean
  /** ISO de quando a chave da API foi cadastrada; nulo se não há chave. A chave em si nunca chega aqui. */
  fabricaApiChaveEm: string | null
  fabricaApiFinal: string | null
}

export function EditarLojaDialog({ loja }: { loja: Loja }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [nome, setNome] = useState(loja.nome)
  const [cidade, setCidade] = useState(loja.cidade)
  const [endereco, setEndereco] = useState(loja.endereco)
  const [cep, setCep] = useState(loja.cep ?? '')
  const [fabricaEmail, setFabricaEmail] = useState(loja.fabricaEmail ?? '')
  const [fabricaSenha, setFabricaSenha] = useState('')
  const [fabricaApiChave, setFabricaApiChave] = useState('')
  const [removerChave, setRemoverChave] = useState(false)

  function handleOpen() {
    setNome(loja.nome)
    setCidade(loja.cidade)
    setEndereco(loja.endereco)
    setCep(loja.cep ?? '')
    setFabricaEmail(loja.fabricaEmail ?? '')
    setFabricaSenha('')
    setFabricaApiChave('')
    setRemoverChave(false)
    setOpen(true)
  }

  async function handleSalvar() {
    if (!nome.trim() || !cidade.trim() || !endereco.trim()) {
      toast.error('Preencha todos os campos')
      return
    }
    setLoading(true)
    try {
      const formData = new FormData()
      formData.set('nome', nome)
      formData.set('cidade', cidade)
      formData.set('endereco', endereco)
      formData.set('cep', cep)
      formData.set('fabricaEmail', fabricaEmail)
      formData.set('fabricaSenha', fabricaSenha)
      formData.set('fabricaApiChave', fabricaApiChave)
      formData.set('removerFabricaApiChave', String(removerChave))
      const { geocodificado } = await editarLojaAction(loja.id, formData)
      if (cep.trim() && !geocodificado) {
        toast.warning('Loja atualizada, mas não foi possível localizar o CEP no mapa. O frete não poderá ser calculado até ajustar o endereço.')
      } else {
        toast.success('Loja atualizada!')
      }
      setOpen(false)
      router.refresh()
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Erro ao salvar')
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <Button onClick={handleOpen} size="sm" variant="outline" className="gap-1.5">
        <Pencil size={14} /> Editar
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Editar Loja</DialogTitle></DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Nome *</Label>
              <Input value={nome} onChange={e => setNome(e.target.value)} className="h-9 text-sm" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Cidade *</Label>
              <Input value={cidade} onChange={e => setCidade(e.target.value)} className="h-9 text-sm" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Endereço *</Label>
              <Input value={endereco} onChange={e => setEndereco(e.target.value)} className="h-9 text-sm" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">CEP</Label>
              <CepInput value={cep} onChange={setCep} className="h-9 text-sm" />
              <p className="text-[11px] text-muted-foreground">Usado pra calcular frete no Simulador.</p>
            </div>
            <div className="border-t pt-3 space-y-3">
              <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Portal da fábrica</p>
              <div className="space-y-1.5">
                <Label className="text-xs">E-mail</Label>
                <Input value={fabricaEmail} onChange={e => setFabricaEmail(e.target.value)} className="h-9 text-sm" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Senha</Label>
                <Input
                  type="password"
                  autoComplete="new-password"
                  value={fabricaSenha}
                  onChange={e => setFabricaSenha(e.target.value)}
                  placeholder={loja.temFabricaSenha ? '•••••• (deixe vazio para manter)' : 'senha do portal'}
                  className="h-9 text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Chave da API da fábrica</Label>
                <Input
                  type="password"
                  autoComplete="new-password"
                  value={fabricaApiChave}
                  onChange={e => setFabricaApiChave(e.target.value)}
                  placeholder={loja.fabricaApiChaveEm ? '•••••• (deixe vazio para manter)' : 'mcb_live_...'}
                  className="h-9 text-sm"
                />
                {loja.fabricaApiChaveEm && (
                  <>
                    <p className="text-[11px] text-muted-foreground">
                      Cadastrada em {diaBrt(loja.fabricaApiChaveEm)}{loja.fabricaApiFinal ? ` · final ${loja.fabricaApiFinal}` : ''}
                    </p>
                    <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
                      <input type="checkbox" checked={removerChave} onChange={e => setRemoverChave(e.target.checked)} />
                      remover chave
                    </label>
                  </>
                )}
              </div>
              <p className="text-[11px] text-muted-foreground">
                Cada loja tem o cadastro dela no portal. Em branco, esta loja fica
                de fora da sincronização de garantias e do aviso de pedidos.
              </p>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setOpen(false)}>Cancelar</Button>
            <Button onClick={handleSalvar} disabled={loading}>{loading ? 'Salvando...' : 'Salvar'}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
