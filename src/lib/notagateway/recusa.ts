/**
 * Qual parte do cadastro corrige a recusa da nota (#347). Códigos das tabelas
 * B.1.1 (Nota Gateway) e B.1.2 (SEFAZ) da documentação NF-e modelo 55 da Nota
 * Gateway. A da SEFAZ vem no início do motivo ("237 - Rejeição: ..."); a da
 * Nota Gateway vem como "Código: GW7324\r\nDescrição: ...", às vezes várias.
 */
import { codigoRecusa, ehDenegada, ehDuplicidade } from './status'
import type { CampoEditavel } from './tributacao-editada'

/**
 * `tributacao` só aparece com a edição da tributação ligada (#847): CFOP, imposto, NCM, CEST e o código desconhecido se corrigem na
 * Tributação da própria nota, e o grupo `moto` (a ficha) deixa de abrir. `empresa` é só IE e regime da empresa, na configuração.
 */
export type GrupoCorrecao = 'comprador' | 'moto' | 'tributacao' | 'veiculo' | 'empresa'

const GRUPOS: Record<string, GrupoCorrecao[]> = {}
function mapear(grupos: GrupoCorrecao[], codigos: string) {
  for (const c of codigos.split(' ')) GRUPOS[c] = grupos
}
mapear(['comprador'], '208 210 225 237 690 724 726 728 _0004 _0005 _0006 _0008 GW6758')
// 806 (ICMS-ST sem CEST) não está na B.1.2; vem do artigo 223093 da base de conhecimento da Nota Gateway.
mapear(['moto'], '446 471 777 778 806 891 892 CEST001 NCM001 E008 GW99223')
mapear(['empresa'], '209 213 244 245 257 481 518 519 678 GW3331 GW3332 GW3333 GW0901 GW0902 GW7324 CFOP001 E003 GW073 GW1324')
mapear(['comprador', 'empresa'], '523 732 733')
// Tipo/espécie do veículo (veicProd, tpVeic e espVeic): tabelas da NT 2021.004. Ver docs/fiscal/ng-veiculo-transporte.md.
mapear(['veiculo'], '841 842 843')

/**
 * O campo da tributação que a recusa aponta, para a tela levar o foco até ele (#847). Código sem campo (ou que não é de tributação): nulo.
 * GW3331 e GW0901 recusam a tributação de ICMS, GW3332 a de PIS e GW3333 a de COFINS (frases abaixo): o foco vai ao código do imposto.
 * 891 e 892 (GTIN x NCM, GTIN x CEST): o MOVA não manda GTIN, então o que se troca é o NCM ou o CEST.
 */
const CAMPO_DA_RECUSA = new Map<string, CampoEditavel>(([
  ['cest', '806 446 892 CEST001'],
  ['ncm', '471 777 778 891 NCM001 E008 GW99223'],
  ['cfop', '678 518 GW7324 CFOP001 523 732 733'],
  ['cstIcms', 'GW3331 GW0901'],
  ['cstPis', 'GW3332'],
  ['cstCofins', 'GW3333'],
] as const).flatMap(([campo, codigos]) => codigos.split(' ').map(c => [c, campo] as const)))

/**
 * As recusas que a Tributação da nota corrige: as que apontam um campo dela (CEST, NCM, CFOP e o código de ICMS, PIS ou COFINS). Com a
 * tributação editável, o grupo delas (`empresa` ou `moto`) vira `tributacao`: NCM e CEST valem só para a nota e o servidor não deixa
 * corrigir a ficha pela recusa. IE e regime da empresa seguem na configuração.
 */
const DA_TRIBUTACAO = new Set(CAMPO_DA_RECUSA.keys())

const naTributacao = (grupos: GrupoCorrecao[]): GrupoCorrecao[] => grupos.map(g => (g === 'empresa' || g === 'moto' ? 'tributacao' : g))

const gruposDoCodigo = (codigo: string, tributacaoEditavel: boolean): GrupoCorrecao[] => {
  const grupos = GRUPOS[codigo] ?? []
  return tributacaoEditavel && DA_TRIBUTACAO.has(codigo) ? naTributacao(grupos) : grupos
}

const EDITAVEIS: GrupoCorrecao[] = ['comprador', 'moto']
const ORDEM: GrupoCorrecao[] = ['comprador', 'moto', 'tributacao', 'veiculo', 'empresa']

export function codigosDaRecusa(motivo: string | null): string[] {
  if (!motivo) return []
  const daNg = [...motivo.matchAll(/C[óo]digo:\s*([A-Za-z_0-9]+)/g)].map(m => m[1])
  if (daNg.length) return daNg
  const sefaz = motivo.trim().match(/^(\d{3})(?!\d)/)
  return sefaz ? [sefaz[1]] : []
}

/**
 * Sem código conhecido, abre tudo o que dá para editar. O veículo só conta quando a moto
 * leva RENAVE: sem ele não há o que corrigir ali, e o 841 cai nos grupos editáveis. Com a tributação
 * editável, a ficha da moto (só NCM e CEST) não se corrige pela recusa: abre a Tributação no lugar dela.
 */
export function gruposDaRecusa(motivo: string | null, exigeRenave = false, tributacaoEditavel = false): GrupoCorrecao[] {
  const grupos = new Set(codigosDaRecusa(motivo).flatMap(c => gruposDoCodigo(c, tributacaoEditavel)))
  const aplicaveis = ORDEM.filter(g => grupos.has(g) && (g !== 'veiculo' || exigeRenave))
  return aplicaveis.length ? aplicaveis : tributacaoEditavel ? naTributacao(EDITAVEIS) : EDITAVEIS
}

export function campoDaRecusa(motivo: string | null): CampoEditavel | null {
  for (const c of codigosDaRecusa(motivo)) {
    const campo = CAMPO_DA_RECUSA.get(c)
    if (campo) return campo
  }
  return null
}

/** A SEFAZ apontou a Inscrição Estadual do cliente: a tela marca o campo da IE, e não só o grupo do comprador (#842). */
const CODIGOS_DA_IE_DO_CLIENTE = ['210', '728', '690']

export function recusaApontaIeDoCliente(motivo: string | null): boolean {
  return codigosDaRecusa(motivo).some(c => CODIGOS_DA_IE_DO_CLIENTE.includes(c))
}

/** "Por quê?" da tela, em linguagem de loja. Código sem frase: a tela mostra o motivo como veio. */
const FRASES: Record<string, string> = {
  '208': 'O CNPJ do cliente está errado.',
  '237': 'O CPF do cliente está errado.',
  '210': 'A Inscrição Estadual do cliente está errada.',
  '728': 'Falta a Inscrição Estadual do cliente.',
  '690': 'O cliente não tem Inscrição Estadual, e a nota precisa dizer que ele é consumidor final.',
  '225': 'A cidade do cliente não foi reconhecida.',
  '_0006': 'A cidade do cliente não foi reconhecida.',
  '_0005': 'O estado (UF) do cliente está errado.',
  '_0004': 'O telefone do cliente está errado.',
  '_0008': 'O e-mail do cliente está errado.',
  '724': 'Falta o nome do cliente.',
  '726': 'Falta o endereço do cliente.',
  'GW6758': 'Falta o endereço do cliente.',
  '446': 'O CEST da moto não existe.',
  'CEST001': 'O CEST da moto precisa ter 7 números.',
  '806': 'Falta o CEST da moto.',
  '471': 'O NCM da moto está errado.',
  '777': 'O NCM da moto está incompleto.',
  '778': 'O NCM da moto não existe.',
  'NCM001': 'Falta o NCM da moto.',
  'E008': 'O NCM da moto está errado.',
  'GW99223': 'O NCM da moto está errado.',
  '891': 'O código de barras da moto não combina com o NCM.',
  '892': 'O código de barras da moto não combina com o CEST.',
  '209': 'A Inscrição Estadual da sua empresa está errada na configuração.',
  '481': 'O regime de impostos da sua empresa na configuração não bate com o da SEFAZ.',
  '678': 'O CFOP não combina com a tributação configurada.',
  '518': 'O CFOP configurado é de entrada, e esta nota é de saída.',
  'GW7324': 'O CFOP do produto está num formato que a nota não aceita.',
  'CFOP001': 'Falta o CFOP na configuração fiscal.',
  'GW3331': 'A tributação de ICMS configurada não é aceita.',
  'GW0901': 'A tributação de ICMS configurada não é aceita.',
  'GW3332': 'A tributação de PIS configurada não é aceita.',
  'GW3333': 'A tributação de COFINS configurada não é aceita.',
  '523': 'O CFOP não combina com o estado do cliente.',
  '732': 'O CFOP não combina com o estado do cliente.',
  '733': 'O CFOP não combina com o estado do cliente.',
  '301': 'A Inscrição Estadual da sua empresa está com problema na SEFAZ (suspensa, baixada ou cancelada).',
  '302': 'A Inscrição Estadual do cliente está com problema na SEFAZ.',
  '303': 'A Inscrição Estadual do cliente está com problema na SEFAZ.',
  '841': 'O tipo de veículo da moto não existe na tabela da SEFAZ.',
  '842': 'A espécie do veículo da moto não existe na tabela da SEFAZ.',
  '843': 'A espécie do veículo não combina com o tipo de veículo.',
  '539': 'Este número de nota já foi usado em outra nota.',
}

/**
 * As frases que mudam com a tributação editável (#847): o que a SEFAZ recusou se corrige na Tributação da nota, e não na
 * configuração do grupo. O código de barras (891, 892) diz onde se corrige, porque o MOVA não manda GTIN: só o NCM ou o CEST mudam.
 */
const FRASES_NA_TRIBUTACAO: Record<string, string> = {
  '678': 'O CFOP não combina com a tributação da nota.',
  '518': 'O CFOP da nota é de entrada, e esta nota é de saída.',
  'CFOP001': 'Falta o CFOP na tributação da nota.',
  'GW3331': 'O código do ICMS da nota não é aceito.',
  'GW0901': 'O código do ICMS da nota não é aceito.',
  'GW3332': 'A tributação de PIS da nota não é aceita.',
  'GW3333': 'A tributação de COFINS da nota não é aceita.',
  '891': 'O código de barras da moto não combina com o NCM. Corrija o NCM na tributação da nota.',
  '892': 'O código de barras da moto não combina com o CEST. Corrija o CEST na tributação da nota.',
}

export function fraseDaRecusa(motivo: string | null, tributacaoEditavel = false): string | null {
  for (const c of codigosDaRecusa(motivo)) {
    const frase = (tributacaoEditavel ? FRASES_NA_TRIBUTACAO[c] : undefined) ?? FRASES[c]
    if (frase) return frase
  }
  return null
}

/** Código que a tela sabe ler: está numa tabela de correção ou tem frase. O resto não entra em texto para o vendedor. */
export function codigoDocumentado(codigo: string): boolean {
  return Object.hasOwn(GRUPOS, codigo) || Object.hasOwn(FRASES, codigo)
}

export type TelaRecusa =
  | { tipo: 'corrigir'; abertos: GrupoCorrecao[]; empresa: boolean }
  | { tipo: 'empresa' }
  | { tipo: 'denegada_cliente' }
  | { tipo: 'denegada_empresa' }
  /** Denegada sem código que diga de quem é a IE: sem campos, como no servidor. */
  | { tipo: 'denegada' }
  /** 539: o número já foi usado em outra nota; avisa e deixa reenviar o mesmo. */
  | { tipo: 'duplicidade' }

/**
 * Qual tela a recusa abre: denegada pelo cliente corrige só a IE dele; pela
 * empresa, ou recusa só da configuração fiscal, não tem campos aqui. Com a tributação
 * editável (#847), a recusa de CFOP, imposto, NCM e CEST abre a Tributação da nota.
 */
export function telaDaRecusa(nota: { status: string; motivoStatus: string | null }, exigeRenave = false, tributacaoEditavel = false): TelaRecusa {
  if (ehDenegada(nota)) {
    const codigo = codigoRecusa(nota.motivoStatus)
    if (codigo === 301) return { tipo: 'denegada_empresa' }
    // Mesma regra do gravarCorrecaoDaNf: só 302/303 corrigem a IE do cliente aqui.
    return codigo === 302 || codigo === 303 ? { tipo: 'denegada_cliente' } : { tipo: 'denegada' }
  }
  if (ehDuplicidade(nota)) return { tipo: 'duplicidade' }
  const grupos = gruposDaRecusa(nota.motivoStatus, exigeRenave, tributacaoEditavel)
  const abertos = grupos.filter(g => g !== 'empresa')
  if (!abertos.length) return { tipo: 'empresa' }
  return { tipo: 'corrigir', abertos, empresa: grupos.includes('empresa') }
}
