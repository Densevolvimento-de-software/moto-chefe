import { notFound } from 'next/navigation'

// Link de assinatura com caminho a mais: 404 da área pública, sem login.
export default function AssinarCoringa() {
  notFound()
}
