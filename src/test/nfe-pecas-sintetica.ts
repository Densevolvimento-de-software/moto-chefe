// Notas de peça SINTÉTICAS (#992): `<det>` com a mesma forma das notas reais de peça (mesmas tags, na
// mesma ordem; Simples com ICMSSN102 ou ICMSSN202 + CEST), mas com emitente, destinatário, chave, endereço,
// produtos e valores inventados. A nota real de cliente nunca entra no repo.

export type ItemSintetico = {
  codigo: string
  nome: string
  ncm: string
  /** Com CEST o item é ICMSSN202 (substituição tributária); sem, ICMSSN102. */
  cest?: string
  cfop: string
  origem: string
  quantidade?: string
  valor: string
}

function det(n: number, i: ItemSintetico): string {
  const qtd = i.quantidade ?? '1.0000'
  const icms = i.cest
    ? `<ICMSSN202><orig>${i.origem}</orig><CSOSN>202</CSOSN><modBCST>4</modBCST><pMVAST>71.7800</pMVAST><vBCST>300.00</vBCST><pICMSST>18.0000</pICMSST><vICMSST>40.00</vICMSST></ICMSSN202>`
    : `<ICMSSN102><orig>${i.origem}</orig><CSOSN>102</CSOSN></ICMSSN102>`
  return (
    `<det nItem="${n}"><prod><cProd>${i.codigo}</cProd><cEAN>SEM GTIN</cEAN><xProd>${i.nome}</xProd><NCM>${i.ncm}</NCM>` +
    (i.cest ? `<CEST>${i.cest}</CEST>` : '') +
    `<CFOP>${i.cfop}</CFOP><uCom>PC</uCom><qCom>${qtd}</qCom><vUnCom>${i.valor}</vUnCom><vProd>${i.valor}</vProd>` +
    `<cEANTrib>SEM GTIN</cEANTrib><uTrib>PC</uTrib><qTrib>${qtd}</qTrib><vUnTrib>${i.valor}</vUnTrib><indTot>1</indTot></prod>` +
    `<imposto><ICMS>${icms}</ICMS>` +
    '<PIS><PISOutr><CST>99</CST><vBC>0</vBC><pPIS>0</pPIS><vPIS>0</vPIS></PISOutr></PIS>' +
    '<COFINS><COFINSOutr><CST>99</CST><vBC>0</vBC><pCOFINS>0</pCOFINS><vCOFINS>0</vCOFINS></COFINSOutr></COFINS></imposto></det>'
  )
}

const CNPJ_EMITENTE = '11222333000181'
const CNPJ_DESTINATARIO = '33333333000191'

function nota(numero: string, itens: ItemSintetico[]): string {
  // cUF, AAMM, CNPJ do emitente, modelo, série, número, tipo de emissão, código e dígito: 44 posições inventadas.
  const chave = `332611${CNPJ_EMITENTE}55001${numero.padStart(9, '0')}1000000010`
  return (
    '<nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe"><NFe xmlns="http://www.portalfiscal.inf.br/nfe">' +
    `<infNFe versao="4.00" Id="NFe${chave}"><ide><cUF>33</cUF><natOp>VENDA</natOp><mod>55</mod><serie>1</serie><nNF>${numero}</nNF></ide>` +
    `<emit><CNPJ>${CNPJ_EMITENTE}</CNPJ><xNome>FORNECEDOR SINTETICO LTDA</xNome><IE>111111111111</IE><CRT>1</CRT></emit>` +
    `<dest><CNPJ>${CNPJ_DESTINATARIO}</CNPJ><xNome>LOJA SINTETICA LTDA</xNome><indIEDest>1</indIEDest><IE>222222222222</IE></dest>` +
    itens.map((i, k) => det(k + 1, i)).join('') +
    '<infAdic><infCpl>NOTA SINTETICA</infCpl></infAdic></infNFe></NFe>' +
    `<protNFe versao="4.00"><infProt><chNFe>${chave}</chNFe><nProt>000000000000000</nProt><cStat>100</cStat></infProt></protNFe></nfeProc>`
  )
}

/** Venda com ST (ICMSSN202): CEST em todos os itens, um por item. */
export const NOTA_PECAS_COM_CEST = nota('1001', [
  { codigo: 'P-100', nome: 'PECA SINTETICA A', ncm: '87141000', cest: '0107600', cfop: '6404', origem: '2', quantidade: '2.0000', valor: '42.50' },
  { codigo: 'P-200', nome: 'PECA SINTETICA B', ncm: '87149900', cest: '0107700', cfop: '6404', origem: '2', valor: '185.00' },
])

/** Venda sem ST (ICMSSN102): a nota não traz CEST, e a origem muda de item para item. */
export const NOTA_PECAS_SEM_CEST = nota('1002', [
  { codigo: 'P-300', nome: 'PECA SINTETICA C', ncm: '87141000', cfop: '6102', origem: '2', valor: '99.00' },
  { codigo: 'P-400', nome: 'PECA SINTETICA D', ncm: '87141000', cfop: '6102', origem: '1', valor: '16.80' },
])

/** Remessa (bonificação 6910 e garantia 6949): mesmos campos fiscais da venda. */
export const NOTA_PECAS_REMESSA = nota('1003', [
  { codigo: 'P-500', nome: 'PECA SINTETICA E', ncm: '87141000', cest: '0107600', cfop: '6910', origem: '2', valor: '188.40' },
  { codigo: 'P-600', nome: 'PECA SINTETICA F', ncm: '87141000', cfop: '6949', origem: '2', valor: '77.00' },
])

/** Compra (6102) e bonificação (6910) na mesma nota: o custo só se aplica ao item da compra. */
export const NOTA_PECAS_MISTA = nota('1004', [
  { codigo: 'P-700', nome: 'PECA SINTETICA G', ncm: '87141000', cfop: '6102', origem: '2', valor: '120.00' },
  { codigo: 'P-800', nome: 'PECA SINTETICA H', ncm: '87141000', cfop: '6910', origem: '2', valor: '60.00' },
])
