// Aviso de tela quando a Server Action não responde (rede, sessão, erro inesperado). Na produção o
// Next esconde a mensagem do erro lançado, então mostrar `e.message` exibia "React error #441" (#404).
export const FALHA_SEM_RESPOSTA = 'Não consegui salvar agora. Tente de novo.'
export const FALHA_SEM_CONEXAO = 'Sem conexão com a internet agora. Confira a conexão e tente de novo.'

/** O navegador lança TypeError quando a rede cai antes de chegar ao servidor; falha do servidor chega como Error. */
export function mensagemDeFalhaDeChamada(erro: unknown): string {
  return erro instanceof TypeError ? FALHA_SEM_CONEXAO : FALHA_SEM_RESPOSTA
}
