import type { NovidadeDaVersao } from '../tipos'

const novidade: NovidadeDaVersao = {
  versao: '1.70.0',
  data: '2026-12-22',
  novidades: [
    {
      titulo: 'Peças: NCM, CEST e origem vêm da nota',
      texto: 'Na entrada de peças por XML, o NCM, o CEST e a origem de cada item passam a ficar gravados na peça. No lápis da peça dá para conferir e corrigir o NCM e o CEST.',
    },
    {
      titulo: 'Preço de venda na conferência da entrada',
      texto: 'Quem edita o catálogo de peças pode ajustar o preço de venda de qualquer peça na conferência da entrada, não só da peça nova.',
    },
  ],
  correcoes: [
    {
      titulo: 'Nota de remessa não muda o custo da peça',
      texto: 'Nota de remessa, como garantia ou bonificação, sobe o saldo da peça e mantém o custo que ela já tinha.',
    },
  ],
}

export default novidade
