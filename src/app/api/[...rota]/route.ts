import { respostaApiNaoEncontrada } from '@/lib/api-nao-encontrada'

// Qualquer caminho de API que nenhuma rota casa. Mais específico que o catch-all do sistema, que mandaria ao login.
export { respostaApiNaoEncontrada as GET, respostaApiNaoEncontrada as POST, respostaApiNaoEncontrada as PUT, respostaApiNaoEncontrada as PATCH, respostaApiNaoEncontrada as DELETE }
