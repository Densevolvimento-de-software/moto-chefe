import type { NovidadeDaVersao } from '../tipos'

const novidade: NovidadeDaVersao = {
  versao: '1.56.1',
  data: '2026-12-07',
  correcoes: [
    {
      titulo: 'Entrada por XML com modelos diferentes na mesma linha',
      texto: 'Quando a nota do fornecedor escreve motos de modelos diferentes na mesma linha das informações complementares, a Entrada por XML passa a separar cada moto pelo nome do modelo cadastrado. Antes, duas motos viravam uma e a entrada ficava com uma moto a menos.',
    },
  ],
}

export default novidade
