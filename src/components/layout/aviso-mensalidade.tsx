import Link from 'next/link'
import { formatarNumeroBR } from '@/lib/numero-br'
import type { LojaEmAberto, SituacaoMensalidade } from '@/lib/mensalidade/bloqueio'
import { estaVencida } from '@/lib/mensalidade/regras'
import { dataPuraBr } from '@/lib/data-venda'

/** A frase da loja: a de hoje, com o grupo, no grupo de uma loja só; nos demais, a loja, a adesão ou "Loja bloqueada." (variante A, 14/12/2026). */
function Frase({ loja, unico, grupoAtivo, hoje }: { loja: LojaEmAberto; unico: boolean; grupoAtivo: string; hoje: string }) {
  const valor = <span className="whitespace-nowrap font-medium">R$ {formatarNumeroBR(loja.total)}</span>
  const venceu = loja.vencimento < hoje ? 'venceu' : 'vence'
  if (unico) return <>Mensalidade do MOVA de {grupoAtivo}: {valor}, {venceu} em {dataPuraBr(loja.vencimento)}.</>
  if (loja.tipo === 'adesao') return <>Adesão do MOVA da loja {loja.nome}: {valor}. <span className="font-medium">A loja só acessa o sistema depois do pagamento.</span></>
  return <>Mensalidade do MOVA da loja {loja.nome}: {valor}, {venceu} em {dataPuraBr(loja.vencimento)}.{loja.bloqueada && <> <span className="font-medium">Loja bloqueada.</span></>}</>
}

/**
 * Faixa no topo para o sócio: uma linha por loja do grupo ativo com cobrança em aberto, cada uma com o "Pagar" para a /mensalidade,
 * e, embaixo, os outros grupos da empresa com mensalidade ou adesão em aberto (variante B escolhida em 19/10/2026). Vermelha se
 * `estaVencida` ou se é adesão (bloqueia na hora); âmbar até o prazo sem multa.
 */
export function AvisoMensalidade({ situacao, grupoAtivo, hoje }: { situacao: SituacaoMensalidade; grupoAtivo: string; hoje: string }) {
  const { lojas, unico, outros } = situacao
  if (lojas.length === 0 && outros.length === 0) return null
  return (
    <>
      {lojas.map(loja => (
        <div key={loja.lojaId} className={`border-b px-4 py-2 text-sm flex flex-wrap items-center justify-between gap-2 ${loja.tipo === 'adesao' || estaVencida(loja.vencimento, hoje) ? 'bg-destructive/10 text-destructive' : 'bg-warning/10 text-warning'}`}>
          <span><Frase loja={loja} unico={unico} grupoAtivo={grupoAtivo} hoje={hoje} /></span>
          <Link href="/mensalidade" className="font-medium underline">Pagar</Link>
        </div>
      ))}
      {outros.length > 0 && (
        <div className="border-b px-4 py-1.5 text-xs flex flex-wrap items-center justify-between gap-2 bg-warning/10 text-warning">
          <span>
            Outros grupos da sua empresa com mensalidade ou adesão em aberto:{' '}
            {outros.map(o => `${o.nome}${o.bloqueado ? ' (bloqueado)' : ''}`).join(', ')}
          </span>
          <Link href="/mensalidade" className="font-medium underline">Ver</Link>
        </div>
      )}
    </>
  )
}
