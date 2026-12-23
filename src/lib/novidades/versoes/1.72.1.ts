import type { NovidadeDaVersao } from '../tipos'

const novidade: NovidadeDaVersao = {
  versao: '1.72.1',
  data: '2026-12-23',
  correcoes: [
    {
      titulo: 'Renomear categoria leva os lançamentos junto',
      texto: 'Ao renomear uma categoria de despesa ou de caixa, os lançamentos que usavam o nome antigo passam a usar o novo. Assim, o que não é despesa operacional continua fora do total.',
    },
    {
      titulo: 'Categoria escrita de outro jeito',
      texto: 'Diferença de maiúsculas ou de espaços no nome da categoria não muda mais se o lançamento conta como despesa operacional.',
    },
    {
      titulo: 'Totais separados em Despesas',
      texto: 'No fim da lista de Lançamentos aparecem o total operacional e, à parte, o não operacional, seguindo os filtros.',
    },
  ],
}

export default novidade
