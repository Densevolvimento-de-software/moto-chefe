import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getUsuarioLogado } from '@/lib/auth'
import { usuarioPodeAcessar } from '@/lib/navegacao-servidor'
import { cnpjsDoGrupo, grupoAtivoDaRequisicao } from '@/lib/grupo'
import { grupoTemVariosCnpjs, rotuloDoCnpj } from '@/lib/grupo-cnpj'
import { db } from '@/lib/db'
import { anexarSituacaoDeInutilizacao, contarPorCategoria, contarPorCategoriaDeCadaCnpj, listarNotasEmitidas } from '@/lib/queries/notas-emitidas'
import { naSituacao, periodoBr, type Situacao } from '@/lib/notas-emitidas'
import { periodoDoMesBrt } from '@/lib/data-venda'
import { podePedirInutilizacao } from '@/lib/notagateway/inutilizacao'
import { listarFaixas } from '@/lib/notagateway/inutilizar-faixa'
import { avisoDoEnvioAntigo, envioNaLinha, tamanhoEstimado, ultimoEnvioDaPagina } from '@/lib/notas-contador'
import { emailsDoContador, enviosAoContador } from '@/lib/queries/notas-contador'
import { formatarCpfCnpj } from '@/lib/documento'
import { Secao } from '../dashboard/components/painel-secoes'
import { NotasFiltros } from './components/notas-filtros'
import { NotasTabela } from './components/notas-tabela'
import { EnviarContador } from './components/enviar-contador'
import { EnviarContadorPorCnpj } from './components/enviar-contador-por-cnpj'
import { HistoricoFaixas } from './components/historico-faixas'
import { InutilizarFaixaDialogo } from './components/inutilizar-faixa-dialogo'

// Filtro explícito (#402): os indicadores da #348 pareciam resumo, não filtro. A Descartada nunca virou nota e fica fora.
const SITUACOES: { valor: Situacao; rotulo: string }[] = [
  { valor: 'todas', rotulo: 'Todas' },
  { valor: 'autorizada', rotulo: 'Autorizadas' },
  { valor: 'cancelada', rotulo: 'Canceladas' },
  { valor: 'recusada', rotulo: 'Recusadas' },
  { valor: 'em_andamento', rotulo: 'Em andamento' },
]

export default async function NotasEmitidasPage({
  searchParams,
}: { searchParams: Promise<{ situacao?: string; ambiente?: string; de?: string; ate?: string }> }) {
  const usuario = await getUsuarioLogado()
  if (!usuarioPodeAcessar(usuario, '/notas-emitidas')) redirect('/dashboard')

  const params = await searchParams
  const situacao = SITUACOES.find(s => s.valor === params.situacao)?.valor ?? 'todas'
  const ambiente = params.ambiente === 'Homologacao' ? 'Homologacao' : 'Producao'
  const periodo = periodoDoMesBrt(params)
  const grupo = await grupoAtivoDaRequisicao(usuario)

  const filtro = { grupoId: grupo.id, contaId: usuario.papel === 'admin_geral' ? null : grupo.contaId, ambiente, ...periodo } as const
  const doGrupo = { grupoId: filtro.grupoId, contaId: filtro.contaId }
  const podeInutilizar = podePedirInutilizacao(usuario.papel)
  const [notas, contagem, contagemProducao, emails, envios, faixas, cnpjs] = await Promise.all([
    listarNotasEmitidas(filtro), contarPorCategoria(filtro),
    // Ao contador vai só produção, mesmo com a tela em homologação.
    ambiente === 'Producao' ? null : contarPorCategoria({ ...filtro, ambiente: 'Producao' }),
    emailsDoContador(doGrupo), enviosAoContador(doGrupo),
    podeInutilizar ? listarFaixas(db, { grupoId: filtro.grupoId, contaId: filtro.contaId, ambiente }) : [],
    cnpjsDoGrupo(grupo.contaId, grupo.id).then(l => l.sort((a, b) => rotuloDoCnpj(a).localeCompare(rotuloDoCnpj(b)))),
  ])
  const producao = contagemProducao ?? contagem
  const varios = grupoTemVariosCnpjs(cnpjs)
  // Com 2 ou mais CNPJs cada um tem o seu envio; o inativo só entra se tem nota no período (ainda dá para enviar).
  const producaoPorCnpj = varios ? await contarPorCategoriaDeCadaCnpj({ ...filtro, ambiente: 'Producao' }) : {}
  const linhasDoContador = cnpjs.flatMap(c => {
    const { autorizada = 0, cancelada = 0 } = producaoPorCnpj[c.id] ?? {}
    return !c.ativo && autorizada + cancelada === 0 ? [] : [{
      id: c.id, razao: c.razaoSocial?.trim() || null, cnpj: formatarCpfCnpj(c.cnpj), ativo: c.ativo, autorizadas: autorizada, canceladas: cancelada,
      tamanho: tamanhoEstimado(autorizada + cancelada), emailSalvo: emails[c.id] ?? null, ultimoEnvio: envioNaLinha(envios.porCnpj[c.id]),
    }]
  })
  const ultimoEnvio = ultimoEnvioDaPagina(cnpjs.map(c => ({ id: c.id, nome: c.razaoSocial?.trim() || formatarCpfCnpj(c.cnpj) })), envios)
  const visiveis = await anexarSituacaoDeInutilizacao(notas.filter(n => naSituacao(n, situacao)), filtro)
  const total = (s: Situacao) => (s === 'todas' ? contagem.autorizada + contagem.cancelada + contagem.recusada + contagem.em_andamento : contagem[s])
  const comDocumento = situacao === 'todas' ? contagem.autorizada + contagem.cancelada
    : situacao === 'autorizada' || situacao === 'cancelada' ? contagem[situacao] : 0
  const href = (s: Situacao) => `/notas-emitidas?${new URLSearchParams({ situacao: s, ambiente, ...periodo })}`
  const rotulo = SITUACOES.find(s => s.valor === situacao)!.rotulo

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between lg:gap-4">
        <div>
          <h1 className="text-2xl font-bold">Notas Emitidas</h1>
          <p className="text-sm text-muted-foreground">NF-e de saída do grupo {grupo.nome}</p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <NotasFiltros de={periodo.de} ate={periodo.ate} ambiente={ambiente} />
          {podeInutilizar && <InutilizarFaixaDialogo ambiente={ambiente} grupoNome={grupo.nome} />}
        </div>
      </div>

      {ambiente === 'Homologacao' && (
        <p className="text-sm text-warning">Homologação: notas de teste, sem valor fiscal.</p>
      )}

      <nav aria-label="Filtrar por situação" className="flex flex-wrap items-center gap-3">
        <span className="text-sm font-semibold">Situação</span>
        <div className="inline-flex flex-wrap gap-1 rounded-lg bg-muted p-1">
          {SITUACOES.map(s => {
            const ativo = s.valor === situacao
            const n = total(s.valor)
            return (
              <Link key={s.valor} href={href(s.valor)} aria-current={ativo ? 'page' : undefined}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring ${ativo ? 'bg-card text-primary-text ring-1 ring-primary' : 'text-muted-foreground hover:bg-card/60 hover:text-foreground'}`}>
                {s.rotulo}
                <span className={`rounded-full px-1.5 text-xs tabular-nums ${ativo ? 'bg-primary-soft text-primary-text' : 'bg-card'} ${s.valor === 'recusada' && n > 0 ? 'text-destructive' : ''}`}>{n}</span>
              </Link>
            )
          })}
        </div>
      </nav>

      <Secao
        titulo={rotulo}
        acao={
          <div className="flex items-center gap-3">
            <span className="hidden text-sm text-muted-foreground md:inline">{total(situacao)} {total(situacao) === 1 ? 'nota' : 'notas'}</span>
            {varios && <EnviarContadorPorCnpj resumo={{ ...periodo, chave: `${params.de ?? ''}|${params.ate ?? ''}`, periodo: periodoBr(periodo.de, periodo.ate), linhas: linhasDoContador, envioAntigo: avisoDoEnvioAntigo(linhasDoContador, envios) }} />}
            {!varios && <EnviarContador resumo={{
              grupo: grupo.nome, ...periodo, periodo: periodoBr(periodo.de, periodo.ate),
              autorizadas: producao.autorizada, canceladas: producao.cancelada,
              tamanho: tamanhoEstimado(producao.autorizada + producao.cancelada),
              emailSalvo: Object.values(emails)[0] ?? null, ultimoEnvio,
            }} />}
          </div>
        }
      >
        <p className="pt-2 text-sm text-muted-foreground">Último envio ao contador: {ultimoEnvio ?? 'nenhum ainda'}</p>
        {total(situacao) > visiveis.length && (
          <p className="pt-2 text-sm text-muted-foreground">
            A tabela mostra as {visiveis.length} mais recentes de {total(situacao)}. O download do filtro leva todas.
          </p>
        )}
        {/* key: trocar de filtro limpa a seleção e volta à primeira página. */}
        <NotasTabela key={`${situacao}|${ambiente}|${periodo.de}|${periodo.ate}`} notas={visiveis} totalComDocumento={comDocumento}
          filtro={{ situacao, ambiente, ...periodo }} podeInutilizar={podeInutilizar} />
      </Secao>
      <HistoricoFaixas faixas={faixas} />
    </div>
  )
}
