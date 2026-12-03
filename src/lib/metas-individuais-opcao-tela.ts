// Regras da tela Metas individuais (#441): o que cada linha de grupo mostra e o texto da confirmação.
// Sem banco: a lista vem de metas-individuais-opcao-banco.ts.

export type GrupoNaTela = { id: string; nome: string; contaNome: string; ligada: boolean }

export type LinhaDoGrupo = {
  id: string
  nome: string
  conta: string
  ligada: boolean
  situacao: 'Ligada' | 'Desligada'
  acao: 'Desligar' | 'Ligar'
}

export function linhaDoGrupo(g: GrupoNaTela): LinhaDoGrupo {
  return {
    id: g.id,
    nome: g.nome,
    conta: g.contaNome,
    ligada: g.ligada,
    situacao: g.ligada ? 'Ligada' : 'Desligada',
    acao: g.ligada ? 'Desligar' : 'Ligar',
  }
}

export function textoDaConfirmacao(ligar: boolean, nomeDoGrupo: string) {
  if (ligar) {
    return {
      titulo: 'Ligar metas individuais?',
      texto: `Ligar as metas individuais no grupo ${nomeDoGrupo}. Vale na hora para os vendedores do grupo.`,
      rotuloEnviar: 'Ligar',
    }
  }
  return {
    titulo: 'Desligar metas individuais?',
    texto: `Desligar as metas individuais no grupo ${nomeDoGrupo}. O card some do painel dos vendedores do grupo, e as metas cadastradas ficam guardadas.`,
    rotuloEnviar: 'Desligar',
  }
}
