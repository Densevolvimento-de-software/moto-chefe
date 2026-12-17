import { SuperAdminGuard as AdminGuard, exigirAcessoPagina } from '../components/admin-guard'
import { getUsuarioLogado } from '@/lib/auth'
import { listarLojasDoGrupoAtivo, listarLojaIdsDoGrupoAtivo } from '@/lib/grupo'
import { db } from '@/lib/db'
import { motos, modelos } from '@/lib/db/schema'
import { eq, and, inArray } from 'drizzle-orm'
import { ReatribuirLojaForm } from './components/reatribuir-loja-form'
import { motoNaoArquivada } from '@/lib/queries/showroom'

export default async function AcoesAdminPage() {
  await exigirAcessoPagina('/admin/acoes')
  const usuario = await getUsuarioLogado()
  const lojaIdsGrupo = await listarLojaIdsDoGrupoAtivo(usuario)

  const [motosFaturadas, todasLojas] = await Promise.all([
    db
      .select({ id: motos.id, chassi: motos.chassi, lojaId: motos.lojaId, marca: modelos.marca, modelo: modelos.modelo })
      .from(motos)
      .innerJoin(modelos, eq(motos.modeloId, modelos.id))
      .where(and(eq(motos.status, 'faturada'), motoNaoArquivada(), inArray(motos.lojaId, lojaIdsGrupo))),
    listarLojasDoGrupoAtivo(usuario, { comCd: true }),
  ])

  return (
    <AdminGuard href="/admin/acoes">
      <div className="space-y-6">
        <h1 className="text-2xl font-bold">Ações Administrativas</h1>
        <ReatribuirLojaForm motos={motosFaturadas} lojas={todasLojas} />
      </div>
    </AdminGuard>
  )
}
