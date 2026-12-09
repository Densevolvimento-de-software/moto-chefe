import type { NovidadeDaVersao } from '../tipos'

const novidade: NovidadeDaVersao = {
  versao: '1.58.1',
  data: '2026-12-09',
  novidades: [
    {
      titulo: 'Entrada por XML: moto de outro CNPJ do grupo',
      texto: 'Quando a nota de compra traz uma moto já cadastrada em outro CNPJ do grupo, a Entrada por XML move essa moto para a loja que comprou, sem cadastrar o chassi de novo. O histórico da moto registra a movimentação.',
    },
    {
      titulo: 'Orçamento de peças',
      texto: 'Em Peças, quem vende peça monta o orçamento com as peças e os preços, e o MOVA salva o orçamento com número próprio e gera a folha para imprimir.',
    },
  ],
}

export default novidade
