// Regras da tela do log (#198): pura, sem banco, para testar sem Postgres.
import { nomeLegivel } from '@/lib/liberacao-gradual-tela'
import { descreverForma, type FormaComissao } from '@/lib/comissao-forma'
import { formatarCpfCnpj } from '@/lib/documento'
import { rotuloMes } from '@/lib/folha-tela'
import { periodoBr } from '@/lib/notas-emitidas'
import { ehObjeto } from '@/lib/objeto'
import { ROTULO_DO_CAMPO, valorParaTela, type CampoEditavel } from '@/lib/notagateway/tributacao-editada'
import { ROTULO_DOS_VALORES } from '@/lib/notagateway/valores-da-nota'
import { rotuloDoPapelGravado } from '@/lib/rotulo-do-papel'
import { plural } from '@/lib/texto'

export const ROTULO_TIPO: Record<string, string> = {
  login: 'Entrou', troca_grupo: 'Trocou de grupo', acesso_dia: '1º acesso do dia',
  venda_cancelada: 'Cancelou venda', nf_emitida: 'Emitiu NF', nf_cancelada: 'Cancelou NF',
  permissao_alterada: 'Mudou permissão',
  certificado_aplicado: 'Aplicou certificado A1', portal_aplicado: 'Aplicou login do portal',
  notas_enviadas_contador: 'Enviou notas ao contador', logo_danfe_enviada: 'Enviou logo do DANFE',
  preco_compra_alterado: 'Corrigiu preço de compra', grupo_movido_de_conta: 'Moveu grupo de Conta',
  transferencia_grupos_alterada: 'Mudou transferência entre grupos',
  moto_arquivada: 'Arquivou moto', moto_desarquivada: 'Desarquivou moto', moto_removida: 'Removeu moto',
  vendedor_venda_trocado: 'Trocou o vendedor da venda',
  entrega_alterada: 'Alterou a entrega',
  loja_motochefe_alterada: 'Marcou ou desmarcou loja MotoChefe',
  autorizacao_conta_alterada: 'Mudou a autorização de custo, despesas e meta',
  api_chave_gerada: 'Gerou chave da API',
  api_chave_trocada: 'Trocou chave da API',
  api_chave_revogada: 'Revogou chave da API',
  liberacao_alterada: 'Mudou liberação gradual',
  opcao_grupo_alterada: 'Mudou opção do grupo',
  nf_devolucao: 'Emitiu NF de devolução',
}
export const TIPOS_SENSIVEIS = ['venda_cancelada', 'nf_emitida', 'nf_cancelada', 'permissao_alterada', 'certificado_aplicado', 'portal_aplicado', 'notas_enviadas_contador', 'logo_danfe_enviada', 'preco_compra_alterado', 'grupo_movido_de_conta', 'transferencia_grupos_alterada', 'moto_arquivada', 'moto_desarquivada', 'moto_removida', 'vendedor_venda_trocado', 'loja_motochefe_alterada', 'autorizacao_conta_alterada', 'api_chave_gerada', 'api_chave_trocada', 'api_chave_revogada', 'liberacao_alterada', 'opcao_grupo_alterada', 'nf_devolucao']
/** Desfazem algo já feito: a tela pinta de vermelho. */
export const TIPOS_DESTRUTIVOS = ['venda_cancelada', 'nf_cancelada']
export const ehSensivel = (tipo: string) => TIPOS_SENSIVEIS.includes(tipo)

export type EventoLog = {
  id: string
  tipo: string
  usuarioId: string
  /** Nulo quando o usuário foi excluído (o log não tem FK, 0136). */
  usuarioNome: string | null
  contaDoUsuario: string | null
  contaId: string | null
  grupoNome: string | null
  ip: string | null
  userAgent: string | null
  dia: string
  criadoEm: Date
  detalhe: Record<string, unknown> | null
}

export type PessoaNoLog = {
  usuarioId: string
  nome: string
  ultimo: Date
  dias: number
  dispositivos: number
  sensiveis: number
  /** Agiu numa Conta que não é a dele (admin_geral, autorização): o dono da Conta precisa notar. */
  deFora: boolean
  eventos: EventoLog[]
}

export function dispositivoLegivel(ua: string | null): string {
  if (!ua) return 'Dispositivo desconhecido'
  const sistema = /iPhone|iPad/.test(ua) ? (ua.includes('iPad') ? 'iPad' : 'iPhone')
    : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows'
    : /Mac OS X|Macintosh/.test(ua) ? 'Mac'
    : /Linux/.test(ua) ? 'Linux' : 'Outro'
  const navegador = /Edg\//.test(ua) ? 'Edge'
    : /Firefox\//.test(ua) ? 'Firefox'
    : /Chrome\/|CriOS\//.test(ua) ? 'Chrome'
    : /Safari\//.test(ua) ? 'Safari' : 'navegador'
  return `${sistema} · ${navegador}`
}

/** Usuário excluído não tem Conta conhecida: sem como saber, não acusa. */
export function eventoDeFora(e: EventoLog): boolean {
  return e.contaId !== null && e.usuarioNome !== null && e.contaDoUsuario !== e.contaId
}

export function agruparPorPessoa(eventos: EventoLog[]): PessoaNoLog[] {
  const porPessoa = new Map<string, EventoLog[]>()
  for (const e of eventos) porPessoa.set(e.usuarioId, [...(porPessoa.get(e.usuarioId) ?? []), e])
  return [...porPessoa.entries()].map(([usuarioId, es]) => {
    const ordenados = [...es].sort((a, b) => b.criadoEm.getTime() - a.criadoEm.getTime())
    return {
      usuarioId,
      nome: ordenados[0].usuarioNome ?? 'Usuário excluído',
      ultimo: ordenados[0].criadoEm,
      dias: new Set(es.map(e => e.dia)).size,
      dispositivos: new Set(es.map(e => dispositivoLegivel(e.userAgent))).size,
      sensiveis: es.filter(e => ehSensivel(e.tipo)).length,
      deFora: es.some(eventoDeFora),
      eventos: ordenados,
    }
  }).sort((a, b) => b.ultimo.getTime() - a.ultimo.getTime())
}

const brl = (v: unknown) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
  // toLocaleString usa espaço sem quebra entre R$ e o valor.
  .replace(/\u00a0/g, ' ')

// Mesmas palavras do formulário de /admin/usuarios. Só a exibição: o detalhe gravado guarda o
// nome do campo, e linha antiga também aparece com o texto novo (#620).
const ROTULO_CAMPO_PERMISSAO: Record<string, string> = {
  papel: 'função', cargoId: 'cargo', lojaId: 'loja', gruposAcesso: 'empresas que enxerga',
  gruposAprovacao: 'aprova venda em', aprovaPagamentoSensivel: 'aprova transferência bancária',
  categorizaDespesaBanco: 'categoriza saídas do banco',
  modulosExtras: 'módulos liberados a mais', modulosBloqueados: 'módulos bloqueados',
}
const ROTULO_ACAO_PERMISSAO: Record<string, string> = {
  excluido: 'excluído', grupo_liberado: 'grupo de outra Conta liberado', grupo_revogado: 'grupo de outra Conta revogado',
  nf_saida_concedida: 'NF de saída concedida', nf_saida_revogada: 'NF de saída revogada',
}

// Papel gravado no detalhe vem de JSON: só texto vira rótulo, o resto fica como veio.
const rotuloSeForPapel = (papel: unknown) => typeof papel === 'string' ? rotuloDoPapelGravado(papel) : papel

// Estado gravado no detalhe (desligada, escolhidos, todos) com as palavras da tela da liberação.
const PALAVRA_DO_ESTADO: Record<string, string> = { desligada: 'ninguém', escolhidos: 'alguns grupos', todos: 'todos' }
const palavraDoEstado = (estado: unknown) => PALAVRA_DO_ESTADO[String(estado)] ?? '?'

function resumoDaLiberacao(d: Record<string, unknown>): string {
  const apagados = typeof d.gruposApagados === 'number' && d.gruposApagados > 0
    ? ` · ${d.gruposApagados} ${d.gruposApagados === 1 ? 'grupo desmarcado' : 'grupos desmarcados'}` : ''
  // A exclusão grava a chave, sem nome nem destino: o nome sai da mesma derivação da tela da liberação.
  if (d.acao === 'excluir') {
    const funcao = typeof d.chave === 'string' ? nomeLegivel(d.chave) : '?'
    return `${funcao} · excluída da lista · estava em ${palavraDoEstado(d.de)}${apagados}`
  }
  const nome = d.nome ?? '?'
  if (d.acao === 'grupo') return `${nome} · ${d.grupoNome ?? '?'} · ${d.para ? 'marcado' : 'desmarcado'}`
  return `${nome} · ${palavraDoEstado(d.de)} → ${palavraDoEstado(d.para)}${apagados}`
}

// Numeração da NF-e do CNPJ (#628, PR11b). `resultado` só aparece quando a gravação não foi confirmada: sem ele, a linha pareceria gravada.
function resumoDaNumeracao(d: Record<string, unknown>): string {
  const numeracao = (n: unknown) => {
    if (n === null) return 'não configurada'
    const { serie, proximoNumero } = (n ?? {}) as Record<string, unknown>
    return `série ${serie ?? '?'} nº ${proximoNumero ?? '?'}`
  }
  const ambiente = d.ambiente === 'Producao' ? 'produção' : d.ambiente === 'Homologacao' ? 'homologação' : '?'
  const resultado = { sem_resposta: 'sem resposta da Nota Gateway', recusada: 'recusada pela Nota Gateway' }[String(d.resultado)]
  return [`Numeração da NF-e (${ambiente}) do CNPJ ${typeof d.cnpj === 'string' ? formatarCpfCnpj(d.cnpj) : '?'}: ${numeracao(d.de)} → ${numeracao(d.para)}`, resultado].filter(Boolean).join(' · ')
}

// Só as respostas (PIX e Despesas): o log não guarda banco, final nem titular, e a linha também não os mostra.
function resumoDaRespostaOpenFinance(d: Record<string, unknown>, grupo: string): string {
  const base = `Open Finance: conta respondida ${grupo}`
  const { pix, despesa } = (d.para ?? {}) as Record<string, unknown>
  if (typeof pix !== 'boolean' || typeof despesa !== 'boolean') return base
  const simNao = (b: boolean) => (b ? 'Sim' : 'Não')
  return `${base} · PIX ${simNao(pix)} · Despesas ${simNao(despesa)}`
}

// Só as contagens: o log da conversão não guarda conta, banco nem titular.
function resumoDaConversaoOpenFinance(d: Record<string, unknown>, grupo: string): string {
  const n = (campo: string) => (typeof d[campo] === 'number' ? d[campo] : '?')
  return `Open Finance: grupo convertido ${grupo} · ${n('pix')} contas no PIX · ${n('despesa')} em Despesas`
}

// Só nomes de loja e contagens: o log da cópia de preços não guarda preço.
function resumoDosPrecosCopiados(d: Record<string, unknown>, grupo: string): string {
  const lojas = Array.isArray(d.lojas) ? d.lojas.map((l: Record<string, unknown>) => `${l.nome ?? '?'} (${typeof l.mudam === 'number' ? plural(l.mudam, 'preço', 'preços') : '? preços'})`) : []
  return `Preços copiados de ${d.origem ?? '?'} para ${lojas.length ? lojas.join(', ') : '?'} ${grupo}`
}

// O que a NF levou de diferente do padrão (#845). O detalhe guarda o nome do campo e o valor cru; a tela os traduz com o texto do
// cartão "O que mudou". Item sem nome de campo some; campo que esta versão não conhece aparece pelo nome gravado.
// O valor vai entre aspas, como o motivo do cancelamento: ele é texto digitado, e um " · " dentro dele imitaria outro pedaço da linha.
// "vazio" (e "sem alíquota") fica sem aspas, para o texto "vazio" digitado se distinguir da palavra que diz que não há valor.
function resumoDasAlteracoes(lista: unknown): string | null {
  if (!Array.isArray(lista)) return null
  const valor = (campo: string, v: unknown) => {
    if (typeof v !== 'string' && v !== null) return '?'
    // O valor da nota (#1037) vai em reais; as formas de pagamento já chegam escritas.
    if (campo === 'valor' && v) return `“${brl(v)}”`
    return v ? `“${valorParaTela(campo, v)}”` : valorParaTela(campo, v)
  }
  const linhas = lista.flatMap(a => {
    if (!ehObjeto(a) || typeof a.campo !== 'string') return []
    const nome = Object.hasOwn(ROTULO_DO_CAMPO, a.campo) ? ROTULO_DO_CAMPO[a.campo as CampoEditavel]
      : Object.hasOwn(ROTULO_DOS_VALORES, a.campo) ? ROTULO_DOS_VALORES[a.campo] : a.campo
    // Partiu de vazio (padrão sem valor, como todos os campos da nota sem regra fiscal, #848, ou um CEST/alíquota em branco numa nota com regra):
    // o campo foi preenchido nesta nota, não trocado por outro valor.
    const preenchido = !a.de && typeof a.para === 'string' && a.para !== ''
    return [preenchido ? `${nome} ${valor(a.campo, a.para)} (preenchido nesta nota)` : `${nome} ${valor(a.campo, a.de)} → ${valor(a.campo, a.para)}`]
  })
  return linhas.length ? `alterado nesta nota: ${linhas.join('; ')}` : null
}

export function resumoDoEvento(e: EventoLog): string {
  const d = e.detalhe ?? {}
  // Campo ausente (linha antiga) aparece como "?", nunca "undefined"; as condições leem d direto.
  const v = (k: string) => d[k] ?? '?'
  switch (e.tipo) {
    case 'troca_grupo': return `Entrou em ${e.grupoNome ?? 'grupo excluído'}`
    case 'venda_cancelada': return `Venda #${v('numeroVenda')} · ${v('cliente')} · ${d.valor == null ? '?' : brl(d.valor)} · “${v('motivo')}”${d.nfVenda ? ` · NF ${v('nfVenda')} devolvida pela NF ${v('nfDevolucao')}` : ''}`
    case 'nf_emitida': {
      if (d.etapa === 'inutilizacao') {
        // Linha antiga (v1.15.0) só existia depois do envio aceito: sem `resultado`, foi pedida.
        const resultado = d.resultado == null ? 'pedida' : { enviado: 'pedida', sem_resposta: 'pedida sem resposta da Nota Gateway', recusado: 'recusada' }[String(d.resultado)] ?? '?'
        return [`Inutilização do nº ${v('numero')} série ${v('serie')} da venda #${v('numeroVenda')}`, resultado, d.motivo ? `“${d.motivo}”` : null, d.ambiente === 'Homologacao' ? 'homologação' : null]
          .filter(Boolean).join(' · ')
      }
      const partes = [d.numeroNf ? `NF ${d.numeroNf} da venda #${d.numeroVenda ?? '?'}` : `NF da venda #${d.numeroVenda ?? '?'}`]
      if (d.status) partes.push(String(d.status))
      if (d.ambiente === 'Homologacao') partes.push('homologação')
      if (d.origem === 'bling') partes.push('pelo Bling')
      if (d.origem === 'confirmada') partes.push('emitida fora e confirmada')
      const alteradas = resumoDasAlteracoes(d.alteracoes)
      if (alteradas) partes.push(alteradas)
      return partes.join(' · ')
    }
    case 'nf_cancelada':
      return [`NF ${v('numeroNf')}`, `“${v('motivo')}”`, d.extemporaneo ? 'extemporâneo' : null, d.ambiente === 'Homologacao' ? 'homologação' : null]
        .filter(Boolean).join(' · ')
    case 'nf_devolucao': {
      const partes = [`Devolução da NF ${v('notaOriginalNumero')} da venda #${v('numeroVenda')}`]
      if (d.etapa === 'reenvio') partes.push(`reenvio após ${v('statusAnterior')}`)
      else if (d.etapa === 'descarte') partes.push('tentativa descartada')
      else {
        if (d.numeroNf) partes.push(`NF ${d.numeroNf}`)
        if (d.status) partes.push(String(d.status))
      }
      if (d.ambiente === 'Homologacao') partes.push('homologação')
      return partes.join(' · ')
    }
    case 'permissao_alterada': {
      const campos = Array.isArray(d.campos) ? `: ${d.campos.map(c => ROTULO_CAMPO_PERMISSAO[c] ?? c).join(', ')}` : ''
      // Quem tem cargo aparece como "cargo X", não como o papel interno "cargo". Cargo de outra Conta
      // não tem nome neste lado (#616): diz "outro cargo", nunca undefined.
      const de = d.cargoAntes ? `cargo ${d.cargoAntes}` : d.papelAntes === 'cargo' ? 'outro cargo' : rotuloSeForPapel(d.papelAntes)
      const para = d.cargo ? `cargo ${d.cargo}` : d.papel === 'cargo' || d.papel === undefined ? 'outro cargo' : rotuloSeForPapel(d.papel)
      const papel = d.papelAntes || d.cargoAntes ? ` (${de} → ${para})` : d.acao === 'criado' && d.cargo ? ` (cargo ${d.cargo})` : ''
      const acao = d.acao == null ? '?' : ROTULO_ACAO_PERMISSAO[String(d.acao)] ?? d.acao
      return `${v('alvoNome')} · ${acao}${campos}${papel}`
    }
    case 'certificado_aplicado': return `${v('titular')} · válido até ${v('validoAte')} · UF ${v('uf')} · da adesão`
    case 'portal_aplicado': return `${v('loja')} · ${v('email')} · da adesão`
    case 'notas_enviadas_contador':
      return `${v('para')} · ${typeof d.de === 'string' && typeof d.ate === 'string' ? periodoBr(d.de, d.ate) : '?'} · ${v('notas')} notas${d.modo === 'link' ? ' · por link' : ''}`
    case 'logo_danfe_enviada': return `${e.grupoNome ?? 'grupo excluído'} · ${v('kb')} KB`
    case 'preco_compra_alterado': return `${v('chassi')} · ${d.de == null ? '?' : brl(d.de)} → ${brl(d.para)}`
    case 'grupo_movido_de_conta': return `${v('grupoNome')} · ${v('origemNome')} → ${v('destinoNome')}`
    case 'transferencia_grupos_alterada': return `${v('contaNome')} · ${d.para ? 'ligou' : 'desligou'}`
    case 'moto_arquivada':
    case 'moto_desarquivada':
    case 'moto_removida': return `${v('chassi')} · ${v('modelo')} · “${v('motivo')}”`
    case 'loja_motochefe_alterada': return `${v('lojaNome')} · ${d.para ? 'marcada' : 'desmarcada'}`
    case 'autorizacao_conta_alterada': return `${v('contaNome')} · ${d.para ? 'autorizada' : 'sem autorização'}`
    case 'liberacao_alterada': return resumoDaLiberacao(d)
    case 'opcao_grupo_alterada': {
      const grupo = e.grupoNome ? `no grupo ${e.grupoNome}` : '· grupo excluído'
      // Sem `opcao` é linha antiga, de quando só existiam as metas individuais.
      if (d.opcao === 'forma_comissao') {
        return `Forma da comissão: ${descreverForma(d.de as FormaComissao)} → ${descreverForma(d.para as FormaComissao)} ${grupo}, a partir de ${rotuloMes(String(d.vigenciaInicio))}`
      }
      if (d.opcao === 'simulador_comissao') {
        return `Simulador de ganhos ${d.para ? 'ligado' : 'desligado'} ${grupo}`
      }
      if (d.opcao === 'numeracao_nfe') return resumoDaNumeracao(d)
      if (d.opcao === 'open_finance_resposta') return resumoDaRespostaOpenFinance(d, grupo)
      if (d.opcao === 'open_finance_conversao') return resumoDaConversaoOpenFinance(d, grupo)
      if (d.opcao === 'precos_copiados') return resumoDosPrecosCopiados(d, grupo)
      // Nunca o valor da URL: o detalhe só guarda se foi a primeira.
      if (d.opcao === 'url_open_finance') return `URL do Open Finance ${d.primeira === true ? 'cadastrada' : 'trocada'} ${grupo}`
      return `Metas individuais ${d.para ? 'ligadas' : 'desligadas'} ${grupo}`
    }
    case 'vendedor_venda_trocado': return `Venda #${v('numeroVenda')} · ${v('vendedorAnterior')} → ${v('vendedor')}`
    default: return `${dispositivoLegivel(e.userAgent)} · IP ${e.ip ?? '?'}`
  }
}

/** null = não vê nada (sócio sem Conta). 'todas' só para o admin_geral sem filtro. */
export function contaDoFiltro(usuario: { papel: string; contaId: string | null }, contaParam: string | undefined): { contaId: string } | null {
  if (usuario.papel === 'admin_geral') return { contaId: contaParam || 'todas' }
  return usuario.contaId ? { contaId: usuario.contaId } : null
}
