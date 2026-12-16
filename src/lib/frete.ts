import { CONTRATADA } from '@/lib/mova-empresa'
const FATOR_CORRECAO_ESTRADA = 1.3
// O serviço de geocodificação pede identificação: a do MOVA, nunca o contato de um cliente (#149).
const NOMINATIM_USER_AGENT = `${CONTRATADA.marca}-Simulador/1.0 (${CONTRATADA.email})`

export type Coordenada = { latitude: number; longitude: number }

type EnderecoViaCep = {
  erro?: boolean
  logradouro?: string
  bairro?: string
  localidade?: string
  uf?: string
}

type ResultadoNominatim = { lat: string; lon: string }

// Server Actions da mesma sessão rodam em fila: serviço externo parado não pode
// segurar as outras. Estourou o tempo, o catch trata como não localizado.
const LIMITE_MS = 8000

async function buscarNominatim(query: string): Promise<Coordenada | null> {
  try {
    const nominatimUrl = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(query)}`
    const nominatimRes = await fetch(nominatimUrl, { headers: { 'User-Agent': NOMINATIM_USER_AGENT }, signal: AbortSignal.timeout(LIMITE_MS) })
    if (!nominatimRes.ok) return null
    const resultados = await nominatimRes.json() as ResultadoNominatim[]
    if (resultados.length === 0) return null
    const lat = parseFloat(resultados[0].lat)
    const lon = parseFloat(resultados[0].lon)
    if (isNaN(lat) || isNaN(lon)) return null
    return { latitude: lat, longitude: lon }
  } catch {
    return null
  }
}

export type ResultadoGeocodificacao = { coordenada: Coordenada; enderecoFormatado: string }

export async function geocodificarCep(cep: string): Promise<ResultadoGeocodificacao | null> {
  const cepLimpo = cep.replace(/\D/g, '')
  if (cepLimpo.length !== 8) return null

  let endereco: EnderecoViaCep
  try {
    const viaCepRes = await fetch(`https://viacep.com.br/ws/${cepLimpo}/json/`, { signal: AbortSignal.timeout(LIMITE_MS) })
    if (!viaCepRes.ok) return null
    endereco = await viaCepRes.json() as EnderecoViaCep
  } catch {
    return null
  }
  if (endereco.erro) return null

  const enderecoFormatado = [endereco.logradouro, endereco.bairro, endereco.localidade, endereco.uf]
    .filter(Boolean)
    .join(', ')

  // Nominatim costuma não achar o endereço completo (rua + bairro) em cidades
  // menores. Tenta do mais específico pro mais genérico até achar um resultado —
  // aproximação por bairro/cidade é melhor que não ter coordenada nenhuma.
  const tentativas = [
    [endereco.logradouro, endereco.bairro, endereco.localidade, endereco.uf, 'Brasil'],
    [endereco.bairro, endereco.localidade, endereco.uf, 'Brasil'],
    [endereco.localidade, endereco.uf, 'Brasil'],
  ]
    .map(partes => partes.filter(Boolean).join(', '))
    .filter((query, i, arr) => query.length > 0 && arr.indexOf(query) === i)

  for (const [i, query] of tentativas.entries()) {
    if (i > 0) await new Promise(r => setTimeout(r, 1100)) // respeita rate limit do Nominatim (1 req/s)
    const coord = await buscarNominatim(query)
    if (coord) return { coordenada: coord, enderecoFormatado }
  }
  return null
}

/** CEP da loja com as coordenadas para o frete; sem CEP ou não localizado, sem coordenadas. */
export async function geoDaLoja(cep: string | null) {
  const limpo = cep?.trim() || null
  const resultado = limpo ? await geocodificarCep(limpo) : null
  return {
    cep: limpo,
    latitude: resultado ? String(resultado.coordenada.latitude) : null,
    longitude: resultado ? String(resultado.coordenada.longitude) : null,
  }
}

/** `geoDaLoja` mais o aviso da tela: `geocodificado` só é falso quando havia CEP e ele não foi localizado (sem CEP, não há o que avisar). */
export async function geocodificarSeInformado(cep: string | null) {
  const geo = await geoDaLoja(cep)
  return { geo, geocodificado: !geo.cep || geo.latitude !== null }
}

function toRad(graus: number): number {
  return (graus * Math.PI) / 180
}

export function calcularDistanciaKm(origem: Coordenada, destino: Coordenada): number {
  const raioTerraKm = 6371
  const dLat = toRad(destino.latitude - origem.latitude)
  const dLon = toRad(destino.longitude - origem.longitude)
  const lat1 = toRad(origem.latitude)
  const lat2 = toRad(destino.latitude)

  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2
  const distanciaLinhaReta = raioTerraKm * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h))

  return distanciaLinhaReta * FATOR_CORRECAO_ESTRADA
}

export function calcularCustoFrete(
  distanciaKmIda: number,
  valorPorKm: number,
  kmGratis: number,
  valorFixo: number = 0,
): { kmIdaEVolta: number; custo: number } {
  const kmIdaEVolta = distanciaKmIda * 2
  if (kmIdaEVolta <= kmGratis) {
    return { kmIdaEVolta, custo: valorFixo }
  }
  const kmCobravel = kmIdaEVolta - kmGratis
  return { kmIdaEVolta, custo: valorFixo + kmCobravel * valorPorKm }
}
