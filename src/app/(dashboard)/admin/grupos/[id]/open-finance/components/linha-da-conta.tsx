'use client'
import { useState, useTransition, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { TableCell, TableRow } from '@/components/ui/table'
import { SimNao } from '@/components/sim-nao'
import { salvarRespostaAction } from '../actions'
import type { LinhaDaTela } from '../linhas-da-lista'

type Props = { grupoId: string; convertido: boolean; l: LinhaDaTela }

// A conta que sumiu segue na lista, riscada, com o dia da primeira falta.
const Conta = ({ l }: { l: LinhaDaTela }) => l.sumiuEm
  ? <><s className="font-normal">{l.rotulo}</s><small className="text-muted-foreground block text-xs">não veio na URL desde {l.sumiuEm}</small></>
  : <>{l.rotulo}{l.estado === 'nova_sem_resposta' && <Badge variant="outline" className="text-info border-info ml-1.5 align-middle">nova, sem resposta</Badge>}</>
const Titular = ({ l }: { l: LinhaDaTela }) => (
  <>{l.titular}{l.titularDetalhe && <small className="text-muted-foreground block text-xs">{l.titularDetalhe}</small>}</>
)

// O estado e o envio de uma linha. A tabela e o cartão de cada conta chamam este hook, cada um com o seu estado (só um aparece por vez). O servidor
// confere tudo de novo: daqui só sai o que o formulário mostra, e é ele que recusa o que não vale (`respostaDoPedido`).
function useRespostaDaLinha({ grupoId, convertido, l }: Props) {
  const router = useRouter()
  const [despesa, setDespesa] = useState(l.resposta.despesa)
  const [desde, setDesde] = useState(l.resposta.desde ?? '')
  const [pix, setPix] = useState(l.resposta.pix)
  const [custo, setCusto] = useState(l.resposta.custo)
  const [erro, setErro] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  // O refresh entra numa transição: `atualizando` fica ligado até a página nova chegar, e é só então que o Salvar volta (sem a janela em que um
  // segundo clique gravaria de novo, com outro `respondido_em` e outra linha no log).
  const [atualizando, comecarAtualizacao] = useTransition()

  async function salvar() {
    setErro(null)
    setEnviando(true)
    try {
      // "Não" em Despesas apaga a data; "Não" no PIX deixa o custo como está gravado (P4): por isso o pedido só leva o que o "Sim" mostra.
      const r = await salvarRespostaAction(grupoId, l.id, { despesa, despesaDesde: despesa ? desde : null, pix, ...(pix && { custo }) })
      if (r.ok) comecarAtualizacao(() => { router.refresh() })
      else setErro(r.erro)
    } catch {
      setErro('Não deu para salvar agora. Tente de novo.')
    } finally {
      setEnviando(false)
    }
  }

  return {
    despesa, desde, pix, custo, erro, ocupado: enviando || atualizando, salvar, setDesde, setCusto, setPix,
    // O grupo ainda não convertido mostra as perguntas sem aceitar resposta (P1); no envio e na atualização depois dele, elas ficam como estavam.
    travado: enviando || atualizando || !convertido,
    podeSalvar: convertido && l.guardadas === null,
    escolherDespesa(v: boolean) { setDespesa(v); if (!v) setDesde('') },
  }
}
type Resposta = ReturnType<typeof useRespostaDaLinha>

const ROTULO_DO_CAMPO = 'text-muted-foreground mt-1.5 flex flex-wrap items-center gap-1.5 text-xs'
const CAMPO = 'w-auto max-lg:h-11'

// O rótulo de cada Sim/Não leva a conta da linha: na tabela as linhas repetem a mesma pergunta, e o leitor de tela só diz de qual conta é se o grupo disser.
const Despesas = ({ r, conta }: { r: Resposta; conta: string }) => (
  <>
    <SimNao rotulo={`Entra em Despesas? ${conta}`} valor={r.despesa} disabled={r.travado} onChange={r.escolherDespesa} />
    {r.despesa && (
      <label className={ROTULO_DO_CAMPO}>Desde quando
        <Input type="date" value={r.desde} disabled={r.travado} onChange={e => r.setDesde(e.target.value)} className={CAMPO} />
      </label>
    )}
  </>
)

const Pix = ({ r, conta }: { r: Resposta; conta: string }) => (
  <>
    <SimNao rotulo={`Entra no PIX? ${conta}`} valor={r.pix} disabled={r.travado} onChange={r.setPix} />
    {r.pix && (
      <label className={ROTULO_DO_CAMPO}>Custo do PIX
        <Input inputMode="decimal" value={r.custo} disabled={r.travado} onChange={e => r.setCusto(e.target.value)} aria-label="Custo do PIX, em %" className={`${CAMPO} w-20 text-right`} />%
      </label>
    )}
  </>
)

const Fixo = ({ texto }: { texto: string }) => <p className="text-muted-foreground text-sm">{texto}</p>
const Erro = ({ erro }: { erro: string | null }) => erro && <p role="alert" className="text-destructive text-sm">{erro}</p>
const Salvar = ({ r, className }: { r: Resposta; className?: string }) => (
  <Button type="button" size="sm" disabled={r.ocupado || r.despesa === null || r.pix === null} onClick={r.salvar} className={className}>Salvar</Button>
)

export function LinhaDaTabela(p: Props) {
  const { l } = p
  const r = useRespostaDaLinha(p)
  const fixas = l.guardadas
  return (
    <>
      <TableRow className={l.sumiuEm ? 'bg-muted/60' : undefined}>
        <TableCell className="font-semibold"><Conta l={l} /></TableCell>
        <TableCell><Titular l={l} /></TableCell>
        {l.semPerguntas !== null
          ? <TableCell colSpan={3}><Fixo texto={l.semPerguntas} /></TableCell>
          : (
            <>
              <TableCell>{fixas ? <Fixo texto={fixas.despesa} /> : <Despesas r={r} conta={l.rotulo} />}</TableCell>
              <TableCell>{fixas ? <Fixo texto={fixas.pix} /> : <Pix r={r} conta={l.rotulo} />}</TableCell>
              <TableCell className="text-right">{r.podeSalvar && <Salvar r={r} />}</TableCell>
            </>
          )}
      </TableRow>
      {r.erro && <TableRow><TableCell colSpan={5} className="pt-0"><Erro erro={r.erro} /></TableCell></TableRow>}
    </>
  )
}

const Pergunta = ({ titulo, children }: { titulo: string; children: ReactNode }) => (
  <div className="space-y-1 border-t pt-2"><p className="text-sm font-medium">{titulo}</p>{children}</div>
)

export function CartaoDaConta(p: Props) {
  const { l } = p
  const r = useRespostaDaLinha(p)
  const fixas = l.guardadas
  return (
    <li className={`space-y-2 rounded-lg border p-3 ${l.sumiuEm ? 'bg-muted/60' : 'bg-card'}`}>
      <div className="font-semibold"><Conta l={l} /></div>
      <span className="text-muted-foreground block text-xs">Titular</span>
      <div className="text-sm"><Titular l={l} /></div>
      {l.semPerguntas !== null
        ? <div className="border-t pt-2"><Fixo texto={l.semPerguntas} /></div>
        : (
          <>
            <Pergunta titulo="Entra em Despesas?">{fixas ? <Fixo texto={fixas.despesa} /> : <Despesas r={r} conta={l.rotulo} />}</Pergunta>
            <Pergunta titulo="Entra no PIX?">{fixas ? <Fixo texto={fixas.pix} /> : <Pix r={r} conta={l.rotulo} />}</Pergunta>
            <Erro erro={r.erro} />
            {r.podeSalvar && <Salvar r={r} className="w-full max-lg:h-11" />}
          </>
        )}
    </li>
  )
}
