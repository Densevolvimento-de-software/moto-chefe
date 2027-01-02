import { Building2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { formatarNumeroBR } from '@/lib/numero-br'
import { estaBloqueado, estaVencida, prazoSemMulta } from '@/lib/mensalidade/regras'
import type { AbertaCobravel } from '@/lib/mensalidade/bloqueio'
import { dataPuraBr } from '@/lib/data-venda'
import { CONTRATADA } from '@/lib/mova-empresa'
import { emLista, plural } from '@/lib/texto'
import { LinhaPagavel } from './linha-pagavel'

export type LinhaMensalidade = AbertaCobravel & { acrescimo: number; total: number }

function Situacao({ cobranca, hoje }: { cobranca: AbertaCobravel['m']; hoje: string }) {
  // A adesão bloqueia desde o 1º dia: o selo "Bloqueada" não diria nada a mais.
  if (cobranca.tipo === 'mensalidade' && estaBloqueado([cobranca], hoje)) return <Badge variant="outline" className="border-destructive text-destructive">Bloqueada</Badge>
  if (cobranca.tipo === 'mensalidade' && estaVencida(cobranca.vencimento, hoje)) return <Badge variant="outline" className="border-destructive text-destructive">Vencida</Badge>
  return <Badge variant="outline" className="border-warning text-warning">Em aberto</Badge>
}

/** Só quando o prazo sem multa passa do vencimento e ainda não acabou. A adesão não tem multa. */
function PrazoSemMulta({ cobranca, hoje }: { cobranca: AbertaCobravel['m']; hoje: string }) {
  const prazo = prazoSemMulta(cobranca.vencimento)
  if (cobranca.tipo !== 'mensalidade' || prazo === cobranca.vencimento || estaVencida(cobranca.vencimento, hoje)) return null
  return <div className="text-xs text-muted-foreground">Pague até {dataPuraBr(prazo)} <span className="whitespace-nowrap">sem multa</span></div>
}

/**
 * Topo da /mensalidade (variante A do #704). `adesoes` são as lojas com adesão em aberto que quem olha pode ver (a dele, se não paga);
 * `loja` é a de quem não paga, para o aviso da loja bloqueada. Grupo de uma loja só (`unico`) fala do grupo, como antes de ser por loja.
 */
export function CabecalhoMensalidade({ grupo, unico, adesoes, loja, bloqueado, totalAberto, paga }: {
  grupo: string | null; unico: boolean; adesoes: string[]; loja: string | null; bloqueado: boolean; totalAberto: number; paga: boolean
}) {
  const suspenso = bloqueado && adesoes.length === 0
  const [titulo, texto] = adesoes.length > 0
    ? ['Adesão ao MOVA', `O acesso ${unico ? `de ${grupo}` : `${adesoes.length > 1 ? 'das lojas' : 'da loja'} ${emLista(adesoes)}`} é liberado assim que o pagamento da adesão for confirmado.`]
    : suspenso && grupo
      ? ['Acesso suspenso', paga && !unico
        ? `As mensalidades das lojas de ${grupo} estão vencidas há mais de 5 dias. Os dados estão guardados. Assim que o pagamento de uma das lojas for confirmado, o seu acesso volta; a loja que seguir em atraso continua bloqueada para quem trabalha nela.`
        : `A mensalidade ${unico || !loja ? `de ${grupo}` : `da loja ${loja}`} está vencida há mais de 5 dias. Os dados estão guardados e o acesso volta sozinho assim que o pagamento for confirmado.`]
      : ['Mensalidade do MOVA', 'Mensalidades em aberto dos grupos da sua empresa.']
  return (
    <section className={`border-b ${suspenso ? 'bg-destructive/10' : 'bg-card'}`}>
      <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-6 sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-8">
        <div className="max-w-2xl">
          <h1 className={`text-2xl font-bold ${suspenso ? 'text-destructive' : ''}`}>{titulo}</h1>
          <p className={`mt-1 text-sm ${suspenso ? 'text-destructive' : 'text-muted-foreground'}`}>{texto}</p>
        </div>
        {paga && totalAberto > 0 && (
          <div className="flex items-baseline justify-between gap-4 border-t pt-4 sm:block sm:border-t-0 sm:pt-0 sm:text-right">
            <div className="text-sm text-muted-foreground">Total em aberto</div>
            <div className="whitespace-nowrap text-2xl font-extrabold sm:text-3xl">R$ {formatarNumeroBR(totalAberto)}</div>
          </div>
        )}
      </div>
    </section>
  )
}

/** Status com que o Mercado Pago devolve quem gerou ou fez um pagamento. Sem pagamento, a volta traz `status=null`. */
const VOLTA_COM_PAGAMENTO = ['approved', 'pending', 'in_process']

/**
 * Avisos de quem paga: o nome que vai aparecer no Mercado Pago e, na volta de lá, que a confirmação demora (#1097). O status vem da URL,
 * que qualquer um edita: só escolhe o texto, nunca dá baixa.
 */
export function AvisosPagamento({ statusVolta }: { statusVolta?: string | string[] }) {
  return (
    <>
      {typeof statusVolta === 'string' && VOLTA_COM_PAGAMENTO.includes(statusVolta) && (
        <p role="status" className="rounded-lg border bg-card p-4 text-sm">
          Se você acabou de pagar, aguarde a confirmação: o PIX leva alguns minutos e o boleto pode demorar mais. Não pague de novo.
        </p>
      )}
      <p className="text-sm text-muted-foreground">O pagamento é feito pelo Mercado Pago, em nome de {CONTRATADA.nomeNoMercadoPago}.</p>
    </>
  )
}

/**
 * Lista da /mensalidade: aviso para quem não paga, erro de leitura, vazio ou, para quem paga, um bloco por grupo com a quantidade e a
 * soma e uma linha por cobrança em aberto, com a loja (variante A do #704). Leitura que falhou não vira "nenhuma em aberto": o cliente
 * acharia que está em dia (#773).
 */
export function ListaMensalidades({ paga, linhas, hoje, leituraFalhou, unico }: {
  paga: boolean; linhas: LinhaMensalidade[]; hoje: string; leituraFalhou: boolean; unico: boolean
}) {
  if (!paga) {
    const adesao = linhas.find(l => l.m.tipo === 'adesao')
    return (
      <p className="rounded-lg border bg-card p-4 text-sm">
        {adesao
          ? `O acesso ao MOVA ${unico ? `de ${adesao.grupoNome}` : `da loja ${adesao.lojaNome}`} é liberado depois que o responsável pagar a adesão.`
          : 'Fale com o responsável da sua empresa para regularizar.'}
      </p>
    )
  }
  if (leituraFalhou) {
    return (
      <p role="alert" className="rounded-lg border border-destructive bg-card p-4 text-sm text-destructive">
        Não deu para carregar as mensalidades agora. Atualize a página em alguns minutos.
      </p>
    )
  }
  if (linhas.length === 0) return <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">Nenhuma mensalidade em aberto.</p>
  return (
    <div className="space-y-7">
      {[...Map.groupBy(linhas, l => l.m.grupoId).values()].map(doGrupo => (
        <section key={doGrupo[0].m.grupoId} className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            <h2 className="flex items-center gap-2 text-base font-semibold"><Building2 aria-hidden className="size-4 shrink-0" />{doGrupo[0].grupoNome}</h2>
            <span className="text-sm text-muted-foreground">
              {plural(doGrupo.length, 'cobrança em aberto', 'cobranças em aberto')} · R$ {formatarNumeroBR(doGrupo.reduce((soma, l) => soma + l.total, 0))}
            </span>
          </div>
          {doGrupo.map(({ m, lojaNome, acrescimo, total }) => (
            <LinhaPagavel key={m.id} mensalidadeId={m.id}>
              <div className="col-span-2 md:col-span-1">
                <div className="font-semibold">{lojaNome}</div>
                <div className="text-sm text-muted-foreground">{m.competencia ? `Competência ${dataPuraBr(m.competencia)}` : 'Adesão'}</div>
              </div>
              <div className="space-y-1 text-sm">
                <div>{m.vencimento < hoje ? 'Venceu em' : 'Vence em'} {dataPuraBr(m.vencimento)}</div>
                <PrazoSemMulta cobranca={m} hoje={hoje} />
                <Situacao cobranca={m} hoje={hoje} />
              </div>
              <div className="text-right md:text-left">
                <div className="whitespace-nowrap text-lg font-extrabold">R$ {formatarNumeroBR(total)}</div>
                {acrescimo > 0 && (
                  <div className="text-xs text-muted-foreground">inclui R$ {formatarNumeroBR(acrescimo)} de multa e juros</div>
                )}
              </div>
            </LinhaPagavel>
          ))}
        </section>
      ))}
    </div>
  )
}
