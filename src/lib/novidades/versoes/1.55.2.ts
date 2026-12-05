import type { NovidadeDaVersao } from '../tipos'

const novidade: NovidadeDaVersao = {
  versao: '1.55.2',
  data: '2026-12-05',
  correcoes: [
    {
      titulo: 'Saldo de banco em Bancos',
      texto: 'Contas de banco que antes apareciam com saldo indisponível passam a mostrar o saldo, com o dia e a hora da última atualização do banco.',
    },
  ],
}

export default novidade
