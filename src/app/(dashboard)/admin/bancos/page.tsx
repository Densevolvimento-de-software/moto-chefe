import { Suspense } from 'react'
import { after } from 'next/server'
import { AdminGuard, exigirAcessoPagina } from '../components/admin-guard'
import { getUsuarioLogado } from '@/lib/auth'
import { getGrupoAtivo } from '@/lib/grupo'
import { buscarSaldosBancarios, type ContaBancaria, type ContaDeOutroCnpj } from '@/lib/mcpai'
import { liberadaNaSessao } from '@/lib/liberacao-gradual-uso'
import { diaCurtoBrt, horaBrt } from '@/lib/data-venda'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'

// Pior caso da busca na tela: soma de initialize, list_accounts e get_account_balance (TEMPO_LIMITE_BANCOS,
// mcpai.ts), ~30 s. O force_sync das contas sem saldo roda depois da resposta, com o `after`.
export const maxDuration = 300

function fmt(v: string) {
  return Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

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

// Um card por conta. Na conta de outro CNPJ (#577), o titular e o CNPJ como o mcp.ai devolve.
function CardConta({ c }: { c: ContaBancaria | ContaDeOutroCnpj }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{c.banco}</CardTitle>
        <p className="text-xs text-muted-foreground">Conta Corrente — {c.numero}</p>
        {'cnpj' in c && (
          <>
            <p className="text-xs text-muted-foreground">Titular: {c.titular ?? 'não informado pelo mcp.ai'}</p>
            <p className="text-xs text-muted-foreground">CNPJ {c.cnpj}</p>
          </>
        )}
      </CardHeader>
      <CardContent>
        {c.saldo != null ? (
          <>
            <p className="text-xl font-bold">{fmt(c.saldo.valor)}</p>
            {!c.saldo.tempoReal && (
              <p className="text-xs text-muted-foreground">
                Saldo da última sincronização em {diaCurtoBrt(c.saldo.atualizadoEm)} {horaBrt(c.saldo.atualizadoEm)}
              </p>
            )}
          </>
        ) : (
          <p className="text-sm text-warning">Saldo indisponível no momento — tente recarregar.</p>
        )}
      </CardContent>
    </Card>
  )
}

type UsuarioDaSessao = Parameters<typeof liberadaNaSessao>[0]

async function BancosConteudo({ grupo, usuario }: { grupo: { nome: string; cnpj: string }; usuario: UsuarioDaSessao }) {
  // Liberação gradual (#577): desligada, a tela fica como era, sem o bloco de outro CNPJ.
  const comOutroCnpj = await liberadaNaSessao(usuario, 'bancos_conta_outro_cnpj')
  const resultado = await buscarSaldosBancarios(grupo.cnpj, after, comOutroCnpj)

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
          Nenhuma conta do {grupo.nome} conectada ao Open Finance.
        </p>
      ) : (
        <>
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Saldo Total</CardTitle></CardHeader>
            <CardContent>
              <p className="text-2xl font-bold text-success">{fmt(String(total))}</p>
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
          <BancosConteudo grupo={grupo} usuario={usuario} />
        </Suspense>
      </div>
    </AdminGuard>
  )
}
