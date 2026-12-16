import { SuperAdminGuard, exigirAcessoPagina } from '../components/admin-guard'
import { listarContasAction, listarContasTransferenciaAction, listarGruposAction } from './actions'
import { TransferenciaContas } from './components/transferencia-contas'
import { LINHA_DO_CARTAO, LinhaDeDetalhe } from '@/components/linha-de-detalhe'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { NovoGrupoButton, EditarGrupoButton } from './components/grupo-dialog'
import { MoverGrupoButton } from './components/mover-grupo-dialog'
import { contratoDoGrupoConfigurado } from '@/lib/assinatura/documento'
import { formatarCpfCnpj } from '@/lib/documento'

type Grupo = Awaited<ReturnType<typeof listarGruposAction>>[number]

// Um CNPJ aparece inteiro; mais de um vira a contagem (cada um tem o seu cartão no Editar Grupo); sem nenhum, um traço discreto.
const cnpjDoGrupo = (cnpjs: Grupo['cnpjs']) => cnpjs.length === 0 ? <span className="text-muted-foreground">—</span> : cnpjs.length === 1 ? formatarCpfCnpj(cnpjs[0].cnpj) : `${cnpjs.length} CNPJs`
const ContratoBadge = ({ cnpjs }: { cnpjs: Grupo['cnpjs'] }) => contratoDoGrupoConfigurado(cnpjs)
  ? <Badge className="bg-success/15 text-success hover:bg-success/15">Configurado</Badge>
  : <Badge className="bg-warning/15 text-warning hover:bg-warning/15" title="Falta razão social, endereço da sede, cidade da sede ou comarca em algum CNPJ do grupo. O envio de contrato fica bloqueado nas lojas desse CNPJ.">Pendente</Badge>
const StatusBadge = ({ ativo }: { ativo: boolean }) => <Badge variant={ativo ? 'default' : 'secondary'}>{ativo ? 'Ativo' : 'Inativo'}</Badge>
const paraMover = (g: Grupo) => ({ id: g.id, nome: g.nome, contaId: g.contaId })

export default async function GruposPage() {
  await exigirAcessoPagina('/admin/grupos')
  const [lista, contas, contasTransferencia] = await Promise.all([listarGruposAction(), listarContasAction(), listarContasTransferenciaAction()])

  return (
    <SuperAdminGuard href="/admin/grupos">
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold">Grupos</h1>
            <p className="text-muted-foreground text-sm">Grupos de empresas e os CNPJs de cada um</p>
          </div>
          <NovoGrupoButton contas={contas} />
        </div>
        {/* Celular, tablet e telas até 1279 px: um cartão por grupo, no corte da lista de lojas (admin/lojas). A tabela só cabe a partir de xl com os nomes de verdade. */}
        <ul className="divide-y overflow-hidden rounded-lg border bg-card xl:hidden">
          {lista.map(g => (
            <li key={g.id} className="space-y-1 px-3.5 py-3">
              <div className="flex items-center justify-between gap-2 font-semibold">
                <span className="min-w-0 truncate">{g.nome}</span>
                <StatusBadge ativo={g.ativo} />
              </div>
              <LinhaDeDetalhe rotulo="CNPJ" className={`${LINHA_DO_CARTAO} tabular-nums`}>{cnpjDoGrupo(g.cnpjs)}</LinhaDeDetalhe>
              <LinhaDeDetalhe rotulo="Conta" className={LINHA_DO_CARTAO}>{g.contaNome}</LinhaDeDetalhe>
              <LinhaDeDetalhe rotulo="Contrato" className={LINHA_DO_CARTAO}><ContratoBadge cnpjs={g.cnpjs} /></LinhaDeDetalhe>
              {/* 44 px de altura nos botões só aqui, no cartão (alvo de toque do celular); a tabela do desktop não leva a classe. */}
              <div className="flex gap-1.5 pt-2 [&_button]:h-11"><EditarGrupoButton grupo={g} comTexto /><MoverGrupoButton grupo={paraMover(g)} comTexto /></div>
            </li>
          ))}
        </ul>
        <div className="hidden rounded-lg border bg-card xl:block">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nome</TableHead>
                <TableHead>CNPJ</TableHead>
                <TableHead>Conta</TableHead>
                <TableHead>Contrato</TableHead>
                <TableHead>Status</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {lista.map(g => (
                <TableRow key={g.id}>
                  <TableCell className="font-medium">{g.nome}</TableCell>
                  <TableCell className="tabular-nums">{cnpjDoGrupo(g.cnpjs)}</TableCell>
                  <TableCell className="text-muted-foreground">{g.contaNome}</TableCell>
                  <TableCell><ContratoBadge cnpjs={g.cnpjs} /></TableCell>
                  <TableCell><StatusBadge ativo={g.ativo} /></TableCell>
                  <TableCell className="whitespace-nowrap"><EditarGrupoButton grupo={g} /><MoverGrupoButton grupo={paraMover(g)} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <TransferenciaContas contas={contasTransferencia} />
      </div>
    </SuperAdminGuard>
  )
}
