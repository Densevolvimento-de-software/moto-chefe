// Aviso de tela quando a Server Action não responde (rede, sessão, erro inesperado). Na produção o
// Next esconde a mensagem do erro lançado, então mostrar `e.message` exibia "React error #441" (#404).
export const FALHA_SEM_RESPOSTA = 'Não consegui salvar agora. Tente de novo.'
export const FALHA_SEM_CONEXAO = 'Sem conexão com a internet agora. Confira a conexão e tente de novo.'

// Critério: o fetch lança TypeError quando a chamada não chega ao servidor. Um TypeError de bug no cliente também
// cai na frase de conexão: o limite é aceito, porque a frase só manda conferir a conexão e tentar de novo.
export function mensagemDeFalhaDeChamada(erro: unknown): string {
  return erro instanceof TypeError ? FALHA_SEM_CONEXAO : FALHA_SEM_RESPOSTA
}
