import type { NovidadeDaVersao } from '../tipos'

const novidade: NovidadeDaVersao = {
  versao: '1.59.0',
  data: '2026-12-09',
  correcoes: [
    {
      titulo: 'Via assinada em papel',
      texto: 'A foto da via assinada em papel passa a ser reduzida antes do envio, e o anexo deixa de falhar com arquivo grande. PDF acima de 4 MB mostra um aviso antes de enviar.',
    },
    {
      titulo: 'Comprovante no caixa',
      texto: 'No lançamento do caixa, a foto do comprovante passa a ser reduzida antes do envio. PDF acima de 4 MB mostra um aviso, e o que já foi digitado no formulário não se perde.',
    },
  ],
}

export default novidade
