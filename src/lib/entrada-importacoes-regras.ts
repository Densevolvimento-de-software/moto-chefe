import { parseDataInput } from '@/lib/data-venda'

// Linha do histórico de entrada da loja. Loja de origem preenchida é moto movida de outro CNPJ do grupo.
export type LinhaDeEntrada = { data: string; nf: string; usuarioNome: string; lojaOrigemId: string | null }

export type Importacao = { nf: string; data: string; quemRegistrou: string; entradas: number; movidas: number }

const DIA_MS = 86_400_000
const instante = (iso: string) => Date.parse(iso)
// Lista e detalhe usam este critério: a contagem de movidas e o rótulo da situação não podem divergir.
const ehMovida = (l: { lojaOrigemId: string | null }) => l.lojaOrigemId !== null

/** Uma importação por NF. Data e quem registrou vêm da primeira gravação; mais recente primeiro. */
export function agruparImportacoes(linhas: readonly LinhaDeEntrada[]): Importacao[] {
  return [...Map.groupBy(linhas, l => l.nf)]
    .map(([nf, grupo]) => {
      const primeira = grupo.toSorted((a, b) => instante(a.data) - instante(b.data))[0]
      const movidas = grupo.filter(ehMovida).length
      return { nf, data: primeira.data, quemRegistrou: primeira.usuarioNome, entradas: grupo.length - movidas, movidas }
    })
    .toSorted((a, b) => instante(b.data) - instante(a.data))
}

/** Últimos 7 dias de Brasília: hoje e os 6 dias anteriores. `hoje` entra por parâmetro. */
export function periodoPadrao(hoje: string): { de: string; ate: string } {
  const meioDia = parseDataInput(hoje).getTime()
  return { de: new Date(meioDia - 6 * DIA_MS).toISOString().slice(0, 10), ate: hoje }
}

export type LinhaDeMoto = { chassi: string; modelo: string; lojaOrigemId: string | null }
export type MotoDaImportacao = { chassi: string; modelo: string; situacao: string }

const ROTULO_SITUACAO = { entrada: 'Entrada', movida: 'Movida de outro CNPJ' }

/** Motos de uma NF. A NF já vem filtrada do banco, com a mesma chave da lista (motos.notaFiscalEntrada). */
export function motosDaImportacao(linhas: readonly LinhaDeMoto[]): MotoDaImportacao[] {
  return linhas
    .map(l => ({ chassi: l.chassi, modelo: l.modelo, situacao: ehMovida(l) ? ROTULO_SITUACAO.movida : ROTULO_SITUACAO.entrada }))
    .toSorted((a, b) => a.chassi.localeCompare(b.chassi))
}
