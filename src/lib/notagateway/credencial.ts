import { and, eq, ne, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { grupos, notagatewayConfig } from '@/lib/db/schema'
import type { CadastroDaEmpresaNg, ConfigNotaGateway } from './client'
import { ehUuid } from '@/lib/uuid'
import { acao } from '@/lib/resultado-action'
import { cnpjDoGrupoEscolhido } from '@/lib/grupo'
import { FRASE_CNPJ_NAO_ENCONTRADO, somenteDigitos } from '@/lib/grupo-cnpj'
import { tokenDaNotaGateway } from './token'
import { avisoDaSituacao } from './avisos-cadastro'

/**
 * Credencial da Nota Gateway de um CNPJ do grupo (#446; por CNPJ desde o #628). Só o admin_geral
 * grava: a empresa define de qual CNPJ sai a nota e o ambiente decide se ela vale. O sócio segue
 * com as regras fiscais e a logo do DANFE, mas vê a credencial só para leitura. O token não é
 * gravado aqui: vem da variável NOTAGATEWAY_TOKEN (#628). empresaId é só de escrita: nunca volta
 * para a tela. A situação da empresa na NG sai da mesma consulta que confere o CNPJ e só vira aviso:
 * não trava a gravação.
 */

type Executor = Pick<typeof db, 'select' | 'update' | 'insert'>

export type CredencialPayload = {
  grupoId: string
  /** Vazio = não mexer na empresa já gravada. */
  empresaId: string
  ambiente: 'Homologacao' | 'Producao'
  /** CNPJ do grupo que a credencial serve. Sem ele, o grupo tem de ter um CNPJ só. */
  cnpjGrupoId?: string
}

export const FRASE_CNPJ_ESCOLHER = 'Este grupo tem mais de um CNPJ. Escolha o CNPJ da credencial.'
export const FRASE_CNPJ_JA_TEM_CREDENCIAL = 'Este grupo já tem a credencial de outro CNPJ. Por enquanto, cada grupo guarda só uma.'

export type DependenciasCredencial = {
  /** Cadastro da empresa na NG (Consultar Empresa). Lança se a NG não responder. */
  cadastroDaEmpresaNaNg: (cfg: ConfigNotaGateway) => Promise<CadastroDaEmpresaNg>
}

export const podeGravarCredencialNg = (papel: string) => papel === 'admin_geral'

// A doc da NG diz só 'string': não depende de uuid, mas nada que mude o caminho da URL.
const ID_EMPRESA_NG = /^[A-Za-z0-9_-]{1,64}$/

export async function salvarCredencial(
  usuario: { papel: string },
  data: CredencialPayload,
  deps: DependenciasCredencial,
  exec: Executor = db,
): Promise<{ ok: true; aviso?: string } | { ok: false; erro: string }> {
  if (!podeGravarCredencialNg(usuario.papel)) return { ok: false, erro: 'Acesso restrito ao Admin Geral' }
  const [g] = ehUuid(data.grupoId)
    ? await exec.select({ id: grupos.id, contaId: grupos.contaId }).from(grupos).where(eq(grupos.id, data.grupoId)).limit(1)
    : []
  if (!g) return { ok: false, erro: 'Grupo não encontrado' }

  // A Conta vem do grupo, não do usuário: o admin_geral não tem Conta.
  const escolhido = await cnpjDoGrupoEscolhido(g.contaId, data.grupoId, data.cnpjGrupoId, exec)
  if (!escolhido.ok) return { ok: false, erro: escolhido.motivo === 'varios' ? FRASE_CNPJ_ESCOLHER : FRASE_CNPJ_NAO_ENCONTRADO }
  const alvo = escolhido.cnpj

  // Sem a variável o servidor não fala com a NG: recusa antes de gravar ou consultar.
  const tokenNg = await acao(async () => tokenDaNotaGateway())
  if (!tokenNg.ok) return tokenNg

  const [atual] = await exec
    .select({ empresaId: notagatewayConfig.empresaId, cnpjGrupoId: notagatewayConfig.cnpjGrupoId })
    .from(notagatewayConfig)
    .where(eq(notagatewayConfig.grupoId, data.grupoId))
    .limit(1)
  // Até a chave por CNPJ (#628), a linha é uma por grupo: a de outro CNPJ não é trocada em silêncio.
  if (atual?.cnpjGrupoId && atual.cnpjGrupoId !== alvo.id) return { ok: false, erro: FRASE_CNPJ_JA_TEM_CREDENCIAL }
  const empresaId = data.empresaId.trim()
  if (!atual && !empresaId) return { ok: false, erro: 'Informe o id da empresa na Nota Gateway para configurar este grupo.' }

  let aviso: string | null = null
  if (empresaId) {
    // O id vai no caminho da URL da NG: fora do formato (../, ?) nem chega lá.
    if (!ID_EMPRESA_NG.test(empresaId)) {
      return { ok: false, erro: 'O id da empresa na Nota Gateway não está no formato certo. Copie de novo do painel da Nota Gateway.' }
    }
    // Mesma frase para qualquer outro grupo: não diz de qual Conta ele é.
    const [outro] = await exec
      .select({ grupoId: notagatewayConfig.grupoId })
      .from(notagatewayConfig)
      .where(and(eq(notagatewayConfig.empresaId, empresaId), ne(notagatewayConfig.grupoId, data.grupoId)))
      .limit(1)
    if (outro) return { ok: false, erro: 'Essa empresa da Nota Gateway já está ligada a outro grupo.' }

    let cadastro: CadastroDaEmpresaNg
    try {
      cadastro = await deps.cadastroDaEmpresaNaNg({ token: tokenNg.dados, empresaId, ambiente: data.ambiente })
    } catch (e) {
      // Só o nome do erro (#126; a pista com o status fica para a #140).
      console.error('[credencial-ng] Consultar Empresa falhou:', e instanceof Error ? e.name : 'erro desconhecido')
      return { ok: false, erro: 'Não deu para confirmar a empresa na Nota Gateway agora. Confira o id e tente de novo. Se continuar, avise a equipe do MOVA.' }
    }
    if (somenteDigitos(cadastro.cnpj) !== somenteDigitos(alvo.cnpj)) {
      return { ok: false, erro: 'Essa empresa da Nota Gateway tem outro CNPJ, diferente do CNPJ deste grupo.' }
    }
    aviso = avisoDaSituacao(cadastro)
  }

  const mudancas = {
    ambiente: data.ambiente,
    atualizadoEm: sql`NOW()` as unknown as Date,
    ...(empresaId ? { empresaId } : {}),
  }
  if (atual) {
    // Linha sem CNPJ só ganha o do alvo com a empresa conferida nesta gravação (sem empresa, a NG não liga nada).
    const reparo = empresaId && atual.cnpjGrupoId === null ? { cnpjGrupoId: alvo.id } : {}
    await exec.update(notagatewayConfig).set({ ...mudancas, ...reparo }).where(eq(notagatewayConfig.grupoId, data.grupoId))
  } else {
    await exec.insert(notagatewayConfig).values({ grupoId: data.grupoId, cnpjGrupoId: alvo.id, ...mudancas })
  }
  return aviso ? { ok: true, aviso } : { ok: true }
}
