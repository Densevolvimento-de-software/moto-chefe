import type { NovidadeDaVersao } from '../tipos'

const novidade: NovidadeDaVersao = {
  versao: '1.69.0',
  data: '2026-12-21',
  novidades: [
    {
      titulo: 'Motivo Investimento nas despesas',
      texto: 'Ao marcar uma categoria de despesa como não operacional, agora dá para escolher o motivo "Investimento (consórcio, aplicação)". Essas saídas ficam fora das despesas operacionais e aparecem numa linha própria no DRE e no Financeiro.',
    },
  ],
  correcoes: [
    {
      titulo: 'Nota recusada de novo',
      texto: 'Quando uma nota corrigida volta recusada outra vez, a tela agora mostra o cadastro já corrigido, e o próximo envio não traz de volta os dados antigos.',
    },
  ],
}

export default novidade
