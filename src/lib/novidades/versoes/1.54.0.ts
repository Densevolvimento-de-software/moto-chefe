import type { NovidadeDaVersao } from '../tipos'

const novidade: NovidadeDaVersao = {
  versao: '1.54.0',
  data: '2026-12-04',
  correcoes: [
    {
      titulo: 'Entrada por XML com duas motos na mesma linha',
      texto: 'Quando a nota do fornecedor escreve duas motos na mesma linha das informações complementares, a Entrada por XML passa a ler todas as motos, cada uma com a sua cor. Antes, metade das motos ficava de fora.',
    },
  ],
}

export default novidade
