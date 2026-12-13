import { and, asc, eq, sql, type SQL } from 'drizzle-orm'
import { db } from '@/lib/db'
import { grupos, notagatewayConfig, usuarios } from '@/lib/db/schema'
import { registrarAcaoSensivel } from '@/lib/log-acoes'
import { montarImagemDanfe, type ImagemDanfe } from '@/lib/notagateway/logo'
import type { EmitenteDanfe } from '@/lib/notagateway/emitente-danfe'
import type { ConfigNotaGateway } from '@/lib/notagateway/client'
import { ehUuid } from '@/lib/uuid'
import { RecusaUsuario } from '@/lib/resultado-action'
import { cnpjDoGrupoEscolhido } from '@/lib/grupo'
import { FRASE_CNPJ_NAO_ENCONTRADO, somenteDigitos } from '@/lib/grupo-cnpj'

/**
 * Logo do DANFE (#428). Só admin_geral (todos os grupos) e admin_socio (grupos da Conta dele).
 * A logo e o site vão à empresa do CNPJ escolhido (#628); a cópia no Storage segue por grupo até o PR21.
 * A NG é a fonte da verdade: a cópia no Storage serve só para a tela mostrar a logo atual, porque a NG não tem como consultá-la.
 */

type Executor = Pick<typeof db, 'select' | 'update' | 'insert' | 'delete'>
export type UsuarioLogo = { id: string; papel: string; contaId: string | null; grupoLiberado?: string | null }

export type DependenciasLogo = {
  configNg: (cnpjGrupoId: string) => Promise<ConfigNotaGateway | null>
  /** Cadastro do emitente na NG (Consultar Empresa): o que vai desenhado na imagem. */
  dadosDaEmpresaNaNg: (cfg: ConfigNotaGateway) => Promise<Omit<EmitenteDanfe, 'site'>>
  vincularNaNg: (cfg: ConfigNotaGateway, png: Buffer) => Promise<void>
  salvarCopia: (grupoId: string, png: Buffer) => Promise<void>
}

export type ResultadoLogo = { ok: true; kb: number } | { ok: false; erro: string }

const PAPEIS = ['admin_geral', 'admin_socio']

/** Grupo com 2 ou mais CNPJs e sem o da logo no pedido: a tela só manda o campo a partir do PR20. */
export const FRASE_LOGO_VARIOS_CNPJS = 'Este grupo tem mais de um CNPJ. Escolha o CNPJ da logo.'

/** Caminho no bucket privado `logos-danfe`: sempre do grupoId, nunca de entrada do usuário. */
export const caminhoLogoDanfe = (grupoId: string) => `${grupoId}/logo.png`

/** Filtro de Conta para o where; null quando o usuário não vê grupo nenhum. */
function filtroDaConta(usuario: UsuarioLogo): SQL | undefined | null {
  if (usuario.papel === 'admin_geral') return undefined
  if (usuario.papel !== 'admin_socio' || !usuario.contaId) return null
  // Persona do admin_rede (#517): só o grupo liberado, nunca os outros da Conta dona.
  return usuario.grupoLiberado ? eq(grupos.id, usuario.grupoLiberado) : eq(grupos.contaId, usuario.contaId)
}

export async function gruposParaLogo(usuario: UsuarioLogo, exec: Executor = db) {
  const daConta = filtroDaConta(usuario)
  if (daConta === null) return []
  return exec
    .select({
      id: grupos.id,
      nome: grupos.nome,
      siteDanfe: notagatewayConfig.siteDanfe,
      temNg: sql<boolean>`${notagatewayConfig.empresaId} is not null`,
      logoEnviadaEm: notagatewayConfig.logoEnviadaEm,
      logoEnviadaPor: usuarios.nome,
    })
    .from(grupos)
    .leftJoin(notagatewayConfig, eq(notagatewayConfig.grupoId, grupos.id))
    .leftJoin(usuarios, eq(usuarios.id, notagatewayConfig.logoEnviadaPor))
    .where(daConta)
    .orderBy(asc(grupos.nome))
}

/** Grupo que o usuário pode configurar, ou null (outra Conta e inexistente dão o mesmo null). */
async function grupoDoUsuario(usuario: UsuarioLogo, grupoId: string, exec: Executor) {
  const daConta = filtroDaConta(usuario)
  // Id que não é uuid faria o Postgres lançar; responde como grupo inexistente.
  if (daConta === null || !ehUuid(grupoId)) return null
  const [g] = await exec.select({ id: grupos.id, contaId: grupos.contaId }).from(grupos).where(and(eq(grupos.id, grupoId), daConta)).limit(1)
  return g ?? null
}

type Montada = { ok: true; png: Buffer; kb: number; cfg: ConfigNotaGateway; cnpjId: string } | { ok: false; erro: string }

/**
 * Permissão e Conta primeiro: só depois a NG é consultada. A imagem leva os dados do
 * cadastro da NG, que é o emitente da nota, e o CNPJ de lá precisa ser o do CNPJ escolhido.
 * O id do CNPJ só chega a `deps.configNg` depois de `cnpjDoGrupoEscolhido`, que filtra pela Conta,
 * porque `configNotaGatewayDoCnpj` não confere a Conta (`src/lib/notagateway/client.ts:45-48`).
 */
async function montar(usuario: UsuarioLogo, grupoId: string, cnpjGrupoId: string | undefined, arquivo: Buffer, site: string, deps: DependenciasLogo, exec: Executor): Promise<Montada> {
  if (!PAPEIS.includes(usuario.papel)) return { ok: false, erro: 'Acesso restrito a Admin Geral e Sócio' }
  const g = await grupoDoUsuario(usuario, grupoId, exec)
  if (!g) return { ok: false, erro: 'Grupo não encontrado' }
  const alvo = await cnpjDoGrupoEscolhido(g.contaId, grupoId, cnpjGrupoId, exec)
  if (!alvo.ok) return { ok: false, erro: alvo.motivo === 'varios' ? FRASE_LOGO_VARIOS_CNPJS : FRASE_CNPJ_NAO_ENCONTRADO }
  let cfg: ConfigNotaGateway | null
  let dados: Omit<EmitenteDanfe, 'site'>
  try {
    cfg = await deps.configNg(alvo.cnpj.id)
    if (!cfg) return { ok: false, erro: 'Configure a Nota Gateway deste grupo antes de enviar a logo.' }
    dados = await deps.dadosDaEmpresaNaNg(cfg)
  } catch (e) {
    if (e instanceof RecusaUsuario) return { ok: false, erro: e.message }
    // Só o nome do erro: a mensagem pode trazer o token ou o empresaId (#126; a pista com o status fica para a #140).
    console.error('[logo-danfe] Consultar Empresa falhou:', e instanceof Error ? e.name : 'erro desconhecido')
    return { ok: false, erro: 'Não deu para ler o cadastro da empresa na Nota Gateway agora. Tente de novo em alguns minutos.' }
  }
  if (somenteDigitos(dados.cnpj) !== somenteDigitos(alvo.cnpj.cnpj)) {
    return { ok: false, erro: 'A empresa da Nota Gateway deste grupo tem outro CNPJ. Confira a credencial antes de enviar a logo.' }
  }
  const imagem = await montarImagemDanfe(arquivo, { ...dados, site: site.trim() || null })
  return imagem.ok ? { ...imagem, cfg, cnpjId: alvo.cnpj.id } : imagem
}

/** A imagem que iria para a NG, sem enviar nada. */
export async function previaLogoDanfe(
  usuario: UsuarioLogo, grupoId: string, cnpjGrupoId: string | undefined, arquivo: Buffer, site: string, deps: DependenciasLogo, exec: Executor = db,
): Promise<ImagemDanfe> {
  const r = await montar(usuario, grupoId, cnpjGrupoId, arquivo, site, deps, exec)
  return r.ok ? { ok: true, png: r.png, kb: r.kb } : r
}

export async function enviarLogoDanfe(
  usuario: UsuarioLogo,
  grupoId: string,
  cnpjGrupoId: string | undefined,
  arquivo: Buffer,
  site: string,
  deps: DependenciasLogo,
  exec: Executor = db,
): Promise<ResultadoLogo> {
  const logo = await montar(usuario, grupoId, cnpjGrupoId, arquivo, site, deps, exec)
  if (!logo.ok) return logo
  try {
    await deps.vincularNaNg(logo.cfg, logo.png)
  } catch (e) {
    // Só o nome do erro: a mensagem pode trazer o token ou o empresaId (#126; a pista com o status fica para a #140).
    console.error('[logo-danfe] envio à NG falhou:', e instanceof Error ? e.name : 'erro desconhecido')
    return { ok: false, erro: 'Não deu para enviar a logo à Nota Gateway agora. Tente de novo em alguns minutos.' }
  }
  // Daqui em diante a NG já imprime a logo nova: o log registra mesmo se a cópia falhar.
  try {
    await registrarAcaoSensivel({ tipo: 'logo_danfe_enviada', usuarioId: usuario.id, grupoId, detalhe: { kb: logo.kb, cnpjGrupoId: logo.cnpjId } }, exec)
  } catch (e) {
    console.error('[logo-danfe] falha ao registrar no log:', e instanceof Error ? e.message : e)
  }

  try {
    await deps.salvarCopia(grupoId, logo.png)
    await exec
      .update(notagatewayConfig)
      .set({ logoEnviadaEm: new Date(), logoEnviadaPor: usuario.id, siteDanfe: site.trim() || null })
      .where(eq(notagatewayConfig.cnpjGrupoId, logo.cnpjId))
  } catch {
    return { ok: false, erro: 'A logo já vale nas próximas notas, mas a cópia do MOVA não foi salva. Envie de novo para ela aparecer aqui.' }
  }
  return { ok: true, kb: logo.kb }
}
