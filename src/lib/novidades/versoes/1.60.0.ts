import type { NovidadeDaVersao } from '../tipos'

const novidade: NovidadeDaVersao = {
  versao: '1.60.0',
  data: '2026-12-10',
  correcoes: [
    {
      titulo: 'Data e hora em horário de Brasília',
      texto: 'O histórico da moto, a aba de venda, a tela da OS e as impressões de OS, demanda e reserva passam a mostrar a hora de Brasília. Antes, algumas telas mostravam 3 horas a mais.',
    },
    {
      titulo: 'Previsão de entrega da OS',
      texto: 'A previsão de entrega digitada na OS passa a ser salva e mostrada no mesmo horário em todas as telas e na impressão. As previsões já cadastradas foram ajustadas.',
    },
  ],
}

export default novidade
