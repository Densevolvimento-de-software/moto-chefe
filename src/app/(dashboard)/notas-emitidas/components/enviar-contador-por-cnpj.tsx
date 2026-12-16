'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { AlertTriangle, Check, Info, Loader2, Mail } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { plural } from '@/lib/texto'
import { pedirEnvioAoContador } from './pedido-ao-contador'

// `cnpj` já com a máscara; `ultimoEnvio` é "01/12/2026, 38 notas"; `envioAntigo`, o envio de antes da separação por CNPJ (some quando todos têm o seu); `chave`, os parâmetros crus da URL.
export type LinhaDoCnpj = {
  id: string; razao: string | null; cnpj: string; ativo: boolean; autorizadas: number; canceladas: number
  tamanho: { texto: string; porLink: boolean }; emailSalvo: string | null; ultimoEnvio: string | null
}
export type ResumoPorCnpj = { chave: string; de: string; ate: string; periodo: string; linhas: LinhaDoCnpj[]; envioAntigo: string | null }

type Estado = 'ocioso' | 'fila' | 'enviando' | 'ok' | 'erro'
// Só o que muda com o uso; o resto vem das props, que o servidor renova a cada envio (router.refresh) sem apagar isto.
type Andamento = { email?: string; estado?: Estado; mensagem?: string }

const ALVO = 'h-11 lg:h-9' // 44 px no celular, como pede o alvo de toque; no desktop, a altura do resto da tela
const total = (l: LinhaDoCnpj) => l.autorizadas + l.canceladas
const TOM = { ok: 'border-success/30 bg-success/10 text-success', erro: 'border-destructive/30 bg-destructive/10 text-destructive' }

function Linha({ l, email, estado, mensagem, onEmail, onEnviar }: {
  l: LinhaDoCnpj; email: string; estado: Estado; mensagem?: string; onEmail: (e: string) => void; onEnviar: () => void
}) {
  const nome = l.razao ?? l.cnpj
  const n = total(l)
  const rotulo = estado === 'ok' ? 'Enviado' : estado === 'enviando' ? 'Enviando…' : estado === 'fila' ? 'Na fila…' : n === 0 ? 'Nenhuma nota'
    : estado === 'erro' ? 'Tentar de novo' : `Enviar ${plural(n, 'nota', 'notas')}`
  const emUso = estado === 'ok' || estado === 'enviando' || estado === 'fila'
  return (
    <li className="grid gap-x-4 gap-y-2 px-3.5 py-3 text-sm md:grid-cols-[minmax(0,1.15fr)_minmax(0,1.2fr)_9.5rem] md:items-center">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2 font-semibold">{nome}{!l.ativo && <Badge variant="secondary">Inativo</Badge>}</p>
        {l.razao && <p className="text-xs tabular-nums text-muted-foreground">{l.cnpj}</p>}
        <p className="mt-1 text-xs">
          {n ? `${plural(l.autorizadas, 'autorizada', 'autorizadas')} e ${plural(l.canceladas, 'cancelada', 'canceladas')}, ${l.tamanho.texto}` : 'Nenhuma nota no período'}
        </p>
      </div>
      <div className="min-w-0 space-y-1">
        <Input type="email" className={ALVO} aria-label={`E-mail do contador, ${nome}`} value={email} disabled={emUso}
          onChange={e => onEmail(e.target.value)} placeholder="contador@escritorio.com.br" />
        <p className="text-xs text-muted-foreground">
          {n > 0 && !email.trim() && <span className="text-warning">Preencha o e-mail para enviar. </span>}
          Último envio: {l.ultimoEnvio ?? 'nenhum ainda'}
        </p>
      </div>
      <Button variant="outline" size="lg" className={`${ALVO} w-full`} aria-label={`${rotulo}, ${nome}`} disabled={emUso || n === 0 || !email.trim()} onClick={onEnviar}>
        {estado === 'enviando' && <Loader2 className="animate-spin" />}
        {estado === 'ok' && <Check />}
        {rotulo}
      </Button>
      {l.tamanho.porLink && estado !== 'ok' && <p className="text-xs text-muted-foreground md:col-span-3">Grande para anexo: vai por link, válido por 7 dias.</p>}
      {estado === 'enviando' && <p role="status" className="text-xs text-muted-foreground md:col-span-3">Pode levar alguns minutos. Deixe esta página aberta.</p>}
      {(estado === 'ok' || estado === 'erro') && (
        <p role={estado === 'ok' ? 'status' : 'alert'} className={`flex gap-2 rounded-lg border px-2.5 py-2 text-xs md:col-span-3 ${TOM[estado]}`}>
          {estado === 'ok' ? <Check size={14} className="mt-0.5 shrink-0" /> : <AlertTriangle size={14} className="mt-0.5 shrink-0" />}
          <span className="min-w-0 break-words">{mensagem}</span>
        </p>
      )}
    </li>
  )
}

/**
 * "Enviar ao contador" do grupo com 2 ou mais CNPJs (#629, variante B): uma linha por CNPJ, com o e-mail do contador dele. Um pedido por
 * CNPJ, um por vez ("Enviar todos" põe os prontos na fila): cada envio leva minutos e tem prazo próprio na rota.
 */
export function EnviarContadorPorCnpj({ resumo }: { resumo: ResumoPorCnpj }) {
  // Uma instância por período escolhido na URL: o Voltar troca o período sem desmontar, e a fila mandaria o período errado. A chave são os parâmetros crus, não o período calculado: sem `de`/`ate`, a virada do dia muda o `ate` e não pode fechar o diálogo.
  return <DialogoPorCnpj key={resumo.chave} resumo={resumo} />
}

function DialogoPorCnpj({ resumo }: { resumo: ResumoPorCnpj }) {
  const router = useRouter()
  const [aberto, setAberto] = useState(false)
  const [andamento, setAndamento] = useState<Record<string, Andamento>>({})
  const fila = useRef<{ id: string; email: string; notas: number; de: string; ate: string }[]>([])
  const rodando = useRef(false)
  useEffect(() => { const pendentes = fila.current; return () => { pendentes.length = 0 } }, [])
  const estadoDe = (l: LinhaDoCnpj) => andamento[l.id]?.estado ?? 'ocioso'
  const emailDe = (l: LinhaDoCnpj) => andamento[l.id]?.email ?? l.emailSalvo ?? ''
  const mudar = (id: string, parte: Andamento) => setAndamento(a => ({ ...a, [id]: { ...a[id], ...parte } }))

  const naFila = resumo.linhas.some(l => estadoDe(l) === 'fila')
  const ocupado = naFila || resumo.linhas.some(l => estadoDe(l) === 'enviando')
  const prontos = resumo.linhas.filter(l => total(l) > 0 && emailDe(l).trim() && !['ok', 'enviando', 'fila'].includes(estadoDe(l)))
  const semEmail = resumo.linhas.filter(l => total(l) > 0 && !emailDe(l).trim()).length

  function abrir(o: boolean) {
    if (ocupado) return
    setAberto(o)
    // Abrir de novo limpa os resultados, mas guarda o e-mail que já foi digitado.
    if (o) setAndamento(a => Object.fromEntries(Object.entries(a).map(([id, x]) => [id, { email: x.email }])))
  }

  async function rodar() {
    if (rodando.current) return
    rodando.current = true
    try {
      for (let vez = fila.current.shift(); vez; vez = fila.current.shift()) {
        mudar(vez.id, { estado: 'enviando' })
        const r = await pedirEnvioAoContador({ email: vez.email, de: vez.de, ate: vez.ate, cnpjGrupoId: vez.id }, vez.notas)
        mudar(vez.id, { estado: r.ok ? 'ok' : 'erro', mensagem: r.mensagem })
        if (r.ok) router.refresh()
      }
    } finally {
      rodando.current = false
    }
  }

  // O e-mail da fila é o do campo nesta hora; a linha trava aqui e o campo não muda mais até ela sair da fila.
  function enfileirar(linhas: LinhaDoCnpj[]) {
    for (const l of linhas) {
      fila.current.push({ id: l.id, email: emailDe(l).trim(), notas: total(l), de: resumo.de, ate: resumo.ate })
      mudar(l.id, { estado: 'fila', email: emailDe(l), mensagem: undefined })
    }
    void rodar()
  }

  function parar() {
    const soltos = fila.current.splice(0)
    setAndamento(a => ({ ...a, ...Object.fromEntries(soltos.map(s => [s.id, { ...a[s.id], estado: 'ocioso' as const }])) }))
  }

  return (
    <>
      <Button size="sm" onClick={() => abrir(true)}><Mail /> Enviar ao contador</Button>
      <Dialog open={aberto} onOpenChange={abrir}>
        <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-[calc(100%-1rem)] flex-col gap-0 p-0 sm:max-w-4xl">
          <DialogHeader className="border-b py-4 pr-12 pl-4">
            <DialogTitle>Enviar ao contador</DialogTitle>
            <DialogDescription>XML e PDF de cada nota de produção, um e-mail por CNPJ. Período: {resumo.periodo}.</DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
            {resumo.envioAntigo && (
              <p className="flex gap-2 rounded-lg border bg-muted px-2.5 py-2 text-xs text-muted-foreground">
                <Info size={14} className="mt-0.5 shrink-0" />
                <span>O último envio antes da separação por CNPJ foi do grupo inteiro: {resumo.envioAntigo}.</span>
              </p>
            )}
            <ul className="divide-y rounded-xl border bg-card">
              {resumo.linhas.map(l => (
                <Linha key={l.id} l={l} email={emailDe(l)} estado={estadoDe(l)} mensagem={andamento[l.id]?.mensagem}
                  onEmail={email => mudar(l.id, { email })} onEnviar={() => enfileirar([l])} />
              ))}
            </ul>
          </div>
          <DialogFooter className="mx-0 mb-0 flex-row flex-wrap items-center rounded-b-xl px-4">
            <p className="basis-full text-xs text-muted-foreground sm:flex-1 sm:basis-0">
              {naFila ? 'Um CNPJ por vez, na ordem.' : `O e-mail fica salvo no CNPJ quando você envia.${prontos.length > 1 && semEmail > 0
                ? ` ${semEmail === 1 ? '1 CNPJ sem e-mail fica' : `${semEmail} CNPJs sem e-mail ficam`} de fora do envio de todos.` : ''}`}
            </p>
            <Button variant="outline" size="lg" className={`${ALVO} flex-1 sm:flex-none`} disabled={ocupado} onClick={() => abrir(false)}>Fechar</Button>
            {naFila && <Button variant="outline" size="lg" className={`${ALVO} flex-1 sm:flex-none`} onClick={parar}>Parar a fila</Button>}
            {!ocupado && prontos.length > 1 && <Button size="lg" className={`${ALVO} flex-1 sm:flex-none`} onClick={() => enfileirar(prontos)}><Mail /> Enviar todos ({prontos.length})</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
