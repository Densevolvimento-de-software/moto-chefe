import { and, eq, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { regrasFiscaisSaida } from '@/lib/db/schema'
import { cnpjDoGrupoEscolhido, podeUsuarioVerGrupo } from '@/lib/grupo'
import { FRASE_CNPJ_NAO_ENCONTRADO } from '@/lib/grupo-cnpj'
import { podeConfigurarFiscal } from '@/app/(dashboard)/vendas/papeis-nf-saida'
import { configNotaGatewayDoCnpj, type CadastroDaEmpresaNg, type ConfigNotaGateway } from './client'
import { avisoDoRegime } from './avisos-cadastro'
import { grupoQueOUsuarioVe } from './grupo-visivel'
import { converterCamposNumericos } from './regra-fiscal-numeros'
import { classificacaoIbsCbsValida, FRASE_CLASSIFICACAO_IBSCBS_FORMATO, NOME_CLASSIFICACAO_IBSCBS } from './ibscbs'

/**
 * Regra de saída de cada CNPJ do grupo: o que a NOSSA nota leva e não vem do XML de entrada. A do Sul de Minas
 * nasceu das ~200 notas já aceitas pela SEFAZ; a de um lojista novo começa vazia e quem preenche é o
 * contador dele. Depois de gravar, o aviso de regime compara o ICMS da regra com o optanteSimplesNacional
 * da NG (só com credencial no CNPJ). É aviso: não impede a gravação.
 */

type Executor = Pick<typeof db, 'select' | 'insert' | 'update'>

export type DependenciasRegra = {
  /** Cadastro da empresa na NG (Consultar Empresa), para o aviso de regime. */
  cadastroDaEmpresaNaNg: (cfg: ConfigNotaGateway) => Promise<CadastroDaEmpresaNg>
}

export const FRASE_REGRA_ESCOLHER_CNPJ = 'Este grupo tem mais de um CNPJ. Escolha o CNPJ da regra fiscal.'

export type RegraPayload = {
  grupoId: string
  /** CNPJ do grupo que a regra serve. Sem ele, o grupo tem de ter um CNPJ só. */
  cnpjGrupoId?: string
  naturezaOperacao: string
  cfopInterno: string
  cstIcmsInterno: string
  cfopInterestadual: string
  cstIcmsInterestadual: string
  aliquotaIcmsInterestadual: string
  cstPis: string
  aliquotaPis: string
  cstCofins: string
  aliquotaCofins: string
  cstIpi: string
  cstIbsCbs: string
  classTribIbsCbs: string
  /** Sem ele, a coluna não é tocada: o regime vem da NG (Q6a), e a regra nova fica com o padrão da coluna. */
  crt?: number
  /** '' = usar a origem real da moto (a da nota de entrada). */
  origemFixa: string
  ibptFederal: string
  ibptEstadual: string
}

const ouNulo = (v: string) => (v.trim() === '' ? null : v.trim())

export async function salvarRegraFiscal(
  usuario: Parameters<typeof podeUsuarioVerGrupo>[0],
  data: RegraPayload,
  deps: DependenciasRegra,
  exec: Executor = db,
): Promise<{ ok: true; aviso?: string } | { ok: false; erro: string }> {
  if (!podeConfigurarFiscal(usuario.papel)) return { ok: false, erro: 'Acesso restrito a Admin Geral e Sócio' }
  const g = await grupoQueOUsuarioVe(usuario, data.grupoId, exec)
  if (!g) return { ok: false, erro: 'Grupo não encontrado' }

  const obrigatorios: [string, string][] = [
    ['Natureza da operação', data.naturezaOperacao],
    ['CFOP dentro da UF', data.cfopInterno],
    ['CST do ICMS dentro da UF', data.cstIcmsInterno],
    ['CFOP fora da UF', data.cfopInterestadual],
    ['CST do ICMS fora da UF', data.cstIcmsInterestadual],
    ['CST do PIS', data.cstPis],
    ['CST da COFINS', data.cstCofins],
    [NOME_CLASSIFICACAO_IBSCBS, data.classTribIbsCbs],
  ]
  const faltando = obrigatorios.filter(([, v]) => !v.trim()).map(([n]) => n)
  if (faltando.length) return { ok: false, erro: `Preencha: ${faltando.join(', ')}` }
  if (!classificacaoIbsCbsValida(data.classTribIbsCbs)) return { ok: false, erro: FRASE_CLASSIFICACAO_IBSCBS_FORMATO }

  const numericos = converterCamposNumericos(data)
  if (!numericos.ok) return numericos

  const escolhido = await cnpjDoGrupoEscolhido(g.contaId, data.grupoId, data.cnpjGrupoId, exec)
  if (!escolhido.ok) {
    return { ok: false, erro: escolhido.motivo === 'varios' ? FRASE_REGRA_ESCOLHER_CNPJ : FRASE_CNPJ_NAO_ENCONTRADO }
  }
  const alvo = escolhido.cnpj

  const valores = {
    naturezaOperacao: data.naturezaOperacao.trim(),
    cfopInterno: data.cfopInterno.trim(),
    cstIcmsInterno: data.cstIcmsInterno.trim(),
    cfopInterestadual: data.cfopInterestadual.trim(),
    cstIcmsInterestadual: data.cstIcmsInterestadual.trim(),
    aliquotaIcmsInterestadual: numericos.valores.aliquotaIcmsInterestadual,
    cstPis: data.cstPis.trim(),
    aliquotaPis: numericos.valores.aliquotaPis,
    cstCofins: data.cstCofins.trim(),
    aliquotaCofins: numericos.valores.aliquotaCofins,
    cstIpi: ouNulo(data.cstIpi),
    cstIbsCbs: ouNulo(data.cstIbsCbs),
    classTribIbsCbs: data.classTribIbsCbs.trim(),
    ...(data.crt === undefined ? {} : { crt: data.crt }),
    origemFixa: ouNulo(data.origemFixa),
    ibptFederal: numericos.valores.ibptFederal,
    ibptEstadual: numericos.valores.ibptEstadual,
    atualizadoEm: sql`NOW()` as unknown as Date,
  }

  // Sem alvo de ON CONFLICT: não depende de a 0239 já estar no banco (o preview usa o staging, que só a recebe no push na
  // `dev`). Atualiza a linha deste CNPJ; sem linha, insere; se o insert não pôs nada, um pedido do mesmo CNPJ gravou agora
  // e o 2º update a pega. Só toca a linha deste CNPJ, nunca a de outro.
  const atualizar = () => exec
    .update(regrasFiscaisSaida)
    .set(valores)
    .where(and(eq(regrasFiscaisSaida.grupoId, data.grupoId), eq(regrasFiscaisSaida.cnpjGrupoId, alvo.id)))
    .returning({ grupoId: regrasFiscaisSaida.grupoId })
  let gravada = await atualizar()
  if (!gravada.length) {
    gravada = await exec
      .insert(regrasFiscaisSaida)
      .values({ grupoId: data.grupoId, cnpjGrupoId: alvo.id, ...valores })
      .onConflictDoNothing()
      .returning({ grupoId: regrasFiscaisSaida.grupoId })
  }
  if (!gravada.length) gravada = await atualizar()
  // Sem recusa a mostrar: só chega aqui se a linha do CNPJ sumir no meio da gravação, ou no 2º CNPJ do grupo em banco ainda sem
  // a 0239 (a chave antiga, por grupo, barra o insert). Erro do servidor, sem texto de tela.
  if (!gravada.length) throw new Error('Regra fiscal não gravada: a linha do CNPJ sumiu durante a gravação ou falta a migração 0239')

  // Depois de gravar: a NG lenta só atrasa a resposta; fora, com erro ou sem credencial, a regra fica gravada e volta sem aviso.
  let aviso: string | null = null
  try {
    const cfg = await configNotaGatewayDoCnpj(alvo.id, exec)
    if (cfg) {
      const cadastro = await deps.cadastroDaEmpresaNaNg(cfg)
      aviso = avisoDoRegime({ optanteSimplesNacional: cadastro.optanteSimplesNacional, cstIcmsInterno: valores.cstIcmsInterno, cstIcmsInterestadual: valores.cstIcmsInterestadual })
    }
  } catch (e) {
    console.error('[regra-fiscal-ng] Consultar Empresa falhou:', e instanceof Error ? e.name : 'erro desconhecido')
  }
  return aviso ? { ok: true, aviso } : { ok: true }
}
