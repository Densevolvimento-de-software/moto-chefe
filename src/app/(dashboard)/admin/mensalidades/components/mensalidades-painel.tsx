'use client'
import { useState, useTransition } from 'react'
import { ChevronDown } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { formatarNumeroBR } from '@/lib/numero-br'
import { plural } from '@/lib/texto'
import { estaVencida } from '@/lib/mensalidade/regras'
import { marcarIsentoAction, conferirPagamentoAction, type GrupoMensalidade } from '../actions'
import { dataPuraBr, diaCurtoBrt } from '@/lib/data-venda'

type Loja = GrupoMensalidade['lojas'][number]

const SELOS = {
  isento: ['border-border text-muted-foreground', 'Isento'],
  'sem-ficha': ['border-border text-muted-foreground', 'Sem ficha'],
  'sem-valor': ['border-border text-muted-foreground', 'Sem valor'],
  'sem-acesso': ['border-border text-muted-foreground', 'Sem 1º acesso'],
  bloqueada: ['border-destructive text-destructive', 'Bloqueada'],
  vencida: ['border-warning text-warning', 'Vencida'],
  aberta: ['border-primary text-primary-text', 'Em aberto'],
  'em-dia': ['border-primary text-primary-text', 'Em dia'],
} as const
type Situacao = keyof typeof SELOS

const Selo = ({ s, texto = SELOS[s][1] }: { s: Situacao; texto?: string }) => <Badge variant="outline" className={SELOS[s][0]}>{texto}</Badge>

const situacaoDaLoja = (g: GrupoMensalidade, l: Loja, hoje: string): Situacao =>
  g.isento ? 'isento' : l.bloqueada ? 'bloqueada' : l.abertas.some(m => estaVencida(m.vencimento, hoje)) ? 'vencida' : l.abertas.length ? 'aberta' : l.valor_mensal ? 'em-dia' : l.tem_ficha ? 'sem-valor' : 'sem-ficha'

/** O cron só pede o link da cobrança de loja que paga, com ficha ligada, em grupo que cobra (`adesoesPendentes`, `lojasCobraveis`); a mensalidade também precisa de valor na ficha, a adesão não. */
const cronTenta = (g: GrupoMensalidade, l: Loja, m: Loja['abertas'][number]) => l.paga && !g.isento && l.tem_ficha && (m.tipo === 'adesao' || !!l.valor_mensal)

/** O pior caso das lojas, menos o CD (a desativada com cobrança em aberto conta): quantas estão bloqueadas, depois quantas vencidas. */
function SeloDoGrupo({ g, situacoes }: { g: GrupoMensalidade; situacoes: Situacao[] }) {
  if (g.isento) return <Selo s="isento" />
  const n = (s: Situacao) => situacoes.filter(x => x === s).length
  if (n('bloqueada')) return <Selo s="bloqueada" texto={plural(n('bloqueada'), 'loja bloqueada', 'lojas bloqueadas')} />
  if (n('vencida')) return <Selo s="vencida" texto={plural(n('vencida'), 'loja vencida', 'lojas vencidas')} />
  if (n('aberta')) return <Selo s="aberta" />
  // "Em dia" só com uma loja em dia; sem nenhuma, o selo diz por quê: "Sem valor" se alguma loja tem ficha sem valor mensal, senão "Sem ficha".
  return <Selo s={!g.primeiro_acesso_em ? 'sem-acesso' : n('em-dia') ? 'em-dia' : n('sem-valor') ? 'sem-valor' : 'sem-ficha'} />
}

export function MensalidadesPainel({ grupos, hoje }: { grupos: GrupoMensalidade[]; hoje: string }) {
  const [pendente, iniciar] = useTransition()

  function alternarIsencao(g: GrupoMensalidade) {
    const texto = g.isento
      ? `Voltar a cobrar ${g.nome}? Mensalidades que ficaram em aberto voltam a contar, com multa e juros do atraso, e o grupo pode ser bloqueado na hora.`
      : `Isentar ${g.nome}? Ele deixa de ser cobrado e de bloquear. As mensalidades em aberto continuam abertas e podem ser pagas pelo link.`
    if (!window.confirm(texto)) return
    iniciar(async () => {
      const r = await marcarIsentoAction(g.id, !g.isento)
      if (r.ok) toast.success(g.isento ? 'Cobrança reativada' : 'Grupo isento')
      else toast.error(r.erro)
    })
  }

  function conferir(id: string) {
    iniciar(async () => {
      const r = await conferirPagamentoAction(id)
      if (!r.ok) { toast.error(r.erro); return }
      if (r.paga) toast.success(r.motivo)
      else toast.info(r.motivo)
    })
  }

  const inadimplentes = grupos.filter(g => !g.isento)
    .flatMap(g => g.lojas.filter(l => l.abertas.some(m => estaVencida(m.vencimento, hoje))).map(l => `${l.nome} (${g.nome})`))

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Mensalidades</h1>
        <p className="text-muted-foreground text-sm">Cobrança do MOVA por loja, dentro de cada grupo</p>
      </div>

      {inadimplentes.length > 0 && (
        <p className="text-sm text-destructive">
          {plural(inadimplentes.length, 'loja com mensalidade vencida', 'lojas com mensalidade vencida')}: {inadimplentes.join(', ')}
        </p>
      )}

      <div className="space-y-3">
        {grupos.map(g => (
          <CartaoDoGrupo key={g.id} g={g} hoje={hoje} pendente={pendente} onIsentar={() => alternarIsencao(g)} onConferir={conferir} />
        ))}
      </div>
    </div>
  )
}

function CartaoDoGrupo({ g, hoje, pendente, onIsentar, onConferir }: {
  g: GrupoMensalidade; hoje: string; pendente: boolean; onIsentar: () => void; onConferir: (id: string) => void
}) {
  // A loja desativada com cobrança em aberto conta no selo, como no bloqueio (ADR-0028); o CD não.
  const situacoes = g.lojas.filter(l => l.tipo === 'loja').map(l => situacaoDaLoja(g, l, hoje))
  // Vem aberto quando algo pede atenção (loja bloqueada, vencida, sem ficha ou sem valor, grupo isento ou pagamento recusado); em dia ou a vencer, recolhido.
  const [aberto, setAberto] = useState(situacoes.some(s => s !== 'em-dia' && s !== 'aberta') || g.lojas.some(l => l.abertas.some(m => m.recusa)))
  const cds = g.lojas.filter(l => l.tipo === 'cd').length
  const idDasLojas = `lojas-${g.id}`
  return (
    <section className="bg-card rounded-lg border p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {/* Alvo de 44 px no celular, com a caixa ocupando só o ícone: assim o "Isentar" fica na linha do nome, como no protótipo. */}
          {g.lojas.length > 0 && (
            <Button variant="ghost" size="icon" className="-mx-2.5 size-11 text-muted-foreground sm:mx-0 sm:size-8" aria-expanded={aberto} aria-controls={aberto ? idDasLojas : undefined} aria-label={`Ver lojas de ${g.nome}`} onClick={() => setAberto(!aberto)}>
              <ChevronDown aria-hidden className={`size-[18px] ${aberto ? 'rotate-180' : ''}`} />
            </Button>
          )}
          <h2 className="font-semibold">{g.nome}</h2>
          <SeloDoGrupo g={g} situacoes={situacoes} />
        </div>
        <Button variant="outline" size="sm" disabled={pendente} onClick={onIsentar}>
          {g.isento ? 'Voltar a cobrar' : 'Isentar'}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {plural(g.lojas.filter(l => l.paga).length, 'loja pagante', 'lojas pagantes')}{cds > 0 && ` · ${cds} CD`}
        {' · '}
        {g.primeiro_acesso_em ? `1º acesso em ${dataPuraBr(g.primeiro_acesso_em)}` : 'ainda sem 1º acesso'}
        {g.isento && ' · não cobra e não bloqueia'}
      </p>
      {aberto && (
        <ul id={idDasLojas} className="space-y-2">
          {g.lojas.map(l => (
            <li key={l.id} className={`rounded-md border p-2 text-sm ${l.paga ? '' : 'border-dashed bg-muted/50 text-muted-foreground'}`}>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-semibold">{l.nome}</span>
                {l.paga ? <Selo s={situacaoDaLoja(g, l, hoje)} /> : <Badge variant="outline" className={SELOS.isento[0]}>{l.tipo === 'cd' ? 'CD' : 'Desativada'}</Badge>}
                <span className="text-muted-foreground">
                  {!l.paga ? 'não paga' : l.valor_mensal ? `R$ ${formatarNumeroBR(Number(l.valor_mensal))} por mês`
                    : l.tem_ficha ? 'Sem valor (preencha na ficha, em Adesões)' : 'Sem valor (ligue uma ficha à loja em Adesões)'}
                </span>
              </div>
              {l.abertas.map(m => (
                <div key={m.id} className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t pt-2">
                  <span className="text-foreground">
                    {m.competencia ?? 'Adesão'} · R$ {formatarNumeroBR(m.total)} · vence {dataPuraBr(m.vencimento)}
                    {!m.temLink && <span className="text-warning"> · sem link{cronTenta(g, l, m) && ' (o cron tenta de novo)'}</span>}
                    {m.recusa && <span className="block text-destructive">Pagamento recusado em {diaCurtoBrt(m.recusa.em)}: {m.recusa.motivo}</span>}
                  </span>
                  <Button variant="outline" size="sm" disabled={pendente} onClick={() => onConferir(m.id)}>
                    Conferir agora
                  </Button>
                </div>
              ))}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
