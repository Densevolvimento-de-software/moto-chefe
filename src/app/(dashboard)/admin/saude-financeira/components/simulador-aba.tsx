'use client'
// Aba Simulador da Saúde financeira (#977): a pessoa muda as premissas e vê o que a posição de hoje vira. Nada grava: os campos
// vivem no estado da tela, e recarregar volta ao padrão. A conta é `projetar`; aqui só se lê, valida e mostra.
import { useState } from 'react'
import { Calculator, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { rotuloMesCurto } from '@/lib/data-venda'
import { moeda } from '@/lib/moeda'
import { formatarQuantidade } from '@/lib/numero-br'
import { SIMULADOR_PADRAO, projetar, validarPremissas, type CampoPremissa, type CamposEmTexto, type Partida, type Projecao } from '@/lib/saude-financeira/projecao'
import { emLista, plural } from '@/lib/texto'
import { CampoDePremissa } from './campo-de-premissa'
import { Definicao } from './definicao'
import { COMO_O_SIMULADOR_CALCULA, DEFINICOES_DA_PROJECAO as DEFINICOES } from './definicoes'
import { NotasDobraveis } from './notas-dobraveis'
import { TituloDoCartao } from './titulo-do-cartao'

const CAMPOS: { chave: CampoPremissa; rotulo: string; unidade: string }[] = [
  { chave: 'novasPorMes', rotulo: 'Novas lojas por mês', unidade: 'lojas' },
  { chave: 'mensalidade', rotulo: 'Mensalidade', unidade: 'R$' },
  { chave: 'taxaAdesao', rotulo: 'Taxa de adesão', unidade: 'R$' },
  { chave: 'isentasPct', rotulo: 'Novas lojas isentas', unidade: '%' },
  { chave: 'cancelamentoPct', rotulo: 'Cancelamento mensal', unidade: '%' },
  { chave: 'horizonte', rotulo: 'Horizonte de projeção', unidade: 'meses' },
]

const emTexto = (n: number) => String(n).replace('.', ',')
const { premissas: padrao, horizonte: horizontePadrao } = SIMULADOR_PADRAO
const CAMPOS_PADRAO: CamposEmTexto = {
  novasPorMes: emTexto(padrao.novasPorMes), mensalidade: emTexto(padrao.mensalidade), taxaAdesao: emTexto(padrao.taxaAdesao),
  isentasPct: emTexto(padrao.isentasPct), cancelamentoPct: emTexto(padrao.cancelamentoPct), horizonte: emTexto(horizontePadrao),
}

/**
 * A receita bruta em destaque (ou o aviso de campo inválido) e, embaixo, os outros números do período, cada um com o "?" da sua
 * definição. Só o bloco do destaque é anunciado a cada tecla: ler os sete números de novo seria ruído para o leitor de tela.
 */
function Resultado({ final }: { final: Projecao['final'] | null }) {
  const linhas = final && ([
    [DEFINICOES.unidades, formatarQuantidade(final.unidades)],
    [DEFINICOES.pagantes, formatarQuantidade(final.pagantes)],
    [DEFINICOES.mrr, moeda(final.mrr)],
    [DEFINICOES.arr, moeda(final.arr)],
    [DEFINICOES.recorrente, moeda(final.recorrente)],
    [DEFINICOES.adesoes, moeda(final.adesoes)],
  ] as const)
  return (
    <div className="space-y-5">
      <div aria-live="polite" aria-atomic="true">
        {final ? (
          <div className="space-y-1">
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              {DEFINICOES.receitaBruta.nome}
              <Definicao nome={DEFINICOES.receitaBruta.nome}>{DEFINICOES.receitaBruta.texto}</Definicao>
            </p>
            <p className="text-3xl font-bold tabular-nums text-primary-text sm:text-4xl">{moeda(final.bruta)}</p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            Revise os campos destacados. Use valores a partir de zero, até 1.000 novas lojas por mês, preços até R$ 100.000 com até dois decimais, percentuais até 100% e horizonte inteiro entre 1 e 120 meses.
          </p>
        )}
      </div>
      {linhas && (
        <dl className="grid gap-4 border-t border-border pt-5 sm:grid-cols-2">
          {linhas.map(([definicao, valor]) => (
            <div key={definicao.nome} className="space-y-1">
              <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                {definicao.nome}
                <Definicao nome={definicao.nome}>{definicao.texto}</Definicao>
              </dt>
              <dd className="text-lg font-semibold tabular-nums">{valor}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

export function SimuladorAba({ partida }: { partida: Partida }) {
  const [campos, setCampos] = useState(CAMPOS_PADRAO)
  const validacao = validarPremissas(campos)
  const invalidos = validacao.ok ? [] : validacao.invalidos
  const final = validacao.ok ? projetar(partida, validacao.premissas, validacao.horizonte).final : null

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">Simule o crescimento com as suas premissas. Nada é gravado: ao recarregar, tudo volta ao padrão.</p>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="gap-5 py-5">
          <TituloDoCartao
            icone={SlidersHorizontal}
            lado={<Button variant="ghost" size="sm" className="max-sm:h-11" onClick={() => setCampos(CAMPOS_PADRAO)}><RotateCcw aria-hidden />Restaurar padrão</Button>}
          >
            Premissas
          </TituloDoCartao>
          <div className="space-y-4 px-6">
            <p className="text-sm text-muted-foreground">
              Parte da posição de {rotuloMesCurto(partida.competencia)}:{' '}
              {emLista([
                plural(partida.unidades, 'unidade', 'unidades'),
                `${plural(partida.pagantesPotenciais, 'loja pagante', 'lojas pagantes')} após a regularização`,
                plural(partida.isentas, 'isenta', 'isentas') + (partida.cds > 0 ? ` (inclui ${plural(partida.cds, 'CD', 'CDs')})` : ''),
              ])}.
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              {CAMPOS.map(c => (
                <CampoDePremissa
                  key={c.chave}
                  id={`simulador-${c.chave}`}
                  rotulo={c.rotulo}
                  unidade={c.unidade}
                  valor={campos[c.chave]}
                  invalido={invalidos.includes(c.chave)}
                  inteiro={c.chave === 'horizonte'}
                  aoMudar={valor => setCampos(atuais => ({ ...atuais, [c.chave]: valor }))}
                />
              ))}
            </div>
          </div>
        </Card>

        <Card className="gap-5 py-5">
          <TituloDoCartao
            icone={Calculator}
            destaque
            lado={validacao.ok && <Badge variant="outline">{plural(validacao.horizonte, 'mês', 'meses')}</Badge>}
          >
            Resultado simulado
          </TituloDoCartao>
          <div className="px-6">
            <Resultado final={final} />
          </div>
        </Card>
      </div>

      <NotasDobraveis titulo="Como o simulador calcula">
        {COMO_O_SIMULADOR_CALCULA.map(t => <li key={t}>{t}</li>)}
      </NotasDobraveis>
    </div>
  )
}
