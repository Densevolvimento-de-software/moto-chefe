import type { NovidadeDaVersao } from '../tipos'

const novidade: NovidadeDaVersao = {
  versao: '1.72.0',
  data: '2026-12-23',
  novidades: [
    {
      titulo: 'Marcar todos os comunicados como lidos',
      texto: 'Quando houver mais de um comunicado não lido, a janela mostra o botão "Marcar todos como lidos". Um clique marca todos de uma vez.',
    },
    {
      titulo: 'Usuário novo começa sem comunicados antigos',
      texto: 'Quem é cadastrado agora recebe só os comunicados publicados a partir do próprio cadastro.',
    },
  ],
  correcoes: [
    {
      titulo: 'Janela de comunicados não trava mais',
      texto: 'Se a internet falhar ao clicar em LIDO, a janela mostra o erro e deixa tentar de novo.',
    },
  ],
}

export default novidade
