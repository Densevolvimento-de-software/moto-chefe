import { NextResponse } from 'next/server'

// Mesmo formato das rotas de API que existem e não acham o recurso: a API não cai no login nem na tela do sistema.
export function respostaApiNaoEncontrada() {
  return NextResponse.json({ error: 'Não encontrada' }, { status: 404 })
}
