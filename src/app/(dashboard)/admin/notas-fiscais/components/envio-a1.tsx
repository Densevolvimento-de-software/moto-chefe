'use client'
import { useId, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { FRASE_A1_NAO_GUARDADO, LIMITE_CERT_BYTES, validarArquivoCert } from '@/lib/certificado-arquivo'
import { formatarCpfCnpj } from '@/lib/documento'
import type { LinhaCnpj } from '@/lib/notagateway/notas-fiscais-tela'
import { UFS } from '@/lib/sefaz/uf'
import { enviarA1Action } from '../actions'

/**
 * Recusa o arquivo antes de subir: um A1 tem poucos KB, e um arquivo acima do limite do corpo da Server Action (4,5 MB)
 * nem chegaria a ela. Lê só o começo, que basta para o tamanho e o cabeçalho, com as frases que o servidor também usa.
 */
async function erroDoArquivo(arquivo: File): Promise<string | null> {
  const r = validarArquivoCert(arquivo.name, new Uint8Array(await arquivo.slice(0, LIMITE_CERT_BYTES + 1).arrayBuffer()))
  return r.ok ? null : r.erro
}

/**
 * Envio e troca do certificado A1 do CNPJ aberto no painel: só o admin_geral, e o servidor confere de novo. O pedido leva o grupo
 * e o CNPJ do painel, não o grupo ativo do topo da tela. Enviar só guarda o certificado no MOVA; a Nota Gateway não o recebe.
 */
export function EnvioA1({ grupoId, c }: { grupoId: string; c: LinhaCnpj }) {
  const id = useId()
  const [arquivo, setArquivo] = useState<File | null>(null)
  // O campo de arquivo não se limpa por valor: uma chave nova o recomeça.
  const [chaveDoArquivo, setChaveDoArquivo] = useState(0)
  const [senha, setSenha] = useState('')
  const [uf, setUf] = useState(c.a1?.uf ?? '')
  // useState e não useTransition: com o `startTransition` dentro do `onSubmit`, o React 19 monta um `new FormData(form)` por conta própria, que quebra no JSDOM dos testes.
  const [pendente, setPendente] = useState(false)

  async function enviar(e: FormEvent) {
    e.preventDefault()
    setPendente(true)
    try {
      // Sem arquivo, ou com ele vazio, quem responde é o servidor ("Escolha o arquivo...").
      const recusado = arquivo?.size ? await erroDoArquivo(arquivo) : null
      if (recusado) { toast.error(recusado); return }
      const form = new FormData()
      form.set('grupoId', grupoId)
      form.set('cnpjGrupoId', c.cnpjGrupoId)
      if (arquivo) form.set('arquivo', arquivo)
      form.set('senha', senha)
      form.set('uf', uf)
      const r = await enviarA1Action(form)
      if (!r.ok) { toast.error(r.erro); return }
      toast.success(`Certificado de ${r.titular} guardado no CNPJ ${formatarCpfCnpj(c.cnpj)}.`)
      // Só o sucesso limpa: a recusa deixa tudo como está, para a pessoa corrigir sem digitar de novo.
      setArquivo(null)
      setChaveDoArquivo(n => n + 1)
      setSenha('')
    } catch {
      toast.error(FRASE_A1_NAO_GUARDADO)
    } finally {
      // Qualquer saída solta o botão, também a action que lança.
      setPendente(false)
    }
  }

  return (
    <form onSubmit={enviar} className="space-y-3">
      <div className="space-y-1">
        <Label htmlFor={`${id}-arquivo`} className="text-xs">Arquivo .pfx / .p12</Label>
        <input
          key={chaveDoArquivo} id={`${id}-arquivo`} type="file" accept=".pfx,.p12" disabled={pendente}
          onChange={e => setArquivo(e.target.files?.[0] ?? null)}
          className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1.5 file:text-foreground"
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-senha`} className="text-xs">Senha do certificado</Label>
        <Input id={`${id}-senha`} type="password" autoComplete="off" value={senha} disabled={pendente} onChange={e => setSenha(e.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-uf`} className="text-xs">UF da empresa</Label>
        {/* <select> nativo, não o Select do base-ui: o valor é a sigla e o texto mostrado traz o nome do estado, e nesse caso o componente mostra o valor cru. */}
        <select
          id={`${id}-uf`} value={uf} disabled={pendente} onChange={e => setUf(e.target.value)}
          className="w-full border rounded-md px-3 py-2 text-sm bg-card"
        >
          <option value="" disabled>Selecione…</option>
          {UFS.map(u => <option key={u.sigla} value={u.sigla}>{u.sigla} ({u.nome})</option>)}
        </select>
        <p className="text-[11px] text-muted-foreground leading-tight">UF errada faz a consulta voltar recusada sem explicar o motivo.</p>
      </div>
      <Button type="submit" size="sm" disabled={pendente}>
        {pendente ? 'Enviando…' : c.a1 ? 'Trocar certificado' : 'Enviar certificado'}
      </Button>
    </form>
  )
}
