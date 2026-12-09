/**
 * Geração de dados falsos para a réplica de staging (ver docs/infra/staging-replica-inventario.md).
 * Puro e determinístico: o mesmo original sempre vira o mesmo falso, então duplicatas e buscas
 * continuam coerentes entre tabelas. Nada aqui lê o banco.
 */
import { createHash } from 'node:crypto'
import { gerarCnpj, gerarCpf } from './seed-dados'

/** Trocar esta semente muda todos os falsos; por isso ela fica versionada. */
const SEMENTE = 'mova-replica-anonimizada-v1'

export const PLACEHOLDER_TEXTO = '[texto anonimizado]'
export const PLACEHOLDER_GERAL = '[anonimizado]'
export const DOMINIO_FALSO_EMAIL = 'exemplo.invalid'

/** Tipos de dado com regra de falso. Mesmo tipo + mesmo original = mesmo falso. */
export type TipoFalso =
  | 'doc' // CPF ou CNPJ, com dígito verificador válido
  | 'nome'
  | 'email'
  | 'tel'
  | 'ie' // inscrição estadual: máscara de dígitos
  | 'cep'
  | 'numero' // número de endereço
  | 'placa'
  | 'id_externo' // identificador de sistema externo: vira 'anon-<hash>', continua único
  | 'pix_aleatoria'

function hashHex(texto: string): string {
  return createHash('sha256').update(`${SEMENTE}|${texto}`).digest('hex')
}

/** Dígitos 0-9 determinísticos de tamanho n, derivados da chave. */
export function digitosDe(chave: string, n: number): string {
  let saida = ''
  for (let bloco = 0; saida.length < n; bloco++) {
    for (const c of hashHex(`${chave}|${bloco}`)) {
      if (saida.length === n) break
      saida += String(parseInt(c, 16) % 10)
    }
  }
  return saida
}

function letrasDe(chave: string, n: number): string {
  let saida = ''
  for (let bloco = 0; saida.length < n; bloco++) {
    for (const c of hashHex(`${chave}|L${bloco}`)) {
      if (saida.length === n) break
      saida += String.fromCharCode(65 + (parseInt(c, 16) % 26))
    }
  }
  return saida
}

/** Tipos cujo valor é um número com máscara (CPF, CEP, telefone, IE): a identidade é a sequência de dígitos. */
const TIPOS_DIGITOS: ReadonlySet<TipoFalso> = new Set(['doc', 'cep', 'tel', 'ie'])

/** Quantos dígitos um valor de cada tipo tem para contar como número (senão, é texto e fica como texto). */
function tamanhoDigitosValido(tipo: TipoFalso, n: number): boolean {
  if (tipo === 'doc') return n === 11 || n === 14
  if (tipo === 'cep') return n === 8
  return n >= 8
}

/**
 * Identidade do valor. O mesmo número com e sem máscara (CPF, CEP, telefone) é o mesmo valor: ganha
 * o mesmo falso. Sem isso, a mesma pessoa tinha dois falsos (1.902 CPFs assim na produção).
 */
export function identidadeDe(tipo: TipoFalso, original: string): string {
  if (!TIPOS_DIGITOS.has(tipo) || !/^[0-9 ().\/-]+$/.test(original)) return original
  const so = original.replace(/\D/g, '')
  return tamanhoDigitosValido(tipo, so.length) ? so : original
}

const DOC_NUMERICO = /^(\d{11}|\d{14})$/

/** CPF (11) ou CNPJ (14) falso, só dígitos, com dígitos verificadores válidos (gerador do seed). */
function digitosDocFalsos(chave: string, n: 11 | 14): string {
  return n === 11
    ? gerarCpf(Number(digitosDe(`${chave}|cpf`, 8)))
    : gerarCnpj(Number(digitosDe(`${chave}|cnpj`, 8)))
}

/** Dígitos falsos de CEP, telefone ou IE, do mesmo tamanho. CEP mantém a região (5 primeiros). */
function digitosFalsos(tipo: TipoFalso, identidade: string, chave: string): string {
  if (tipo === 'cep') return `${identidade.slice(0, 5)}${digitosDe(`${chave}|cep-sufixo`, 3)}`
  return digitosDe(`${chave}|${tipo}`, identidade.length)
}

/** Põe os dígitos falsos na máscara do original: mesma pontuação, mesma quantidade de dígitos. */
function formatarComo(original: string, digitos: string): string {
  let i = 0
  return original.replace(/\d/g, () => digitos[i++])
}

/** Põe a máscara de CPF ou CNPJ nos dígitos, se o original tinha máscara. */
function mascararDoc(d: string, comMascara: boolean): string {
  if (!comMascara) return d
  return d.length === 11
    ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`
    : `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`
}

/** Troca cada dígito do original por um dígito derivado; mantém pontuação e tamanho. */
export function mascaraDigitos(original: string, chave: string): string {
  return formatarComo(original, digitosDe(chave, original.replace(/\D/g, '').length))
}

/**
 * Troca cada caractere por outro da mesma classe (dígito por dígito, letra por letra), mantendo
 * pontuação e tamanho. Não usa placeholder fixo: placeholder repetido quebraria colunas únicas.
 */
export function mascaraCaracteres(original: string, chave: string): string {
  const d = digitosDe(`${chave}|mc-d`, original.length)
  const l = letrasDe(`${chave}|mc-l`, original.length)
  let i = 0
  return original.replace(/[A-Za-z]|\d/g, ch => {
    const pos = i++
    if (/\d/.test(ch)) return d[pos]
    const letra = l[pos]
    return ch === ch.toLowerCase() ? letra.toLowerCase() : letra
  })
}

export function cpfFalso(chave: string, formatado: boolean): string {
  return mascararDoc(digitosDocFalsos(chave, 11), formatado)
}

export function cnpjFalso(chave: string, formatado: boolean): string {
  return mascararDoc(digitosDocFalsos(chave, 14), formatado)
}

export function documentoFalso(original: string, chave: string): string {
  const id = identidadeDe('doc', original)
  if (!DOC_NUMERICO.test(id)) return mascaraCaracteres(original, chave)
  return mascararDoc(digitosDocFalsos(chave, id.length as 11 | 14), /[./-]/.test(original))
}

export function emailFalso(chave: string): string {
  return `pessoa.${digitosDe(`${chave}|email`, 8)}@${DOMINIO_FALSO_EMAIL}`
}

/** Seis dígitos: com 48 mil nomes distintos na produção, quatro dígitos colidiriam em toda a lista. */
export function nomeFalso(chave: string): string {
  return `Pessoa Teste ${digitosDe(`${chave}|nome`, 6)}`
}

export function telefoneFalso(original: string, chave: string): string {
  return /\d/.test(original) ? mascaraDigitos(original, `${chave}|tel`) : mascaraCaracteres(original, `${chave}|tel`)
}

export function ieFalsa(original: string, chave: string): string {
  return /\d/.test(original) ? mascaraDigitos(original, `${chave}|ie`) : mascaraCaracteres(original, `${chave}|ie`)
}

/** Mantém o prefixo de 5 dígitos (região) e zera o sufixo: identifica a região, não o endereço. */
export function cepFalso(original: string, chave: string): string {
  const so = original.replace(/\D/g, '')
  if (so.length !== 8) return mascaraCaracteres(original, `${chave}|cep`)
  const formatado = /-/.test(original)
  for (let t = 0; t < 4; t++) {
    const novo = `${so.slice(0, 5)}${digitosDe(`${chave}|cep-sufixo|${t}`, 3)}`
    const saida = formatado ? `${novo.slice(0, 5)}-${novo.slice(5)}` : novo
    if (saida !== original) return saida
  }
  return mascaraCaracteres(original, `${chave}|cep`)
}

/** Cinco dígitos: número real de endereço raramente passa de quatro, então o falso não colide com um original. */
export function numeroFalso(chave: string): string {
  return String(10000 + (Number(digitosDe(`${chave}|numero`, 5)) % 90000))
}

/** Placa no padrão Mercosul (LLLNLNN), sem confundir com placa real de ninguém em particular. */
export function placaFalsa(chave: string): string {
  const l = letrasDe(`${chave}|placa`, 4)
  const d = digitosDe(`${chave}|placa-d`, 3)
  return `${l.slice(0, 3)}${d[0]}${l[3]}${d.slice(1)}`
}

export function idExternoFalso(chave: string): string {
  return `anon-${hashHex(`id|${chave}`).slice(0, 24)}`
}

export function chaveAleatoriaFalsa(chave: string): string {
  const h = hashHex(`pix|${chave}`)
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`
}

/**
 * Falso de um único original, diferente dele e de tudo que está em `evitar`. Usado para os tipos
 * de espaço grande; para o conjunto inteiro de um tipo, use falsosDoTipo (resolve colisão em lote).
 */
export function falsoDe(tipo: TipoFalso, original: string, evitar: ReadonlySet<string> = new Set()): string {
  const gerar = (chave: string): string => {
    switch (tipo) {
      case 'doc': return documentoFalso(original, chave)
      case 'nome': return nomeFalso(chave)
      case 'email': return emailFalso(chave)
      case 'tel': return telefoneFalso(original, chave)
      case 'ie': return ieFalsa(original, chave)
      case 'cep': return cepFalso(original, chave)
      case 'numero': return numeroFalso(chave)
      case 'placa': return placaFalsa(chave)
      case 'id_externo': return idExternoFalso(chave)
      case 'pix_aleatoria': return chaveAleatoriaFalsa(chave)
    }
  }
  for (let tentativa = 0; tentativa < 64; tentativa++) {
    const candidato = gerar(tentativa === 0 ? original : `${original}|${tentativa}`)
    if (candidato !== original && !evitar.has(candidato)) return candidato
  }
  throw new Error(`sem falso livre (tipo ${tipo}) após 64 tentativas`)
}

/** CPF/CNPJ falso livre (só dígitos) para uma identidade: diferente da própria e de todas as já usadas. */
function digitosDocLivres(identidade: string, usados: Set<string>): string {
  const n = identidade.length as 11 | 14
  for (let t = 0; t < 1000; t++) {
    const d = digitosDocFalsos(t === 0 ? identidade : `${identidade}|${t}`, n)
    if (d !== identidade && !usados.has(d)) {
      usados.add(d)
      return d
    }
  }
  throw new Error(`sem CPF/CNPJ falso livre após 1000 tentativas (${n} dígitos)`)
}

/** Dígitos de CEP, telefone ou IE, do mesmo tamanho, que não estão em `usados` nem são a identidade. */
function digitosLivres(tipo: TipoFalso, identidade: string, usados: Set<string>): string {
  for (let t = 0; t < 1000; t++) {
    const d = digitosFalsos(tipo, identidade, t === 0 ? identidade : `${identidade}|${t}`)
    if (d !== identidade && !usados.has(d)) {
      usados.add(d)
      return d
    }
  }
  throw new Error(`sem ${tipo} falso livre após 1000 tentativas`)
}

/**
 * Falso de todos os originais de um tipo, de uma vez. Originais com a mesma identidade (CPF, CEP ou
 * telefone com e sem máscara) recebem o mesmo número, cada um com a sua máscara. Colisão entre
 * valores diferentes é resolvida aqui, por ordem: o aniversário dá colisões mesmo com 10^8 de
 * espaço, para 48 mil nomes ou 6 mil documentos.
 * `reservados`: valores que o falso não pode repetir (ex.: CPF dos usuários de teste, dígitos de
 * outros tipos numéricos).
 */
export function falsosDoTipo(
  tipo: TipoFalso,
  originais: Iterable<string>,
  reservados: ReadonlySet<string> = new Set(),
): Map<string, string> {
  const grupos = new Map<string, string[]>()
  for (const o of originais) {
    const id = identidadeDe(tipo, o)
    const grupo = grupos.get(id)
    if (grupo) grupo.push(o)
    else grupos.set(id, [o])
  }
  const usados = new Set<string>([...grupos.keys(), ...reservados])
  const saida = new Map<string, string>()
  for (const id of [...grupos.keys()].sort()) {
    const membros = grupos.get(id)!
    if (tipo === 'doc' && DOC_NUMERICO.test(id)) {
      const d = digitosDocLivres(id, usados)
      for (const m of membros) saida.set(m, formatarComo(m, d))
      continue
    }
    if (tipo !== 'doc' && TIPOS_DIGITOS.has(tipo) && /^\d+$/.test(id)) {
      const d = digitosLivres(tipo, id, usados)
      for (const m of membros) saida.set(m, formatarComo(m, d))
      continue
    }
    const falso = falsoDe(tipo, id, usados)
    usados.add(falso)
    for (const m of membros) saida.set(m, falso)
  }
  return saida
}

/** Erro do Postgres pode trazer valores em "Key (...)=(...)": isso nunca sai no terminal. */
export function semValores(msg: string): string {
  return msg.replace(/\(([^()]*)\)=\(([^()]*)\)/g, '(…)=(…)')
}
