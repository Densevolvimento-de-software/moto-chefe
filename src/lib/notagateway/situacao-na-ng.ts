import { db } from '@/lib/db'
import { cnpjDoGrupoEscolhido } from '@/lib/grupo'
import { FRASE_CNPJ_NAO_ENCONTRADO } from '@/lib/grupo-cnpj'
import { ADMINS } from '@/lib/navegacao'
import { RecusaUsuario } from '@/lib/resultado-action'
import { avisoDaSituacao, FRASE_CADASTRO_NAO_LIDO } from './avisos-cadastro'
import { configNotaGatewayDoCnpj, type CadastroDaEmpresaNg, type ConfigNotaGateway } from './client'
import { grupoQueOUsuarioVe } from './grupo-visivel'

/**
 * Situação da empresa do CNPJ na Nota Gateway, lida ao abrir o painel dele (N13): o aviso de `avisoDaSituacao` e se a NG diz que
 * ela é do Simples Nacional (N3a; `null` quando não diz). Só leitura. Papel, grupo e CNPJ são conferidos antes de falar com a NG.
 */

type Executor = Pick<typeof db, 'select'>

export type SituacaoNaNg = { ok: true; aviso: string | null; simples: boolean | null } | { ok: false; erro: string }

export type DependenciasSituacao = {
  /** Cadastro da empresa na NG (Consultar Empresa). Lança se a NG não responder. */
  cadastroDaEmpresaNaNg: (cfg: ConfigNotaGateway) => Promise<CadastroDaEmpresaNg>
}

export async function situacaoNaNg(
  usuario: Parameters<typeof grupoQueOUsuarioVe>[0],
  grupoId: string,
  cnpjGrupoId: string,
  deps: DependenciasSituacao,
  exec: Executor = db,
): Promise<SituacaoNaNg> {
  if (!ADMINS.some(p => p === usuario.papel)) return { ok: false, erro: 'Acesso restrito a Admin Geral e Sócio' }
  const g = await grupoQueOUsuarioVe(usuario, grupoId, exec)
  if (!g) return { ok: false, erro: 'Grupo não encontrado' }
  // A Conta é a do grupo: o CNPJ de outra Conta, ou de outro grupo, recebe a mesma frase do CNPJ que não existe.
  const alvo = await cnpjDoGrupoEscolhido(g.contaId, g.id, cnpjGrupoId, exec)
  if (!alvo.ok) return { ok: false, erro: FRASE_CNPJ_NAO_ENCONTRADO }
  try {
    const cfg = await configNotaGatewayDoCnpj(alvo.cnpj.id, exec)
    if (!cfg) return { ok: true, aviso: null, simples: null }
    const cadastro = await deps.cadastroDaEmpresaNaNg(cfg)
    return { ok: true, aviso: avisoDaSituacao(cadastro), simples: cadastro.optanteSimplesNacional }
  } catch (e) {
    // Fora a variável do token ausente, só a frase fixa: a mensagem do erro pode trazer o token ou o empresaId (#126).
    if (e instanceof RecusaUsuario) return { ok: false, erro: e.message }
    console.error('[situacao-na-ng] Consultar Empresa falhou:', e instanceof Error ? e.name : 'erro desconhecido')
    return { ok: false, erro: FRASE_CADASTRO_NAO_LIDO }
  }
}
