'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Info, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { ehRecusaDoCnpj, regrasDaLojaNova } from '@/lib/grupo-cnpj'
import { ehLojaCd, TIPO_CD } from '@/lib/loja-cd'
import { criarLojaAction } from '../actions'
import { CAMPOS_DO_CNPJ, CamposDoCnpj, CNPJ_EM_BRANCO } from '../../components/campos-do-cnpj'
import { CamposDaLoja, LOJA_EM_BRANCO } from '../../components/campos-da-loja'
import { CLASSE_DO_SELECT, CnpjDaLojaFixo, CnpjDaLojaSelect, NOVO_CNPJ, type CnpjDoGrupo } from './cnpj-da-loja-campo'

/** `variosCnpjs`: a chave `grupo_varios_cnpjs` vale para o grupo (lida no servidor). Sem ela, a tela esconde o Tipo e o CNPJ novo; o servidor recusa o resto. */
type Grupo = { id: string; nome: string; variosCnpjs: boolean; cnpjs: CnpjDoGrupo[] }

export function NovaLojaDialog({ grupos, grupoIdDefault }: { grupos: Grupo[]; grupoIdDefault: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [loja, setLoja] = useState(LOJA_EM_BRANCO)
  const [grupoId, setGrupoId] = useState(grupoIdDefault)
  const [tipo, setTipo] = useState<'loja' | typeof TIPO_CD>('loja')
  const [cnpjId, setCnpjId] = useState('')
  const [cnpjNovo, setCnpjNovo] = useState(CNPJ_EM_BRANCO)
  // Recusa do servidor: fica à vista no diálogo, que não fecha. Mudar o grupo, o tipo ou o CNPJ da loja a tira: a frase era sobre a escolha de antes.
  const [erro, setErro] = useState<string | null>(null)
  // A recusa sobre o número do CNPJ novo deixa o campo CNPJ em vermelho, além da frase (protótipo, estado 10).
  const erroDoCnpj = erro !== null && ehRecusaDoCnpj(erro)

  // Tipo e CNPJ valem pelo grupo escolhido: a escolha de outro grupo não vale neste, e a de CD some onde a chave está desligada.
  const grupo = grupos.find(g => g.id === grupoId)
  const cnpjs = grupo?.cnpjs ?? []
  const varios = grupo?.variosCnpjs ?? false
  const { aceitaCd, aceitaCnpjNovo } = regrasDaLojaNova(varios, cnpjs.length)
  const ehCd = aceitaCd && ehLojaCd(tipo)
  const escolha = (cnpjId === NOVO_CNPJ && aceitaCnpjNovo) || cnpjs.some(c => c.id === cnpjId) ? cnpjId : (cnpjs[0]?.id ?? NOVO_CNPJ)
  const cadastraCnpj = !ehCd && escolha === NOVO_CNPJ

  function mudarAberto(aberto: boolean) {
    if (!aberto) setErro(null)
    setOpen(aberto)
  }

  async function handleSalvar() {
    if (!loja.nome.trim() || !loja.cidade.trim() || !loja.endereco.trim() || !grupoId || (cadastraCnpj && !cnpjNovo.cnpj.trim())) {
      toast.error('Preencha todos os campos')
      return
    }
    setLoading(true)
    setErro(null)
    try {
      const formData = new FormData()
      formData.set('nome', loja.nome)
      formData.set('cidade', loja.cidade)
      formData.set('endereco', loja.endereco)
      formData.set('cep', loja.cep)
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
      if (loja.cep.trim() && !geocodificado) {
        toast.warning('Loja criada, mas não foi possível localizar o CEP no mapa. O frete não poderá ser calculado até ajustar o endereço.')
      } else {
        toast.success('Loja criada!')
      }
      setOpen(false)
      setLoja(LOJA_EM_BRANCO); setTipo('loja'); setCnpjId(''); setCnpjNovo(CNPJ_EM_BRANCO)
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
                <select id="loja-tipo" value={tipo} onChange={e => { setErro(null); setTipo(e.target.value === TIPO_CD ? TIPO_CD : 'loja') }} className={CLASSE_DO_SELECT}>
                  <option value="loja">Loja</option>
                  <option value={TIPO_CD}>CD (guarda motos, sem CNPJ)</option>
                </select>
                <p className="text-[11px] text-muted-foreground">O tipo não muda depois de criado.</p>
              </div>
            )}
            <CamposDaLoja idBase="loja" valores={loja} onChange={(campo, valor) => setLoja(prev => ({ ...prev, [campo]: valor }))} />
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
                    <CamposDoCnpj idBase="cnpj-novo" valores={cnpjNovo} cnpjInvalido={erroDoCnpj} onChange={(campo, valor) => { setErro(null); setCnpjNovo(prev => ({ ...prev, [campo]: valor })) }} />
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
