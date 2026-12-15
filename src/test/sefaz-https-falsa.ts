import { mock } from 'node:test'
import https, { type RequestOptions } from 'node:https'
import { EventEmitter } from 'node:events'
import { gzipSync } from 'node:zlib'

/**
 * Fronteira HTTPS da SEFAZ nos testes de banco do Radar: nenhum pedido sai de verdade. A resposta depende do CNPJ que o XML pediu:
 * com documento em `documents` (CNPJ → chave da nota) vem um resumo com essa chave; sem ele, cStat 137 (fila vazia); em `falhas`, a
 * conexão cai. `requests` guarda cada pedido (corpo e A1 usado). Chame uma vez no topo do arquivo e `restaurar()` no `after`.
 */
export function sefazHttpsFalsa() {
  const requests: { body: string; pfx: Buffer }[] = []
  const documents = new Map<string, string>()
  const falhas = new Set<string>()
  const transport = mock.method(https, 'request', ((options: RequestOptions, callback: (res: EventEmitter) => void) => {
    const request = new EventEmitter()
    return Object.assign(request, {
      end(body: string) {
        requests.push({ body, pfx: options.pfx as Buffer })
        const cnpj = /<CNPJ>([^<]+)<\/CNPJ>/.exec(body)?.[1] ?? ''
        if (falhas.has(cnpj)) {
          queueMicrotask(() => request.emit('error', new Error('Falha de rede de teste')))
          return request
        }
        const key = documents.get(cnpj)
        const xml = `<resNFe><chNFe>${key}</chNFe><CNPJ>11111111000191</CNPJ><xNome>FORNECEDOR TESTE</xNome><vNF>100.00</vNF><dhEmi>2026-11-09T12:00:00-03:00</dhEmi></resNFe>`
        const zipped = key ? `<loteDistDFeInt><docZip NSU="9" schema="resNFe_v1.01.xsd">${gzipSync(xml).toString('base64')}</docZip></loteDistDFeInt>` : ''
        const response = Object.assign(new EventEmitter(), { statusCode: 200 })
        queueMicrotask(() => {
          callback(response)
          response.emit('data', Buffer.from(`<retDistDFeInt><cStat>${key ? 138 : 137}</cStat><xMotivo>Teste</xMotivo><ultNSU>9</ultNSU><maxNSU>9</maxNSU>${zipped}</retDistDFeInt>`))
          response.emit('end')
        })
        return request
      },
    })
  }) as typeof https.request)
  return { requests, documents, falhas, restaurar: () => transport.mock.restore() }
}
