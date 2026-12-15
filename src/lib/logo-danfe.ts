import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { notagatewayConfig } from '@/lib/db/schema'
import { registrarAcaoSensivel } from '@/lib/log-acoes'
import { montarImagemDanfe, type ImagemDanfe } from '@/lib/notagateway/logo'
import type { EmitenteDanfe } from '@/lib/notagateway/emitente-danfe'
import type { ConfigNotaGateway } from '@/lib/notagateway/client'
import { RecusaUsuario } from '@/lib/resultado-action'
import { cnpjsDoGrupo, type podeUsuarioVerGrupo } from '@/lib/grupo'
import { escolherCnpjDoGrupo, FRASE_CNPJ_NAO_ENCONTRADO, somenteDigitos } from '@/lib/grupo-cnpj'
import { FRASE_CADASTRO_NAO_LIDO } from '@/lib/notagateway/avisos-cadastro'
import { grupoQueOUsuarioVe } from '@/lib/notagateway/grupo-visivel'

/**
 * Logo do DANFE (#428). Só admin_geral (todos os grupos) e admin_socio, nos grupos que `podeUsuarioVerGrupo` aceita (como na regra fiscal): o da
 * loja dele, os do `grupos_acesso` que são da Conta dele e, para o admin_rede, todo grupo liberado a ele, sem conferir `grupos.ativo`. A lista de Notas fiscais traz só
 * grupos ativos e, dos liberados, o da persona. A logo e o site vão à empresa do CNPJ escolhido (#628); a cópia fica na pasta desse CNPJ e, no
 * grupo de 1 CNPJ, também na por grupo de antes do #628, até o "sem volta".
 * A NG é a fonte da verdade: a cópia no Storage serve só para a tela mostrar a logo atual, porque a NG não tem como consultá-la.
 */

type Executor = Pick<typeof db, 'select' | 'update' | 'insert' | 'delete'>
export type UsuarioLogo = { id: string } & Parameters<typeof podeUsuarioVerGrupo>[0]

export type DependenciasLogo = {
  configNg: (cnpjGrupoId: string) => Promise<ConfigNotaGateway | null>
  /** Cadastro do emitente na NG (Consultar Empresa): o que vai desenhado na imagem. */
  dadosDaEmpresaNaNg: (cfg: ConfigNotaGateway) => Promise<Omit<EmitenteDanfe, 'site'>>
  vincularNaNg: (cfg: ConfigNotaGateway, png: Buffer) => Promise<void>
  /** Grava `<pasta>/logo.png`. A pasta é o id do CNPJ e, na dupla gravação do grupo de 1 CNPJ, o do grupo: sempre lidos no servidor. */
  salvarCopia: (pasta: string, png: Buffer) => Promise<void>
}

export type ResultadoLogo = { ok: true; kb: number } | { ok: false; erro: string }

const PAPEIS = ['admin_geral', 'admin_socio']

/** Grupo com 2 ou mais CNPJs e sem o CNPJ da logo no pedido. O card manda o CNPJ de cada linha; a frase cobre o pedido que chega sem ele. */
export const FRASE_LOGO_VARIOS_CNPJS = 'Este grupo tem mais de um CNPJ. Escolha o CNPJ da logo.'

/** Caminho no bucket privado `logos-danfe`: `<pasta>/logo.png`, com a pasta lida no servidor (CNPJ ou grupo), nunca de entrada do usuário. */
export const caminhoLogoDanfe = (pasta: string) => `${pasta}/logo.png`

/** Onde procurar a cópia da logo do CNPJ, na ordem: a pasta dele e, só se o grupo tem um CNPJ só (ativo ou não), a de antes do #628: com 2 ou mais ela pode ser de qualquer um. */
export function caminhosDaLogo(c: { cnpjGrupoId: string; grupoId: string; totalDeCnpjsDoGrupo: number; logoEnviadaEm: Date | null }): string[] {
  if (!c.logoEnviadaEm) return []
  return c.totalDeCnpjsDoGrupo === 1 ? [caminhoLogoDanfe(c.cnpjGrupoId), caminhoLogoDanfe(c.grupoId)] : [caminhoLogoDanfe(c.cnpjGrupoId)]
}

/** O link assinado da cópia de cada CNPJ: o da pasta dele e, se esse objeto não existe (o Storage devolve sem `signedUrl`), o legado. Uma chamada para todos. */
export async function linksDasLogos(
  linhas: readonly { cnpjGrupoId: string; caminhosDaLogo: readonly string[] }[],
  assinar: (caminhos: string[]) => Promise<{ path: string | null; signedUrl: string | null }[]>,
): Promise<Map<string, string>> {
  const caminhos = linhas.flatMap(l => l.caminhosDaLogo)
  if (caminhos.length === 0) return new Map()
  const links = new Map((await assinar(caminhos)).flatMap(d => (d.path && d.signedUrl ? [[d.path, d.signedUrl] as const] : [])))
  return new Map(linhas.flatMap(l => {
    const link = l.caminhosDaLogo.map(c => links.get(c)).find(Boolean)
    return link ? [[l.cnpjGrupoId, link] as const] : []
  }))
}

type Montada = { ok: true; png: Buffer; kb: number; cfg: ConfigNotaGateway; grupoId: string; cnpjId: string; grupoDeUmCnpj: boolean } | { ok: false; erro: string }

/**
 * Permissão e Conta primeiro: só depois a NG é consultada. A imagem leva os dados do cadastro da NG, que é o emitente da nota,
 * e o CNPJ de lá precisa ser o do CNPJ escolhido. O id do CNPJ só chega a `deps.configNg` depois de `cnpjsDoGrupo` e
 * `escolherCnpjDoGrupo` (o que `cnpjDoGrupoEscolhido` faz), que filtram pela Conta: `configNotaGatewayDoCnpj` não a confere.
 */
async function montar(usuario: UsuarioLogo, grupoId: string, cnpjGrupoId: string | undefined, arquivo: Buffer, site: string, deps: DependenciasLogo, exec: Executor): Promise<Montada> {
  if (!PAPEIS.includes(usuario.papel)) return { ok: false, erro: 'Acesso restrito a Admin Geral e Sócio' }
  const g = await grupoQueOUsuarioVe(usuario, grupoId, exec)
  if (!g) return { ok: false, erro: 'Grupo não encontrado' }
  // Todas as linhas do grupo, ativas ou não: é o que diz se ele tem um CNPJ só e, então, de quem é a cópia por grupo.
  const cnpjs = await cnpjsDoGrupo(g.contaId, g.id, exec)
  const alvo = escolherCnpjDoGrupo(cnpjs, cnpjGrupoId)
  if (!alvo.ok) return { ok: false, erro: alvo.motivo === 'varios' ? FRASE_LOGO_VARIOS_CNPJS : FRASE_CNPJ_NAO_ENCONTRADO }
  let cfg: ConfigNotaGateway | null
  let dados: Omit<EmitenteDanfe, 'site'>
  try {
    cfg = await deps.configNg(alvo.cnpj.id)
    if (!cfg) return { ok: false, erro: 'Configure a Nota Gateway deste CNPJ antes de enviar a logo.' }
    dados = await deps.dadosDaEmpresaNaNg(cfg)
  } catch (e) {
    if (e instanceof RecusaUsuario) return { ok: false, erro: e.message }
    // Só o nome do erro: a mensagem pode trazer o token ou o empresaId (#126; a pista com o status fica para a #140).
    console.error('[logo-danfe] Consultar Empresa falhou:', e instanceof Error ? e.name : 'erro desconhecido')
    return { ok: false, erro: FRASE_CADASTRO_NAO_LIDO }
  }
  if (somenteDigitos(dados.cnpj) !== somenteDigitos(alvo.cnpj.cnpj)) {
    return { ok: false, erro: 'O CNPJ da empresa na Nota Gateway é diferente do CNPJ selecionado. Confira a credencial antes de enviar a logo.' }
  }
  const imagem = await montarImagemDanfe(arquivo, { ...dados, site: site.trim() || null })
  return imagem.ok ? { ...imagem, cfg, grupoId: g.id, cnpjId: alvo.cnpj.id, grupoDeUmCnpj: cnpjs.length === 1 } : imagem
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
    await deps.salvarCopia(logo.cnpjId, logo.png)
    // Dupla gravação até o "sem volta" do #628: a versão anterior do MOVA lê a cópia por grupo, e só no grupo de 1 CNPJ ela é dele.
    if (logo.grupoDeUmCnpj) await deps.salvarCopia(logo.grupoId, logo.png)
    await exec
      .update(notagatewayConfig)
      .set({ logoEnviadaEm: new Date(), logoEnviadaPor: usuario.id, siteDanfe: site.trim() || null })
      .where(eq(notagatewayConfig.cnpjGrupoId, logo.cnpjId))
  } catch {
    return { ok: false, erro: 'A logo já vale nas próximas notas, mas a cópia do MOVA não foi salva. Envie de novo para ela aparecer aqui.' }
  }
  return { ok: true, kb: logo.kb }
}
