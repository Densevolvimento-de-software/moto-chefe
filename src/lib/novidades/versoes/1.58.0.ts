import type { NovidadeDaVersao } from '../tipos'

const novidade: NovidadeDaVersao = {
  versao: '1.58.0',
  data: '2026-12-09',
  novidades: [
    {
      titulo: 'PIX recebido: transação interna',
      texto: 'Quem pode marcar um PIX recebido ganha a opção "Transação interna" para transferências entre contas do próprio grupo. Ela não vira venda e não pede número de NF, OS, pedido ou PA.',
    },
    {
      titulo: 'Importações na Entrada',
      texto: 'A Entrada ganha a aba Importações, com as notas fiscais que a loja importou em um período e as motos de cada nota. O período pode ser impresso.',
    },
  ],
  correcoes: [
    {
      titulo: 'Entrada por XML: chassi e motor',
      texto: 'A Entrada por XML passa a ler o chassi e o motor quando a nota do fornecedor traz esses dados com rótulo.',
    },
  ],
}

export default novidade
