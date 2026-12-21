import type { NovidadeDaVersao } from '../tipos'

const novidade: NovidadeDaVersao = {
  versao: '1.68.2',
  data: '2026-12-21',
  correcoes: [
    {
      titulo: 'Relatório da Rede: vendas já recebidas entram na Conciliação',
      texto: 'Quando a Rede ainda marcava como agendada uma venda que já tinha caído na conta, o relatório de pagamentos deixava essa venda de fora sem avisar. Agora ela entra na Conciliação. As vendas que ainda não caíram continuam de fora, e a tela diz quantas são.',
    },
  ],
}

export default novidade
