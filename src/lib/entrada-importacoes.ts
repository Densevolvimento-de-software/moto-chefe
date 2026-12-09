import { and, eq, gte, inArray, lte, sql, type SQL } from 'drizzle-orm'
import { db } from '@/lib/db'
import { grupos, historicoEstoque, lojas, modelos, motos, usuarios } from '@/lib/db/schema'
import { acessaModulo, type UsuarioNav } from '@/lib/navegacao'
import { lojaDestinoDaEntrada } from '@/lib/entrada-motos'
import { agruparImportacoes, motosDaImportacao, type Importacao, type MotoDaImportacao } from '@/lib/entrada-importacoes-regras'
import { diaValido, fimDoDiaBrt, inicioDoDiaBrt } from '@/lib/data-venda'
import { ehUuid } from '@/lib/uuid'

type Executor = Pick<typeof db, 'select'>
type Usuario = UsuarioNav & Parameters<typeof lojaDestinoDaEntrada>[0]
type Periodo = { de: string; ate: string }

// Mesma ordem para a lista e para o detalhe. Loja de outra Conta e loja inexistente recebem a mesma frase.
async function recusaDaLoja(usuario: Usuario, lojaId: string, { de, ate }: Periodo, exec: Executor): Promise<string | null> {
  if (!acessaModulo(usuario, 'entrada')) return 'Sem permissão'
  if (!ehUuid(lojaId)) return 'Loja não encontrada'
  if (!diaValido(de) || !diaValido(ate) || de > ate) return 'Período inválido'
  const destino = await lojaDestinoDaEntrada(usuario, lojaId, exec)
  return destino.error ?? null
}

// Conta no where, não depois no JS. Lista e detalhe usam esta condição: o detalhe abre as linhas que a lista contou.
function condicaoDasEntradas(contaId: string, lojaId: string, { de, ate }: Periodo): SQL | undefined {
  return and(
    eq(grupos.contaId, contaId),
    eq(historicoEstoque.lojaDestinoId, lojaId),
    eq(historicoEstoque.tipo, 'entrada'),
    gte(historicoEstoque.data, inicioDoDiaBrt(de)),
    lte(historicoEstoque.data, fimDoDiaBrt(ate)),
  )
}

export async function listarImportacoesDaLoja(
  usuario: Usuario,
  { lojaId, de, ate, contaId }: { lojaId: string; de: string; ate: string; contaId: string },
  exec: Executor = db,
): Promise<{ importacoes: Importacao[] } | { error: string }> {
  const recusa = await recusaDaLoja(usuario, lojaId, { de, ate }, exec)
  if (recusa) return { error: recusa }

  // O histórico não guarda a NF: ela vem de motos.notaFiscalEntrada, a NF atual da moto.
  const daLoja = and(
    eq(grupos.contaId, contaId),
    eq(historicoEstoque.lojaDestinoId, lojaId),
    eq(historicoEstoque.tipo, 'entrada'),
  )

  // O período vale pela primeira gravação da NF: filtrar as linhas por data cortaria a NF
  // complementada depois e mudaria a data e a contagem. Por isso o filtro fica no having.
  const primeiraGravacao = sql`min(${historicoEstoque.data})`
  const nfsDoPeriodo = exec
    .select({ nf: motos.notaFiscalEntrada })
    .from(historicoEstoque)
    .innerJoin(motos, eq(motos.id, historicoEstoque.motoId))
    .innerJoin(lojas, eq(lojas.id, historicoEstoque.lojaDestinoId))
    .innerJoin(grupos, eq(grupos.id, lojas.grupoId))
    .where(daLoja)
    .groupBy(motos.notaFiscalEntrada)
    .having(and(
      gte(primeiraGravacao, inicioDoDiaBrt(de).toISOString()),
      lte(primeiraGravacao, fimDoDiaBrt(ate).toISOString()),
    ))

  // Sem filtro de data aqui: a NF inteira, com todas as entradas dela na loja.
  const linhas = await exec
    .select({ data: historicoEstoque.data, nf: motos.notaFiscalEntrada, usuarioNome: usuarios.nome, lojaOrigemId: historicoEstoque.lojaOrigemId })
    .from(historicoEstoque)
    .innerJoin(motos, eq(motos.id, historicoEstoque.motoId))
    .innerJoin(usuarios, eq(usuarios.id, historicoEstoque.usuarioId))
    .innerJoin(lojas, eq(lojas.id, historicoEstoque.lojaDestinoId))
    .innerJoin(grupos, eq(grupos.id, lojas.grupoId))
    .where(and(daLoja, inArray(motos.notaFiscalEntrada, nfsDoPeriodo)))

  return { importacoes: agruparImportacoes(linhas.map(l => ({ ...l, data: l.data.toISOString() }))) }
}

// Motos da NF que a lista contou para a loja no período: a mesma chave (a NF atual da moto).
export async function listarMotosDaImportacao(
  usuario: Usuario,
  { lojaId, nf, de, ate, contaId }: { lojaId: string; nf: string; de: string; ate: string; contaId: string },
  exec: Executor = db,
): Promise<{ motos: MotoDaImportacao[] } | { error: string }> {
  const recusa = await recusaDaLoja(usuario, lojaId, { de, ate }, exec)
  if (recusa) return { error: recusa }

  const linhas = await exec
    .select({ chassi: motos.chassi, modelo: modelos.modelo, lojaOrigemId: historicoEstoque.lojaOrigemId })
    .from(historicoEstoque)
    .innerJoin(motos, eq(motos.id, historicoEstoque.motoId))
    .innerJoin(modelos, eq(modelos.id, motos.modeloId))
    .innerJoin(lojas, eq(lojas.id, historicoEstoque.lojaDestinoId))
    .innerJoin(grupos, eq(grupos.id, lojas.grupoId))
    .where(and(condicaoDasEntradas(contaId, lojaId, { de, ate }), eq(motos.notaFiscalEntrada, nf)))

  return { motos: motosDaImportacao(linhas) }
}
