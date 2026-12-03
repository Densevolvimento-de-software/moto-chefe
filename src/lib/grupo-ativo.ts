// Grupo ativo de Conta ativa: o que conta como grupo nas telas e gravações de opção por grupo. Quem usa junta
// `grupos` com `contas` (innerJoin) antes deste filtro, porque ele lê `contas.desativadaEm`.
import { and, eq, isNull } from 'drizzle-orm'
import { contas, grupos } from '@/lib/db/schema'

export const grupoAtivoDeContaAtiva = () => and(eq(grupos.ativo, true), isNull(contas.desativadaEm))
