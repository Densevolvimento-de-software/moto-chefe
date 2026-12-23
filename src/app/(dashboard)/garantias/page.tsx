import { redirect } from 'next/navigation'
import { Suspense } from 'react'
import { getUsuarioLogado } from '@/lib/auth'
import { usuarioPodeAcessar } from '@/lib/navegacao-servidor'
import { listarGarantias } from '@/lib/queries/garantias'
import { listarLojasDoGrupoAtivo, contaDoGrupoAtivo } from '@/lib/grupo'
import { lojasDoUsuario } from '@/lib/lojas-do-escopo-grupo'
import { listarModelosDaConta } from '@/lib/modelos-da-conta'
import { db } from '@/lib/db'
import { ordensServico, lojas } from '@/lib/db/schema'
import { and, inArray, eq } from 'drizzle-orm'
import { GarantiaCard } from './components/garantia-card'
import { AbrirGarantiaDialog } from './components/abrir-garantia-dialog'
import { GarantiasFiltros } from './components/garantias-filtros'
import { SincronizarFabricaButton } from './components/sincronizar-button'
import { ImportarFabricaButton } from './components/importar-fabrica-button'
import { RelatorioGarantiasButton } from './components/relatorio-garantias-button'
import { OctagonAlert, TriangleAlert } from 'lucide-react'

// A primeira importação de uma loja varre o histórico inteiro do portal, com uma
// requisição por pedido. Estourar no meio deixa um buraco que o botão não alcança
// depois, porque ele para no primeiro pedido já cadastrado.
export const maxDuration = 300

const STATUS_FABRICA_CRITICOS = new Set(['Em Exigência', 'Rejeitado', 'Aguardando Postagem Reversa'])

const ADMINS = ['admin_geral', 'admin_socio']

export default async function GarantiasPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; nf?: string; status?: string; loja?: string; modelo?: string }>
}) {
  const params = await searchParams
  const usuario = await getUsuarioLogado()
  if (!usuarioPodeAcessar(usuario, '/garantias')) redirect('/dashboard')
  const isAdmin = ADMINS.includes(usuario.papel)

  // Filtros de busca
  const lojaIds      = await lojasDoUsuario(usuario, params.loja)
  const statusFiltro = params.status  // 'ativa' | 'encerrada' | undefined = todos
  const modeloFiltro = params.modelo

  const [lista, ordensAbertas, lojasOpts, modelosOpts, lojaUsuarioRow] = await Promise.all([
    listarGarantias({
      lojaIds,
      status:               statusFiltro,
      chassiBusca:          params.q,
      numeroPedidoFabrica:  params.nf,
      modeloId:             modeloFiltro,
    }),

    db.select({ id: ordensServico.id, descricao: ordensServico.descricao, motoId: ordensServico.motoId })
      .from(ordensServico)
      // Vão para o diálogo no navegador: só as OS das lojas do escopo (#328).
      .where(and(inArray(ordensServico.status, ['aberta', 'em_andamento']), inArray(ordensServico.lojaId, lojaIds))),

    isAdmin ? listarLojasDoGrupoAtivo(usuario) : Promise.resolve([]),

    contaDoGrupoAtivo(usuario).then(c => listarModelosDaConta(c)),

    !isAdmin && usuario.lojaId
      ? db.select({ nome: lojas.nome }).from(lojas).where(eq(lojas.id, usuario.lojaId)).limit(1)
      : Promise.resolve([]),
  ])

  const lojaUsuarioNome = lojaUsuarioRow[0]?.nome ?? null
  // Só quem é preso à loja; o admin escolhe no formulário.
  const lojaUsuarioId = isAdmin ? null : usuario.lojaId

  const ativas      = lista.filter(g => g.status === 'ativa')
  const encerradas  = lista.filter(g => g.status === 'encerrada')
  const criticas    = ativas.filter(g => g.statusFabrica && STATUS_FABRICA_CRITICOS.has(g.statusFabrica))

  // Conta urgências nas ativas (para o banner)
  const agora      = Date.now()
  const diasDecorridos = (d: unknown) => d ? Math.floor((agora - new Date(d as string).getTime()) / 86400000) : null
  const urgentes   = ativas.filter(g => (diasDecorridos(g.dataInicio) ?? 0) >= 20)
  const atencao    = ativas.filter(g => { const d = diasDecorridos(g.dataInicio) ?? 0; return d >= 10 && d < 20 })

  const temFiltro  = !!(params.q || params.nf || params.status || params.loja || params.modelo)

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Garantias</h1>
          <p className="text-muted-foreground text-sm">
            Acompanhamento — uma moto pode ter múltiplas garantias ao longo do tempo
          </p>
        </div>
        <div className="flex items-center gap-2">
          {(isAdmin || usuario.papel === 'aux_adm') && <ImportarFabricaButton />}
          {(isAdmin || usuario.papel === 'aux_adm') && <SincronizarFabricaButton />}
          {(isAdmin || usuario.papel === 'aux_adm') && (
            <RelatorioGarantiasButton
              lojas={lojasOpts}
              modelos={modelosOpts}
              isAdmin={isAdmin}
            />
          )}
          <AbrirGarantiaDialog
            ordens={ordensAbertas}
            papel={usuario.papel}
            modelos={modelosOpts}
            lojas={lojasOpts}
            isAdmin={isAdmin}
            lojaUsuarioId={lojaUsuarioId}
            lojaUsuarioNome={lojaUsuarioNome}
          />
        </div>
      </div>

      {/* Filtros */}
      <Suspense>
        <GarantiasFiltros
          lojas={lojasOpts}
          modelos={modelosOpts}
          isAdmin={isAdmin}
          chassiInicial={params.q ?? ''}
          nfInicial={params.nf ?? ''}
        />
      </Suspense>

      {/* Banner fábrica — status críticos */}
      {!statusFiltro && criticas.length > 0 && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm space-y-1">
          <p className="font-semibold text-destructive">
            <OctagonAlert size={14} className="inline -mt-0.5 mr-1" aria-hidden />{criticas.length} garantia{criticas.length !== 1 ? 's' : ''} requer{criticas.length !== 1 ? 'em' : ''} ação na fábrica
          </p>
          {criticas.map(g => (
            <p key={g.id} className="text-destructive text-xs">
              · {g.marca} {g.modelo} ({g.chassi.slice(-6)}) — <strong>{g.statusFabrica}</strong>
              {g.numeroPedidoFabrica && (
                <a
                  href={`https://motochefebrasil.store/clientes/trocas/detalhes/${g.numeroPedidoFabrica}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ml-1 underline"
                >
                  Ver #{ g.numeroPedidoFabrica}
                </a>
              )}
            </p>
          ))}
        </div>
      )}

      {/* Banner de urgência — só quando não há filtro de status */}
      {!statusFiltro && ativas.length > 0 && (urgentes.length > 0 || atencao.length > 0) && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm space-y-1">
          {urgentes.length > 0 && (
            <p className="font-medium text-destructive">
              <TriangleAlert size={14} className="inline -mt-0.5 mr-1" aria-hidden />{urgentes.length} {urgentes.length === 1 ? 'garantia urgente (≥ 20 dias)' : 'garantias urgentes (≥ 20 dias)'}
            </p>
          )}
          {atencao.length > 0 && (
            <p className="text-warning">
              <TriangleAlert size={14} className="inline -mt-0.5 mr-1" aria-hidden />{atencao.length} {atencao.length === 1 ? 'garantia requer atenção (10–19 dias)' : 'garantias requerem atenção (10–19 dias)'}
            </p>
          )}
        </div>
      )}

      {/* Resultados */}
      {lista.length === 0 && (
        <p className="text-sm text-muted-foreground text-center py-12">
          {temFiltro ? 'Nenhuma garantia corresponde aos filtros.' : 'Nenhuma garantia registrada.'}
        </p>
      )}

      {/* Quando filtro de status está ativo: lista plana */}
      {statusFiltro && lista.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-semibold text-sm text-foreground">
            {statusFiltro === 'ativa' ? 'Ativas' : 'Encerradas'} ({lista.length})
          </h2>
          {lista.map(g => (
            <GarantiaCard key={g.id} garantia={g} papel={usuario.papel} lojaIdUsuario={usuario.lojaId ?? null} />
          ))}
        </section>
      )}

      {/* Sem filtro de status: seções separadas */}
      {!statusFiltro && (
        <>
          {ativas.length > 0 && (
            <section className="space-y-3">
              <h2 className="font-semibold text-sm text-foreground">Ativas ({ativas.length})</h2>
              {ativas.map(g => (
                <GarantiaCard key={g.id} garantia={g} papel={usuario.papel} lojaIdUsuario={usuario.lojaId ?? null} />
              ))}
            </section>
          )}

          {encerradas.length > 0 && (
            <section className="space-y-3">
              <h2 className="font-semibold text-sm text-foreground">Encerradas ({encerradas.length})</h2>
              {encerradas.map(g => (
                <GarantiaCard key={g.id} garantia={g} papel={usuario.papel} lojaIdUsuario={usuario.lojaId ?? null} />
              ))}
            </section>
          )}
        </>
      )}
    </div>
  )
}
