// Saúde financeira (#971): só apresentação. Todo número vem pronto do `resumirSaudeFinanceira`; aqui só se escolhe o tom do cartão e o texto.
import type { ReactNode } from 'react'
import { Kpi } from '@/components/kpi'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { dataEHoraBrt, dataPuraBr, diaBrt, rotuloMesCurto } from '@/lib/data-venda'
import { moeda } from '@/lib/moeda'
import type { LinhaDaTabela, Resumo } from '@/lib/saude-financeira/resumo'

type Tom = 'neutro' | 'ok' | 'aviso' | 'perigo'
/** O tom de alerta só quando há o que olhar; zero fica neutro. */
const alertaSe = (n: number, tom: 'aviso' | 'perigo'): Tom => (n > 0 ? tom : 'neutro')

const MENSALIDADE: Record<LinhaDaTabela['mensalidade'], [classes: string, texto: string]> = {
  paga: ['border-primary text-primary-text', 'Paga'],
  a_vencer: ['border-border text-foreground', 'A vencer'],
  vencida: ['border-destructive text-destructive', 'Vencida'],
  sem_cobranca: ['border-border text-muted-foreground', 'Sem cobrança no mês'],
}

const textoDaAdesao = (l: LinhaDaTabela) =>
  l.adesao === 'paga' ? (l.adesaoPagaEm ? `Paga em ${diaBrt(l.adesaoPagaEm)}` : 'Paga') : l.adesao === 'aberta' ? 'Aberta' : 'Sem adesão'

function Bloco({ titulo, nota, children }: { titulo: string; nota?: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold">
        {titulo}
        {nota && <span className="ml-2 font-normal text-muted-foreground">{nota}</span>}
      </h2>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">{children}</div>
    </section>
  )
}

export function SaudeFinanceiraPainel({ resumo: r, lidoEm }: { resumo: Resumo; lidoEm: Date }) {
  const mes = rotuloMesCurto(r.competencia)
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Saúde financeira</h1>
        <p className="text-sm text-muted-foreground">Cobrança do MOVA em {mes}. Leitura em {dataEHoraBrt(lidoEm)} (horário de Brasília)</p>
      </div>

      <Bloco titulo="Lojas">
        <Kpi faixa={false} tom="neutro" titulo="Lojas ativas" valor={r.lojas.ativas} nota="sem o CD" />
        <Kpi faixa={false} tom="neutro" titulo="CDs" valor={r.lojas.cds} nota="ativos, à parte" />
        <Kpi faixa={false} tom="neutro" titulo="Isentas" valor={r.lojas.isentas} />
        <Kpi faixa={false} tom="ok" titulo="Elegíveis" valor={r.lojas.elegiveis} nota="à mensalidade" />
        <Kpi faixa={false} tom={alertaSe(r.lojas.pendentes, 'aviso')} titulo="Pendentes" valor={r.lojas.pendentes}
          nota={`${r.lojas.semFicha} sem ficha, ${r.lojas.semValor} sem valor, ${r.lojas.semPrimeiroAcesso} sem 1º acesso`} />
      </Bloco>

      <Bloco titulo={`Mensalidades de ${mes}`}>
        <Kpi faixa={false} tom="neutro" titulo="Cobradas" valor={r.mensalidades.cobradas} />
        <Kpi faixa={false} tom="ok" titulo="Pagas" valor={r.mensalidades.pagas} />
        <Kpi faixa={false} tom="neutro" titulo="Abertas" valor={r.mensalidades.abertas} nota={`${r.mensalidades.aVencer} a vencer`} />
        <Kpi faixa={false} tom={alertaSe(r.mensalidades.vencidas, 'perigo')} titulo="Vencidas" valor={r.mensalidades.vencidas} nota="inadimplência" />
        <Kpi faixa={false} tom={alertaSe(r.mensalidades.elegiveisSemCobranca, 'aviso')} titulo="Sem cobrança no mês" valor={r.mensalidades.elegiveisSemCobranca} nota="elegíveis, ainda não é atraso" />
      </Bloco>

      <Bloco titulo={`Receita recorrente de ${mes}`} nota="sem implantação, multa e juros">
        <Kpi faixa={false} tom="neutro" titulo="Cobrado" valor={moeda(r.recorrente.cobrado)} />
        <Kpi faixa={false} tom="ok" titulo="Pago" valor={moeda(r.recorrente.pago)} />
        <Kpi faixa={false} tom="neutro" titulo="Aberto" valor={moeda(r.recorrente.aberto)} nota={`a vencer: ${moeda(r.recorrente.aVencer)}`} />
        <Kpi faixa={false} tom={alertaSe(r.recorrente.vencido, 'perigo')} titulo="Aberto vencido" valor={moeda(r.recorrente.vencido)} />
        <Kpi faixa={false} tom="neutro" titulo="Multa e juros" valor={moeda(r.acrescimo.cobrado)} nota={`pago: ${moeda(r.acrescimo.pago)}`} />
      </Bloco>

      <Bloco titulo="Adesão e implantação" nota="separadas da recorrente">
        <Kpi faixa={false} tom="neutro" titulo="Implantação embutida" valor={moeda(r.implantacao.embutida)} nota={`paga: ${moeda(r.implantacao.embutidaPaga)}`} />
        <Kpi faixa={false} tom="ok" titulo="Adesões pagas no mês" valor={r.implantacao.adesoesPagas.qtd} nota={moeda(r.implantacao.adesoesPagas.valor)} />
        <Kpi faixa={false} tom={alertaSe(r.implantacao.adesoesAbertas.qtd, 'aviso')} titulo="Adesões em aberto" valor={r.implantacao.adesoesAbertas.qtd} nota={moeda(r.implantacao.adesoesAbertas.valor)} />
      </Bloco>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">Lojas elegíveis</h2>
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
                    <TableCell><Badge variant="outline" className={MENSALIDADE[l.mensalidade][0]}>{MENSALIDADE[l.mensalidade][1]}</Badge></TableCell>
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
    </div>
  )
}
