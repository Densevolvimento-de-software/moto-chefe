'use client'
// Aba Simulador da Saúde financeira (#977): a pessoa muda as premissas e vê o que a posição de hoje vira. Nada grava: os campos
// vivem no estado da tela, e recarregar volta ao padrão. A conta é `projetar`; aqui só se lê, valida e mostra.
import { useState } from 'react'
import { BookOpen, Calculator, ChevronDown, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { rotuloMesCurto } from '@/lib/data-venda'
import { moeda } from '@/lib/moeda'
import { formatarQuantidade } from '@/lib/numero-br'
import { SIMULADOR_PADRAO, projetar, validarPremissas, type CampoPremissa, type CamposEmTexto, type Partida } from '@/lib/saude-financeira/projecao'
import { plural } from '@/lib/texto'
import { CampoDePremissa } from './campo-de-premissa'
import { Definicao } from './definicao'
import { COMO_O_SIMULADOR_CALCULA, DEFINICOES_DA_PROJECAO as DEFINICOES } from './definicoes'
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
const { premissas: p, horizonte: horizontePadrao } = SIMULADOR_PADRAO
const CAMPOS_PADRAO: CamposEmTexto = {
  novasPorMes: emTexto(p.novasPorMes), mensalidade: emTexto(p.mensalidade), taxaAdesao: emTexto(p.taxaAdesao),
  isentasPct: emTexto(p.isentasPct), cancelamentoPct: emTexto(p.cancelamentoPct), horizonte: emTexto(horizontePadrao),
}

export function SimuladorAba({ partida }: { partida: Partida }) {
  const [campos, setCampos] = useState(CAMPOS_PADRAO)
  const validacao = validarPremissas(campos)
  const invalidos = validacao.ok ? [] : validacao.invalidos
  const final = validacao.ok ? projetar(partida, validacao.premissas, validacao.horizonte).final : null
  const linhas = final && [
    [DEFINICOES.unidades, formatarQuantidade(final.unidades)],
    [DEFINICOES.pagantes, formatarQuantidade(final.pagantes)],
    [DEFINICOES.mrr, moeda(final.mrr)],
    [DEFINICOES.arr, moeda(final.arr)],
    [DEFINICOES.recorrente, moeda(final.recorrente)],
    [DEFINICOES.adesoes, moeda(final.adesoes)],
  ] as const

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">Simule o crescimento com as suas premissas. Nada é gravado: ao recarregar, tudo volta ao padrão.</p>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="gap-5 py-5">
          <TituloDoCartao
            icone={SlidersHorizontal}
            lado={<Button variant="ghost" size="sm" onClick={() => setCampos(CAMPOS_PADRAO)}><RotateCcw aria-hidden />Restaurar padrão</Button>}
          >
            Premissas
          </TituloDoCartao>
          <div className="space-y-4 px-6">
            <p className="text-sm text-muted-foreground">
              Parte da posição de {rotuloMesCurto(partida.competencia)}: {plural(partida.unidades, 'unidade', 'unidades')} e{' '}
              {plural(partida.pagantesPotenciais, 'loja pagante', 'lojas pagantes')} após a regularização.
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
          <div className="px-6" aria-live="polite" aria-atomic="true">
            {final && linhas ? (
              <div className="space-y-5">
                <div className="space-y-1">
                  <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                    {DEFINICOES.receitaBruta.nome}
                    <Definicao nome={DEFINICOES.receitaBruta.nome}>{DEFINICOES.receitaBruta.texto}</Definicao>
                  </p>
                  <p className="text-3xl font-bold tabular-nums text-primary-text sm:text-4xl">{moeda(final.bruta)}</p>
                </div>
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
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                Revise os campos destacados. Use valores a partir de zero, percentuais até 100%, preços com até dois decimais e horizonte inteiro entre 1 e 120 meses.
              </p>
            )}
          </div>
        </Card>
      </div>

      <details className="group">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-medium text-muted-foreground [&::-webkit-details-marker]:hidden">
          <BookOpen className="size-4" aria-hidden />
          Como o simulador calcula
          <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden />
        </summary>
        <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
          {COMO_O_SIMULADOR_CALCULA.map(t => <li key={t}>{t}</li>)}
        </ul>
      </details>
    </div>
  )
}
