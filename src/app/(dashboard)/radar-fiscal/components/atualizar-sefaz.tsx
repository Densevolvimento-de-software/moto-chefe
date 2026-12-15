'use client'

import { useState } from 'react'
import { RefreshCw, History } from 'lucide-react'
import { atualizarLeituraSefaz } from '../actions'
import { useJanelaSefaz } from './use-janela-sefaz'

/**
 * Leitura do único CNPJ do grupo; a janela de 1 hora é a de `useJanelaSefaz`, a mesma das linhas do painel com 2 ou mais CNPJs.
 *
 * São dois botões sobre a mesma janela de 1 hora: o de cima continua de onde a
 * leitura parou (o dia a dia), o de baixo relê os últimos 90 dias inteiros. O
 * de baixo existe porque o ponteiro de NSU só anda pra frente — documento que
 * a SEFAZ já entregou e que não virou nota (schema que o parser não entendeu,
 * lote lido antes de uma correção) o botão de cima nunca mais alcança.
 */
export function AtualizarSefaz({
  proximaConsultaEmIso,
  liberadoNoServidor,
}: {
  proximaConsultaEmIso: string | null
  liberadoNoServidor: boolean
}) {
  const { liberado, fechar, liberaAs } = useJanelaSefaz(proximaConsultaEmIso, liberadoNoServidor)
  const [consultando, setConsultando] = useState<'normal' | 'releitura' | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null)

  async function clicar(desdeZero: boolean) {
    setConsultando(desdeZero ? 'releitura' : 'normal')
    setMsg(null)
    const r = await atualizarLeituraSefaz(desdeZero)
    setMsg({ ok: r.ok, texto: r.mensagem })
    if (!r.janelaIntacta) fechar()
    setConsultando(null)
  }

  const ocupado = consultando !== null
  const rotulo = consultando === 'normal'
    ? 'Consultando a SEFAZ…'
    : liberado || ocupado
      ? 'Atualizar leitura da SEFAZ'
      : liberaAs
        ? `Atualizar — liberado às ${liberaAs}`
        : 'Atualizar leitura da SEFAZ'

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => clicar(false)}
        disabled={!liberado || ocupado}
        className="inline-flex items-center gap-2 rounded-md bg-primary text-primary-foreground px-3 h-9 text-sm hover:bg-primary-hover disabled:opacity-60 disabled:hover:bg-primary"
      >
        <RefreshCw size={14} className={consultando === 'normal' ? 'animate-spin' : undefined} />
        {rotulo}
      </button>

      <button
        type="button"
        onClick={() => clicar(true)}
        disabled={!liberado || ocupado}
        className="inline-flex items-center gap-2 rounded-md border border-input bg-card text-foreground px-3 h-9 text-sm hover:bg-muted disabled:opacity-60 disabled:hover:bg-card"
      >
        <History size={14} className={consultando === 'releitura' ? 'animate-spin' : undefined} />
        {consultando === 'releitura' ? 'Relendo os últimos 90 dias…' : 'Reler os últimos 90 dias'}
      </button>

      <p className="text-xs text-muted-foreground">
        A releitura pede a fila inteira de novo, do começo — é o que traz nota que a SEFAZ já
        entregou e que não apareceu aqui. Não duplica nada, mas gasta a mesma janela de 1 hora, e
        uma fila grande pode precisar de mais de uma rodada.
      </p>

      {ocupado && (
        <p className="text-xs text-muted-foreground">
          Pode levar até um minuto: quando há fila acumulada, o sistema lê tudo de uma vez.
        </p>
      )}
      {msg && (
        <p className={`text-sm ${msg.ok ? 'text-success' : 'text-warning'}`}>{msg.texto}</p>
      )}
    </div>
  )
}
