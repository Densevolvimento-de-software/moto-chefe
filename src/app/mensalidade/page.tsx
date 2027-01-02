import Link from 'next/link'
import { getUsuarioLogado } from '@/lib/auth'
import { grupoAtivoDaRequisicao } from '@/lib/grupo'
import { hojeBrt } from '@/lib/data-venda'
import { logoutAction } from '@/app/(auth)/login/actions'
import { GroupSelector } from '@/components/layout/group-selector'
import { podePagarMensalidade, valorAtualizado } from '@/lib/mensalidade/regras'
import { abertasCobraveis, SEM_MENSALIDADE, situacaoDasAbertas } from '@/lib/mensalidade/bloqueio'
import { gruposDaMensalidade } from '@/lib/mensalidade/grupos'
import { AvisosPagamento, CabecalhoMensalidade, ListaMensalidades } from './lista'

// Fora do layout do painel de propósito: é a única tela aberta para quem caiu na mensalidade.
// Quem cai é o que a regra do layout diz (`situacaoDasAbertas`, por loja: #704); quem paga vê as mensalidades de todos os
// grupos que enxerga, agrupadas por grupo, e troca de grupo pelo seletor para sair de um bloqueado. Variante A (14/12/2026).
export default async function MensalidadePage({ searchParams }: { searchParams: Promise<{ status?: string | string[] }> }) {
  const { status } = await searchParams
  const usuario = await getUsuarioLogado()
  const ativo = await grupoAtivoDaRequisicao(usuario).catch(() => null)
  const paga = podePagarMensalidade(usuario.papel)
  const leitura = await gruposDaMensalidade(usuario, async () => ativo)
    .then(grupos => abertasCobraveis({ grupoIds: grupos.map(g => g.id) }))
    .then(abertas => ({ abertas, falhou: false }), (e: unknown) => {
      console.error('[mensalidade] leitura da página:', e instanceof Error ? e.message : e)
      return { abertas: [], falhou: true }
    })
  const hoje = hojeBrt()
  // Quem cai e se o grupo é de uma loja só vêm da mesma função do layout, sobre tudo o que a leitura trouxe. Quem não paga só recebe a
  // cobrança da própria loja: nome e valor de outra loja não chegam nem ao HTML.
  const { bloqueado, unico } = ativo ? situacaoDasAbertas(leitura.abertas, ativo.id, usuario, hoje) : SEM_MENSALIDADE
  const linhas = (paga ? leitura.abertas : leitura.abertas.filter(a => a.m.lojaId === usuario.lojaId)).map(a => ({ ...a, ...valorAtualizado(a.m, hoje) }))
  const doAtivo = linhas.filter(l => l.m.grupoId === ativo?.id)
  const totalAberto = linhas.reduce((s, l) => s + l.total, 0)

  return (
    <div className="min-h-screen bg-background">
      <GroupSelector usuario={usuario} />

      <CabecalhoMensalidade
        grupo={ativo?.nome ?? null} unico={unico} adesoes={doAtivo.filter(l => l.m.tipo === 'adesao').map(l => l.lojaNome)}
        loja={paga ? null : doAtivo[0]?.lojaNome ?? null} bloqueado={bloqueado} totalAberto={totalAberto} paga={paga}
      />

      <main className="mx-auto max-w-6xl space-y-3 px-4 py-6 sm:px-6">
        {paga && linhas.length > 0 && <AvisosPagamento statusVolta={status} />}
        <ListaMensalidades paga={paga} linhas={linhas} hoje={hoje} leituraFalhou={leitura.falhou} unico={unico} />

        <div className="flex justify-between pt-2 text-sm">
          {!bloqueado ? <Link href="/dashboard" className="text-primary-text underline">Voltar ao sistema</Link> : <span />}
          <form action={logoutAction}><button type="submit" className="text-muted-foreground underline">Sair</button></form>
        </div>
      </main>
    </div>
  )
}
