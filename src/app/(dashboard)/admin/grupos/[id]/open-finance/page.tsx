import { notFound } from 'next/navigation'
import { eq, sql } from 'drizzle-orm'
import { exigirAcessoPagina } from '../../../components/admin-guard'
import { db } from '@/lib/db'
import { contas, grupos } from '@/lib/db/schema'
import { liberadaParaGrupo } from '@/lib/liberacao-gradual'
import { CHAVE_OPEN_FINANCE_POR_CONTA } from '@/lib/liberacao-gradual-lista'
import { listarContasDoGrupo, titularesDaLista } from '@/lib/open-finance-contas'
import { ehUuid } from '@/lib/uuid'
import { ContasDoGrupo } from './components/contas-do-grupo'
import { resumoDaLista } from './linhas-da-lista'

async function lerGrupo(id: string) {
  if (!ehUuid(id)) return null
  const [grupo] = await db.select({
    id: grupos.id, nome: grupos.nome, contaId: grupos.contaId, rede: contas.nome,
    // A URL é senha: daqui só sai se existe, e nunca o valor.
    temUrl: sql<boolean>`coalesce(btrim(${grupos.mcpaiEndpointUrl}), '') <> ''`,
  }).from(grupos).innerJoin(contas, eq(contas.id, grupos.contaId)).where(eq(grupos.id, id)).limit(1)
  return grupo ?? null
}

export default async function OpenFinanceDoGrupoPage({ params }: { params: Promise<{ id: string }> }) {
  // Rota do PAI: o menu não tem item por id, e o Grupos é só do admin_geral. Antes de qualquer consulta (review.md, #579).
  await exigirAcessoPagina('/admin/grupos')
  const { id } = await params
  const grupo = await lerGrupo(id)
  // Id que não é id, id inexistente e chave desligada respondem igual. A chave é a do grupo da página, não a do grupo ativo do menu (ADR-0022).
  if (!grupo || !(await liberadaParaGrupo(CHAVE_OPEN_FINANCE_POR_CONTA, grupo.id))) notFound()

  // Sem URL a lista guardada fica escondida (a URL foi removida no Editar grupo): nem a lê.
  const guardadas = grupo.temUrl ? await listarContasDoGrupo(grupo.contaId, grupo.id) : []
  const { linhas, presentes, ultimaLeitura } = resumoDaLista(guardadas, await titularesDaLista(grupo.contaId, guardadas.map(c => c.titularDocumento)))

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Open Finance: {grupo.nome}</h1>
        <p className="text-muted-foreground text-sm">{grupo.rede} · uma URL para o grupo inteiro</p>
      </div>
      <ContasDoGrupo grupoId={grupo.id} temUrl={grupo.temUrl} linhas={linhas} presentes={presentes} ultimaLeitura={ultimaLeitura} />
    </div>
  )
}
