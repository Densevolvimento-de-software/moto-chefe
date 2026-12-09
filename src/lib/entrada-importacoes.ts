import { and, eq, gte, lte } from 'drizzle-orm'
import { db } from '@/lib/db'
import { grupos, historicoEstoque, lojas, motos, usuarios } from '@/lib/db/schema'
import { acessaModulo, type UsuarioNav } from '@/lib/navegacao'
import { lojaDestinoDaEntrada } from '@/lib/entrada-motos'
import { agruparImportacoes, type Importacao } from '@/lib/entrada-importacoes-regras'
import { diaValido, fimDoDiaBrt, inicioDoDiaBrt } from '@/lib/data-venda'
import { ehUuid } from '@/lib/uuid'

type Executor = Pick<typeof db, 'select'>

// Conta no where, não depois no JS: a loja de outra Conta não gera linha.
export async function listarImportacoesDaLoja(
  usuario: UsuarioNav & Parameters<typeof lojaDestinoDaEntrada>[0],
  { lojaId, de, ate, contaId }: { lojaId: string; de: string; ate: string; contaId: string },
  exec: Executor = db,
): Promise<{ importacoes: Importacao[] } | { error: string }> {
  if (!acessaModulo(usuario, 'entrada')) return { error: 'Sem permissão' }
  if (!ehUuid(lojaId)) return { error: 'Loja não encontrada' }
  if (!diaValido(de) || !diaValido(ate) || de > ate) return { error: 'Período inválido' }
  const destino = await lojaDestinoDaEntrada(usuario, lojaId, exec)
  if (destino.error) return { error: destino.error }

  // O histórico não guarda a NF: ela vem de motos.notaFiscalEntrada, a NF atual da moto.
  const linhas = await exec
    .select({ data: historicoEstoque.data, nf: motos.notaFiscalEntrada, usuarioNome: usuarios.nome, lojaOrigemId: historicoEstoque.lojaOrigemId })
    .from(historicoEstoque)
    .innerJoin(motos, eq(motos.id, historicoEstoque.motoId))
    .innerJoin(usuarios, eq(usuarios.id, historicoEstoque.usuarioId))
    .innerJoin(lojas, eq(lojas.id, historicoEstoque.lojaDestinoId))
    .innerJoin(grupos, eq(grupos.id, lojas.grupoId))
    .where(and(
      eq(grupos.contaId, contaId),
      eq(historicoEstoque.lojaDestinoId, lojaId),
      eq(historicoEstoque.tipo, 'entrada'),
      gte(historicoEstoque.data, inicioDoDiaBrt(de)),
      lte(historicoEstoque.data, fimDoDiaBrt(ate)),
    ))

  return { importacoes: agruparImportacoes(linhas.map(l => ({ ...l, data: l.data.toISOString() }))) }
}
