import { NextResponse } from 'next/server'

// Link público de avaliação com caminho a mais: 404 em texto, como o da placa inexistente. Sem login.
function naoEncontrado() {
  return new NextResponse('Não encontrado', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } })
}

export { naoEncontrado as GET, naoEncontrado as POST, naoEncontrado as PUT, naoEncontrado as PATCH, naoEncontrado as DELETE }
