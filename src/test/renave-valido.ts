import type { DadosRenave } from '@/lib/notagateway/veiculo'

/** RENAVE que passa em validarRenave: o veículo de um ciclomotor válido, para os testes que precisam dele. */
export const RENAVE_VALIDO: DadosRenave = {
  chassi: '9c2abc12345678901',
  tipoOperacao: 'VendaConcessionaria',
  corCodigo: '11',
  corDescricao: 'preta',
  corDenatran: 'Preta',
  potenciaMotor: '1,36', unidadePotencia: 'CV',
  cilindradas: '0',
  pesoLiquido: '0,0850',
  pesoBruto: '0,2350',
  numeroSerie: '45678901',
  tipoCombustivel: '07',
  numeroMotor: 'mt2026x01',
  capacidadeMaximaTracao: '0,2350',
  distanciaEixos: '1300',
  anoModelo: '2027',
  anoFabricacao: '2026',
  tipoPintura: 's',
  tipoVeiculo: '02',
  especie: 'Passageiro',
  condicaoVin: 'Normal',
  condicao: 'Acabado',
  codigoMarcaModelo: '012345',
  lotacao: '2',
  restricao: 'NaoHa',
}
