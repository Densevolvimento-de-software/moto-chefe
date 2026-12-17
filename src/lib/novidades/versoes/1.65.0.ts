import type { NovidadeDaVersao } from '../tipos'

const novidade: NovidadeDaVersao = {
  versao: '1.65.0',
  data: '2026-12-16',
  novidades: [
    {
      titulo: 'Taxas por loja',
      texto: 'Na Precificação, quando o grupo tem mais de uma loja, um seletor mostra as taxas de cartão, débito, link e financiamento, o frete e o imposto de cada loja. A venda, a conferência do valor mínimo e a comissão estimada usam as taxas da loja da venda. Hoje cada loja continua com os valores que o grupo já tinha.',
    },
    {
      titulo: 'Preço mínimo por loja',
      texto: 'Os preços e o valor mínimo de cada modelo também ficam por loja, com o mesmo seletor. Cadastro, ativar e desativar, exclusão e planilha de preços valem para a loja escolhida. Loja nova copia os preços e as taxas de uma loja irmã.',
    },
    {
      titulo: 'Simulador com a loja escolhida',
      texto: 'O administrador escolhe a loja no Simulador e vê as taxas, o frete e os preços dela. Os demais perfis continuam vendo os da própria loja.',
    },
    {
      titulo: 'Aviso para grupos com várias lojas',
      texto: 'Em grupo com várias lojas, cada loja agora salva as suas taxas e os seus preços. Mudar o valor de uma loja não altera as outras.',
    },
  ],
}

export default novidade
