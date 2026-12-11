import type { NovidadeDaVersao } from '../tipos'

const novidade: NovidadeDaVersao = {
  versao: '1.62.2',
  data: '2026-12-11',
  correcoes: [
    {
      titulo: 'Mensagens na carta de correção',
      texto: 'Quando algo dá errado ao emitir ou consultar uma carta de correção, a tela mostra uma frase clara no lugar de um erro técnico. Se o acesso caiu, o MOVA leva direto para a tela de login.',
    },
    {
      titulo: 'NF de devolução no celular com letra grande',
      texto: 'Com o texto do celular aumentado, a janela da NF de devolução cabe na tela e os botões quebram a linha, sem rolar para o lado.',
    },
    {
      titulo: 'Data da venda na ficha da moto',
      texto: 'Na aba Dados da Venda da moto, a data da venda e a do pedido mostram só o dia, sem uma hora que não foi registrada.',
    },
  ],
}

export default novidade
