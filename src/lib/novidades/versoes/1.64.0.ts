import type { NovidadeDaVersao } from '../tipos'

const novidade: NovidadeDaVersao = {
  versao: '1.64.0',
  data: '2026-12-16',
  novidades: [
    {
      titulo: 'Entrada por XML confere o CNPJ da nota',
      texto: 'A moto nova só entra se a nota foi emitida para o CNPJ do grupo da loja em que você está dando a entrada. Se a compra saiu no CNPJ de outro grupo da rede, dê a entrada no grupo que comprou e depois transfira a moto para a sua loja. As motos que já estão no estoque não mudam.',
    },
    {
      titulo: 'DRE por loja',
      texto: 'A DRE ganhou um filtro de loja, que vale para o mês, para a Evolução de 12 meses e para a impressão.',
    },
    {
      titulo: 'Mensalidade atrasada para só a loja que atrasou',
      texto: 'O atraso de uma loja não para mais quem trabalha nas outras lojas do grupo.',
    },
    {
      titulo: 'Notas fiscais em um painel só',
      texto: 'Em Configuração, Notas fiscais mostra se cada CNPJ está pronto para emitir. Certificado, tributação e logo ficam no mesmo painel.',
    },
    {
      titulo: 'Tela Lojas para os sócios',
      texto: 'O sócio agora consulta as lojas que enxerga, com o CNPJ de cada uma.',
    },
  ],
  correcoes: [
    {
      titulo: 'Recusa da emissão mais clara',
      texto: 'Quando falta algo para emitir a NF, a mensagem diz qual CNPJ não está pronto e o que falta.',
    },
    {
      titulo: 'Emissão de NF no celular com letra grande',
      texto: 'Os botões da emissão quebram a linha no lugar de serem cortados, e o valor da nota continua visível.',
    },
  ],
}

export default novidade
