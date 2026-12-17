import type { NovidadeDaVersao } from '../tipos'

const novidade: NovidadeDaVersao = {
  versao: '1.67.1',
  data: '2026-12-17',
  correcoes: [
    {
      titulo: 'Tributação de saída aceita vírgula',
      texto: 'Em Notas fiscais, os percentuais da Tributação de saída agora podem ser digitados com vírgula, como 5,93. Antes a tela dava erro ao salvar.',
    },
  ],
}

export default novidade
