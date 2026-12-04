import { redirect } from 'next/navigation'
// src/app/(dashboard)/estoque/page.tsx
import Link from 'next/link'
import { db } from '@/lib/db'
import { motos } from '@/lib/db/schema'
import { StatusCards } from './components/status-cards'
import { MotoTable } from './components/moto-table'
import { EstoqueFiltros } from './components/filtros'
import { listarMotos } from '@/lib/queries/motos'
import { listarDemandasComSinalAbertas } from '@/lib/queries/demandas'
import { getUsuarioLogado, temPapel } from '@/lib/auth'
import { usuarioPodeAcessar } from '@/lib/navegacao-servidor'
import { listarLojasAtivasDaConta } from '@/lib/conta'
import { listarLojasDoGrupoAtivo, podeTransferirEntreGrupos, podeAprovarPagamentoSensivelNoGrupoAtivo, getGrupoAtivo, contaDoGrupoAtivo } from '@/lib/grupo'
import { listarUsuariosDoGrupo } from '@/lib/usuarios-do-grupo'
import { listarModelosDaConta } from '@/lib/modelos-da-conta'
import { listarOrigensAtivasDoGrupo } from '@/lib/queries/origens-venda'
import { PrintButton } from '../relatorio-fabrica/print-button'
import { MaisAcoesShowroom } from './components/mais-acoes-showroom'
import { podeArquivarMotos, podeRemoverMotos } from '@/lib/arquivar-moto-regras'
import { motoVendidaSemVendaPorChassi } from '@/lib/motos-vendidas-sem-venda'
import { filtrosDoShowroom, paramsDoShowroom, type ParamsShowroom } from '@/lib/showroom-filtros'
import { contarCardsDoShowroom } from '@/lib/showroom-contagem'
import { lojasDaTelaDoShowroom } from '@/lib/showroom-lojas'
import { rotularLojasDosGrupos } from '@/lib/lojas-dos-grupos-visiveis'

const ADMINS = ['admin_geral', 'admin_socio']

// Falha rápido em vez de pendurar até o timeout de 300s da Vercel quando o banco
// está sem conexão livre. O throw cai no error boundary de (dashboard)/error.tsx,
// que mostra "Tentar novamente" — bem melhor que a página rodando sem fim.
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`Timeout ${ms}ms ao carregar o estoque`)), ms)),
  ])
}

export default async function EstoquePage({
  searchParams,
}: {
  searchParams: Promise<ParamsShowroom>
}) {
  const params = await searchParams
  const usuario = await getUsuarioLogado()
  if (!usuarioPodeAcessar(usuario, '/estoque')) redirect('/dashboard')

  const isAdmin = ADMINS.includes(usuario.papel)

  // Lojas da tela e da impressão (showroom-lojas): admin segue a visão da Conta; os outros, o grupo ativo.
  const { lojas, ids: lojaIdsDaTela, idsDoGrupoAtivo } = await withTimeout(lojasDaTelaDoShowroom(usuario), 20000)
  const lojasOpts = rotularLojasDosGrupos(lojas.filter(l => l.ativa))
  const acessoMultiGrupo = isAdmin && await podeTransferirEntreGrupos(usuario)
  const podeAprovarSensivel = await podeAprovarPagamentoSensivelNoGrupoAtivo(usuario)

  const filtros = filtrosDoShowroom(params, usuario, lojaIdsDaTela)
  const { lojaId: lojaValues, ord, dir } = filtros

  // Mesma consulta da impressão: a lista fica dentro da Conta, além da validação do lojaId (AGENTS, Multi-grupo).
  const contaId = await withTimeout(contaDoGrupoAtivo(usuario), 8000)
  const grupo = await withTimeout(getGrupoAtivo(usuario), 8000)
  const [motosList, lojasTransferencia, modelosOpts, coresOpts, usuariosOpts, mecanicosOpts] = await withTimeout(Promise.all([
    listarMotos({ ...filtros, contaId, grupoLiberado: usuario.grupoLiberado }),
    // Lojas oferecidas como destino no botão "Transferir" — igual a /transferencias,
    // o usuário com a exceção multi-grupo vê lojas de todos os grupos aqui. O filtro "Loja" é lojasOpts.
    acessoMultiGrupo ? listarLojasAtivasDaConta(usuario) : listarLojasDoGrupoAtivo(usuario),
    contaDoGrupoAtivo(usuario).then(c => listarModelosDaConta(c)),
    db.selectDistinct({ cor: motos.cor }).from(motos).orderBy(motos.cor),
    listarUsuariosDoGrupo(grupo.id),
    listarUsuariosDoGrupo(grupo.id, { papeis: ['mecanico'] }),
  ]), 20000)

  // Demandas abertas com sinal — candidatas a vínculo ao vender/reservar (casadas por modelo no MotoTable)
  const demandasComSinal = await withTimeout(listarDemandasComSinalAbertas(lojaValues), 20000)

  // Origem da venda: o catálogo é do grupo, e o /estoque já é escopado por grupo.
  const origens = await withTimeout(listarOrigensAtivasDoGrupo(grupo.id), 8000)

  // Moto marcada como vendida sem venda não volta para a lista; a busca pelo chassi só avisa (#544).
  const vendidaSemVenda = params.q?.trim()
    ? await motoVendidaSemVendaPorChassi(await contaDoGrupoAtivo(usuario), lojaIdsDaTela, params.q)
    : null

  return (
    <div className="space-y-6">
      {/* Celular: os botões descem para baixo do título (com o "Mais ações" a linha estourava a tela, #688). */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div>
        <h1 className="text-2xl font-bold">Showroom</h1>
        <p className="text-muted-foreground text-sm">
          {!isAdmin && usuario.lojaId
            ? `Motos da loja ${lojasOpts.find(l => l.id === usuario.lojaId)?.nome ?? ''}`
            : 'Todas as motos do grupo'}
        </p>
      </div>
        {/* Imprime o que está filtrado: os mesmos parâmetros da URL (#512). */}
        <div className="flex shrink-0 gap-2">
          <PrintButton href={`/estoque/imprimir?${new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][])}`} rotulo="Imprimir" />
          {/* Mesma regra do servidor; o admin_rede no grupo liberado chega aqui como admin_socio. */}
          {(podeArquivarMotos(usuario.papel) || podeRemoverMotos(usuario.papel)) && (
            <MaisAcoesShowroom podeArquivar={podeArquivarMotos(usuario.papel)} podeRemover={podeRemoverMotos(usuario.papel)} />
          )}
        </div>
      </div>
      <StatusCards counts={contarCardsDoShowroom(motosList)} />
      <EstoqueFiltros
        lojas={lojasOpts}
        modelos={modelosOpts}
        cores={coresOpts.map(c => c.cor)}
        lojaIdDefault={!isAdmin ? (usuario.lojaId ?? null) : null}
        chassiInicial={params.q ?? ''}
      />
      {vendidaSemVenda && (
        <div className="rounded-lg border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-warning">
          <p className="font-medium">Esta moto está marcada como vendida</p>
          <p>Ela não tem venda registrada. <Link href={`/estoque/${vendidaSemVenda}`} className="underline">Ver moto</Link></p>
        </div>
      )}
      <div className="bg-card rounded-lg border">
        <MotoTable
          motos={motosList}
          demandasComSinal={demandasComSinal}
          papel={usuario.papel}
          isVendedor={temPapel(usuario, 'vendedor')}
          vendedorId={usuario.id}
          vendedorNome={usuario.nome}
          usuarios={usuariosOpts}
          lojas={lojasTransferencia}
          mecanicos={mecanicosOpts}
          lojaUsuarioId={usuario.lojaId ?? null}
          idsDoGrupoAtivo={idsDoGrupoAtivo}
          podeAprovarPagamentoSensivel={podeAprovarSensivel}
          origens={origens}
          ord={ord}
          dir={dir}
          baseParams={paramsDoShowroom(params)}
        />
      </div>
    </div>
  )
}
