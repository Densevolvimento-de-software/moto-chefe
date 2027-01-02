// Comprador que sai na API de leitura (#1106, ADR-0021). Puro: sem banco e sem relógio. Venda de moto, venda de peça e
// OS passam todas por aqui, para não divergirem no que é comprador nem no formato de cada campo.
import { documentoDaApi } from '@/lib/api-leitura'
import { isTipoPessoa, soDigitosDoc, tipoPessoaSeCompleto, type TipoPessoa } from '@/lib/documento'

/** Campos crus, como o banco devolve. */
export type DadosDoComprador = {
  nome: string | null; tipoPessoa: string | null; documento: string | null; email: string | null; telefone: string | null
  logradouro: string | null; numero: string | null; complemento: string | null; bairro: string | null
  cep: string | null; cidade: string | null; uf: string | null
}

export type EnderecoDoClienteDaApi = {
  logradouro: string | null; numero: string | null; complemento: string | null; bairro: string | null
  /** Só dígitos. */
  cep: string | null
  cidade: string | null; uf: string | null
}

export type ClienteDaApi = {
  nome: string | null
  tipoPessoa: TipoPessoa | null
  documento: string | null
  email: string | null
  /** Só dígitos, como foi gravado: não acrescenta código do país. */
  telefone: string | null
  /** Sempre objeto, para a forma da resposta não mudar: o que falta sai nulo campo a campo. */
  endereco: EnderecoDoClienteDaApi
}

const texto = (valor: string | null | undefined): string | null => valor?.trim() || null
const digitos = (valor: string | null | undefined): string | null => soDigitosDoc(valor) || null

/**
 * Nulo quando não há comprador: sem nome, documento nem telefone. O tipo de pessoa sozinho não conta, porque a venda
 * de peça o grava por padrão mesmo no balcão sem cliente.
 */
export function clienteDaApi(dados: Partial<DadosDoComprador>): ClienteDaApi | null {
  const nome = texto(dados.nome)
  const documento = texto(dados.documento)
  const telefone = digitos(dados.telefone)
  if (!nome && !documento && !telefone) return null
  const tipoGravado = dados.tipoPessoa ?? ''
  return {
    nome,
    tipoPessoa: isTipoPessoa(tipoGravado) ? tipoGravado : tipoPessoaSeCompleto(documento),
    documento: documentoDaApi(documento),
    email: texto(dados.email),
    telefone,
    endereco: {
      logradouro: texto(dados.logradouro), numero: texto(dados.numero), complemento: texto(dados.complemento),
      bairro: texto(dados.bairro), cep: digitos(dados.cep), cidade: texto(dados.cidade), uf: texto(dados.uf),
    },
  }
}

/** Cadastro ligado vale inteiro; os campos soltos do registro só entram sem ele. Nunca mistura os dois. */
export function clienteDoCadastroOuSolto(
  cadastro: DadosDoComprador | null,
  solto: Partial<DadosDoComprador>,
): ClienteDaApi | null {
  return clienteDaApi(cadastro ?? solto)
}
