import { Suspense } from 'react'
import { after } from 'next/server'
import { AdminGuard, exigirAcessoPagina } from '../components/admin-guard'
import { getUsuarioLogado } from '@/lib/auth'
import { getGrupoAtivo } from '@/lib/grupo'
import { saldosDaTelaBancos } from '@/lib/bancos-saldos'
import { moeda } from '@/lib/moeda'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { CardConta } from './components/card-conta'

// Pior caso da busca na tela: soma de initialize, list_accounts e saldo (TEMPO_LIMITE_BANCOS, mcpai.ts),
// ~30 s; as contas correm em paralelo. O force_sync das contas sem saldo roda depois da resposta, com o `after`.
export const maxDuration = 300

// Mesmas formas dos cards de BancosConteudo, para a tela não pular quando os saldos chegarem.
function BancosEsqueleto() {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">Buscando os saldos no banco…</p>
      <Skeleton className="h-24 w-full" />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Skeleton className="h-24" />
        <Skeleton className="h-24" />
      </div>
    </div>
  )
}

type UsuarioDaSessao = Parameters<typeof saldosDaTelaBancos>[0]

async function BancosConteudo({ grupo, usuario }: { grupo: { id: string; nome: string; contaId: string }; usuario: UsuarioDaSessao }) {
  // Liberação gradual (#577) decidida dentro de saldosDaTelaBancos: desligada, a tela fica como era.
  const resultado = await saldosDaTelaBancos(usuario, grupo, after)

  if (!resultado.ok) {
    return <p className="text-sm text-destructive">Não foi possível buscar os saldos: {resultado.erro}</p>
  }

  const { contas, contasDeOutroCnpj } = resultado
  if (contas.length === 0 && contasDeOutroCnpj.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Nenhuma conta do {grupo.nome} conectada ao Open Finance.
      </p>
    )
  }

  const comSaldo = contas.filter(c => c.saldo != null)
  const algumIndisponivel = comSaldo.length < contas.length
  const algumDaUltimaSincronizacao = comSaldo.some(c => !c.saldo?.tempoReal)
  // Saldo da última sincronização entra no total (decisão do Luis, #578), com aviso abaixo do total.
  const total = comSaldo.reduce((s, c) => s + Number(c.saldo?.valor), 0)

  return (
    <div className="space-y-4">
      {contas.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nenhuma conta própria do {grupo.nome} conectada ao Open Finance.
        </p>
      ) : (
        <>
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Saldo Total</CardTitle></CardHeader>
            <CardContent>
              <p className="text-2xl font-bold text-success">{moeda(total)}</p>
              {algumIndisponivel && (
                <p className="text-xs text-warning mt-1">
                  Total parcial — uma ou mais contas estão com saldo indisponível no momento.
                </p>
              )}
              {algumDaUltimaSincronizacao && (
                <p className="text-xs text-muted-foreground mt-1">
                  Inclui saldo da última sincronização de uma ou mais contas.
                </p>
              )}
            </CardContent>
          </Card>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {contas.map(c => <CardConta key={c.id} c={c} />)}
          </div>
        </>
      )}
      {contasDeOutroCnpj.length > 0 && (
        <section className="space-y-2">
          {/* Decisão do Luis (#634, PR7): o título é "de outro CNPJ" em todos os grupos, mesmo quando o card mostra o CPF de um sócio. */}
          <h2 className="text-sm font-medium text-muted-foreground">Contas de outro CNPJ (fora do total)</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {contasDeOutroCnpj.map(c => <CardConta key={c.id} c={c} />)}
          </div>
        </section>
      )}
    </div>
  )
}

export default async function BancosPage() {
  await exigirAcessoPagina('/admin/bancos')
  const usuario = await getUsuarioLogado()
  const grupo = await getGrupoAtivo(usuario)

  return (
    <AdminGuard href="/admin/bancos">
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold">Bancos</h1>
          {/* O grupo no subtítulo é proposital: o mcp.ai devolve as contas de
              todos os CNPJs conectados de uma vez, e uma conta de outra bandeira
              somando no total passou despercebida justamente por não ter de quem
              a tela era. */}
          <p className="text-muted-foreground text-sm">
            Saldo das contas do <b>{grupo.nome}</b> conectadas via Open Finance
          </p>
        </div>

        {/* Os saldos são consulta ao vivo no mcp.ai, que leva segundos. Fora do Suspense a página inteira esperava por eles. */}
        <Suspense fallback={<BancosEsqueleto />}>
          <BancosConteudo grupo={{ id: grupo.id, nome: grupo.nome, contaId: grupo.contaId }} usuario={usuario} />
        </Suspense>
      </div>
    </AdminGuard>
  )
}
