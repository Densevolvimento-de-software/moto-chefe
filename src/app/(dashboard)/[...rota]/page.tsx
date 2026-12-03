import { notFound } from 'next/navigation'

// Só cai aqui URL que nenhuma rota casa. Mostra a mesma página não encontrada das telas desligadas (com menu);
// sem isto, a URL inexistente mostra o 404 padrão do Next, sem menu, e revela que a rota desligada existe.
export default function RotaInexistente() {
  notFound()
}
