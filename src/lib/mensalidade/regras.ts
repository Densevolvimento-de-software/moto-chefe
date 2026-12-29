import { addDias, diffDias } from '@/lib/calendario'
import { hojeBrt } from '@/lib/data-venda'
import { proximoDiaUtilBancario } from '@/lib/dia-util'

// Regras da mensalidade do MOVA (contrato de adesão, cláusula 4; spec
// 2026-09-14-assinatura-mova-design.md). Datas são 'AAAA-MM-DD' no fuso de Brasília.

export const DIAS_PRIMEIRO_VENCIMENTO = 30
export const DIAS_ANTECEDENCIA_COBRANCA = 10
export const DIAS_ATE_BLOQUEIO = 5
export const MULTA_ATRASO = 0.02
export const JUROS_AO_MES = 0.01

/**
 * Vencimento da n-ésima mensalidade (0 = a primeira). A 1ª vence 30 dias após o dia
 * (Brasília) da `base` (ver `basePrimeiraMensalidade`); as seguintes, no mesmo dia dos
 * meses seguintes, e no dia 28 quando esse dia for 29, 30 ou 31 (contrato 4.1).
 */
export function vencimento(base: Date, n: number): string {
  const primeiro = addDias(hojeBrt(base), DIAS_PRIMEIRO_VENCIMENTO)
  if (n === 0) return primeiro
  const [ano, mes, dia] = primeiro.split('-').map(Number)
  const d = new Date(Date.UTC(ano, mes - 1 + n, Math.min(dia, 28)))
  return d.toISOString().slice(0, 10)
}

export function competencia(venc: string): string {
  return venc.slice(0, 7)
}

export type CobrancaDevida = { n: number; vencimento: string; competencia: string }

/**
 * Cobranças que já deviam existir em `hoje`: todas cujo vencimento está a 10 dias
 * ou menos. Devolve também as atrasadas, para um cron que ficou parado criar o que
 * faltou; a unicidade (loja, competência) no banco descarta as que já existem.
 */
export function cobrancasDevidas(base: Date, hoje: string): CobrancaDevida[] {
  const limite = addDias(hoje, DIAS_ANTECEDENCIA_COBRANCA)
  const devidas: CobrancaDevida[] = []
  for (let n = 0; ; n++) {
    const v = vencimento(base, n)
    if (v > limite) return devidas
    devidas.push({ n, vencimento: v, competencia: competencia(v) })
  }
}

/** A taxa vai só na 1ª mensalidade; quanto, o regime decide (`taxaDaPrimeiraMensalidade`). */
export function valorBase(n: number, valorMensal: number, taxaImplantacao: number): number {
  return n === 0 ? valorMensal + taxaImplantacao : valorMensal
}

/**
 * Último dia para pagar sem multa nem juros: vencimento em dia sem expediente bancário passa para o dia útil
 * seguinte (Código Civil, art. 132, § 1º). O vencimento gravado, e o bloqueio contado dele, não mudam.
 */
export function prazoSemMulta(venc: string): string {
  return proximoDiaUtilBancario(venc)
}

/** Única regra de "vencida": passar do vencimento não basta, até o `prazoSemMulta` não há atraso. */
export function estaVencida(venc: string, hoje: string): boolean {
  return hoje > prazoSemMulta(venc)
}

/** Multa de 2% e juros de 1% ao mês (contrato 4.4), pro rata dia, contados a partir do `prazoSemMulta`. */
export function acrescimoAtraso(valor: number, venc: string, hoje: string): number {
  const dias = diffDias(prazoSemMulta(venc), hoje)
  if (dias <= 0) return 0
  const juros = valor * JUROS_AO_MES * (dias / 30)
  return Math.round((valor * MULTA_ATRASO + juros) * 100) / 100
}

/** Data a partir da qual a loja da cobrança fica bloqueada sem pagamento (contrato 4.5). */
export function bloqueiaEm(venc: string): string {
  return addDias(venc, DIAS_ATE_BLOQUEIO + 1)
}

/** Mensalidade do ciclo mensal ou a cobrança única da adesão no 1º acesso (#802). */
export type TipoCobranca = 'mensalidade' | 'adesao'

/**
 * Alguma das cobranças em aberto bloqueia: a adesão bloqueia na hora, porque libera o sistema (contrato 3.4,
 * versão 2); a mensalidade, só depois da data de bloqueio. Quem chama passa as cobranças de uma loja (`lojasBloqueadas`).
 */
export function estaBloqueado(abertas: { tipo: TipoCobranca; vencimento: string }[], hoje: string): boolean {
  return abertas.some(c => c.tipo === 'adesao' || hoje >= bloqueiaEm(c.vencimento))
}

/** Quem vê valor e link e paga (decisão de 17/10/2026, Q5 da #166). Os demais só veem o aviso. */
export function podePagarMensalidade(papel: string): boolean {
  return papel === 'admin_socio' || papel === 'admin_geral'
}

/** Cobrança em aberto de uma loja: o que a regra de quem cai na /mensalidade lê (a linha de `mensalidades` serve). */
export type AbertaDaLoja = { lojaId: string; tipo: TipoCobranca; vencimento: string }

/** Lojas bloqueadas hoje: `estaBloqueado` das cobranças em aberto de cada uma. */
export function lojasBloqueadas(abertas: AbertaDaLoja[], hoje: string): Set<string> {
  return new Set([...Map.groupBy(abertas, c => c.lojaId)].filter(([, daLoja]) => estaBloqueado(daLoja, hoje)).map(([lojaId]) => lojaId))
}

/**
 * Quem cai na /mensalidade (#704, ADR-0028), a única regra de layout, /mensalidade e acesso liberado. `usuario.papel` é o efetivo
 * (admin_rede, persona e cargo de base sócio chegam como `admin_socio`). `pagantes` são as lojas do grupo que pagam: ativas, com a
 * ficha ligada e o valor mensal. O `admin_geral` nunca cai. O sócio cai quando há loja bloqueada e nenhuma loja que paga está em
 * dia, o que mantém o grupo de uma loja como era. Os demais caem quando a própria loja está bloqueada; quem é do CD ou de loja em
 * dia não cai, mesmo agindo num registro da loja atrasada.
 */
export function deveCairNaTela(
  usuario: { papel: string; lojaId: string | null }, grupo: { abertas: AbertaDaLoja[]; pagantes: string[] }, hoje: string,
): boolean {
  if (usuario.papel === 'admin_geral') return false
  const bloqueadas = lojasBloqueadas(grupo.abertas, hoje)
  if (usuario.papel === 'admin_socio') return bloqueadas.size > 0 && grupo.pagantes.every(id => bloqueadas.has(id))
  return usuario.lojaId !== null && bloqueadas.has(usuario.lojaId)
}

/** A faixa do topo é de quem paga e não é admin_rede (que paga pela /mensalidade, quando cai nela): decide `papelReal`, não o efetivo. */
export function veFaixaDaMensalidade(usuario: { papel: string; papelReal: string }): boolean {
  return podePagarMensalidade(usuario.papel) && usuario.papelReal !== 'admin_rede'
}

/**
 * Única resposta do "Pagar" quando a mensalidade não está na lista do usuário: outra Conta, id
 * inexistente e já paga não se distinguem (#773).
 */
export const MENSALIDADE_NAO_ENCONTRADA = 'Mensalidade não encontrada ou já paga'

/** O link não saiu: Mercado Pago ou banco falharam. Não diz nada sobre a mensalidade pedida. */
export const LINK_INDISPONIVEL = 'Não deu para gerar o link agora. Tente de novo em alguns minutos.'

/**
 * Valor a cobrar hoje: o da cobrança mais o acréscimo do atraso, se houver. A adesão não tem
 * multa nem juros (contrato 4.4 só fala da mensalidade).
 */
export function valorAtualizado(
  c: { tipo: TipoCobranca; valor: string | number; vencimento: string }, hoje: string,
): { acrescimo: number; total: number } {
  const valor = Number(c.valor)
  const acrescimo = c.tipo === 'adesao' ? 0 : acrescimoAtraso(valor, c.vencimento, hoje)
  return { acrescimo, total: Math.round((valor + acrescimo) * 100) / 100 }
}

/**
 * Quanto um pagamento precisa ter para quitar a cobrança: o menor entre o gravado nela e a dívida no dia de Brasília em
 * que o pagamento foi criado. O dia da criação, porque quem pagou no prazo pode ser confirmado depois de o link ser refeito
 * com multa e juros; o menor, para nada que o gravado quita passar a ser recusado.
 */
export function valorDevidoNoPagamento(
  c: { tipo: TipoCobranca; valor: string | number; acrescimo: string | number; vencimento: string }, criadoEm: string | undefined,
): number {
  const gravado = Number(c.valor) + Number(c.acrescimo)
  const criado = new Date(criadoEm ?? '')
  // Sem esta saída a conta viraria NaN, e nenhum valor pago é menor que NaN: qualquer um daria baixa.
  if (Number.isNaN(criado.getTime())) return gravado
  return Math.min(gravado, valorAtualizado(c, hojeBrt(criado)).total)
}

/** Versão da cobrança no contrato de adesão: 1 põe a taxa na 1ª mensalidade; 2 cobra a adesão no 1º acesso. */
export const VERSAO_COBRANCA_ADESAO_NO_ACESSO = 2

/** Regime novo: o contrato assinado da adesão do grupo está na versão 2. Sem contrato assinado, antigo. */
export function ehRegimeNovo(versaoAssinada: number | null): boolean {
  return versaoAssinada === VERSAO_COBRANCA_ADESAO_NO_ACESSO
}

/**
 * Valor da cobrança da adesão no 1º acesso, ou null quando não há o que cobrar: contrato assinado
 * fora da versão 2, taxa da ficha zero ou vazia, grupo isento. A taxa da configuração de
 * mensalidade não vale aqui (decisão do Luis, #802).
 */
export function adesaoACobrar(d: { versaoAssinada: number | null; taxaFicha: string | null; isento: boolean }): number | null {
  const taxa = Number(d.taxaFicha ?? 0)
  if (!ehRegimeNovo(d.versaoAssinada) || d.isento || !(taxa > 0)) return null
  return taxa
}

/**
 * Data de partida da 1ª mensalidade (`vencimento` soma 30 dias ao dia de Brasília dela). Regime
 * antigo: o 1º acesso. Regime novo com a adesão gravada, ela decide, seja qual for a taxa da ficha
 * hoje: paga → o pagamento (`pago_em`, a baixa pelo webhook ou pelo "Conferir agora"); aberta ou
 * cancelada → sem mensalidade (null). Sem a adesão gravada: se o grupo cobra adesão (`cobraAdesao`),
 * ela ainda vai ser criada (null); senão (taxa zero ou vazia), o 1º acesso (decisão do Luis, #805).
 */
export function basePrimeiraMensalidade(d: {
  regimeNovo: boolean; cobraAdesao: boolean; primeiroAcesso: Date
  adesao: { status: 'aberta' | 'paga' | 'cancelada'; pagoEm: Date | null } | null
}): Date | null {
  if (!d.regimeNovo) return d.primeiroAcesso
  if (d.adesao) return d.adesao.status === 'paga' ? d.adesao.pagoEm : null
  return d.cobraAdesao ? null : d.primeiroAcesso
}

/** No regime novo a taxa já foi paga na adesão: a 1ª mensalidade vai só com o valor mensal. */
export function taxaDaPrimeiraMensalidade(regimeNovo: boolean, taxa: number): number {
  return regimeNovo ? 0 : taxa
}
