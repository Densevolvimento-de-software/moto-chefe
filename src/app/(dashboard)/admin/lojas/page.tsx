import { AdminGuard, exigirAcessoPagina } from '../components/admin-guard'
import { getUsuarioLogado } from '@/lib/auth'
import { getGrupoAtivo, listarGruposAtivos } from '@/lib/grupo'
import { db } from '@/lib/db'
import { lojas, grupos } from '@/lib/db/schema'
import { eq, sql } from 'drizzle-orm'
import { finalDaChave, lerChave } from '@/lib/fabrica-api/chave'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { DesativarLojaButton } from './components/desativar-loja-button'
import { NovaLojaDialog } from './components/nova-loja-dialog'
import { EditarLojaDialog } from './components/editar-loja-dialog'

// Pacote corrompido não derruba a tela de lojas: sem o final, a linha mostra só a data.
function finalDoPacote(pacote: string | null): string | null {
  try {
    const chave = lerChave(pacote)
    return chave ? finalDaChave(chave) : null
  } catch {
    return null
  }
}

export default async function LojasPage() {
  await exigirAcessoPagina('/admin/lojas')
  const usuario = await getUsuarioLogado()
  const isSuperAdmin = usuario.papel === 'admin_geral'

  // grupoAtivo precisa vir ANTES da consulta de lojas: para quem não é
  // admin_geral, a lista tem que ficar restrita ao grupo ativo do usuário —
  // sem isto, qualquer admin_socio via nome/cidade/endereço das lojas de
  // TODOS os tenants, não só do próprio. admin_geral continua vendo todas.
  const [gruposOpts, grupoAtivo] = await Promise.all([
    isSuperAdmin ? listarGruposAtivos() : Promise.resolve([]),
    getGrupoAtivo(usuario),
  ])

  const linhas = await db
    .select({
      id: lojas.id, nome: lojas.nome, cidade: lojas.cidade, endereco: lojas.endereco,
      ativa: lojas.ativa, grupoNome: grupos.nome, cep: lojas.cep,
      // A senha do portal nunca vai para o navegador; a tela só sabe se há uma.
      fabricaEmail: lojas.fabricaEmail, temFabricaSenha: sql<boolean>`${lojas.fabricaSenha} is not null`,
      // A chave da API também não sai do servidor: abaixo só viram a data e o final dela.
      fabricaApiChave: lojas.fabricaApiChave, fabricaApiChaveEm: lojas.fabricaApiChaveEm,
    })
    .from(lojas)
    .innerJoin(grupos, eq(lojas.grupoId, grupos.id))
    .where(isSuperAdmin ? undefined : eq(lojas.grupoId, grupoAtivo.id))
    .orderBy(lojas.nome)

  const todas = linhas.map(({ fabricaApiChave, fabricaApiChaveEm, ...loja }) => ({
    ...loja,
    fabricaApiChaveEm: fabricaApiChaveEm ? fabricaApiChaveEm.toISOString() : null,
    fabricaApiFinal: isSuperAdmin ? finalDoPacote(fabricaApiChave) : null,
  }))

  return (
    <AdminGuard href="/admin/lojas">
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold">Lojas</h1>
            {!isSuperAdmin && (
              <p className="text-sm text-muted-foreground mt-1">Visualização — alterações restritas ao Admin Geral</p>
            )}
          </div>
          {isSuperAdmin && <NovaLojaDialog grupos={gruposOpts} grupoIdDefault={grupoAtivo.id} />}
        </div>
        <div className="bg-card rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nome</TableHead>
                <TableHead>Grupo</TableHead>
                <TableHead>Cidade</TableHead>
                <TableHead>Endereço</TableHead>
                <TableHead>Status</TableHead>
                {isSuperAdmin && <TableHead />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {todas.map(loja => (
                <TableRow key={loja.id}>
                  <TableCell className="font-medium">{loja.nome}</TableCell>
                  <TableCell><Badge variant="outline">{loja.grupoNome}</Badge></TableCell>
                  <TableCell>{loja.cidade}</TableCell>
                  <TableCell>{loja.endereco}</TableCell>
                  <TableCell>
                    <Badge variant={loja.ativa ? 'default' : 'secondary'}>
                      {loja.ativa ? 'Ativa' : 'Inativa'}
                    </Badge>
                  </TableCell>
                  {isSuperAdmin && (
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <EditarLojaDialog loja={{ id: loja.id, nome: loja.nome, cidade: loja.cidade, endereco: loja.endereco, cep: loja.cep, fabricaEmail: loja.fabricaEmail, temFabricaSenha: loja.temFabricaSenha, fabricaApiChaveEm: loja.fabricaApiChaveEm, fabricaApiFinal: loja.fabricaApiFinal }} />
                        {loja.ativa && <DesativarLojaButton lojaId={loja.id} />}
                      </div>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>
    </AdminGuard>
  )
}
