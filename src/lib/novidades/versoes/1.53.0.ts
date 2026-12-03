import type { NovidadeDaVersao } from '../tipos'

const novidade: NovidadeDaVersao = {
  versao: '1.53.0',
  data: '2026-12-03',
  novidades: [
    {
      titulo: 'Imprimir o relatório de vendas',
      texto: 'Em Vendas, o botão "Imprimir relatório" mostra as vendas da tela, com os filtros que você escolheu, prontas para imprimir ou salvar em PDF.',
    },
  ],
  correcoes: [
    {
      titulo: 'Busca de venda de peças pelo número',
      texto: 'Buscar uma venda de peças pelo número voltou a encontrar a venda.',
    },
  ],
}

export default novidade
