'use server'
import { db } from '@/lib/db'
import { usuarios, grupos, gruposLiberados } from '@/lib/db/schema'
import { and, eq, sql, inArray, ne, or } from 'drizzle-orm'
import { clienteSupabaseAdmin } from '@/lib/supabase/admin'
import { LOGIN_NAO_CRIADO, criarLoginComCadastro } from '@/lib/supabase/criar-login'
import { contaDoEditor, getGrupoIdDaLoja, UsuarioSemGrupo } from '@/lib/grupo'
import { gestorDaSessao } from '@/lib/gestor-da-sessao'
import { COM_HISTORICO, MENSAGEM_NAO_ENCONTRADO, categorizaParaGravar, ehGestorDeUsuarios, podeExcluir, podeGerenciar, recusaDaGravacao } from '@/lib/gestao-usuarios'
import { getUsuarioLogado } from '@/lib/auth'
import { liberadaParaLoja } from '@/lib/liberacao-gradual'
import { MENSAGEM_LIBERACAO_DESLIGADA } from '@/lib/liberacao-gradual-regra'
import { CHAVE_NF_SAIDA_VENDEDOR } from '@/lib/liberacao-gradual-lista'
import { recusaDoAlvoNfSaida, recusaDoPedidoNfSaida, trocouLojaOuPapel } from '@/lib/nf-saida-vendedor'
import { ehUuid } from '@/lib/uuid'
import { cadastroAtual, cadastroPedido, porIdDaConta } from '@/lib/usuarios-gerenciaveis'
import { cargoParaGravar, nomesDosCargos } from '@/lib/cargos'
import { guardaAcessoAGrupos, guardaAprovacao, papelDasListas } from '@/lib/listas-do-cadastro'
import { aprovacoesForaDoAlcance, sincronizarGruposLiberados, type MudancaLiberacao } from '@/lib/grupos-liberados-admin'
import { camposDePermissaoAlterados, detalheDaMudancaDePermissao, permissoesDe, registrarAcaoSensivelSemFalhar } from '@/lib/log-acoes'
import { ITENS } from '@/lib/navegacao'
import { PAPEL_FABRICA } from '@/lib/login-fabrica'
import { revalidatePath } from 'next/cache'

// Item só do admin_geral não se libera individualmente: gravar seria liberação sem efeito.
const IDS_VALIDOS = new Set(ITENS.filter(i => !i.soAdminGeral && !i.soPeloPapel).map(i => i.id))

// Grava só ids que existem hoje na tabela de navegação — evita lixo permanente
// no banco se um id de item mudar de nome (o valor antigo nunca mais casaria
// com nada e ficaria preso em modulos_extras/bloqueados para sempre).
function filtrarIdsValidos(ids: string[]): string[] {
  return ids.filter(id => IDS_VALIDOS.has(id))
}

// Recusa esperada ao salvar: volta à tela como { ok: false, erro }, porque na produção o
// Next esconde a mensagem de erro lançado por Server Action (#506).
class Recusa extends Error {}

type Resultado = { ok: true } | { ok: false; erro: string }

async function recusando(fn: () => Promise<void>): Promise<Resultado> {
  try {
    await fn()
    return { ok: true }
  } catch (e) {
    if (e instanceof Recusa) return { ok: false, erro: e.message }
    throw e
  }
}

// Grupo inexistente e grupo de outra Conta recebem a mesma frase: não revela que o
// grupo existe em outra Conta.
const GRUPO_INVALIDO = 'Grupo inválido: marque só grupos da mesma Conta da loja do usuário'

function exigir(recusa: string | null) {
  if (recusa) throw new Recusa(recusa)
}

/** Grupo da loja do alvo e Conta dele: é onde o admin da Conta vê a mudança. */
type Alvo = { id: string; nome: string; lojaId: string | null; contaId: string | null }

async function registrarPermissao(adminId: string, alvo: Alvo, detalhe: Record<string, unknown>) {
  await registrarAcaoSensivelSemFalhar({
    tipo: 'permissao_alterada', usuarioId: adminId, contaId: alvo.contaId, lojaId: alvo.lojaId,
    detalhe: { alvoId: alvo.id, alvoNome: alvo.nome, ...detalhe },
  })
}

/**
 * Saiu de uma Conta para outra: o admin da Conta antiga também precisa ver a mudança (#534).
 * Cada Conta recebe o detalhe do próprio lado: nome de cargo de outra Conta não entra no log (#616).
 */
async function registrarNasContas(adminId: string, antes: Alvo, depois: Alvo, detalheDe: (lado: Alvo) => Promise<Record<string, unknown>>) {
  await registrarPermissao(adminId, depois, await detalheDe(depois))
  if (antes.contaId !== depois.contaId) await registrarPermissao(adminId, antes, await detalheDe(antes))
}

const colunasAlvo = { id: usuarios.id, nome: usuarios.nome, lojaId: usuarios.lojaId, contaId: usuarios.contaId }

const colunasPermissao = {
  ...colunasAlvo,
  papel: usuarios.papel, gruposAcesso: usuarios.gruposAcesso, gruposAprovacao: usuarios.gruposAprovacao,
  aprovaPagamentoSensivel: usuarios.aprovaPagamentoSensivel,
  categorizaDespesaBanco: usuarios.categorizaDespesaBanco,
  emiteNfSaida: usuarios.emiteNfSaida,
  modulosExtras: usuarios.modulosExtras, modulosBloqueados: usuarios.modulosBloqueados,
  cargoId: usuarios.cargoId,
}

// Garante que o link Conecta é http/https (evita esquemas perigosos como javascript:)
function validarConecta(conecta: string | null): string | null {
  if (!conecta) return null
  let u: URL
  try {
    u = new URL(conecta)
  } catch {
    throw new Recusa('Link Conecta inválido')
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Recusa('Link Conecta deve começar com http:// ou https://')
  }
  return conecta
}

// Só admin_geral/admin_socio aprovam venda — guardar grupo de aprovação para um
// vendedor seria permissão fantasma, que não faz nada mas confunde a auditoria.
// Também não aceita id de grupo inexistente/inativo vindo do cliente.
async function validarAprovacao(papel: string, gruposAprovacao: string[], aprovaPagamentoSensivel: boolean) {
  if (!guardaAprovacao(papel)) {
    return { gruposAprovacao: [] as string[], aprovaPagamentoSensivel: false }
  }
  const ids = [...new Set(gruposAprovacao)]
  if (ids.length === 0) return { gruposAprovacao: [], aprovaPagamentoSensivel }

  const validos = await db
    .select({ id: grupos.id })
    .from(grupos)
    .where(inArray(grupos.id, ids))
  if (validos.length !== ids.length) throw new Recusa(GRUPO_INVALIDO)

  return { gruposAprovacao: ids, aprovaPagamentoSensivel }
}

// grupos_acesso é sobre ENXERGAR/trocar de grupo (@/lib/acesso-grupo), coisa
// diferente de aprovar pagamento — por isso valida separado de
// validarAprovacao, mesmo repetindo a checagem de grupo existente. admin_geral
// não precisa de lista (o papel já vê tudo) e, para os demais papéis que não
// trocam de grupo (vendedor, mecânico, aux_adm, motorista), a lista não faz
// nada — zera para não guardar lixo no cadastro.
async function validarAcesso(papel: string, gruposAcesso: string[]) {
  if (!guardaAcessoAGrupos(papel)) return { gruposAcesso: [] as string[] }

  const ids = [...new Set(gruposAcesso)]
  if (ids.length === 0) return { gruposAcesso: [] }

  const validos = await db
    .select({ id: grupos.id })
    .from(grupos)
    .where(inArray(grupos.id, ids))
  if (validos.length !== ids.length) throw new Recusa(GRUPO_INVALIDO)

  return { gruposAcesso: ids }
}

// Conta de origem (ADR-0018): a do grupo da loja; sem loja, a do primeiro grupo de
// acesso. admin_geral é da plataforma e fica sem.
async function contaDoUsuario(papel: string, lojaId: string | null, gruposAcesso: string[]): Promise<string | null> {
  if (papel === 'admin_geral') return null
  const grupoId = lojaId ? await getGrupoIdDaLoja(lojaId) : gruposAcesso[0]
  // O admin_rede precisa de Conta própria (ADR-0019): os grupos liberados somam por cima dela.
  if (!grupoId && papel === 'admin_rede') throw new Recusa('Escolha a loja ou um grupo de acesso do Admin de Rede')
  if (!grupoId) return null
  const [g] = await db.select({ contaId: grupos.contaId }).from(grupos).where(eq(grupos.id, grupoId)).limit(1)
  return g?.contaId ?? null
}

// Cargo a gravar e o papel que governa as listas de aprovação e de acesso: quem tem cargo faz o
// que a base faz (#617). Para papel `cargo` a loja é obrigatória (recusaDaGravacao), então a Conta
// sai dela, sem depender dos grupos de acesso que ainda vão ser validados.
async function cargoDoCadastro(dados: { papel: string; lojaId: string | null; cargoId?: string | null }) {
  const contaId = dados.papel === 'cargo' ? await contaDoUsuario(dados.papel, dados.lojaId, []) : null
  const cargo = await cargoParaGravar(db, { papel: dados.papel, contaId, cargoId: dados.cargoId ?? null })
  if (!cargo.ok) throw new Recusa(cargo.erro)
  return { cargoId: cargo.cargoId, contaId, papelDasListas: papelDasListas(dados.papel, cargo.papelBase) }
}

// Grupo marcado (de acesso ou de aprovação) tem de ser da Conta do usuário: grupo de
// outra Conta nunca vale, e gravar um assim seria permissão que não funciona (ADR-0018).
async function exigirGruposDaConta(papel: string, contaId: string | null, gruposMarcados: string[]) {
  // admin_geral é da plataforma, sem Conta: aprova e vê tudo de qualquer jeito.
  if (papel === 'admin_geral' || gruposMarcados.length === 0) return
  const linhas = await db.select({ contaId: grupos.contaId }).from(grupos).where(inArray(grupos.id, gruposMarcados))
  if (linhas.some(g => g.contaId !== contaId)) throw new Recusa(GRUPO_INVALIDO)
}

export async function criarUsuarioAction(dados: {
  nome: string
  email: string
  senha: string
  papel: string
  lojaId: string | null
  conecta: string | null
  gruposAprovacao: string[]
  aprovaPagamentoSensivel: boolean
  categorizaDespesaBanco?: boolean
  gruposAcesso: string[]
  modulosExtras: string[]
  modulosBloqueados: string[]
  cargoId?: string | null
}): Promise<{ ok: true; id: string } | { ok: false; erro: string }> {
  const admin = await gestorDaSessao()
  // A tela usa o id do usuário novo para gravar os grupos liberados logo depois (#517).
  let id = ''
  const r = await recusando(async () => {
    // Valida ANTES de criar no Auth para não deixar usuário órfão em auth.users
    exigir(recusaDaGravacao(admin, null, await cadastroPedido(dados, true)))
    const conecta = validarConecta(dados.conecta)
    const cargo = await cargoDoCadastro(dados)
    const aprovacao = await validarAprovacao(cargo.papelDasListas, dados.gruposAprovacao, dados.aprovaPagamentoSensivel)
    const acesso = await validarAcesso(cargo.papelDasListas, dados.gruposAcesso)
    const contaId = cargo.contaId ?? await contaDoUsuario(dados.papel, dados.lojaId, acesso.gruposAcesso)
    await exigirGruposDaConta(dados.papel, contaId, acesso.gruposAcesso)
    // Usuário novo ainda não tem grupo liberado: aprovação só na própria Conta.
    if ((await aprovacoesForaDoAlcance(db, { id: null, papel: dados.papel, contaId }, aprovacao.gruposAprovacao)).length) throw new Recusa(GRUPO_INVALIDO)
    const novoId = await criarLoginComCadastro(clienteSupabaseAdmin().auth.admin, {
      email: dados.email,
      senha: dados.senha,
      // Senha definida pelo sócio: o usuário troca no 1º login (/trocar-senha).
      ...(admin.papel === 'admin_socio' ? { userMetadata: { must_change_password: true } } : {}),
    }, async (idNovo) => {
      await db.insert(usuarios).values({
        id: idNovo,
        nome: dados.nome,
        email: dados.email,
        papel: dados.papel as any,
        lojaId: dados.lojaId,
        contaId,
        conecta,
        gruposAprovacao:         aprovacao.gruposAprovacao,
        aprovaPagamentoSensivel: aprovacao.aprovaPagamentoSensivel,
        categorizaDespesaBanco:  categorizaParaGravar(admin, { papelDasListas: cargo.papelDasListas, pedido: dados.categorizaDespesaBanco, gravado: null }),
        gruposAcesso:            acesso.gruposAcesso,
        modulosExtras:     filtrarIdsValidos(dados.modulosExtras),
        modulosBloqueados: filtrarIdsValidos(dados.modulosBloqueados),
        cargoId: cargo.cargoId,
      })
    })
    // E-mail já usado (em qualquer Conta) ou recusado pelo Auth: frase neutra no diálogo.
    if (!novoId) throw new Recusa(LOGIN_NAO_CRIADO)

    await registrarPermissao(admin.id, { id: novoId, nome: dados.nome, lojaId: dados.lojaId, contaId }, {
      acao: 'criado', papel: dados.papel,
      // O nome sai só das Contas do usuário criado (cargoParaGravar já exigiu que o cargo é dela).
      ...(cargo.cargoId ? { cargo: (await nomesDosCargos(db, [contaId], [cargo.cargoId]))[cargo.cargoId] } : {}),
    })
    id = novoId

    revalidatePath('/admin/usuarios')
  })
  return r.ok ? { ok: true, id } : r
}

// Conta do gestor logado para ler e gravar um usuário por id. null só para admin_geral (vê todas as Contas).
// Sócio sem grupo nenhum não alcança ninguém: recebe a mesma frase de id inexistente.
async function contaDoGestorLogado(): Promise<string | null> {
  const usuario = await getUsuarioLogado()
  if (!ehGestorDeUsuarios(usuario)) throw new Recusa('Sem permissão para gerenciar usuários')
  try {
    return await contaDoEditor(usuario)
  } catch (e) {
    if (e instanceof UsuarioSemGrupo) throw new Recusa(MENSAGEM_NAO_ENCONTRADO)
    throw e
  }
}

export async function editarUsuarioAction(id: string, dados: {
  nome: string
  email: string
  novaSenha?: string
  papel: string
  lojaId: string | null
  conecta: string | null
  gruposAprovacao: string[]
  aprovaPagamentoSensivel: boolean
  categorizaDespesaBanco?: boolean
  gruposAcesso: string[]
  modulosExtras: string[]
  modulosBloqueados: string[]
  cargoId?: string | null
  /** Grupos de outras Contas (admin_rede, só o admin_geral): gravados junto, na mesma transação. */
  gruposLiberados?: string[]
}): Promise<Resultado> {
  const admin = await gestorDaSessao()
  return recusando(async () => {
    const conta = await contaDoGestorLogado()
    const atual = await cadastroAtual(id, db, conta)
    if (!atual) throw new Recusa(MENSAGEM_NAO_ENCONTRADO)
    exigir(recusaDaGravacao(admin, atual, await cadastroPedido(dados, atual.ativo)))
    const [antes] = await db.select(colunasPermissao).from(usuarios).where(porIdDaConta(id, conta)).limit(1)
    const cargo = await cargoDoCadastro(dados)
    const aprovacao = await validarAprovacao(cargo.papelDasListas, dados.gruposAprovacao, dados.aprovaPagamentoSensivel)
    const acesso = await validarAcesso(cargo.papelDasListas, dados.gruposAcesso)
    const contaId = cargo.contaId ?? await contaDoUsuario(dados.papel, dados.lojaId, acesso.gruposAcesso)
    await exigirGruposDaConta(dados.papel, contaId, acesso.gruposAcesso)

    // Senha trocada pelo sócio vale como a inicial: o usuário troca no próximo login. Na
    // mesma transação da senha, para não sobrar senha nova sem a troca obrigatória.
    const forcarTroca = admin.papel === 'admin_socio' && id !== admin.id
    const trocou = trocouLojaOuPapel(atual, { papel: dados.papel, lojaId: dados.lojaId })
    let liberacao: MudancaLiberacao | null = null
    // Cadastro, liberações e conferência da aprovação numa transação: recusa em qualquer um
    // desfaz tudo, sem liberação gravada pela metade.
    await db.transaction(async (tx) => {
      await tx.update(usuarios).set({
        nome: dados.nome,
        email: dados.email,
        papel: dados.papel as any,
        lojaId: dados.lojaId,
        contaId,
        conecta: validarConecta(dados.conecta),
        gruposAprovacao:         aprovacao.gruposAprovacao,
        aprovaPagamentoSensivel: aprovacao.aprovaPagamentoSensivel,
        // Só o admin_geral liga ou desliga; pelos demais fica o que estava gravado (#149).
        categorizaDespesaBanco:  categorizaParaGravar(admin, { papelDasListas: cargo.papelDasListas, pedido: dados.categorizaDespesaBanco, gravado: antes?.categorizaDespesaBanco ?? false }),
        gruposAcesso:            acesso.gruposAcesso,
        modulosExtras:     filtrarIdsValidos(dados.modulosExtras),
        modulosBloqueados: filtrarIdsValidos(dados.modulosBloqueados),
        cargoId: cargo.cargoId,
        // Troca de loja ou papel zera a permissão de NF de saída; o pedido não consegue mantê-la (#534).
        // Sem troca, a coluna não entra no set: concessão ou revogação feita depois da leitura de `atual` fica.
        ...(trocou ? { emiteNfSaida: false } : {}),
      }).where(porIdDaConta(id, conta))

      if (dados.novaSenha?.trim()) {
        await tx.execute(sql`
          UPDATE auth.users
          SET email = ${dados.email},
              encrypted_password = crypt(${dados.novaSenha}, gen_salt('bf')),
              raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb) || ${forcarTroca ? sql`'{"must_change_password": true}'::jsonb` : sql`'{}'::jsonb`},
              email_confirmed_at = COALESCE(email_confirmed_at, now()),
              updated_at = now()
          WHERE id = ${id}::uuid
        `)
      } else {
        await tx.execute(sql`
          UPDATE auth.users
          SET email = ${dados.email},
              email_confirmed_at = COALESCE(email_confirmed_at, now()),
              updated_at = now()
          WHERE id = ${id}::uuid
        `)
      }

      if (dados.gruposLiberados) {
        const r = await sincronizarGruposLiberados(tx, admin, id, dados.gruposLiberados)
        if (!r.ok) throw new Recusa(r.erro)
        liberacao = r
      }
      // admin_rede aprova também nos grupos liberados (não revogados) para ele (ADR-0019).
      if ((await aprovacoesForaDoAlcance(tx, { id, papel: dados.papel, contaId }, aprovacao.gruposAprovacao)).length) throw new Recusa(GRUPO_INVALIDO)
    })
    if (liberacao) await registrarLiberacoes(admin.id, id, conta, liberacao)

    const [depois] = await db.select(colunasPermissao).from(usuarios).where(porIdDaConta(id, conta)).limit(1)
    const campos = antes && depois ? camposDePermissaoAlterados(permissoesDe(antes), permissoesDe(depois)) : []
    if (campos.length) {
      // `nomesDosCargos` filtra pela Conta do lado: o cargo da outra Conta fica de fora do detalhe.
      const detalheDe = async (lado: Alvo) => detalheDaMudancaDePermissao(permissoesDe(antes), permissoesDe(depois), campos,
        await nomesDosCargos(db, [lado.contaId], [antes.cargoId, depois.cargoId]))
      await registrarNasContas(admin.id, antes, depois, detalheDe)
    }
    // Perda da permissão de NF de saída pela troca: rastro próprio, além da troca em si.
    if (trocou && antes && depois && antes.emiteNfSaida) await registrarNasContas(admin.id, antes, depois, async () => ({ acao: 'nf_saida_revogada' }))

    revalidatePath('/admin/usuarios')
  })
}

export async function alternarAtivoUsuarioAction(id: string, ativo: boolean): Promise<Resultado> {
  const admin = await gestorDaSessao()
  return recusando(async () => {
    const conta = await contaDoGestorLogado()
    const atual = await cadastroAtual(id, db, conta)
    if (!atual) throw new Recusa(MENSAGEM_NAO_ENCONTRADO)
    exigir(recusaDaGravacao(admin, atual, { ...atual, ativo }))
    const [alvo] = await db.update(usuarios).set({ ativo })
      .where(porIdDaConta(id, conta))
      .returning(colunasAlvo)
    if (alvo) await registrarPermissao(admin.id, alvo, { acao: ativo ? 'ativado' : 'desativado' })
    revalidatePath('/admin/usuarios')
  })
}

// Qualquer registro que aponte para o usuário (venda, estoque, OS...) barra o delete com 23503.
function temReferencia(e: unknown): boolean {
  return (e as { cause?: { code?: string } })?.cause?.code === '23503' || (e as { code?: string })?.code === '23503'
}

export async function excluirUsuarioAction(id: string): Promise<Resultado> {
  const admin = await gestorDaSessao()
  return recusando(async () => {
    if (!podeExcluir(admin)) throw new Recusa('Só o Admin Geral exclui usuário; desative em vez de excluir')
    // O histórico de liberações (#517) aponta para quem recebeu e para quem liberou.
    const [liberacao] = await db.select({ id: gruposLiberados.id }).from(gruposLiberados)
      .where(or(eq(gruposLiberados.usuarioId, id), eq(gruposLiberados.liberadoPor, id))).limit(1)
    if (liberacao) throw new Recusa(COM_HISTORICO)
    // O cadastro sai primeiro, numa transação; o login só sai depois. Se o banco recusar
    // (histórico), o login fica intacto; se o Auth falhar, o cadastro volta.
    let alvo: Alvo | undefined
    try {
      await db.transaction(async tx => {
        ;[alvo] = await tx.delete(usuarios)
          // Login da fábrica só se cuida na tela de acessos dela: aqui, mesma frase de id inexistente.
          .where(and(eq(usuarios.id, id), ne(usuarios.papel, PAPEL_FABRICA))).returning(colunasAlvo)
        if (!alvo) throw new Recusa(MENSAGEM_NAO_ENCONTRADO)
        const { error } = await clienteSupabaseAdmin().auth.admin.deleteUser(id)
        if (error) throw new Error(error.message)
      })
    } catch (e) {
      if (temReferencia(e)) throw new Recusa(COM_HISTORICO)
      throw e
    }
    if (alvo) await registrarPermissao(admin.id, alvo, { acao: 'excluido' })
    revalidatePath('/admin/usuarios')
  })
}

// Grupos de outras Contas para o admin_rede (#517, ADR-0019): só o admin_geral, e cada
// liberação ou revogação vai para o log no grupo liberado, que é onde a Conta dona vê.
// A Conta do gestor entra no `where` como em toda leitura por id; só o admin_geral chega aqui (conta null).
async function registrarLiberacoes(adminId: string, id: string, conta: string | null, r: MudancaLiberacao) {
  const [alvo] = await db.select(colunasAlvo).from(usuarios).where(porIdDaConta(id, conta)).limit(1)
  const registros = [...r.liberados.map(g => ['grupo_liberado', g] as const), ...r.revogados.map(g => ['grupo_revogado', g] as const)]
  for (const [acao, grupoId] of registros) {
    await registrarAcaoSensivelSemFalhar({
      tipo: 'permissao_alterada', usuarioId: adminId, grupoId,
      detalhe: { acao, alvoId: id, alvoNome: alvo?.nome, contaOrigemId: alvo?.contaId },
    })
  }
}


// Concede ou revoga a permissão de NF de saída (ADR-0024, #533). Ação própria: a edição do cadastro só zera esta
// coluna numa troca de loja ou papel (#534). Login e papel são conferidos antes de ler o alvo.
export async function concederNfSaidaAction(id: string, ligado: boolean): Promise<Resultado> {
  return recusando(async () => {
    // Checagem de gestor primeiro: gestorDaSessao lança erro cru para quem não é gestor.
    // A Conta do gestor entra na consulta (admin_geral vê todas): o alvo de outra Conta nem é lido.
    const conta = await contaDoGestorLogado()
    const admin = await gestorDaSessao()
    exigir(recusaDoPedidoNfSaida(ligado))
    // Id que não é UUID vira "não encontrado", não erro do Postgres na consulta.
    if (!ehUuid(id)) throw new Recusa(MENSAGEM_NAO_ENCONTRADO)
    const atual = await cadastroAtual(id, db, conta)
    // Fora do alcance do sócio e id inexistente recebem a mesma frase: a recusa não revela o outro.
    if (!atual || !podeGerenciar(admin, atual)) throw new Recusa(MENSAGEM_NAO_ENCONTRADO)
    exigir(recusaDoAlvoNfSaida(atual.papel))
    // Mesma função da tela (page.tsx, lojasOndeVale): a liberação vale pelo grupo da loja do alvo.
    const liberada = atual.lojaId !== null && (await liberadaParaLoja(CHAVE_NF_SAIDA_VENDEDOR, atual.lojaId))
    if (!liberada) throw new Recusa(MENSAGEM_LIBERACAO_DESLIGADA)
    if (atual.emiteNfSaida === ligado) return
    const [alvo] = await db.update(usuarios).set({ emiteNfSaida: ligado })
      .where(porIdDaConta(id, conta))
      .returning(colunasAlvo)
    if (alvo) await registrarPermissao(admin.id, alvo, { acao: ligado ? 'nf_saida_concedida' : 'nf_saida_revogada' })
    revalidatePath('/admin/usuarios')
  })
}
