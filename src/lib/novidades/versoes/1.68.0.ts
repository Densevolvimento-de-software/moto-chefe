import type { NovidadeDaVersao } from '../tipos'

const novidade: NovidadeDaVersao = {
  versao: '1.68.0',
  data: '2026-12-18',
  novidades: [
    {
      titulo: 'Observação nas contas a pagar',
      texto: 'A observação digitada no cadastro da conta, como quem recebe ou a chave PIX, agora aparece na lista do mês, inclusive nas atrasadas, e na lista de contas cadastradas.',
    },
    {
      titulo: 'Observação e busca nas saídas do banco',
      texto: 'Em Despesas, na aba Importar do Banco, dá para escrever uma observação ao lançar uma saída, como a parcela de um consórcio. Um campo de busca acha as saídas pelo favorecido, pela descrição, pela observação ou pela categoria.',
    },
  ],
}

export default novidade
