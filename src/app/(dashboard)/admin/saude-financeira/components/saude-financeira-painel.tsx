// Saúde financeira (#971): cabeçalho, abas e a Visão geral. Só apresentação: todo número vem pronto do `resumirSaudeFinanceira`; aqui só
// se escolhe o texto e a cor (sempre pelo nome do globals.css).
import type { ReactNode } from 'react'
import { BookOpen, ChevronDown, CircleDollarSign, Layers, TrendingUp, Wallet } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Card, CardFooter } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { dataEHoraBrt, dataPuraBr, diaBrt, rotuloMesCurto } from '@/lib/data-venda'
import { moeda } from '@/lib/moeda'
import { formatarNumeroBR } from '@/lib/numero-br'
import type { AbaId } from '@/lib/saude-financeira/abas'
import type { LinhaDaTabela, Resumo } from '@/lib/saude-financeira/resumo'
import { emLista, plural } from '@/lib/texto'
import { Definicao } from './definicao'
import { DEFINICOES, NOTAS_METODOLOGICAS } from './definicoes'
import { DistribuicaoRosca } from './distribuicao-rosca'
import { SaudeFinanceiraAbas } from './saude-financeira-abas'
import { TituloDoCartao } from './titulo-do-cartao'
import { ComercialPainel } from './comercial-painel'

const MENSALIDADE: Record<LinhaDaTabela['mensalidade'], { classes: string; texto: string }> = {
  paga: { classes: 'border-primary text-primary-text', texto: 'Paga' },
  a_vencer: { classes: 'border-border text-foreground', texto: 'A vencer' },
  vencida: { classes: 'border-destructive text-destructive', texto: 'Vencida' },
  sem_cobranca: { classes: 'border-border text-muted-foreground', texto: 'Sem cobrança no mês' },
}

const textoDaAdesao = (l: LinhaDaTabela) =>
  l.adesao === 'paga' ? (l.adesaoPagaEm ? `Paga em ${diaBrt(l.adesaoPagaEm)}` : 'Paga') : l.adesao === 'aberta' ? 'Aberta' : 'Sem adesão'

const pct = (v: number | null) => `${formatarNumeroBR(v, 1)}%`

/** Um número do resumo: rótulo com o "?" da definição, valor grande e uma linha de apoio. `grande` é a 1ª linha do resumo. */
function Metrica({ definicao, valor, apoio, destaque, grande }: {
  definicao: (typeof DEFINICOES)[keyof typeof DEFINICOES]
  valor: ReactNode
  apoio?: string
  destaque?: boolean
  grande?: boolean
}) {
  return (
    <div className="space-y-1 xl:px-6 xl:first:pl-0 xl:last:pr-0">
      <dt className="flex items-center gap-1.5 text-sm text-muted-foreground">
        {definicao.nome}
        <Definicao nome={definicao.nome}>{definicao.texto}</Definicao>
      </dt>
      <dd className={`font-bold tabular-nums ${grande ? 'text-3xl sm:text-4xl' : 'text-2xl'} ${destaque ? 'text-primary-text' : ''}`}>{valor}</dd>
      {apoio && <dd className="text-xs text-muted-foreground">{apoio}</dd>}
    </div>
  )
}

/** As classes de loja da rosca. A cor vem de um token do globals.css; o ponto da legenda usa o mesmo. */
const CLASSES = [
  { chave: 'comCobranca', rotulo: 'Com cobrança gerada', cor: 'var(--chart-1)', ponto: 'bg-chart-1' },
  { chave: 'isentas', rotulo: 'Isentas', cor: 'var(--chart-4)', ponto: 'bg-chart-4' },
  { chave: 'pendentes', rotulo: 'Pendentes de cobrança', cor: 'var(--chart-5)', ponto: 'bg-chart-5' },
] as const

function motivosDasPendentes(r: Resumo): string[] {
  const { lojas, visaoGeral: v } = r
  return [
    lojas.semFicha > 0 && `${lojas.semFicha} sem ficha`,
    lojas.semValor > 0 && `${lojas.semValor} sem valor na ficha`,
    lojas.semPrimeiroAcesso > 0 && `${lojas.semPrimeiroAcesso} sem 1º acesso`,
    v.aguardandoCobranca > 0 && `${v.aguardandoCobranca} aguardando a 1ª cobrança`,
    lojas.outros > 0 && plural(lojas.outros, 'outra', 'outras'),
  ].filter((m): m is string => m !== false)
}

function ResumoFinanceiro({ r, lidoEm }: { r: Resumo; lidoEm: Date }) {
  const v = r.visaoGeral
  const aRegularizar = v.pendentesComValor > 0 && v.mrrAdicional > 0
  return (
    <Card className="gap-5 py-5">
      <TituloDoCartao icone={Wallet} destaque lado={<span className="text-xs text-muted-foreground">Posição em {diaBrt(lidoEm)}</span>}>
        Resumo financeiro
      </TituloDoCartao>
      <div className="space-y-6 px-6">
        <dl className="grid gap-6 sm:grid-cols-2 xl:grid-cols-3 xl:gap-0 xl:divide-x xl:divide-border">
          <Metrica grande definicao={DEFINICOES.mrrNominal} valor={moeda(v.mrrNominal)} apoio={`${plural(v.comCobranca, 'loja', 'lojas')} com cobrança gerada`} />
          <Metrica grande destaque definicao={DEFINICOES.mrrPotencial} valor={moeda(v.mrrPotencial)} apoio={`${plural(v.comCobranca + v.pendentesComValor, 'loja', 'lojas')} após regularização`} />
          <Metrica grande definicao={DEFINICOES.unidades} valor={v.unidades} apoio={`${plural(r.lojas.ativas, 'loja', 'lojas')} e ${plural(r.lojas.cds, 'CD', 'CDs')}`} />
        </dl>
        <dl className="grid gap-6 border-t border-border pt-6 sm:grid-cols-2 xl:grid-cols-3 xl:gap-0 xl:divide-x xl:divide-border">
          <Metrica definicao={DEFINICOES.arrNominal} valor={moeda(v.arrNominal)} />
          <Metrica definicao={DEFINICOES.arrPotencial} valor={moeda(v.arrPotencial)} />
        </dl>
      </div>
      {aRegularizar && (
        <p className="flex items-start gap-2 bg-primary-soft px-6 py-3 text-sm text-primary-text">
          <TrendingUp className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            Regularizar {v.pendentesComValor === 1 ? 'a ' : 'as '}{plural(v.pendentesComValor, 'loja pendente', 'lojas pendentes')} pode acrescentar{' '}
            <b>{moeda(v.mrrAdicional)}/mês</b> à base atual
            {v.acrescimoPct === null ? '.' : <>{' '}<b>(+{formatarNumeroBR(v.acrescimoPct, 2)}%).</b></>}
          </span>
        </p>
      )}
      {v.pendentesSemValor > 0 && (
        <p className="px-6 text-xs text-muted-foreground">
          {plural(v.pendentesSemValor, 'pendente sem valor na ficha fica', 'pendentes sem valor na ficha ficam')} fora do potencial e da contagem de lojas.
        </p>
      )}
    </Card>
  )
}

function DistribuicaoDaOperacao({ r }: { r: Resumo }) {
  const v = r.visaoGeral
  const motivos = motivosDasPendentes(r)
  return (
    <Card className="gap-5 py-5">
      <TituloDoCartao icone={Layers}>Distribuição da operação</TituloDoCartao>
      {v.unidades === 0 ? (
        <p className="px-6 text-sm text-muted-foreground">Nenhuma unidade em operação.</p>
      ) : (
        <div className="space-y-4 px-6">
          <div className="flex flex-wrap items-center justify-center gap-x-8 gap-y-5">
            <DistribuicaoRosca total={v.unidades} fatias={CLASSES.map(c => ({ rotulo: c.rotulo, valor: v[c.chave], cor: c.cor }))} />
            <ul className="min-w-56 flex-1 space-y-3 text-sm">
              {CLASSES.map(c => (
                <li key={c.chave} className="grid grid-cols-[auto_minmax(0,1fr)_auto_3.5rem] items-center gap-x-3">
                  <i className={`size-2.5 rounded-full ${c.ponto}`} aria-hidden />
                  <span>
                    {c.rotulo}
                    {c.chave === 'isentas' && r.lojas.cds > 0 && <span className="text-muted-foreground"> (inclui {plural(r.lojas.cds, 'CD', 'CDs')})</span>}
                  </span>
                  <b className="tabular-nums">{v[c.chave]}</b>
                  <span className="text-right tabular-nums text-muted-foreground">{pct(v.percentuais[c.chave])}</span>
                </li>
              ))}
            </ul>
          </div>
          <p className="flex flex-wrap gap-x-4 text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-1">Monetização atual <b className="text-foreground">{pct(v.monetizacao)}</b><Definicao nome={DEFINICOES.monetizacao.nome}>{DEFINICOES.monetizacao.texto}</Definicao></span>
            <span className="inline-flex items-center gap-1">Potencial <b className="text-primary-text">{pct(v.monetizacaoPotencial)}</b><Definicao nome={DEFINICOES.monetizacaoPotencial.nome}>{DEFINICOES.monetizacaoPotencial.texto}</Definicao></span>
          </p>
          {motivos.length > 0 && <p className="text-xs text-muted-foreground">Entre as pendentes: {emLista(motivos)}.</p>}
        </div>
      )}
    </Card>
  )
}

function ComposicaoDaReceita({ v }: { v: Resumo['visaoGeral'] }) {
  const trechos = [
    { definicao: DEFINICOES.mrrNominal, valor: v.mrrNominal, ponto: 'bg-chart-1' },
    { definicao: DEFINICOES.mrrAdicional, valor: v.mrrAdicional, ponto: 'bg-chart-1/40' },
    { definicao: DEFINICOES.adesoesPendentes, valor: v.adesoesPendentes, ponto: 'bg-chart-5' },
  ]
  return (
    <Card className="gap-5 py-5">
      <TituloDoCartao icone={CircleDollarSign}>Composição da receita</TituloDoCartao>
      <div className="space-y-4 px-6">
        <div>
          <p className="flex items-center gap-1 text-sm text-muted-foreground">{DEFINICOES.potencialNoMes.nome}<Definicao nome={DEFINICOES.potencialNoMes.nome}>{DEFINICOES.potencialNoMes.texto}</Definicao></p>
          <p className="text-3xl font-bold tabular-nums">{moeda(v.potencialNoMes)}</p>
          <p className="text-xs text-muted-foreground">Mensalidades e taxas pontuais, em valores brutos.</p>
        </div>
        {v.potencialNoMes > 0 && (
          <div aria-hidden="true" className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-muted">
            {trechos.filter(t => t.valor > 0).map(t => <i key={t.definicao.nome} className={`min-w-1 ${t.ponto}`} style={{ flexGrow: t.valor, flexBasis: 0 }} />)}
          </div>
        )}
        <dl className="flex flex-wrap gap-x-6 gap-y-3 text-sm">
          {trechos.map(t => (
            <div key={t.definicao.nome}>
              <dt className="flex items-center gap-1.5 text-xs text-muted-foreground"><i className={`size-2 rounded-full ${t.ponto}`} aria-hidden />{t.definicao.nome}<Definicao nome={t.definicao.nome}>{t.definicao.texto}</Definicao></dt>
              <dd className="font-semibold tabular-nums">{moeda(t.valor)}</dd>
            </div>
          ))}
        </dl>
      </div>
      <CardFooter className="flex-wrap gap-x-6 gap-y-1 px-6 text-sm text-muted-foreground">
        <span>{DEFINICOES.arrNominal.nome} <b className="text-foreground tabular-nums">{moeda(v.arrNominal)}</b></span>
        <span>{DEFINICOES.arrPotencial.nome} <b className="text-foreground tabular-nums">{moeda(v.arrPotencial)}</b></span>
      </CardFooter>
    </Card>
  )
}

function Observacoes() {
  return (
    <details className="group">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-medium text-muted-foreground [&::-webkit-details-marker]:hidden">
        <BookOpen className="size-4" aria-hidden />
        Observações metodológicas
        <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
        {Object.values(DEFINICOES).map(d => <li key={d.nome}><b className="text-foreground">{d.nome}:</b> {d.texto}</li>)}
        {NOTAS_METODOLOGICAS.map(n => <li key={n}>{n}</li>)}
      </ul>
    </details>
  )
}

function VisaoGeral({ r, lidoEm }: { r: Resumo; lidoEm: Date }) {
  const mes = rotuloMesCurto(r.competencia)
  const m = r.mensalidades
  return (
    <>
      <ResumoFinanceiro r={r} lidoEm={lidoEm} />

      <div className="grid gap-4 lg:grid-cols-2">
        <DistribuicaoDaOperacao r={r} />
        <ComposicaoDaReceita v={r.visaoGeral} />
      </div>

      <Observacoes />

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">Lojas elegíveis</h2>
        <p className="text-sm text-muted-foreground">
          Mensalidades de {mes}: {emLista([plural(m.pagas, 'paga', 'pagas'), `${m.aVencer} a vencer`, plural(m.vencidas, 'vencida', 'vencidas')])}.
          {m.elegiveisSemCobranca > 0 && ` ${plural(m.elegiveisSemCobranca, 'loja elegível ainda sem cobrança', 'lojas elegíveis ainda sem cobrança')} no mês.`}
        </p>
        {r.tabela.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhuma loja elegível à mensalidade.</p>
        ) : (
          <div className="rounded-lg border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Loja</TableHead>
                  <TableHead>Mensalidade</TableHead>
                  <TableHead>Vencimento</TableHead>
                  <TableHead className="text-right">Recorrente</TableHead>
                  <TableHead>Adesão</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {r.tabela.map(l => (
                  <TableRow key={l.lojaId}>
                    <TableCell className="font-medium">{l.nome}</TableCell>
                    <TableCell><Badge variant="outline" className={MENSALIDADE[l.mensalidade].classes}>{MENSALIDADE[l.mensalidade].texto}</Badge></TableCell>
                    <TableCell>{l.vencimento && dataPuraBr(l.vencimento)}</TableCell>
                    <TableCell className="text-right tabular-nums">{l.recorrente !== null && moeda(l.recorrente)}</TableCell>
                    <TableCell>{textoDaAdesao(l)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <p className="text-xs text-muted-foreground">Mensalidades canceladas ficam fora das contagens. Os totais incluem toda cobrança do mês, e a tabela só as lojas elegíveis.</p>
      </section>
    </>
  )
}

export function SaudeFinanceiraPainel({ resumo: r, lidoEm, abaInicial }: { resumo: Resumo; lidoEm: Date; abaInicial: AbaId }) {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Saúde financeira</h1>
        <p className="text-sm text-muted-foreground">Cobrança do MOVA em {rotuloMesCurto(r.competencia)}. Leitura em {dataEHoraBrt(lidoEm)} (horário de Brasília).</p>
      </div>
      <SaudeFinanceiraAbas abaInicial={abaInicial} conteudos={{ 'visao-geral': <VisaoGeral r={r} lidoEm={lidoEm} />, comercial: <ComercialPainel r={r} /> }} />
    </div>
  )
}
