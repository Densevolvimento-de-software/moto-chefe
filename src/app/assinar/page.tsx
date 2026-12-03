import { notFound } from 'next/navigation'

// /assinar sem o token não é página: 404 da área pública, sem login.
export default function AssinarSemToken() {
  notFound()
}
