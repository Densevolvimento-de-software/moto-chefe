// Dados do PDF da carta de correção (#396), no layout do modelo que o Luis forneceu.
// Puro: sem banco, rede nem data atual. A casca (rota) busca as peças e o gerador (carta-pdf.ts) desenha.
//
// De onde sai cada coisa (a doc da NG não traz o texto da carta no XML):
// - evento (órgão, ambiente, status, protocolo, registro): XML da carta;
// - texto da correção e condições de uso: XML se tiver, senão a carta (Consultar Carta / banco);
// - emitente: cadastro atual na NG; destinatário: o payload que o MOVA mandou na emissão da NF.
import { XMLParser } from 'fast-xml-parser'
import { formatarCpfCnpj } from '@/lib/documento'
import { dataEHoraComSegundosBrt } from '@/lib/data-venda'
import { cepFormatado, foneFormatado, montarEndereco, type EmitenteDanfe } from './emitente-danfe'

export type EntradaCartaPdf = {
  xml: string
  carta: {
    numero: number
    correcao: string
    condicoesUso: string | null
    chaveAcesso: string | null
    protocolo: string | null
    /** Ambiente gravado na carta: reserva quando o XML não traz `tpAmb`. */
    ambiente: 'Homologacao' | 'Producao'
    /** Instante em que a carta foi pedida (ISO). O XML de retorno não traz a data do evento. */
    dataEvento: string | null
  }
  emitente: Omit<EmitenteDanfe, 'site'> & { inscricaoEstadual: string | null }
  /** `payload.cliente` da NF de saída, como veio do jsonb: lido com guarda. */
  destinatario: unknown
}

export type Parte = {
  nome: string
  documento: string
  endereco: string
  bairro: string
  cep: string
  municipio: string
  fone: string
  uf: string
  ie: string
}

export type CartaPdf = {
  nota: { modelo: string; serie: string; numero: string; mesAno: string; chave: string; chaveDigitos: string | null }
  evento: {
    orgao: string
    ambiente: string
    dataEvento: string
    evento: string
    descricao: string
    sequencia: string
    versao: string
    status: string
    protocolo: string
    registro: string
  }
  emitente: Parte
  destinatario: Parte
  condicoes: string
  correcao: string
  rodape: string
}

export type ResultadoCartaPdf = { ok: true; carta: CartaPdf } | { ok: false; erro: string }

const VAZIO = '-'

/** Texto da própria NG (exemplo de Consultar Carta); é a lei, vale igual para toda Conta. */
export const CONDICOES_DE_USO_PADRAO = [
  'A Carta de Correcao e disciplinada pelo paragrafo 1o-A do art. 7o do Convenio S/N, de 15 de dezembro de 1970 e pode ser utilizada para regularizacao de erro ocorrido na emissao de documento fiscal, desde que o erro nao esteja relacionado com:',
  'I - as variaveis que determinam o valor do imposto tais como: base de calculo, aliquota, diferenca de preco, quantidade, valor da operacao ou da prestacao;',
  'II - a correcao de dados cadastrais que implique mudanca do remetente ou do destinatario;',
  'III - a data de emissao ou de saida.',
].join('\n')

const ERRO_XML = 'O XML da carta veio em formato inesperado.'

type No = Record<string, unknown>

const ehNo = (v: unknown): v is No => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Texto de uma folha do XML, ou de um objeto que tem atributo (`#text`). */
function texto(v: unknown): string | null {
  const bruto = ehNo(v) ? v['#text'] : v
  if (typeof bruto !== 'string' && typeof bruto !== 'number') return null
  return String(bruto).trim() || null
}

const campo = (no: unknown, nome: string): string | null => (ehNo(no) ? texto(no[nome]) : null)

/** Todos os nós com esse nome, em qualquer profundidade (procEventoNFe tem dois `infEvento`). */
function nosComNome(no: unknown, nome: string): No[] {
  if (Array.isArray(no)) return no.flatMap(n => nosComNome(n, nome))
  if (!ehNo(no)) return []
  return Object.entries(no).flatMap(([chave, valor]) => [
    ...(chave === nome ? (Array.isArray(valor) ? valor : [valor]).filter(ehNo) : []),
    ...nosComNome(valor, nome),
  ])
}

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', removeNSPrefix: true, parseTagValue: false, parseAttributeValue: false })

/** Junta o `infEvento` do pedido (dhEvento, detEvento) e o do retorno (cStat, protocolo) num só. */
function lerEvento(xml: string): { inf: No; det: No | null } | null {
  let raiz: unknown
  try { raiz = parser.parse(xml) } catch { return null }
  const infos = nosComNome(raiz, 'infEvento')
  if (infos.length === 0) return null
  return { inf: Object.assign({}, ...infos), det: nosComNome(raiz, 'detEvento')[0] ?? null }
}

const AMBIENTES: Record<string, string> = { '1': 'PRODUÇÃO', '2': 'HOMOLOGAÇÃO' }
const AMBIENTES_DA_CARTA: Record<EntradaCartaPdf['carta']['ambiente'], string> = { Producao: 'PRODUÇÃO', Homologacao: 'HOMOLOGAÇÃO' }

/** Data do XML ou da carta; "-" quando falta ou não é data. */
function dataOuVazio(iso: string | null): string {
  return iso && !Number.isNaN(Date.parse(iso)) ? dataEHoraComSegundosBrt(iso) : VAZIO
}

/** Posições da chave de 44 dígitos: cUF(2) AAMM(4) CNPJ(14) modelo(2) série(3) número(9) ... */
function blocoDaNota(chave: string | null): CartaPdf['nota'] {
  const d = (chave ?? '').replace(/\D/g, '')
  if (d.length !== 44) return { modelo: VAZIO, serie: VAZIO, numero: VAZIO, mesAno: VAZIO, chave: VAZIO, chaveDigitos: null }
  const numero = d.slice(25, 34)
  return {
    modelo: d.slice(20, 22),
    serie: d.slice(22, 25),
    numero: `${numero.slice(0, 3)}.${numero.slice(3, 6)}.${numero.slice(6)}`,
    mesAno: `${d.slice(4, 6)}/${d.slice(2, 4)}`,
    chave: d.replace(/(\d{4})(?=\d)/g, '$1 '),
    chaveDigitos: d,
  }
}

const ou = (v: string | null | undefined): string => (v && v.trim() ? v.trim() : VAZIO)

function parteDoEmitente(e: EntradaCartaPdf['emitente']): Parte {
  return {
    nome: ou(e.razaoSocial),
    documento: e.cnpj ? formatarCpfCnpj(e.cnpj) : VAZIO,
    endereco: ou(montarEndereco(e)),
    bairro: ou(e.bairro),
    cep: e.cep ? ou(cepFormatado(e.cep)) : VAZIO,
    municipio: ou(e.cidade),
    fone: e.telefone?.trim() ? foneFormatado(e.telefone) : VAZIO,
    uf: ou(e.uf),
    ie: ou(e.inscricaoEstadual),
  }
}

function parteDoDestinatario(cliente: unknown): Parte {
  const endereco = ehNo(cliente) && ehNo(cliente.endereco) ? cliente.endereco : null
  const cep = campo(endereco, 'cep')
  const fone = campo(cliente, 'telefone')
  const documento = campo(cliente, 'cpfCnpj')
  return {
    nome: ou(campo(cliente, 'nome')),
    documento: documento ? formatarCpfCnpj(documento) : VAZIO,
    endereco: ou(montarEndereco({
      logradouro: campo(endereco, 'logradouro'), numero: campo(endereco, 'numero'), complemento: campo(endereco, 'complemento'),
    })),
    bairro: ou(campo(endereco, 'bairro')),
    cep: cep ? ou(cepFormatado(cep)) : VAZIO,
    municipio: ou(campo(endereco, 'cidade')),
    fone: fone ? foneFormatado(fone) : VAZIO,
    uf: ou(campo(endereco, 'uf')),
    ie: ou(campo(cliente, 'inscricaoEstadual')),
  }
}

export function montarCartaPdf({ xml, carta, emitente, destinatario }: EntradaCartaPdf): ResultadoCartaPdf {
  const lido = lerEvento(xml)
  if (!lido) return { ok: false, erro: ERRO_XML }
  const { inf, det } = lido

  const nota = blocoDaNota(texto(inf.chNFe) ?? carta.chaveAcesso)
  const cStat = texto(inf.cStat)

  return {
    ok: true,
    carta: {
      nota,
      evento: {
        orgao: ou(texto(inf.cOrgao) ?? nota.chaveDigitos?.slice(0, 2)),
        ambiente: AMBIENTES[texto(inf.tpAmb) ?? ''] ?? AMBIENTES_DA_CARTA[carta.ambiente] ?? VAZIO,
        dataEvento: dataOuVazio(texto(inf.dhEvento) ?? carta.dataEvento),
        evento: texto(inf.tpEvento) ?? '110110',
        descricao: texto(inf.xEvento) ?? 'Carta de Correcao',
        sequencia: texto(inf.nSeqEvento) ?? String(carta.numero),
        versao: ou(campo(det, '@_versao') ?? texto(inf.verEvento)),
        status: cStat ? [cStat, texto(inf.xMotivo)].filter(Boolean).join(' - ') : VAZIO,
        protocolo: ou(texto(inf.nProt) ?? carta.protocolo),
        registro: dataOuVazio(texto(inf.dhRegEvento)),
      },
      emitente: parteDoEmitente(emitente),
      destinatario: parteDoDestinatario(destinatario),
      condicoes: campo(det, 'xCondUso') ?? (carta.condicoesUso?.trim() || CONDICOES_DE_USO_PADRAO),
      correcao: campo(det, 'xCorrecao') ?? carta.correcao,
      rodape: ou(emitente.razaoSocial),
    },
  }
}
