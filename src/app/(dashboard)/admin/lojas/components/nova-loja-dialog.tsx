'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import { CepInput } from '@/components/ui/cep-input'
import { Info, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { regrasDaLojaNova } from '@/lib/grupo-cnpj'
import { criarLojaAction } from '../actions'
import { CAMPOS_DO_CNPJ, CamposDoCnpj, CNPJ_EM_BRANCO } from '../../components/campos-do-cnpj'
import { CLASSE_DO_SELECT, CnpjDaLojaFixo, CnpjDaLojaSelect, NOVO_CNPJ, type CnpjDoGrupo } from './cnpj-da-loja-campo'

/** `variosCnpjs`: a chave `grupo_varios_cnpjs` vale para o grupo (lida no servidor). Sem ela, a tela esconde o Tipo e o CNPJ novo; o servidor recusa o resto. */
type Grupo = { id: string; nome: string; variosCnpjs: boolean; cnpjs: CnpjDoGrupo[] }

export function NovaLojaDialog({ grupos, grupoIdDefault }: { grupos: Grupo[]; grupoIdDefault: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [nome, setNome] = useState('')
  const [cidade, setCidade] = useState('')
  const [endereco, setEndereco] = useState('')
  const [cep, setCep] = useState('')
  const [grupoId, setGrupoId] = useState(grupoIdDefault)
  const [tipo, setTipo] = useState<'loja' | 'cd'>('loja')
  const [cnpjId, setCnpjId] = useState('')
  const [cnpjNovo, setCnpjNovo] = useState(CNPJ_EM_BRANCO)
  // Recusa do servidor: fica à vista no diálogo, que não fecha. Mudar o grupo, o tipo ou o CNPJ da loja a tira: a frase era sobre a escolha de antes.
  const [erro, setErro] = useState<string | null>(null)

  // Tipo e CNPJ valem pelo grupo escolhido: a escolha de outro grupo não vale neste, e a de CD some onde a chave está desligada.
  const grupo = grupos.find(g => g.id === grupoId)
  const cnpjs = grupo?.cnpjs ?? []
  const varios = grupo?.variosCnpjs ?? false
  const { aceitaCd, aceitaCnpjNovo } = regrasDaLojaNova(varios, cnpjs.length)
  const ehCd = aceitaCd && tipo === 'cd'
  const escolha = (cnpjId === NOVO_CNPJ && aceitaCnpjNovo) || cnpjs.some(c => c.id === cnpjId) ? cnpjId : (cnpjs[0]?.id ?? NOVO_CNPJ)
  const cadastraCnpj = !ehCd && escolha === NOVO_CNPJ

  function mudarAberto(aberto: boolean) {
    if (!aberto) setErro(null)
    setOpen(aberto)
  }

  async function handleSalvar() {
    if (!nome.trim() || !cidade.trim() || !endereco.trim() || !grupoId || (cadastraCnpj && !cnpjNovo.cnpj.trim())) {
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
      formData.set('grupoId', grupoId)
      if (aceitaCd) formData.set('tipo', tipo)
      if (cadastraCnpj) for (const campo of CAMPOS_DO_CNPJ) formData.set(campo, cnpjNovo[campo])
      else if (!ehCd) formData.set('cnpjGrupoId', escolha)
      // A recusa volta como valor: lançada, a frase some no build de produção (#404).
      const r = await criarLojaAction(formData)
      if (!r.ok) {
        setErro(r.erro)
        return
      }
      const { geocodificado } = r.dados
      if (cep.trim() && !geocodificado) {
        toast.warning('Loja criada, mas não foi possível localizar o CEP no mapa. O frete não poderá ser calculado até ajustar o endereço.')
      } else {
        toast.success('Loja criada!')
      }
      setOpen(false)
      setNome(''); setCidade(''); setEndereco(''); setCep(''); setTipo('loja'); setCnpjId(''); setCnpjNovo(CNPJ_EM_BRANCO)
      router.refresh()
    } catch {
      setErro('Não deu para salvar agora. Tente de novo.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <Button onClick={() => setOpen(true)} size="sm" className="gap-1.5">
        <Plus size={15} /> Nova Loja
      </Button>
      {/* Enquanto salva, Esc e clique fora não fecham: a resposta que chegasse depois voltaria na próxima abertura. */}
      <Dialog open={open} onOpenChange={aberto => { if (aberto || !loading) mudarAberto(aberto) }}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
          <DialogHeader><DialogTitle>Nova Loja</DialogTitle></DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="loja-grupo" className="text-xs">Grupo *</Label>
              <select id="loja-grupo" value={grupoId} onChange={e => { setErro(null); setGrupoId(e.target.value) }} className={CLASSE_DO_SELECT}>
                {grupos.map(g => <option key={g.id} value={g.id}>{g.nome}</option>)}
              </select>
            </div>
            {aceitaCd && (
              <div className="space-y-1.5">
                <Label htmlFor="loja-tipo" className="text-xs">Tipo *</Label>
                <select id="loja-tipo" value={tipo} onChange={e => { setErro(null); setTipo(e.target.value === 'cd' ? 'cd' : 'loja') }} className={CLASSE_DO_SELECT}>
                  <option value="loja">Loja</option>
                  <option value="cd">CD (guarda motos, sem CNPJ)</option>
                </select>
                <p className="text-[11px] text-muted-foreground">O tipo não muda depois de criado.</p>
              </div>
            )}
            <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="loja-nome" className="text-xs">Nome *</Label>
                <Input id="loja-nome" value={nome} onChange={e => setNome(e.target.value)} className="h-9 text-sm" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="loja-cidade" className="text-xs">Cidade *</Label>
                <Input id="loja-cidade" value={cidade} onChange={e => setCidade(e.target.value)} className="h-9 text-sm" />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="loja-endereco" className="text-xs">Endereço *</Label>
                <Input id="loja-endereco" value={endereco} onChange={e => setEndereco(e.target.value)} className="h-9 text-sm" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="loja-cep" className="text-xs">CEP</Label>
                <CepInput id="loja-cep" value={cep} onChange={setCep} className="h-9 text-sm" />
              </div>
            </div>
            {ehCd ? (
              <p role="note" className="flex gap-2 rounded-md border bg-muted px-2.5 py-2 text-xs text-muted-foreground">
                <Info size={14} className="mt-px shrink-0" aria-hidden />O CD guarda motos. Não vende e não tem CNPJ.
              </p>
            ) : !varios && cnpjs.length === 1 ? (
              <CnpjDaLojaFixo cnpj={cnpjs[0]} />
            ) : (
              <>
                {cnpjs.length > 0 && (
                  <CnpjDaLojaSelect cnpjs={cnpjs} valor={escolha} onChange={id => { setErro(null); setCnpjId(id) }} comNovo={aceitaCnpjNovo}
                    ajuda={escolha === NOVO_CNPJ ? undefined : 'Para corrigir os dados deste CNPJ, use Editar Grupo › CNPJs do grupo.'} />
                )}
                {cadastraCnpj && (
                  <div className="space-y-3 border-t pt-3">
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Dados do CNPJ novo</p>
                    <CamposDoCnpj idBase="cnpj-novo" valores={cnpjNovo} onChange={(campo, valor) => { setErro(null); setCnpjNovo(prev => ({ ...prev, [campo]: valor })) }} />
                  </div>
                )}
              </>
            )}
            {erro && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{erro}</p>}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => mudarAberto(false)} disabled={loading}>Cancelar</Button>
            <Button onClick={handleSalvar} disabled={loading}>{loading ? 'Salvando...' : 'Criar'}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
