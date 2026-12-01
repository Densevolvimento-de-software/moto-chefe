// Gravação da Liberação gradual (#364, ADR-0022). Quem chama confere o papel (exigirAdminGeral) e lê o pedido
// pela regra pura (liberacao-gradual-mudanca.ts). Cada gravação e o seu log saem na mesma transação
// (registrarAcaoSensivel(a, tx), nunca o SemFalhar). Sem Conta no filtro, de propósito: o estado é da plataforma.
import { and, eq, isNull, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { contas, grupos, liberacoesGradual, liberacoesGradualGrupos } from '@/lib/db/schema'
import { nomeDaLiberacao, type ChaveLiberacao } from '@/lib/liberacao-gradual-lista'
import { zerarMemoriaDasLiberacoes } from '@/lib/liberacao-gradual'
import {
  MENSAGEM_GRUPO_NAO_ENCONTRADO, planejarEstado, planejarGrupo, type PedidoDeEstado, type PedidoDeGrupo,
} from '@/lib/liberacao-gradual-mudanca'
import { montarLinhas } from '@/lib/liberacao-gradual-regra'
import { registrarAcaoSensivel } from '@/lib/log-acoes'
import type { ResultadoAction } from '@/lib/resultado-action'

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
type Resultado = { ok: true; mudou: boolean } | { ok: false; erro: string }

// Uma gravação por chave de cada vez: vale também para chave que ainda não tem linha, que o `for update` não cobre.
const travarChave = (tx: Tx, chave: ChaveLiberacao) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`liberacao:${chave}`}))`)

async function estadoAtual(tx: Tx, chave: ChaveLiberacao) {
  const linhas = await tx.select({
    chave: liberacoesGradual.chave, estado: liberacoesGradual.estado, grupoId: liberacoesGradualGrupos.grupoId,
  }).from(liberacoesGradual)
    .leftJoin(liberacoesGradualGrupos, eq(liberacoesGradualGrupos.chave, liberacoesGradual.chave))
    .where(eq(liberacoesGradual.chave, chave))
  return montarLinhas(linhas).get(chave)
}

// Grupo inativo ou de Conta desativada é "não encontrado": a tela não os lista, e o pedido forjado recebe a mesma frase.
async function nomeDoGrupoDaLista(tx: Tx, grupoId: string): Promise<string | null> {
  const [g] = await tx.select({ nome: grupos.nome }).from(grupos)
    .innerJoin(contas, eq(contas.id, grupos.contaId))
    .where(and(eq(grupos.id, grupoId), eq(grupos.ativo, true), isNull(contas.desativadaEm)))
    .limit(1)
  return g?.nome ?? null
}

// A memória de 30 s só se zera depois do commit: zerar antes deixaria uma leitura recolocar o estado velho.
// Falha ao gravar propaga (a tela mostra o erro); a transação desfaz tudo, inclusive o log.
async function gravar(corpo: (tx: Tx) => Promise<Resultado>): Promise<ResultadoAction> {
  const r = await db.transaction(corpo)
  if (!r.ok) return r
  if (r.mudou) zerarMemoriaDasLiberacoes()
  return { ok: true, dados: undefined }
}

export function mudarEstadoDaLiberacao(adminId: string, pedido: PedidoDeEstado): Promise<ResultadoAction> {
  return gravar(async tx => {
    await travarChave(tx, pedido.chave)
    const plano = planejarEstado(await estadoAtual(tx, pedido.chave), pedido)
    if (plano.tipo !== 'estado') return { ok: true, mudou: false }
    await tx.insert(liberacoesGradual).values({ chave: pedido.chave, estado: plano.para, alteradoPor: adminId })
      .onConflictDoUpdate({ target: liberacoesGradual.chave, set: { estado: plano.para, desde: sql`now()`, alteradoPor: adminId } })
    await tx.delete(liberacoesGradualGrupos).where(eq(liberacoesGradualGrupos.chave, pedido.chave))
    await registrarAcaoSensivel({
      tipo: 'liberacao_alterada', usuarioId: adminId,
      detalhe: { acao: 'estado', chave: pedido.chave, nome: nomeDaLiberacao(pedido.chave), de: plano.de, para: plano.para, gruposApagados: plano.gruposApagados },
    }, tx)
    return { ok: true, mudou: true }
  })
}

export function alternarGrupoDaLiberacao(adminId: string, pedido: PedidoDeGrupo): Promise<ResultadoAction> {
  return gravar(async tx => {
    await travarChave(tx, pedido.chave)
    const grupoNome = await nomeDoGrupoDaLista(tx, pedido.grupoId)
    if (grupoNome === null) return { ok: false, erro: MENSAGEM_GRUPO_NAO_ENCONTRADO }
    const plano = planejarGrupo(await estadoAtual(tx, pedido.chave), pedido)
    if (plano.tipo === 'recusa') return { ok: false, erro: plano.erro }
    if (plano.tipo !== 'grupo') return { ok: true, mudou: false }
    // O desde só anda quando o estado muda: marcar outro grupo numa função já em "escolhidos" não o mexe.
    await tx.insert(liberacoesGradual).values({ chave: pedido.chave, estado: 'escolhidos', alteradoPor: adminId })
      .onConflictDoUpdate({
        target: liberacoesGradual.chave,
        set: plano.de === 'escolhidos'
          ? { alteradoPor: adminId }
          : { estado: 'escolhidos', desde: sql`now()`, alteradoPor: adminId },
      })
    if (plano.ligado) {
      await tx.insert(liberacoesGradualGrupos).values({ chave: pedido.chave, grupoId: pedido.grupoId }).onConflictDoNothing()
    } else {
      await tx.delete(liberacoesGradualGrupos)
        .where(and(eq(liberacoesGradualGrupos.chave, pedido.chave), eq(liberacoesGradualGrupos.grupoId, pedido.grupoId)))
    }
    await registrarAcaoSensivel({
      tipo: 'liberacao_alterada', usuarioId: adminId,
      detalhe: { acao: 'grupo', chave: pedido.chave, nome: nomeDaLiberacao(pedido.chave), grupoId: pedido.grupoId, grupoNome, para: pedido.ligado },
    }, tx)
    return { ok: true, mudou: true }
  })
}
