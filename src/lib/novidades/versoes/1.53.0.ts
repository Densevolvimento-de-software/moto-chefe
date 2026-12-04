import type { NovidadeDaVersao } from '../tipos'

const novidade: NovidadeDaVersao = {
  versao: '1.53.0',
  data: '2026-12-03',
  novidades: [
    {
      titulo: 'Imprimir o relatório de vendas',
      texto: 'Em Vendas, o botão "Imprimir relatório" mostra as vendas da tela, com os filtros que você escolheu, prontas para imprimir ou salvar em PDF.',
    },
    {
      titulo: 'Comissão no painel do vendedor',
      texto: 'Nas lojas em que a forma da comissão já foi escolhida, o painel do vendedor mostra a comissão do mês, a conta que chega nela e a comparação com o mesmo período do mês anterior.',
    },
  ],
  correcoes: [
    {
      titulo: 'Busca de venda de peças pelo número',
      texto: 'Buscar uma venda de peças pelo número voltou a encontrar a venda.',
    },
    {
      titulo: 'Comunicados em sequência',
      texto: 'Marcar como lido um comunicado quando há outros na fila não fecha mais a tela com erro.',
    },
  ],
}

export default novidade
