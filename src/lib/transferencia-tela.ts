import { dataEHoraBrt, diaBrt } from '@/lib/data-venda'
import { formatarCpfCnpj } from '@/lib/documento'
import { nomeDoEmitente } from '@/lib/orcamento-pecas'

// Lista única: o tipo e o rótulo do status no card, as opções do filtro e o comprovante saem daqui.
export const STATUS_TRANSFERENCIA = [
  { value: 'pendente', label: 'Pendente' },
  { value: 'aceita',   label: 'Aceita' },
  { value: 'recusada', label: 'Recusada' },
] as const

export type StatusTransferencia = typeof STATUS_TRANSFERENCIA[number]['value']

export function rotuloStatusTransferencia(status: string): string {
  return STATUS_TRANSFERENCIA.find(s => s.value === status)?.label ?? status
}

export type TransferenciaParaComprovante = {
  status: string
  dataSolicitacao: Date
  dataResposta: Date | null
  observacao: string | null
  modelo: string
  cor: string | null
  chassi: string
  motor: string | null
  lojaOrigemNome: string
  lojaDestinoNome: string
  solicitadoPorNome: string
  respondidoPorNome: string | null
  /** Empresa da loja de origem: o grupo (nome), e o CNPJ da loja (nulo no CD). */
  empresaNome: string
  empresaRazaoSocial: string | null
  empresaCnpj: string | null
  /** Empresa da loja de destino, para a origem em CD (#627, D3). */
  destinoEmpresaNome: string | null
  destinoEmpresaRazaoSocial: string | null
  destinoEmpresaCnpj: string | null
}

type EmpresaDaLoja = { grupoNome: string | null; razaoSocial: string | null; cnpj: string | null }

/**
 * Empresa do comprovante (#627, D3 = d): a da loja de origem; se ela é CD, a da loja de destino; se os dois são CD,
 * o nome do grupo da origem e nenhum CNPJ (sem a linha de CNPJ).
 */
export function empresaDaTransferencia(origem: EmpresaDaLoja, destino: EmpresaDaLoja): { nome: string; cnpj: string | null } {
  if (origem.cnpj) return { nome: nomeDoEmitente({ razaoSocial: origem.razaoSocial, nome: origem.grupoNome ?? '' }), cnpj: origem.cnpj }
  if (destino.cnpj) return { nome: nomeDoEmitente({ razaoSocial: destino.razaoSocial, nome: destino.grupoNome ?? '' }), cnpj: destino.cnpj }
  return { nome: origem.grupoNome ?? '', cnpj: null }
}

export type ComprovanteTransferencia = {
  empresa: string
  cnpj: string | null
  data: string
  status: string
  moto: string
  origem: string
  destino: string
  solicitado: string
  resposta: { rotulo: 'Aprovado por' | 'Recusado por'; texto: string } | null
  observacao: string | null
}

const quemEQuando = (nome: string, quando: Date) => `${nome} · ${dataEHoraBrt(quando.toISOString())}`

function respostaDa(t: TransferenciaParaComprovante): ComprovanteTransferencia['resposta'] {
  if (t.status === 'pendente' || !t.respondidoPorNome || !t.dataResposta) return null
  return {
    rotulo: t.status === 'aceita' ? 'Aprovado por' : 'Recusado por',
    texto: quemEQuando(t.respondidoPorNome, t.dataResposta),
  }
}

export function comprovanteDaTransferencia(t: TransferenciaParaComprovante): ComprovanteTransferencia {
  const moto = [t.modelo, t.cor, `chassi ${t.chassi}`, t.motor && `motor ${t.motor}`].filter(Boolean).join(' · ')
  const empresa = empresaDaTransferencia(
    { grupoNome: t.empresaNome, razaoSocial: t.empresaRazaoSocial, cnpj: t.empresaCnpj },
    { grupoNome: t.destinoEmpresaNome, razaoSocial: t.destinoEmpresaRazaoSocial, cnpj: t.destinoEmpresaCnpj },
  )
  return {
    empresa: empresa.nome,
    cnpj: empresa.cnpj ? formatarCpfCnpj(empresa.cnpj) : null,
    data: diaBrt(t.dataSolicitacao.toISOString()),
    status: rotuloStatusTransferencia(t.status),
    moto,
    origem: t.lojaOrigemNome,
    destino: t.lojaDestinoNome,
    solicitado: quemEQuando(t.solicitadoPorNome, t.dataSolicitacao),
    resposta: respostaDa(t),
    observacao: t.observacao?.trim() || null,
  }
}
