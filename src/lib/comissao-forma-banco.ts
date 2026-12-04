// Leitura e gravação da forma da comissão do grupo (#511, ADR-0025). Quem grava confere o papel antes
// (exigirAdminGeral, na action). Gravação e log saem na mesma transação. A vigência sai de `hoje`, que vem do servidor.
import { and, eq, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { formaComissaoGrupo } from '@/lib/db/schema'
import { registrarAcaoSensivel } from '@/lib/log-acoes'
import { gravarOpcaoDoGrupo, grupoParaGravar } from '@/lib/metas-individuais-opcao-banco'
import { MENSAGEM_GRUPO_NAO_ENCONTRADO } from '@/lib/metas-individuais-opcao'
import { formaVigenteNoMes, mesDaVigencia, planejarTrocaDeForma, type FormaComissao, type LinhaDeForma } from '@/lib/comissao-forma'
import type { ResultadoAction } from '@/lib/resultado-action'

type Leitor = Pick<typeof db, 'select'>
type Escritor = Pick<typeof db, 'select' | 'insert' | 'update' | 'transaction'>

export async function linhasDoGrupo(exec: Leitor, grupoId: string): Promise<LinhaDeForma[]> {
  const rows = await exec.select({ vigenciaInicio: formaComissaoGrupo.vigenciaInicio, forma: formaComissaoGrupo.forma })
    .from(formaComissaoGrupo)
    .where(eq(formaComissaoGrupo.grupoId, grupoId))
  return rows.map(r => ({ vigenciaInicio: r.vigenciaInicio, forma: r.forma as FormaComissao }))
}

// Forma vigente do grupo no mês 'YYYY-MM' (a regra pura está em comissao-forma.ts). Sem linha, sem forma.
export async function formaDoGrupoNoMes(grupoId: string, mes: string, exec: Leitor = db): Promise<FormaComissao> {
  return formaVigenteNoMes(await linhasDoGrupo(exec, grupoId), mes)
}

export async function trocarFormaComissao(
  adminId: string,
  pedido: { grupoId: string; forma: FormaComissao },
  hoje: string,
  exec: Escritor = db,
): Promise<ResultadoAction> {
  return exec.transaction(async tx => {
    const alvo = await grupoParaGravar(tx, pedido.grupoId)
    if (!alvo) return { ok: false, erro: MENSAGEM_GRUPO_NAO_ENCONTRADO }
    const plano = planejarTrocaDeForma(await linhasDoGrupo(tx, pedido.grupoId), mesDaVigencia(hoje), pedido.forma)
    if (!plano) return { ok: true, dados: undefined }
    if (plano.desfaz) {
      await tx.delete(formaComissaoGrupo)
        .where(and(eq(formaComissaoGrupo.grupoId, pedido.grupoId), eq(formaComissaoGrupo.vigenciaInicio, plano.vigenciaInicio)))
    } else {
      await tx.insert(formaComissaoGrupo)
        .values({ grupoId: pedido.grupoId, vigenciaInicio: plano.vigenciaInicio, forma: plano.para, criadoPor: adminId })
        .onConflictDoUpdate({
          target: [formaComissaoGrupo.grupoId, formaComissaoGrupo.vigenciaInicio],
          set: { forma: plano.para, criadoPor: adminId, criadoEm: sql`now()` },
        })
    }
    await registrarAcaoSensivel({
      tipo: 'opcao_grupo_alterada', usuarioId: adminId, grupoId: pedido.grupoId,
      detalhe: {
        opcao: 'forma_comissao', grupoId: pedido.grupoId, grupoNome: alvo.nome,
        de: plano.de, para: plano.para, vigenciaInicio: plano.vigenciaInicio,
      },
    }, tx)
    return { ok: true, dados: undefined }
  })
}

export function gravarSimuladorComissao(
  adminId: string,
  pedido: { grupoId: string; ligada: boolean },
  exec: Escritor = db,
): Promise<ResultadoAction> {
  return gravarOpcaoDoGrupo(adminId, 'simulador_comissao', pedido, exec)
}
