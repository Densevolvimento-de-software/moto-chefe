import type { NovidadeDaVersao } from '../tipos'

const novidade: NovidadeDaVersao = {
  versao: '1.67.0',
  data: '2026-12-17',
  correcoes: [
    {
      titulo: 'Financeiro com filtro de loja',
      texto: 'Com uma loja escolhida no filtro, o rateio da despesa geral e a tabela de resultado por loja agora mostram os mesmos valores da visão sem filtro.',
    },
    {
      titulo: 'Precificação abre sempre',
      texto: 'Quem não é administrador e tem a Precificação liberada não vê mais erro ao abrir a tela quando a sua loja está desativada. Agora aparece um aviso explicando o motivo.',
    },
  ],
}

export default novidade
