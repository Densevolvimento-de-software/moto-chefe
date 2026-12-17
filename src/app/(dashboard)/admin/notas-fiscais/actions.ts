'use server'
import { getUsuarioLogado } from '@/lib/auth'
import { salvarCredencial, type CredencialPayload } from '@/lib/notagateway/credencial'
import { salvarRegraFiscal, type RegraPayload } from '@/lib/notagateway/regra-fiscal'
import { revalidatePath } from 'next/cache'
import { clienteSupabaseAdmin } from '@/lib/supabase/admin'
import { caminhoLogoDanfe, enviarLogoDanfe, previaLogoDanfe, type DependenciasLogo, type ResultadoLogo } from '@/lib/logo-danfe'
import { cadastroDaEmpresaNaNg, configNotaGatewayDoCnpj, dadosDaEmpresaNaNg } from '@/lib/notagateway/client'
import { vincularLogoNaNg } from '@/lib/notagateway/logo-ng'
import { gravarNumeracao, type PedidoDeGravacao, type ResultadoNumeracao } from '@/lib/notagateway/gravar-numeracao'
import { situacaoNaNg, type SituacaoNaNg } from '@/lib/notagateway/situacao-na-ng'
import { enviarA1, type ResultadoA1 } from '@/lib/certificado-envio'

/**
 * Configuração fiscal por CNPJ do grupo. Cada CNPJ tem contabilidade
 * própria, e o MOVA vai ser vendido para outros lojistas — então nada aqui é
 * global, nem a credencial nem a regra de saída.
 */

export type { CredencialPayload }

/** Grava a credencial da Nota Gateway do grupo: só o admin_geral (#446). */
export async function salvarCredencialAction(data: CredencialPayload): Promise<{ ok: true; aviso?: string } | { ok: false; erro: string }> {
  const r = await salvarCredencial(await getUsuarioLogado(), data, { cadastroDaEmpresaNaNg })
  if (r.ok) revalidatePath('/admin/notas-fiscais')
  return r
}

/** Grava a regra de saída do CNPJ escolhido do grupo (ou do único): só sócio e admin_geral, conferido no helper. */
export async function salvarRegraAction(data: RegraPayload): Promise<{ ok: true; aviso?: string } | { ok: false; erro: string }> {
  const r = await salvarRegraFiscal(await getUsuarioLogado(), data, { cadastroDaEmpresaNaNg })
  if (r.ok) revalidatePath('/admin/notas-fiscais')
  return r
}

/** Situação da empresa do CNPJ na Nota Gateway e se ela é do Simples, lidas ao abrir o painel dele; papel, grupo e CNPJ são conferidos no helper. */
export async function situacaoNaNgAction(grupoId: string, cnpjGrupoId: string): Promise<SituacaoNaNg> {
  return situacaoNaNg(await getUsuarioLogado(), grupoId, cnpjGrupoId, { cadastroDaEmpresaNaNg })
}

/** Grava série e próximo número da NF-e de um ambiente do CNPJ na Nota Gateway: só o admin_geral; tudo o que a tela mostrou é refeito no servidor. */
export async function gravarNumeracaoAction(pedido: PedidoDeGravacao): Promise<ResultadoNumeracao> {
  return gravarNumeracao(await getUsuarioLogado(), pedido)
}

// ─── Logo do DANFE (#428) ────────────────────────────────────────────────
// Permissão e Conta ficam em src/lib/logo-danfe.ts (teste de banco); aqui só a ligação
// com a sessão, a NG e o Storage.

const cnpjGrupoIdDoForm = (form: FormData) => String(form.get('cnpjGrupoId') ?? '').trim() || undefined

async function arquivoDoForm(form: FormData): Promise<{ grupoId: string; cnpjGrupoId: string | undefined; arquivo: Buffer; site: string } | null> {
  const grupoId = form.get('grupoId')
  const arquivo = form.get('arquivo')
  const site = form.get('site')
  if (typeof grupoId !== 'string' || !(arquivo instanceof File)) return null
  return {
    grupoId,
    cnpjGrupoId: cnpjGrupoIdDoForm(form),
    arquivo: Buffer.from(await arquivo.arrayBuffer()),
    site: typeof site === 'string' ? site.slice(0, 120) : '',
  }
}

const depsLogo: DependenciasLogo = {
  configNg: configNotaGatewayDoCnpj,
  dadosDaEmpresaNaNg,
  vincularNaNg: vincularLogoNaNg,
  salvarCopia: async (pasta, png) => {
    const admin = clienteSupabaseAdmin()
    const { error } = await admin.storage.from('logos-danfe').upload(caminhoLogoDanfe(pasta), png, { contentType: 'image/png', upsert: true })
    if (error) throw new Error(error.message)
  },
}

export async function previaLogoDanfeAction(form: FormData): Promise<{ ok: true; dataUrl: string; kb: number } | { ok: false; erro: string }> {
  const u = await getUsuarioLogado()
  const dados = await arquivoDoForm(form)
  if (!dados) return { ok: false, erro: 'Escolha um arquivo de imagem.' }
  const r = await previaLogoDanfe(u, dados.grupoId, dados.cnpjGrupoId, dados.arquivo, dados.site, depsLogo)
  if (!r.ok) return r
  return { ok: true, dataUrl: `data:image/png;base64,${r.png.toString('base64')}`, kb: r.kb }
}

export async function enviarLogoDanfeAction(form: FormData): Promise<ResultadoLogo> {
  const u = await getUsuarioLogado()
  const dados = await arquivoDoForm(form)
  if (!dados) return { ok: false, erro: 'Escolha um arquivo de imagem.' }
  const r = await enviarLogoDanfe(u, dados.grupoId, dados.cnpjGrupoId, dados.arquivo, dados.site, depsLogo)
  revalidatePath('/admin/notas-fiscais')
  return r
}

// ─── Certificado A1 (#628, PR22) ─────────────────────────────────────────
// Papel, grupo, CNPJ e titular ficam em src/lib/certificado-envio.ts (teste de banco); aqui só o que veio do formulário.

export async function enviarA1Action(form: FormData): Promise<ResultadoA1> {
  const arquivo = form.get('arquivo')
  const r = await enviarA1(await getUsuarioLogado(), {
    grupoId: String(form.get('grupoId') ?? ''),
    cnpjGrupoId: cnpjGrupoIdDoForm(form),
    nomeDoArquivo: arquivo instanceof File ? arquivo.name : '',
    pfx: arquivo instanceof File ? Buffer.from(await arquivo.arrayBuffer()) : Buffer.alloc(0),
    senha: String(form.get('senha') ?? ''),
    uf: String(form.get('uf') ?? ''),
  })
  if (r.ok) revalidatePath('/admin/notas-fiscais')
  return r
}
