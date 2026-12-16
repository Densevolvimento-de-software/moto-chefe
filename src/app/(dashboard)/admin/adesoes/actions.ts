'use server'
import { randomBytes } from 'node:crypto'
import { db, execRows } from '@/lib/db'
import { adesoesMova, contratosAdesao, contratosAdesaoEventos, grupos, mensalidadeConfig } from '@/lib/db/schema'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { revalidatePath } from 'next/cache'
import { clienteSupabaseAdmin } from '@/lib/supabase/admin'
import { getUsuarioLogado } from '@/lib/auth'
import {
  lerDadosContrato, statusDaAdesao, type EntradaContrato,
} from '@/lib/adesao-contrato'
import type { CampoContrato, StatusAdesao } from '@/lib/adesao-campos'
import {
  montarContratoAdesao, motivoBloqueioEnvio, TERMOS_CONFIRMADOS, DIAS_VALIDADE_CONTRATO,
  type DadosContratoAdesao,
} from '@/lib/assinatura/contrato-adesao'
import { sha256 } from '@/lib/assinatura/hash'
import { VERSAO_COBRANCA_ADESAO_NO_ACESSO } from '@/lib/mensalidade/regras'
import { emailConvite } from '@/lib/assinatura/mensagens'
import { urlBase } from '@/lib/assinatura/url'
import { enviarEmail } from '@/lib/email'
import { avisoCnpjDoGrupo, motivoBloqueioVinculo } from '@/lib/adesao-grupo'
import { colunasSede } from '@/lib/sede-colunas'
import { aplicarCertificadoDaAdesao, aplicarPortalDaAdesao, criarLojaDaAdesao, dadosDaAtivacao } from '@/lib/ativacao-cliente'
import { criarUsuariosDaAdesao } from '@/lib/ativacao-usuarios'
import { cnpjsDoGrupo } from '@/lib/grupo'
import { cnpjsDosGrupos } from '@/lib/lojas-com-cnpj'
import { indiceDeUnicidade } from '@/lib/erro-pg'
import { ligarFichaALoja } from '@/lib/mensalidade/ligar-loja'
import { lojaQuePaga } from '@/lib/mensalidade/regime'

async function assertAdmin() {
  const u = await getUsuarioLogado()
  if (u.papel !== 'admin_geral') throw new Error('Acesso restrito ao Admin Geral')
  return u
}

/**
 * Esta lista vai para um componente de cliente: tudo o que ela devolve chega ao
 * navegador. Certificado A1, senha do certificado e senha do motochefe.store
 * ficam de fora de propósito (estão cifrados no banco e não são assunto desta tela).
 */
export async function listarAdesoesAction() {
  await assertAdmin()
  const linhas = await db.select({
    id: adesoesMova.id,
    loja: adesoesMova.loja,
    responsavel: adesoesMova.responsavel,
    celular: adesoesMova.celular,
    usuarios: adesoesMova.usuarios,
    status: adesoesMova.status,
    criadoEm: adesoesMova.criadoEm,
    razaoSocial: adesoesMova.razaoSocial,
    cnpj: adesoesMova.cnpj,
    enderecoSede: adesoesMova.enderecoSede,
    sede: colunasSede,
    email: adesoesMova.email,
    responsavelCpf: adesoesMova.responsavelCpf,
    valorMensal: adesoesMova.valorMensal,
    taxaImplantacao: adesoesMova.taxaImplantacao,
    franqueadoMotochefe: adesoesMova.franqueadoMotochefe,
    motivoRecusa: adesoesMova.motivoRecusa,
    recusadaEm: adesoesMova.recusadaEm,
    avisoRecusa: adesoesMova.avisoRecusa,
    grupoId: adesoesMova.grupoId,
    lojaId: adesoesMova.lojaId,
    lojaLigadaEm: adesoesMova.lojaLigadaEm,
    // Grupo sem linha na configuração não é isento (a configuração é única por grupo: o join não repete a ficha).
    isento: sql<boolean>`coalesce(${mensalidadeConfig.isento}, false)`,
  }).from(adesoesMova).leftJoin(mensalidadeConfig, eq(mensalidadeConfig.grupoId, adesoesMova.grupoId)).orderBy(desc(adesoesMova.criadoEm))

  // Só o contrato mais recente de cada adesão importa para a lista. Token e HTML
  // ficam de fora: esta lista vai para o navegador.
  const contratos = await db.selectDistinctOn([contratosAdesao.adesaoId], {
    id: contratosAdesao.id,
    adesaoId: contratosAdesao.adesaoId,
    status: contratosAdesao.status,
    expiraEm: contratosAdesao.expiraEm,
    criadoEm: contratosAdesao.criadoEm,
    assinadoEm: contratosAdesao.assinadoEm,
    versaoCobranca: contratosAdesao.versaoCobranca,
  }).from(contratosAdesao).orderBy(contratosAdesao.adesaoId, desc(contratosAdesao.criadoEm))
  // Resultado do último convite de cada contrato: e-mail que falhou não pode
  // aparecer como "Contrato enviado" (#183).
  const ids = contratos.map(c => c.id)
  const envios = ids.length === 0 ? [] : await db.selectDistinctOn([contratosAdesaoEventos.contratoId], {
    contratoId: contratosAdesaoEventos.contratoId,
    envio: sql<string | null>`${contratosAdesaoEventos.detalhe}->>'envio'`,
  }).from(contratosAdesaoEventos)
    .where(and(inArray(contratosAdesaoEventos.contratoId, ids), inArray(contratosAdesaoEventos.tipo, ['enviado', 'reenviado'])))
    .orderBy(contratosAdesaoEventos.contratoId, desc(contratosAdesaoEventos.criadoEm))
  const envioPorContrato = new Map(envios.map(e => [e.contratoId, e.envio]))
  const porAdesao = new Map(contratos.map(c => [c.adesaoId, { ...c, ultimoEnvio: envioPorContrato.get(c.id) ?? null }]))
  // Cada ficha leva só as lojas do grupo dela: se paga é decisão do servidor (`lojaQuePaga`), e `adesaoId` é a ficha que já cobra a loja.
  const lojasDoGrupo = new Map((await execRows(sql`
    select l.grupo_id, json_agg(json_build_object('id', l.id, 'nome', l.nome, 'paga', ${lojaQuePaga}, 'adesaoId', o.id) order by l.nome) as lojas
    from lojas l left join adesoes_mova o on o.loja_id = l.id
    where l.grupo_id in (select grupo_id from adesoes_mova)
    group by l.grupo_id
  `) as { grupo_id: string; lojas: { id: string; nome: string; paga: boolean; adesaoId: string | null }[] }[]).map(r => [r.grupo_id, r.lojas]))
  return linhas.map(a => ({ ...a, contrato: porAdesao.get(a.id) ?? null, lojas: lojasDoGrupo.get(a.grupoId ?? '') ?? [] }))
}

export type AdesaoLinha = Awaited<ReturnType<typeof listarAdesoesAction>>[number]

export async function salvarDadosContratoAction(
  id: string,
  entrada: EntradaContrato,
): Promise<{ ok: true; status: StatusAdesao } | { ok: false; erro?: string; erros?: Partial<Record<CampoContrato, string>> }> {
  const u = await assertAdmin()
  const lido = lerDadosContrato(entrada)
  if (!lido.ok) return { ok: false, erros: lido.erros }

  const [atual] = await db.select({ status: adesoesMova.status }).from(adesoesMova).where(eq(adesoesMova.id, id))
  if (!atual) return { ok: false, erro: 'Adesão não encontrada' }
  if (atual.status === 'recusada' || atual.status === 'processada') return { ok: false, erro: 'Adesão recusada ou processada não pode ser alterada' }

  const status = statusDaAdesao(lido.dados)
  const { sede, ...dados } = lido.dados
  await db.update(adesoesMova)
    .set({ ...dados, ...sede, status, atualizadoPor: u.id, atualizadoEm: new Date() })
    .where(eq(adesoesMova.id, id))
  revalidatePath('/admin/adesoes')
  return { ok: true, status }
}

// O aviso ao lojista é manual por enquanto (decisão de 16/10/2026, #165): a
// tela lembra quem recusou de avisar. Envio automático fica para depois.
export async function recusarAdesaoAction(
  id: string,
  motivo: string,
): Promise<{ ok: true } | { ok: false; erro: string }> {
  const u = await assertAdmin()
  const m = motivo.trim()
  if (m.length < 3) return { ok: false, erro: 'Informe o motivo da recusa' }

  const [atual] = await db.select({ status: adesoesMova.status })
    .from(adesoesMova).where(eq(adesoesMova.id, id))
  if (!atual) return { ok: false, erro: 'Adesão não encontrada' }
  if (atual.status === 'recusada' || atual.status === 'processada') return { ok: false, erro: 'Adesão já recusada ou processada' }

  await db.update(adesoesMova)
    .set({ status: 'recusada', motivoRecusa: m, recusadaEm: new Date(), atualizadoPor: u.id, atualizadoEm: new Date() })
    .where(eq(adesoesMova.id, id))
  revalidatePath('/admin/adesoes')
  return { ok: true }
}

/** Link temporário (10 min) para o cartão CNPJ no bucket privado `adesoes`. */
export async function linkCartaoCnpjAction(id: string): Promise<{ ok: true; url: string } | { ok: false; erro: string }> {
  await assertAdmin()
  const [a] = await db.select({ caminho: adesoesMova.cnpjArquivoPath }).from(adesoesMova).where(eq(adesoesMova.id, id))
  if (!a) return { ok: false, erro: 'Adesão não encontrada' }
  const admin = clienteSupabaseAdmin()
  const { data, error } = await admin.storage.from('adesoes').createSignedUrl(a.caminho, 600)
  if (error || !data) return { ok: false, erro: 'Não deu para abrir o arquivo agora' }
  return { ok: true, url: data.signedUrl }
}

/**
 * Congela o contrato com os dados salvos e manda o convite por e-mail ao lojista.
 * Reenviar cancela o link anterior (há um contrato vivo por adesão no banco).
 */
export async function enviarContratoAction(id: string): Promise<{ ok: true } | { ok: false; erro: string; url?: string }> {
  const u = await assertAdmin()
  const [a] = await db.select().from(adesoesMova).where(eq(adesoesMova.id, id))
  if (!a) return { ok: false, erro: 'Adesão não encontrada' }

  const dados: DadosContratoAdesao = {
    razaoSocial: a.razaoSocial,
    cnpj: a.cnpj,
    enderecoSede: a.enderecoSede,
    email: a.email,
    responsavelNome: a.responsavel,
    responsavelCpf: a.responsavelCpf,
    taxaImplantacao: a.taxaImplantacao,
    valorMensal: a.valorMensal,
  }
  const [assinado] = await db.select({ id: contratosAdesao.id }).from(contratosAdesao)
    .where(and(eq(contratosAdesao.adesaoId, id), eq(contratosAdesao.status, 'assinado'))).limit(1)
  const bloqueio = motivoBloqueioEnvio({
    statusAdesao: a.status,
    dados,
    jaAssinado: !!assinado,
    producao: process.env.VERCEL_ENV === 'production',
    termosConfirmados: TERMOS_CONFIRMADOS,
  })
  if (bloqueio) return { ok: false, erro: bloqueio }

  const html = montarContratoAdesao(dados)
  const token = randomBytes(32).toString('base64url')
  const email = a.email!

  const criado = await db.transaction(async tx => {
    const cancelados = await tx.update(contratosAdesao).set({ status: 'cancelado' })
      .where(and(eq(contratosAdesao.adesaoId, id), inArray(contratosAdesao.status, ['pendente', 'visualizado'])))
      .returning({ id: contratosAdesao.id })
    if (cancelados.length) {
      await tx.insert(contratosAdesaoEventos).values(cancelados.map(c => ({ contratoId: c.id, tipo: 'cancelado', detalhe: { motivo: 'reenvio', por: u.id } })))
    }
    const [novo] = await tx.insert(contratosAdesao).values({
      adesaoId: id,
      token,
      htmlSnapshot: html,
      snapshotHash: sha256(html),
      // O texto de hoje é o da taxa no 1º acesso (#806): o contrato liga o regime novo.
      versaoCobranca: VERSAO_COBRANCA_ADESAO_NO_ACESSO,
      emailDestino: email,
      criadoPor: u.id,
      expiraEm: new Date(Date.now() + DIAS_VALIDADE_CONTRATO * 86400_000),
    }).returning({ id: contratosAdesao.id })
    return { id: novo.id, reenvio: cancelados.length > 0 }
  })

  const url = `${urlBase()}/assinar/adesao/${token}`
  const convite = emailConvite(a.responsavel, 'Contrato de licença de uso do MOVA', url, 'Equipe MOVA')
  const envio = await enviarEmail({ para: email, assunto: convite.assunto, texto: convite.texto, html: convite.html })
  await db.insert(contratosAdesaoEventos).values({
    contratoId: criado.id,
    tipo: criado.reenvio ? 'reenviado' : 'enviado',
    detalhe: { envio: envio.status, canal: 'email', resendId: envio.id },
  })
  revalidatePath('/admin/adesoes')

  // O contrato existe e o link vale: só a entrega falhou. O link volta para a
  // equipe mandar por outro canal.
  if (envio.status !== 'enviado') return { ok: false, erro: 'Contrato criado, mas o e-mail falhou. Copie o link e envie por outro canal.', url }
  return { ok: true }
}

export async function listarGruposAction() {
  const u = await assertAdmin()
  const lista = await db.select({ id: grupos.id, nome: grupos.nome, ativo: grupos.ativo }).from(grupos).orderBy(grupos.nome)
  // `grupos.cnpj` fica velho com 2 ou mais CNPJs e some na 0254: os CNPJs vêm de `cnpjs_grupo`, numa consulta só para todos os grupos.
  const cnpjsPorGrupo = new Map<string, string[]>()
  for (const c of await cnpjsDosGrupos(u)) cnpjsPorGrupo.set(c.grupoId, [...(cnpjsPorGrupo.get(c.grupoId) ?? []), c.cnpj])
  return lista.map(g => ({ ...g, cnpjs: cnpjsPorGrupo.get(g.id) ?? [] }))
}

export type GrupoOpcao = Awaited<ReturnType<typeof listarGruposAction>>[number]

/** Liga a adesão ao grupo que ela gerou (ou desliga, com null). CNPJ diferente só avisa. */
export async function vincularGrupoAction(
  id: string,
  grupoId: string | null,
): Promise<{ ok: true; aviso: string | null } | { ok: false; erro: string }> {
  const u = await assertAdmin()
  const [a] = await db.select({ cnpj: adesoesMova.cnpj, status: adesoesMova.status }).from(adesoesMova).where(eq(adesoesMova.id, id))
  if (!a) return { ok: false, erro: 'Adesão não encontrada' }
  const [assinado] = await db.select({ id: contratosAdesao.id }).from(contratosAdesao)
    .where(and(eq(contratosAdesao.adesaoId, id), eq(contratosAdesao.status, 'assinado'))).limit(1)
  const bloqueio = motivoBloqueioVinculo({ grupoId, statusAdesao: a.status, contratoAssinado: !!assinado })
  if (bloqueio) return { ok: false, erro: bloqueio }

  let aviso: string | null = null
  if (grupoId) {
    const [g] = await db.select({ contaId: grupos.contaId, ativo: grupos.ativo }).from(grupos).where(eq(grupos.id, grupoId))
    if (!g) return { ok: false, erro: 'Grupo não encontrado' }
    if (!g.ativo) return { ok: false, erro: 'Grupo inativo não gera mensalidade' }
    const [adesaoJaLigada] = await db.select({ loja: adesoesMova.loja }).from(adesoesMova)
      .where(and(eq(adesoesMova.grupoId, grupoId), sql`${adesoesMova.id} <> ${id}`)).limit(1)
    if (adesaoJaLigada) return { ok: false, erro: `Este grupo já está ligado à adesão de ${adesaoJaLigada.loja}` }
    aviso = avisoCnpjDoGrupo(a.cnpj, await cnpjsDoGrupo(g.contaId, grupoId))
  }

  try {
    await db.update(adesoesMova)
      .set({ grupoId, atualizadoPor: u.id, atualizadoEm: new Date() })
      .where(eq(adesoesMova.id, id))
  } catch (e) {
    // Duas gravações ao mesmo tempo: a checagem acima passou nas duas. Só o índice da loja (0256) pode barrar a segunda, quando a
    // ficha leva ao grupo novo a mesma loja única que a outra já tem; o do grupo (0127) saiu na 0257. Em grupo com 2+ lojas que pagam,
    // a ficha não ganha loja e as duas passam: ficam sem loja, não cobram, e o cron acusa as duas.
    if (indiceDeUnicidade(e)) return { ok: false, erro: 'Já existe outra adesão ligada a este grupo ou à loja dele' }
    throw e
  }
  revalidatePath('/admin/adesoes')
  return { ok: true, aviso }
}

/**
 * Liga a adesão à loja que ela cobra (#704): sem isso a loja não paga mensalidade. Só o admin_geral. O pedido traz só os dois ids;
 * o resto (grupo, loja do grupo, data, autor) o servidor confere e grava.
 */
export async function ligarFichaALojaAction(adesaoId: string, lojaId: string): Promise<{ ok: true } | { ok: false; erro: string }> {
  const u = await assertAdmin()
  const r = await ligarFichaALoja({ adesaoId, lojaId, usuarioId: u.id })
  if (r.ok) revalidatePath('/admin/adesoes')
  return r
}

// ─── Ativar cliente (#292) ───────────────────────────────────────────────────
// Só com contrato assinado e grupo vinculado. Os segredos são lidos e gravados
// no servidor; nenhuma destas actions devolve senha ou certificado.

async function contratoAssinado(adesaoId: string) {
  const [c] = await db.select({ id: contratosAdesao.id }).from(contratosAdesao)
    .where(and(eq(contratosAdesao.adesaoId, adesaoId), eq(contratosAdesao.status, 'assinado'))).limit(1)
  return !!c
}

export async function dadosAtivacaoAction(adesaoId: string) {
  await assertAdmin()
  if (!(await contratoAssinado(adesaoId))) return null
  return dadosDaAtivacao(adesaoId)
}

export async function aplicarCertificadoAction(adesaoId: string, uf: string) {
  const u = await assertAdmin()
  if (!(await contratoAssinado(adesaoId))) return { ok: false as const, erro: 'O contrato desta adesão ainda não foi assinado' }
  const r = await aplicarCertificadoDaAdesao({ adesaoId, uf, usuarioId: u.id })
  if (r.ok) { revalidatePath('/admin/adesoes'); revalidatePath('/admin/notas-fiscais') }
  return r
}

export async function aplicarPortalAction(adesaoId: string, dados: { lojaId: string; email: string; senha?: string }) {
  const u = await assertAdmin()
  if (!(await contratoAssinado(adesaoId))) return { ok: false as const, erro: 'O contrato desta adesão ainda não foi assinado' }
  const r = await aplicarPortalDaAdesao({ adesaoId, ...dados, usuarioId: u.id })
  if (r.ok) { revalidatePath('/admin/adesoes'); revalidatePath('/admin/lojas') }
  return r
}

export async function criarLojaAtivacaoAction(adesaoId: string, dados: { nome: string; cidade: string; endereco: string; cep: string }) {
  await assertAdmin()
  if (!(await contratoAssinado(adesaoId))) return { ok: false as const, erro: 'O contrato desta adesão ainda não foi assinado' }
  const r = await criarLojaDaAdesao({ adesaoId, ...dados })
  if (r.ok) { revalidatePath('/admin/adesoes'); revalidatePath('/admin/lojas') }
  return r
}

export async function criarUsuariosAtivacaoAction(adesaoId: string, lojaPorEmail: Record<string, string>) {
  const u = await assertAdmin()
  if (!(await contratoAssinado(adesaoId))) return { ok: false as const, erro: 'O contrato desta adesão ainda não foi assinado' }
  const auth = clienteSupabaseAdmin().auth.admin
  const r = await criarUsuariosDaAdesao({ adesaoId, lojaPorEmail, adminId: u.id }, {
    criarNoAuth: async (email, senha) => {
      // must_change_password: o middleware leva a pessoa a /trocar-senha no 1º login.
      const { data, error } = await auth.createUser({ email, password: senha, email_confirm: true, user_metadata: { must_change_password: true } })
      if (error) throw new Error(error.message)
      return data.user.id
    },
    apagarDoAuth: async id => { await auth.deleteUser(id) },
    enviar: enviarEmail,
    urlLogin: `${urlBase()}/login`,
  })
  if (r.ok) { revalidatePath('/admin/adesoes'); revalidatePath('/admin/usuarios') }
  return r
}
