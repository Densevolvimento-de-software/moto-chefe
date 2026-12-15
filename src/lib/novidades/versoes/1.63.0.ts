import type { NovidadeDaVersao } from '../tipos'

const novidade: NovidadeDaVersao = {
  versao: '1.63.0',
  data: '2026-12-15',
  novidades: [
    {
      titulo: 'Cancelar venda com NF devolvida',
      texto: 'Quando a NF de venda emitida pelo MOVA já tem a devolução autorizada pela SEFAZ, a venda pode ser cancelada pelo botão Cancelar venda, inclusive pelo auxiliar administrativo.',
    },
  ],
  correcoes: [
    {
      titulo: 'NF de saída no celular com letra grande',
      texto: 'No celular, a janela da NF de saída abre em tela cheia, como a emissão. Com o texto aumentado, os botões quebram a linha e nada rola para o lado.',
    },
    {
      titulo: 'Descartar carta de correção pendente',
      texto: 'A carta de correção pendente que não chegou a ser enviada volta a poder ser descartada, e a próxima carta pode ser emitida.',
    },
    {
      titulo: 'Mensagens no rascunho do Bling',
      texto: 'Quando algo dá errado ao gerar o rascunho da NF no Bling, a tela mostra uma frase clara no lugar de um erro técnico.',
    },
  ],
}

export default novidade
