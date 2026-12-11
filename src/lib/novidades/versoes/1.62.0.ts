import type { NovidadeDaVersao } from '../tipos'

const novidade: NovidadeDaVersao = {
  versao: '1.62.0',
  data: '2026-12-11',
  novidades: [
    {
      titulo: 'NF de devolução',
      texto: 'Na NF de venda autorizada há mais de 24 horas, o botão Devolver NF emite a nota de devolução pelo MOVA. Depois de autorizada, dá para baixar o PDF e o XML, e a NF de venda deixa de poder ser cancelada.',
    },
    {
      titulo: 'Contrato de bike e patinete',
      texto: 'Bike e patinete passam a usar o mesmo contrato de autopropelido. Se a sua empresa tinha contrato próprio de bike ou patinete, confira o texto em Contratos: o antigo fica só no histórico.',
    },
  ],
  correcoes: [
    {
      titulo: 'Mensagens nas telas de NF',
      texto: 'Quando algo dá errado ao emitir, consultar ou cancelar uma NF de venda, a tela mostra uma frase clara no lugar de um erro técnico. Se o acesso caiu, o MOVA leva direto para a tela certa.',
    },
  ],
}

export default novidade
