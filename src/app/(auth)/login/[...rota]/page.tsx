import { notFound } from 'next/navigation'

// /login com caminho a mais: 404 do login, sem mandar ao sistema.
export default function LoginCoringa() {
  notFound()
}
