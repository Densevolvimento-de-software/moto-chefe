import { espera } from '@/lib/espera'
import { consultarNfe, type ConfigNotaGateway, type NfeConsultada } from './client'
import { ehFinal } from './status'

/**
 * Consulta até a SEFAZ responder ou o tempo acabar — o que sobrar, a tela reconsulta.
 * Serve à NF de saída, ao cancelamento e à NF de devolução: `terminou` diz quando parar.
 */
export async function acompanhar(
  cfg: ConfigNotaGateway, idExterno: string, tentativas = 8, terminou: (n: NfeConsultada) => boolean = n => ehFinal(n.status),
) {
  let ultima: NfeConsultada | null = null
  for (let i = 0; i < tentativas; i++) {
    await espera(i === 0 ? 2500 : 2000)
    ultima = await consultarNfe(cfg, idExterno)
    if (ultima && terminou(ultima)) break
  }
  return ultima
}
