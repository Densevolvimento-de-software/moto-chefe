'use client'
import { useState, useTransition, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { TableCell, TableRow } from '@/components/ui/table'
import { SimNao } from '@/components/sim-nao'
import { salvarRespostaAction } from '../actions'
import { NAO_ENTRA, type LinhaDaTela } from '../linhas-da-lista'

type Props = { l: LinhaDaTela; r: Resposta }

// A conta que sumiu segue na lista, riscada, com o dia da primeira falta e, se ainda tem o que responder (nunca respondida, ou com "Sim" guardado), o porquê de só aceitar "Não".
const Conta = ({ l }: { l: LinhaDaTela }) => l.sumiuEm
  ? (
    <>
      <s className="font-normal">{l.rotulo}</s><small className="text-muted-foreground block text-xs">não veio na URL desde {l.sumiuEm}</small>
      {l.soNao && <p className="border-warning mt-1.5 border-l-[3px] pl-2 text-xs font-normal whitespace-normal">{l.soNao.frase}</p>}
    </>
  )
  : <>{l.rotulo}{l.estado === 'nova_sem_resposta' && <Badge variant="outline" className="text-info border-info ml-1.5 align-middle">nova, sem resposta</Badge>}</>
const Titular = ({ l }: { l: LinhaDaTela }) => (
  <>{l.titular}{l.titularDetalhe && <small className="text-muted-foreground block text-xs">{l.titularDetalhe}</small>}</>
)

// As respostas, a frase de erro e o envio de uma linha, como a tela mostra.
type EstadoDaLinha = { despesa: boolean | null; desde: string; pix: boolean | null; custo: string; erro: string | null; enviando: boolean }
const estadoInicial = ({ resposta: r }: LinhaDaTela): EstadoDaLinha => ({ despesa: r.despesa, desde: r.desde ?? '', pix: r.pix, custo: r.custo, erro: null, enviando: false })

// O estado e o envio de todas as linhas, num lugar só (quem chama é a lista): a tabela e o cartão da mesma conta ficam montados juntos (o CSS esconde
// um) e leem este mesmo estado. Com um estado em cada um, salvar num layout e depois salvar no outro reenviava o valor de antes e desfazia a resposta.
// O servidor confere tudo de novo: daqui só sai o que o formulário mostra, e é ele que recusa o que não vale (`respostaDoPedido`).
export function useRespostasDaLista({ grupoId, convertido }: { grupoId: string; convertido: boolean }) {
  const router = useRouter()
  // Só entram aqui as linhas que alguém mexeu; as outras seguem o que a página trouxe. Salva a linha, o que está aqui já é o que ficou gravado.
  const [mexidas, setMexidas] = useState<Record<string, EstadoDaLinha>>({})
  const [salva, setSalva] = useState<string | null>(null)
  // O refresh entra numa transição: `atualizando` fica ligado até a página nova chegar, e é só então que o Salvar volta (sem a janela em que um
  // segundo clique gravaria de novo, com outro `respondido_em` e outra linha no log).
  const [atualizando, comecarAtualizacao] = useTransition()

  return (l: LinhaDaTela) => {
    const e = mexidas[l.id] ?? estadoInicial(l)
    // A pergunta travada por outro grupo não tem Sim/Não: o Salvar manda "Não" nela (o servidor recusaria o "Sim"), e a outra segue como a pessoa marcou.
    const despesa = l.travadas.despesa === null ? e.despesa : false
    const pix = l.travadas.pix === null ? e.pix : false
    const mudar = (parte: Partial<EstadoDaLinha>) => setMexidas(antes => ({ ...antes, [l.id]: { ...(antes[l.id] ?? estadoInicial(l)), ...parte } }))
    const ocupado = e.enviando || (atualizando && salva === l.id)

    async function salvar() {
      mudar({ erro: null, enviando: true })
      try {
        // "Não" em Despesas apaga a data; "Não" no PIX deixa o custo como está gravado (P4): por isso o pedido só leva o que o "Sim" mostra.
        const r = await salvarRespostaAction(grupoId, l.id, { despesa, despesaDesde: despesa ? e.desde : null, pix, ...(pix && { custo: e.custo }) })
        if (r.ok) {
          setSalva(l.id)
          comecarAtualizacao(() => { router.refresh() })
        } else mudar({ erro: r.erro })
      } catch {
        mudar({ erro: 'Não deu para salvar agora. Tente de novo.' })
      } finally {
        mudar({ enviando: false })
      }
    }

    return {
      despesa, desde: e.desde, pix, custo: e.custo, erro: e.erro, ocupado, salvar, travadas: l.travadas, soNao: l.soNao,
      setDesde: (desde: string) => mudar({ desde }), setCusto: (custo: string) => mudar({ custo }), setPix: (pix: boolean) => mudar({ pix }),
      // O grupo ainda não convertido mostra as perguntas sem aceitar resposta (P1); no envio e na atualização depois dele, elas ficam como estavam.
      travado: ocupado || !convertido,
      // Sem nada a responder (as duas perguntas travadas por outro grupo), não há o que salvar.
      podeSalvar: convertido && l.guardadas === null && (l.travadas.despesa === null || l.travadas.pix === null),
      // A conta que não veio só aceita "Não": enquanto alguma pergunta segue em "Sim", o Salvar espera.
      faltaNao: l.soNao !== null && (despesa === true || pix === true),
      escolherDespesa: (despesa: boolean) => mudar({ despesa, ...(!despesa && { desde: '' }) }),
    }
  }
}
type Resposta = ReturnType<ReturnType<typeof useRespostasDaLista>>

const ROTULO_DO_CAMPO = 'text-muted-foreground mt-1.5 flex flex-wrap items-center gap-1.5 text-xs'
const CAMPO = 'w-auto max-lg:h-11'

// Pergunta que outro grupo já tem em "Sim": o texto com o grupo e a Rede, sem Sim/Não. Quebra linha: o nome do grupo é livre e a célula da tabela não quebra por padrão.
const Travada = ({ texto }: { texto: string }) => <p className="text-muted-foreground border-border border-l-[3px] pl-2 text-sm whitespace-normal">{texto}</p>

// O rótulo de cada Sim/Não leva a conta da linha: na tabela as linhas repetem a mesma pergunta, e o leitor de tela só diz de qual conta é se o grupo disser.
// Conta que não veio: o "Sim" fica desabilitado e a nota diz o que está guardado (some com o "Não"). A pergunta que já era "Não" numa conta respondida mostra o texto fixo; na conta nunca
// respondida as duas ficam abertas para o "Não" (`jaEraNao`).
const SO_NAO_NO_SIM = 'Esta conta não veio na última leitura: só dá para responder Não.'
const Guardado = ({ texto }: { texto: string }) => <p className="text-muted-foreground mt-1.5 text-xs">{texto}</p>
const jaEraNao = (r: Resposta, pergunta: 'despesa' | 'pix') => r.soNao !== null && !r.soNao.semResposta && r.soNao[pergunta] === null

const Despesas = ({ r, conta }: { r: Resposta; conta: string }) => r.travadas.despesa !== null ? <Travada texto={r.travadas.despesa} /> : jaEraNao(r, 'despesa') ? <Fixo texto={NAO_ENTRA} /> : (
  <>
    <SimNao rotulo={`Entra em Despesas? ${conta}`} valor={r.despesa} disabled={r.travado} onChange={r.escolherDespesa} semSim={r.soNao ? SO_NAO_NO_SIM : undefined} />
    {r.soNao?.despesa && r.despesa && <Guardado texto={r.soNao.despesa} />}
    {!r.soNao && r.despesa && (
      <label className={ROTULO_DO_CAMPO}>Desde quando
        <Input type="date" value={r.desde} disabled={r.travado} onChange={e => r.setDesde(e.target.value)} className={CAMPO} />
      </label>
    )}
  </>
)

const Pix = ({ r, conta }: { r: Resposta; conta: string }) => r.travadas.pix !== null ? <Travada texto={r.travadas.pix} /> : jaEraNao(r, 'pix') ? <Fixo texto={NAO_ENTRA} /> : (
  <>
    <SimNao rotulo={`Entra no PIX? ${conta}`} valor={r.pix} disabled={r.travado} onChange={r.setPix} semSim={r.soNao ? SO_NAO_NO_SIM : undefined} />
    {r.soNao?.pix && r.pix && <Guardado texto={r.soNao.pix} />}
    {!r.soNao && r.pix && (
      <label className={ROTULO_DO_CAMPO}>Custo do PIX
        <Input inputMode="decimal" value={r.custo} disabled={r.travado} onChange={e => r.setCusto(e.target.value)} aria-label="Custo do PIX, em %" className={`${CAMPO} w-20 text-right`} />%
      </label>
    )}
  </>
)

const Fixo = ({ texto }: { texto: string }) => <p className="text-muted-foreground text-sm">{texto}</p>
const Erro = ({ erro }: { erro: string | null }) => erro && <p role="alert" className="text-destructive text-sm">{erro}</p>
const Salvar = ({ r, className }: { r: Resposta; className?: string }) => (
  <Button type="button" size="sm" disabled={r.ocupado || r.despesa === null || r.pix === null || r.faltaNao} onClick={r.salvar} className={className}>Salvar</Button>
)

// A célula da tabela não quebra linha por padrão. Conta, titular e a frase de erro têm texto longo (razão social, frase do servidor): sem quebrar, a tabela passa
// da largura da página e "Vira despesa", "Entra no PIX" e Salvar só aparecem com rolagem lateral. Os controles das respostas seguem sem quebrar.
const QUEBRA = 'whitespace-normal'

export function LinhaDaTabela({ l, r }: Props) {
  const fixas = l.guardadas
  return (
    <>
      <TableRow className={l.sumiuEm ? 'bg-muted/60' : undefined}>
        <TableCell className={`${QUEBRA} font-semibold`}><Conta l={l} /></TableCell>
        <TableCell className={QUEBRA}><Titular l={l} /></TableCell>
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
      {r.erro && <TableRow><TableCell colSpan={5} className={`${QUEBRA} pt-0`}><Erro erro={r.erro} /></TableCell></TableRow>}
    </>
  )
}

const Pergunta = ({ titulo, children }: { titulo: string; children: ReactNode }) => (
  <div className="space-y-1 border-t pt-2"><p className="text-sm font-medium">{titulo}</p>{children}</div>
)

export function CartaoDaConta({ l, r }: Props) {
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
