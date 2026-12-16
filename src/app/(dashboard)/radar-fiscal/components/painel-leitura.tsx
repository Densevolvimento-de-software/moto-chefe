'use client'

import { useRef, useState } from 'react'
import Link from 'next/link'
import { AlertTriangle, History, RefreshCw, Upload } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { FRASE_CNPJ_INATIVO, type AvisoDaLeitura } from '@/lib/sefaz/frases-leitura'
import { atualizarLeituraSefaz, type ResultadoAtualizacao } from '../actions'
import { useJanelaSefaz } from './use-janela-sefaz'

export type LinhaLeitura = {
  id: string
  razao: string | null
  cnpj: string
  ativo: boolean
  semCertificado: string | null // a frase da linha; nulo = o CNPJ tem A1
  ultimaLeitura: string | null
  comErro: boolean // há erro gravado: a hora é a da tentativa, que pode não ter lido nada
  proximaConsultaEmIso: string | null
  liberadoNoServidor: boolean
  avisos: AvisoDaLeitura[]
}

const FRASE_NAO_TERMINOU = 'A leitura não terminou (falha de conexão ou tempo esgotado). Atualize a página e confira o estado deste CNPJ.'
const ALVO = 'h-11 lg:h-9' // 44 px no celular, como pede o alvo de toque; no desktop, a altura do resto da tela
const TOM = { alerta: 'border-warning/30 bg-warning/10 text-warning', erro: 'border-destructive/30 bg-destructive/10 text-destructive' }

const aviso = (tom: string, texto: string, chave: string) => (
  <p key={chave} className={`flex gap-2 rounded-lg border px-2.5 py-2 text-xs lg:col-span-3 ${tom}`}>
    <AlertTriangle size={14} className="mt-0.5 shrink-0" />
    <span>{texto}</span>
  </p>
)

function Linha({ linha, emAndamento, enfileirar }: {
  linha: LinhaLeitura
  emAndamento: string | null
  enfileirar: (id: string, desdeZero: boolean) => Promise<ResultadoAtualizacao>
}) {
  const { liberado, fechar, liberaAs } = useJanelaSefaz(linha.proximaConsultaEmIso, linha.liberadoNoServidor)
  const [pedido, setPedido] = useState<'normal' | 'tudo' | null>(null) // este CNPJ está na fila ou lendo
  const [resultado, setResultado] = useState<ResultadoAtualizacao | null>(null)
  const nome = linha.razao ?? linha.cnpj
  const lendo = pedido !== null && emAndamento === linha.id
  const rotulo = pedido === 'normal' && lendo ? 'Consultando a SEFAZ…' : pedido && !lendo ? 'Na fila…' : !liberado && liberaAs ? `Atualizar: liberado às ${liberaAs}` : 'Atualizar'
  const rotuloReler = pedido === 'tudo' && lendo ? 'Relendo…' : 'Reler 90 dias'
  const travado = !liberado || pedido !== null

  async function ler(desdeZero: boolean) {
    setPedido(desdeZero ? 'tudo' : 'normal')
    setResultado(null)
    const r = await enfileirar(linha.id, desdeZero)
    setResultado(r)
    if (!r.janelaIntacta) fechar()
    setPedido(null)
  }

  return (
    <li className="grid gap-x-4 gap-y-2 px-4 py-3 text-sm lg:col-span-3 lg:grid-cols-subgrid lg:items-center">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2 font-semibold">
          {nome}
          {!linha.ativo && <Badge variant="secondary">Inativo</Badge>}
          {linha.ativo && linha.semCertificado && <Badge variant="outline" className="border-warning/50 bg-warning/10 text-warning">Sem certificado</Badge>}
        </p>
        {linha.razao && <p className="text-xs tabular-nums text-muted-foreground">{linha.cnpj}</p>}
      </div>
      <p className="text-xs text-muted-foreground">{linha.ultimaLeitura ? `${linha.comErro ? 'Última tentativa' : 'Última leitura'}: ${linha.ultimaLeitura}` : 'Ainda não foi lido'}</p>
      <div className="flex flex-wrap gap-2 lg:justify-end">
        {linha.ativo && linha.semCertificado && (
          <Link href="/admin/notas-fiscais" className={buttonVariants({ variant: 'outline', size: 'lg', className: `${ALVO} flex-1 lg:flex-none` })}>
            <Upload />Enviar certificado
          </Link>
        )}
        {linha.ativo && !linha.semCertificado && (
          <>
            <Button size="lg" className={`${ALVO} flex-1 lg:flex-none`} disabled={travado} onClick={() => ler(false)} aria-label={`${rotulo}, ${nome}`}>
              <RefreshCw className={pedido === 'normal' && lendo ? 'animate-spin' : undefined} />{rotulo}
            </Button>
            <Button variant="outline" size="lg" className={`${ALVO} flex-1 lg:flex-none`} disabled={travado} onClick={() => ler(true)} aria-label={`${rotuloReler}, ${nome}`}>
              <History className={pedido === 'tudo' && lendo ? 'animate-spin' : undefined} />{rotuloReler}
            </Button>
          </>
        )}
      </div>
      {!linha.ativo && <p className="text-xs text-muted-foreground lg:col-span-3">{FRASE_CNPJ_INATIVO} As notas já lidas continuam na lista.</p>}
      {linha.ativo && linha.semCertificado && aviso(TOM.alerta, linha.semCertificado, 'sem-a1')}
      {linha.ativo && !linha.semCertificado && linha.avisos.map((a, i) => aviso(TOM[a.tipo], a.texto, `aviso-${i}`))}
      {lendo && <p role="status" className="text-xs text-muted-foreground lg:col-span-3">Pode levar até um minuto quando há fila acumulada.</p>}
      {resultado && <p role="status" className={`text-xs lg:col-span-3 ${resultado.ok ? 'text-success' : 'text-warning'}`}>{resultado.mensagem}</p>}
    </li>
  )
}

/**
 * Leitura da SEFAZ de cada CNPJ do grupo (2 ou mais). Uma leitura por vez, na ordem dos cliques: quem é clicado durante outra
 * leitura fica "Na fila…" e roda quando a da frente termina, mesmo que ela falhe. O servidor continua sendo quem barra a janela
 * de cada CNPJ.
 *
 * No desktop as linhas dividem as 3 colunas do `ul` (subgrid): a coluna dos botões tem a largura do maior bloco, e "Última leitura"
 * alinha entre as linhas mesmo com botões de largura diferente (janela fechada, "Enviar certificado", CNPJ inativo sem botão).
 */
export function PainelLeitura({ linhas }: { linhas: LinhaLeitura[] }) {
  const [emAndamento, setEmAndamento] = useState<string | null>(null)
  const fila = useRef<Promise<unknown>>(Promise.resolve())

  function enfileirar(id: string, desdeZero: boolean) {
    const vez = fila.current.then(async (): Promise<ResultadoAtualizacao> => {
      setEmAndamento(id)
      try {
        return await atualizarLeituraSefaz(desdeZero, id)
      } catch {
        return { ok: false, mensagem: FRASE_NAO_TERMINOU }
      } finally {
        setEmAndamento(null)
      }
    })
    fila.current = vez
    return vez
  }

  return (
    <section className="rounded-xl bg-card text-card-foreground ring-1 ring-foreground/10">
      <div className="border-b px-4 py-3">
        <h2 className="text-base font-semibold">Leitura da SEFAZ</h2>
        <p className="text-xs text-muted-foreground">
          &quot;Reler 90 dias&quot; pede a fila inteira de novo. Não duplica nota, mas gasta a mesma janela de 1 hora do CNPJ.
        </p>
      </div>
      <ul className="divide-y lg:grid lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_auto]">
        {linhas.map(l => <Linha key={l.id} linha={l} emAndamento={emAndamento} enfileirar={enfileirar} />)}
      </ul>
    </section>
  )
}
