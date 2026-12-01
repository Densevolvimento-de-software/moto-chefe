import type { EntradaCartaPdf } from '@/lib/notagateway/carta-pdf-dados'

// Tudo sintético: chave, CNPJs, nomes e endereços inventados.
// Chave: UF 35, AAMM 2610, CNPJ, modelo 55, série 001, número 123, tpEmis 1, cNF, DV.
export const CHAVE = '35261011111111000191550010000001231123456780'

export const XML = `<retEnvEvento xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00">
  <idLote>00000009</idLote><tpAmb>2</tpAmb><cOrgao>35</cOrgao><cStat>128</cStat>
  <retEvento versao="1.00"><infEvento>
    <tpAmb>2</tpAmb><cOrgao>35</cOrgao><cStat>135</cStat><xMotivo>Evento registrado e vinculado a NF-e</xMotivo>
    <chNFe>${CHAVE}</chNFe><tpEvento>110110</tpEvento><xEvento>Carta de Correcao</xEvento>
    <nSeqEvento>2</nSeqEvento><dhRegEvento>2026-11-30T16:09:53-03:00</dhRegEvento><nProt>135260000000001</nProt>
  </infEvento></retEvento>
</retEnvEvento>`

export const entrada: EntradaCartaPdf = {
  xml: XML,
  carta: {
    numero: 2, correcao: 'O modelo correto da moto é XYZ-2000.', condicoesUso: 'Condições da NG.',
    chaveAcesso: CHAVE, protocolo: '135260000000001', ambiente: 'Homologacao', dataEvento: '2026-11-30T19:09:00Z',
  },
  emitente: {
    razaoSocial: 'EMITENTE TESTE LTDA', cnpj: '11111111000191', inscricaoEstadual: '123456789',
    logradouro: 'Rua Um', numero: '10', complemento: 'Sala 2', bairro: 'Centro', cep: '37550000',
    cidade: 'Pouso Alegre', uf: 'MG', telefone: '3532220000', email: null,
  },
  destinatario: {
    nome: 'COMPRADOR TESTE', cpfCnpj: '12345678909', telefone: '35999990000', inscricaoEstadual: '987654321',
    endereco: { logradouro: 'Rua Dois', numero: '20', complemento: '', bairro: 'Jardim', cep: '37500000', cidade: 'Itajubá', uf: 'MG' },
  },
}
