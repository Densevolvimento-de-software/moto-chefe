import { exigirAcessoPagina } from '../components/admin-guard'
import { getGrupoAtivo, listarGruposAtivos } from '@/lib/grupo'
import { listarLojasComCnpj } from '@/lib/lojas-com-cnpj'
import { LinhaDeDetalhe } from '@/components/linha-de-detalhe'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { DesativarLojaButton } from './components/desativar-loja-button'
import { NovaLojaDialog } from './components/nova-loja-dialog'
import { EditarLojaDialog } from './components/editar-loja-dialog'

type Loja = Awaited<ReturnType<typeof listarLojasComCnpj>>[number]

const SEM_CNPJ = <span className="text-muted-foreground">sem CNPJ</span>
const TipoBadge = ({ tipo }: { tipo: string }) => tipo === 'cd'
  ? <Badge variant="outline" className="border-info/30 bg-info/10 text-info">CD</Badge>
  : <Badge variant="outline">Loja</Badge>
const StatusBadge = ({ ativa }: { ativa: boolean }) => <Badge variant={ativa ? 'default' : 'secondary'}>{ativa ? 'Ativa' : 'Inativa'}</Badge>
// A linha do cartão é a do detalhe (rótulo e valor), compacta e sem divisória.
const LINHA_DO_CARTAO = 'border-0 py-0 text-[13px]'

// Só o admin_geral edita: o que o Nova loja precisa (os grupos e o ativo) é lido só para ele.
async function dadosDoCadastro(usuario: Parameters<typeof getGrupoAtivo>[0]) {
  const [gruposAtivos, grupoAtivo] = await Promise.all([listarGruposAtivos(), getGrupoAtivo(usuario)])
  return { grupoIdDefault: grupoAtivo.id, grupos: gruposAtivos.map(g => ({ id: g.id, nome: g.nome })) }
}

export default async function LojasPage() {
  const usuario = await exigirAcessoPagina('/admin/lojas')
  const isSuperAdmin = usuario.papel === 'admin_geral'
  // A lista mostra de uma vez as lojas de todos os grupos que a pessoa enxerga; o seletor de grupo da barra não a filtra.
  const [lista, cadastro] = await Promise.all([listarLojasComCnpj(usuario), isSuperAdmin ? dadosDoCadastro(usuario) : null])
  const comGrupo = isSuperAdmin || new Set(lista.map(l => l.grupoId)).size > 1

  const acoes = (loja: Loja) => (
    <div className="flex items-center gap-2">
      <EditarLojaDialog loja={{ id: loja.id, nome: loja.nome, cidade: loja.cidade, endereco: loja.endereco, cep: loja.cep, fabricaEmail: loja.fabricaEmail, temFabricaSenha: loja.temFabricaSenha }} />
      {loja.ativa && <DesativarLojaButton lojaId={loja.id} />}
    </div>
  )

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Lojas</h1>
          {!isSuperAdmin && (
            <p className="text-sm text-muted-foreground mt-1">Visualização — alterações restritas ao Admin Geral</p>
          )}
        </div>
        {cadastro && <NovaLojaDialog grupos={cadastro.grupos} grupoIdDefault={cadastro.grupoIdDefault} />}
      </div>
      {/* Celular e tablet: um cartão por loja. */}
      <ul className="divide-y overflow-hidden rounded-lg border bg-card lg:hidden">
        {lista.map(loja => (
          <li key={loja.id} className={`space-y-1 px-3.5 py-3${loja.ativa ? '' : ' opacity-60'}`}>
            <div className="flex items-center justify-between gap-2 font-semibold">
              <span className="min-w-0 truncate">{loja.nome}</span>
              <span className="flex gap-1"><TipoBadge tipo={loja.tipo} /><StatusBadge ativa={loja.ativa} /></span>
            </div>
            {comGrupo && <LinhaDeDetalhe rotulo="Grupo" className={LINHA_DO_CARTAO}>{loja.grupoNome}</LinhaDeDetalhe>}
            <LinhaDeDetalhe rotulo="CNPJ" className={LINHA_DO_CARTAO}>{loja.cnpj ?? SEM_CNPJ}</LinhaDeDetalhe>
            <LinhaDeDetalhe rotulo="Cidade" className={LINHA_DO_CARTAO}>{loja.cidade}</LinhaDeDetalhe>
            {/* 44 px de altura nos botões só aqui, no cartão (alvo de toque do celular, como no protótipo); a tabela do desktop não leva a classe. */}
            {isSuperAdmin && <div className="pt-2 [&_button]:h-11">{acoes(loja)}</div>}
          </li>
        ))}
      </ul>
      <div className="hidden rounded-lg border bg-card lg:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Nome</TableHead>
              {comGrupo && <TableHead>Grupo</TableHead>}
              <TableHead>CNPJ</TableHead>
              <TableHead>Tipo</TableHead>
              <TableHead>Cidade</TableHead>
              <TableHead>Status</TableHead>
              {isSuperAdmin && <TableHead />}
            </TableRow>
          </TableHeader>
          <TableBody>
            {lista.map(loja => (
              <TableRow key={loja.id} className={loja.ativa ? undefined : 'opacity-60'}>
                <TableCell className="font-medium">{loja.nome}</TableCell>
                {comGrupo && <TableCell><Badge variant="outline">{loja.grupoNome}</Badge></TableCell>}
                <TableCell className="tabular-nums">{loja.cnpj ?? SEM_CNPJ}</TableCell>
                <TableCell><TipoBadge tipo={loja.tipo} /></TableCell>
                <TableCell>{loja.cidade}</TableCell>
                <TableCell><StatusBadge ativa={loja.ativa} /></TableCell>
                {isSuperAdmin && <TableCell>{acoes(loja)}</TableCell>}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}
