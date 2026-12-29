import type { NovidadeDaVersao } from '../tipos'

const novidade: NovidadeDaVersao = {
  versao: '1.73.1',
  data: '2026-12-29',
  correcoes: [
    {
      titulo: 'Saldo das contas na tela Bancos',
      texto: 'Quando um banco demorava a responder, todas as contas podiam ficar sem saldo e o total zerado. Agora só a conta que não respondeu fica indisponível, e as outras mostram o saldo e entram no total.',
    },
  ],
}

export default novidade
