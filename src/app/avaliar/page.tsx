import { notFound } from 'next/navigation'

// /avaliar sem o código da placa: 404 da área pública, sem login.
export default function AvaliarSemCodigo() {
  notFound()
}
