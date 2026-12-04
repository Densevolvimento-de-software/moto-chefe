// Aviso de tela quando a Server Action não responde (rede, sessão, erro inesperado). Na produção o
// Next esconde a mensagem do erro lançado, então mostrar `e.message` exibia "React error #441" (#404).
export const FALHA_SEM_RESPOSTA = 'Não consegui salvar agora. Tente de novo.'
// O fetch lança TypeError quando a chamada não recebe resposta do servidor, por qualquer causa: sem rede, domínio
// sem resposta, conexão caída depois do envio (a ação pode ter gravado) e também bug de cliente. Por isso a frase
// não afirma causa nem resultado. Erro que o servidor devolve chega como Error e cai em FALHA_SEM_RESPOSTA.
export const FALHA_DE_REDE = 'Não deu para confirmar se salvou. Recarregue a tela para conferir.'

export function mensagemDeFalhaDeChamada(erro: unknown): string {
  return erro instanceof TypeError ? FALHA_DE_REDE : FALHA_SEM_RESPOSTA
}
