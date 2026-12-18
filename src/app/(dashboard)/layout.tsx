import { redirect } from 'next/navigation'
import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { usuariosDados } from '@/lib/db/schema'
import { cookies, headers } from 'next/headers'
import { after } from 'next/server'
import { Sidebar, MenuMobile } from '@/components/layout/sidebar'
import { COOKIE_SIDEBAR_RECOLHIDA } from '@/components/layout/sidebar-cookie'
import { BotaoVoltar } from '@/components/layout/botao-voltar'
import { GroupSelector } from '@/components/layout/group-selector'
import { Providers } from '@/lib/providers'
import { getUsuarioLogado } from '@/lib/auth'
import { PAPEL_FABRICA } from '@/lib/login-fabrica'
import { ROTA_PAINEL_FABRICA } from '@/lib/painel-fabrica'
import { registrarSePrimeiroAcesso } from '@/lib/primeiro-acesso'
import { origemDaRequisicao, registrarSemFalhar } from '@/lib/log-acoes'
import { grupoAtivoDaRequisicao, gruposVisiveisDaRequisicao } from '@/lib/grupo'
import { situacaoMensalidade, SEM_MENSALIDADE } from '@/lib/mensalidade/bloqueio'
import { cobrarAdesao } from '@/lib/mensalidade/link'
import { veFaixaDaMensalidade } from '@/lib/mensalidade/regras'
import { hojeBrt } from '@/lib/data-venda'
import { AvisoMensalidade } from '@/components/layout/aviso-mensalidade'
import { itensDoUsuario, podeVerContas, podeVerDados } from '@/lib/navegacao-servidor'
import { AvisosDoAcesso } from './components/avisos-do-acesso'
import { buscarComunicadosNaoLidosAction } from './admin/comunicados/actions'
import { BotaoTema } from '@/components/theme-provider'
import { NOVIDADES_DA_VERSAO } from '@/lib/novidades/lista'
import { novidadeParaMostrar } from '@/lib/novidades/regra'
import { nomeDoCookieDaNovidade } from '@/lib/novidades/cookie'

// Timeout defensivo para as consultas do layout. O layout roda em TODA página;
// sem isso, uma consulta que engasga no banco pendura qualquer tela até o limite
// de 300s da Vercel (era a query de comunicados, presa em ClientRead, derrubando
// páginas inteiras com 504). Falha rápido em vez de pendurar.
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`Timeout ${ms}ms no layout`)), ms)),
  ])
}

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const usuario = await getUsuarioLogado()
  // Login da fábrica não usa o sistema: só o painel dela, sem menu (o middleware já leva).
  if (usuario.papel === PAPEL_FABRICA) redirect(ROTA_PAINEL_FABRICA)

  // Ninguém usa o sistema sem CPF, chave PIX e nascimento preenchidos.
  // admin_geral fica de fora de propósito: esta trava roda em toda página para
  // todo usuário, então precisa sobrar alguém que consiga entrar e corrigir se
  // ela tiver defeito.
  if (usuario.papel !== 'admin_geral') {
    // Fail-open: se a consulta estourar o timeout, deixa passar (dados = null) em
    // vez de travar a tela — a obrigatoriedade real vive nas escritas, não aqui.
    const dados = await withTimeout(
      db.select({ usuarioId: usuariosDados.usuarioId }).from(usuariosDados).where(eq(usuariosDados.usuarioId, usuario.id)).limit(1),
      8000,
    ).catch(() => null)
    if (dados && dados.length === 0) redirect('/completar-cadastro')
  }

  // Grupo ativo: o mesmo da barra de grupo (cache da requisição). Sem ele (timeout,
  // usuário sem grupo), a página abre do mesmo jeito.
  const grupoAtivo = await withTimeout(grupoAtivoDaRequisicao(usuario), 3000).catch(() => null)

  // Antes do bloqueio: no regime novo o 1º acesso cria a adesão, que já bloqueia esta página.
  // A cobrança depende disto, mas a página não: a adesão que falhar não desfaz a data do 1º acesso, e quem tenta de novo é o
  // cron (`recuperarAdesoes`); se a falha for a da própria data, o próximo acesso repete.
  if (grupoAtivo) {
    const registro = await withTimeout(registrarSePrimeiroAcesso(usuario.papel, grupoAtivo), 3000)
      .catch(e => { console.error('[primeiro-acesso] falha ao registrar:', e instanceof Error ? e.message : e); return null })
    const adesaoId = registro?.adesaoId
    // O Mercado Pago pode levar 15 s: o link sai depois da resposta (roda mesmo após o redirect).
    // Se falhar, o sócio tem o "Tentar de novo" e o cron tenta no dia seguinte.
    if (adesaoId) {
      after(() => cobrarAdesao(adesaoId)
        .then(r => { if (r.falha) console.error('[adesao] link ou e-mail:', r.falha) })
        .catch(e => console.error('[adesao] link ou e-mail:', e instanceof Error ? e.message : e)))
    }
  }

  // Cai na /mensalidade quem a regra de `deveCairNaTela` manda (contrato 4.5, por loja: #704). Fail-open de
  // propósito: bloquear quem paga porque o banco piscou é pior que deixar entrar quem deve.
  // A faixa do topo, com as lojas do grupo ativo e os outros grupos que ele enxerga, é do sócio que não é admin_rede.
  const faixa = veFaixaDaMensalidade(usuario)
  let mensalidade = SEM_MENSALIDADE
  if (grupoAtivo && usuario.papel !== 'admin_geral') {
    mensalidade = await withTimeout((async () => {
      const visiveis = faixa ? (await gruposVisiveisDaRequisicao(usuario)).map(g => g.id) : []
      return situacaoMensalidade(grupoAtivo.id, visiveis, usuario)
    })(), 3000).catch(() => SEM_MENSALIDADE)
    if (mensalidade.bloqueado) redirect('/mensalidade')
  }

  const [comunicadosNaoLidos] = await Promise.all([
    // Comunicados são acessórios: se demorar/falhar, o app abre sem o modal em vez
    // de pendurar. É a consulta que estava travando o layout inteiro.
    withTimeout(buscarComunicadosNaoLidosAction(), 8000).catch(() => []),
    // Toda página tenta; o índice único deixa só a 1ª do dia por grupo (#198).
    grupoAtivo
      ? withTimeout((async () => registrarSemFalhar({
        tipo: 'acesso_dia', usuarioId: usuario.id, contaId: grupoAtivo.contaId, grupoId: grupoAtivo.id,
        ...origemDaRequisicao(await headers()),
      }))(), 3000).catch(e => console.error('[log-acoes] acesso_dia:', e instanceof Error ? e.message : e))
      : null,
  ])

  const cookiesDoPedido = await cookies()
  const recolhida = cookiesDoPedido.get(COOKIE_SIDEBAR_RECOLHIDA)?.value === '1'
  // Novidades da versão (#883) são acessórias como os comunicados: se falhar, abre sem a janela.
  const novidade = (() => {
    try {
      const vista = cookiesDoPedido.get(nomeDoCookieDaNovidade(usuario.id))?.value ?? null
      return novidadeParaMostrar(NOVIDADES_DA_VERSAO, usuario.papelReal, vista)
    } catch (e) {
      console.error('[novidades] janela:', e instanceof Error ? e.message : e)
      return null
    }
  })()
  const itensIds = (await itensDoUsuario(usuario)).map(i => i.id)
  // Direção do item Usuários, calculada no servidor (string serializável); o ID autorizado em itensIds não muda.
  const hrefUsuarios = podeVerContas(usuario)
    ? '/admin/usuarios'
    : podeVerDados(usuario)
      ? '/admin/dados-funcionarios'
      : null
  // Só o rótulo do rodapé: o papel gravado (admin_rede), não o que governa as permissões.
  const usuarioMenu = { nome: usuario.nome, email: usuario.email, papel: usuario.papelReal, cargoNome: usuario.cargoNome }

  return (
    <Providers>
      <div className="flex min-h-screen bg-background">
        <Sidebar itensIds={itensIds} hrefUsuarios={hrefUsuarios} conecta={usuario.conecta} usuario={usuarioMenu} recolhidaInicial={recolhida} />
        <div className="flex min-w-0 flex-1 flex-col">
          <MenuMobile itensIds={itensIds} hrefUsuarios={hrefUsuarios} conecta={usuario.conecta} usuario={usuarioMenu} />
          <GroupSelector usuario={usuario} />
          <BotaoTema local="canto" />
          {faixa && grupoAtivo && <AvisoMensalidade situacao={mensalidade} grupoAtivo={grupoAtivo.nome} hoje={hojeBrt()} />}
          <main className="min-w-0 flex-1 p-4 lg:p-6">
            <BotaoVoltar />
            {children}
          </main>
        </div>
      </div>
      <AvisosDoAcesso novidade={novidade} usuarioId={usuario.id} comunicados={comunicadosNaoLidos} />
    </Providers>
  )
}
