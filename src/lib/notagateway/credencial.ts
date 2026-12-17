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
import { idDaEmpresaNg, mesmoIdDaEmpresaNg } from './id-empresa'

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

export type DependenciasCredencial = {
  /** Cadastro da empresa na NG (Consultar Empresa). Lança se a NG não responder. */
  cadastroDaEmpresaNaNg: (cfg: ConfigNotaGateway) => Promise<CadastroDaEmpresaNg>
}

export const podeGravarCredencialNg = (papel: string) => papel === 'admin_geral'
export const FRASE_SO_ADMIN_GERAL = 'Acesso restrito ao Admin Geral'

// A doc da NG diz só 'string': não depende de uuid, mas nada que mude o caminho da URL.
const ID_EMPRESA_NG = /^[A-Za-z0-9_-]{1,64}$/

export async function salvarCredencial(
  usuario: { papel: string },
  data: CredencialPayload,
  deps: DependenciasCredencial,
  exec: Executor = db,
): Promise<{ ok: true; aviso?: string } | { ok: false; erro: string }> {
  if (!podeGravarCredencialNg(usuario.papel)) return { ok: false, erro: FRASE_SO_ADMIN_GERAL }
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

  const filtroDaCredencial = and(eq(notagatewayConfig.grupoId, g.id), eq(notagatewayConfig.cnpjGrupoId, alvo.id))
  const [atual] = await exec
    .select({ cnpjGrupoId: notagatewayConfig.cnpjGrupoId })
    .from(notagatewayConfig)
    .where(filtroDaCredencial)
    .limit(1)
  const empresaId = idDaEmpresaNg(data.empresaId)
  if (!atual && !empresaId) return { ok: false, erro: 'Informe o id da empresa na Nota Gateway para configurar este CNPJ.' }

  let aviso: string | null = null
  if (empresaId) {
    // O id vai no caminho da URL da NG: fora do formato (../, ?) nem chega lá.
    if (!ID_EMPRESA_NG.test(empresaId)) {
      return { ok: false, erro: 'O id da empresa na Nota Gateway não está no formato certo. Copie de novo do painel da Nota Gateway.' }
    }
    // A recusa não identifica a Conta do vínculo existente.
    // lower() só pré-filtra; quem decide é mesmoIdDaEmpresaNg, porque id fora de GUID diferencia caixa. Sem limit(1): a linha igual pode vir depois da de outra caixa.
    const outros = await exec
      .select({ empresaId: notagatewayConfig.empresaId })
      .from(notagatewayConfig)
      .where(and(sql`lower(${notagatewayConfig.empresaId}) = lower(${empresaId})`, ne(notagatewayConfig.cnpjGrupoId, alvo.id)))
    if (outros.some(l => mesmoIdDaEmpresaNg(l.empresaId, empresaId))) return { ok: false, erro: 'Essa empresa da Nota Gateway já está vinculada a outro CNPJ.' }

    let cadastro: CadastroDaEmpresaNg
    try {
      cadastro = await deps.cadastroDaEmpresaNaNg({ token: tokenNg.dados, empresaId, ambiente: data.ambiente })
    } catch (e) {
      // Só o nome do erro (#126; a pista com o status fica para a #140).
      console.error('[credencial-ng] Consultar Empresa falhou:', e instanceof Error ? e.name : 'erro desconhecido')
      return { ok: false, erro: 'Não deu para confirmar a empresa na Nota Gateway agora. Confira o id e tente de novo. Se continuar, avise a equipe do MOVA.' }
    }
    if (somenteDigitos(cadastro.cnpj) !== somenteDigitos(alvo.cnpj)) {
      return { ok: false, erro: 'O CNPJ da empresa na Nota Gateway é diferente do CNPJ selecionado.' }
    }
    aviso = avisoDaSituacao(cadastro)
  }

  const mudancas = {
    ambiente: data.ambiente,
    atualizadoEm: sql`NOW()` as unknown as Date,
    ...(empresaId ? { empresaId } : {}),
  }
  if (atual) {
    await exec.update(notagatewayConfig).set(mudancas).where(filtroDaCredencial)
  } else {
    await exec.insert(notagatewayConfig).values({ grupoId: data.grupoId, cnpjGrupoId: alvo.id, ...mudancas })
  }
  return aviso ? { ok: true, aviso } : { ok: true }
}
