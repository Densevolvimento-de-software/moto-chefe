import { respostaApiNaoEncontrada } from '@/lib/api-nao-encontrada'

// /api sem rota: sem isto, o catch-all do sistema mandaria ao login.
export { respostaApiNaoEncontrada as GET, respostaApiNaoEncontrada as POST, respostaApiNaoEncontrada as PUT, respostaApiNaoEncontrada as PATCH, respostaApiNaoEncontrada as DELETE }
