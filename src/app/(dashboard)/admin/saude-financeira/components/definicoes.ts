// Textos da Saúde financeira (#971): cada número da Visão geral tem a definição aqui, e é esta lista que alimenta o "?" ao lado do
// número e as Observações metodológicas (fonte única: o "?" e a nota não divergem).
export const DEFINICOES = {
  mrrNominal: {
    nome: 'MRR nominal atual',
    texto: 'Soma do valor mensal da ficha das lojas que já entraram em cobrança. O recebimento pode estar em aberto.',
  },
  mrrPotencial: {
    nome: 'MRR potencial',
    texto: 'MRR nominal mais o valor mensal da ficha das lojas pendentes, se todas forem regularizadas. A contagem de lojas soma as com cobrança gerada e as pendentes com valor na ficha. Pendente sem valor na ficha fica de fora do valor e da contagem.',
  },
  unidades: {
    nome: 'Unidades em operação',
    texto: 'Lojas ativas e CDs ativos, de grupos ativos, incluindo as isentas.',
  },
  arrNominal: {
    nome: 'ARR nominal atual',
    texto: 'MRR nominal atual multiplicado por doze. É uma taxa anualizada.',
  },
  arrPotencial: {
    nome: 'ARR potencial',
    texto: 'MRR potencial multiplicado por doze. É uma taxa anualizada.',
  },
  monetizacao: {
    nome: 'Monetização atual',
    texto: 'Lojas com cobrança gerada sobre as unidades em operação.',
  },
  monetizacaoPotencial: {
    nome: 'Monetização potencial',
    texto: 'Lojas com cobrança gerada mais as pendentes com valor na ficha, sobre as unidades em operação. Pendente sem valor na ficha fica de fora, por isso pode ser menor que a soma das fatias "com cobrança" e "pendentes" da rosca.',
  },
  mrrAdicional: {
    nome: 'MRR adicional potencial',
    texto: 'Valor mensal da ficha das lojas pendentes que têm valor: o que a regularização acrescenta ao MRR nominal.',
  },
  adesoesPendentes: {
    nome: 'Adesões pendentes',
    texto: 'Adesões abertas das lojas que pagam mensalidade (lojas ativas, de grupo ativo, não isento e com o primeiro acesso feito) mais a taxa de implantação da ficha das lojas pendentes que ainda não têm mensalidade nem adesão. Adesão de CD, de grupo isento, de grupo sem o primeiro acesso e de loja desativada ou de grupo inativo fica de fora. Taxa zero na ficha é isenção e não soma.',
  },
  potencialNoMes: {
    nome: 'Potencial no mês da regularização',
    texto: 'MRR potencial mais as adesões pendentes, em valores brutos (mensalidades e taxas pontuais).',
  },
} as const satisfies Record<string, { nome: string; texto: string }>

/** O que a tela não define em nenhum número só: a regra de cada classe de loja e o que ficou de fora. */
export const NOTAS_METODOLOGICAS = [
  'Com cobrança gerada: lojas elegíveis que já tiveram alguma mensalidade não cancelada, de qualquer mês. Isentas: lojas de grupo isento e o CD. Pendentes de cobrança: as demais, ainda sem a primeira cobrança, sem ficha, sem valor na ficha ou sem o primeiro acesso.',
  'O valor vem da ficha de cada loja, não da cobrança do mês. Se a ficha mudou depois de a cobrança ser gerada, a tabela abaixo pode divergir.',
  'Valores brutos: mensalidades e taxas, sem multa, juros nem desconto.',
  'Esta tela mostra a situação de hoje. A evolução ao longo do tempo, com a data de entrada de cada loja, não é mostrada nesta versão.',
] as const

/** Os números do Simulador (#977), com o "?" ao lado de cada um. Separados dos da Visão geral para as Observações dela não listá-los. */
export const DEFINICOES_DA_PROJECAO = {
  receitaBruta: {
    nome: 'Receita bruta acumulada',
    texto: 'Mensalidades de todos os meses do período mais as taxas de adesão das lojas novas, em valores brutos.',
  },
  unidades: {
    nome: 'Total de unidades',
    texto: 'Unidades de hoje, menos os cancelamentos, mais as lojas novas de cada mês. Inclui as isentas.',
  },
  pagantes: {
    nome: 'Lojas pagantes no último mês',
    texto: 'Lojas que pagam a mensalidade no último mês: a base regularizada e as lojas novas que já cumpriram o primeiro mês, descontados os cancelamentos. Pode ter fração, porque é uma média esperada.',
  },
  mrr: {
    nome: 'MRR final',
    texto: 'Receita mensal recorrente do último mês: a base pelo valor da ficha de cada loja mais as lojas novas pela mensalidade informada.',
  },
  arr: {
    nome: 'ARR final',
    texto: 'MRR final multiplicado por doze. É uma taxa anualizada.',
  },
  recorrente: {
    nome: 'Receita recorrente acumulada',
    texto: 'Soma das mensalidades de todos os meses do período.',
  },
  adesoes: {
    nome: 'Receita pontual de adesões',
    texto: 'Taxa de adesão das lojas novas que não são isentas, cobrada uma vez, no mês da entrada.',
  },
} as const satisfies Record<string, { nome: string; texto: string }>

/** Como a conta do Simulador funciona, para quem quer conferir o resultado. */
export const COMO_O_SIMULADOR_CALCULA = [
  'O modelo parte da posição de hoje: as lojas com cobrança mais as pendentes com valor na ficha, que passam a pagar no primeiro mês, cada uma pelo valor da própria ficha. Adesões anteriores ficam fora da simulação.',
  'A cada mês, o cancelamento reduz as unidades e a base que paga, antes da cobrança. As lojas novas entram depois e pagam a primeira mensalidade no mês seguinte, pelo preço informado.',
  'A isenção simulada dispensa mensalidade e adesão das lojas novas isentas. As demais geram a taxa de adesão uma vez, na entrada.',
  'O MRR final usa as lojas que pagam no último mês. O ARR final equivale a doze vezes esse MRR. A receita bruta soma as mensalidades de cada mês e as taxas de entrada do período.',
  'Entradas e cancelamentos admitem frações, como médias esperadas. O cálculo guarda a precisão e só a exibição arredonda.',
] as const
