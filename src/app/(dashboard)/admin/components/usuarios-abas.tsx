import Link from 'next/link'
import { cn } from '@/lib/utils'
import { podeVerContas, podeVerDados, type UsuarioServidor } from '@/lib/navegacao-servidor'

// Cabeçalho comum das duas áreas de Usuários: links para as rotas existentes, sem buscar dado de nenhuma.
const ABAS = [
  { chave: 'contas', href: '/admin/usuarios', label: 'Contas de acesso', pode: podeVerContas },
  { chave: 'dados', href: '/admin/dados-funcionarios', label: 'Dados dos funcionários', pode: podeVerDados },
] as const

export function UsuariosAbas({ ativa, usuario }: { ativa: 'contas' | 'dados'; usuario: UsuarioServidor }) {
  const abas = ABAS.filter(a => a.pode(usuario))
  // Com uma área só, o item do menu já leva direto a ela: sem abas.
  if (abas.length < 2) return null
  return (
    <nav aria-label="Áreas de Usuários" className="flex flex-wrap gap-1 border-b">
      {abas.map(a => (
        <Link
          key={a.chave}
          href={a.href}
          aria-current={a.chave === ativa ? 'page' : undefined}
          className={cn(
            '-mb-px border-b-2 px-3 py-2 text-sm font-medium',
            a.chave === ativa ? 'border-foreground text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          {a.label}
        </Link>
      ))}
    </nav>
  )
}
