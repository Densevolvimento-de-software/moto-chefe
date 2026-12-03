import { notFound } from 'next/navigation'

// Caminho de adesão que não existe: 404 da área pública, sem login.
export default function AdesaoCoringa() {
  notFound()
}
