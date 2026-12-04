import Link from 'next/link'
import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ArrowUp, ArrowDown, ArrowUpDown, ArrowLeftRight, Printer } from 'lucide-react'
import { MotoStatusIcon } from '@/components/moto-status-icon'
import { VenderButton } from './vender-button'
import { GarantiaButton } from './garantia-button'
import { LogisticaButton } from './logistica-button'
import { NfSaidaProvider, NfSaidaGatilhoLinha } from './nf-saida-contexto'
import { MontarButton } from './montar-button'
import { ChegouButton } from './chegou-button'
import { CancelarReservaButton } from './cancelar-reserva-button'
import { podeVendedorReservarForaDaLoja } from '@/lib/loja-galpao'
import { estaForaDoGrupoAtivo } from '@/lib/showroom-selo-grupo'
import { AREA_DE_TOQUE_NO_CELULAR } from '@/components/area-de-toque'
import { cn } from '@/lib/utils'
import { motivoParaNaoAbrirGarantia, motivoParaNaoMarcarChegada, motivoParaNaoTransferir, motivoParaNaoVender, soPodeReservar } from '@/lib/estado-moto'
import type { PapelDoBanco } from '@/lib/rotulo-do-papel'
import type { MotoComDetalhes } from '@/lib/queries/motos'
import type { DemandaCompativel } from '@/lib/queries/demandas'
import type { OrigemParaEscolher } from '@/lib/queries/origens-venda'

const dispBadge: Record<string, { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }> = {
  disponivel: { label: 'Disponível', variant: 'default' },
  reservada:  { label: 'Reservada',  variant: 'outline' },
  vendida:    { label: 'Vendida',    variant: 'secondary' },
  aguardando_aprovacao: { label: 'Aguardando aprovação', variant: 'destructive' },
}

const podeVender    = new Set(['admin_geral', 'admin_socio', 'aux_adm', 'vendedor'])
const podeGarantia  = new Set(['admin_geral', 'admin_socio', 'aux_adm'])
const podeLogistica = new Set(['admin_geral', 'admin_socio', 'aux_adm', 'vendedor'])
const podeMontar    = new Set(['admin_geral', 'admin_socio', 'aux_adm'])
// Cancelar reserva mexe em sinal já recebido — fica com o administrativo, não
// com quem vende.
const podeCancelarReserva = new Set(['admin_geral', 'admin_socio', 'aux_adm'])
const ADMINS        = new Set(['admin_geral', 'admin_socio'])

type Campo = 'modelo' | 'cor' | 'loja' | 'status' | 'disponibilidade'
type Loja  = { id: string; nome: string }

type Usuario = { id: string; nome: string }
type Mecanico = { id: string; nome: string }

type Props = {
  motos: MotoComDetalhes[]
  demandasComSinal: DemandaCompativel[]
  papel: PapelDoBanco
  isVendedor?: boolean
  vendedorId: string
  vendedorNome: string
  usuarios: Usuario[]
  mecanicos: Mecanico[]
  lojas: Loja[]
  lojaUsuarioId: string | null
  idsDoGrupoAtivo: string[]
  podeAprovarPagamentoSensivel: boolean
  ord: string
  dir: string
  baseParams: string
  /** Origens ativas do grupo, para o dialog de venda. */
  origens: OrigemParaEscolher[]
}

function SortIcon({ campo, ord, dir }: { campo: Campo; ord: string; dir: string }) {
  if (ord !== campo) return <ArrowUpDown size={13} className="ml-1 text-muted-foreground inline" />
  return dir === 'asc'
    ? <ArrowUp   size={13} className="ml-1 text-muted-foreground inline" />
    : <ArrowDown size={13} className="ml-1 text-muted-foreground inline" />
}

function sortHref(campo: Campo, ord: string, dir: string, baseParams: string): string {
  const p = new URLSearchParams(baseParams)
  p.set('ord', campo)
  p.set('dir', ord === campo && dir === 'asc' ? 'desc' : 'asc')
  return `/estoque?${p.toString()}`
}

export function MotoTable({ motos, demandasComSinal, papel, isVendedor, vendedorId, vendedorNome, usuarios, mecanicos, lojas, lojaUsuarioId, idsDoGrupoAtivo, podeAprovarPagamentoSensivel, ord, dir, baseParams, origens }: Props) {
  const isAdmin = ADMINS.has(papel)

  function th(campo: Campo, label: string) {
    return (
      <TableHead>
        <Link
          href={sortHref(campo, ord, dir, baseParams)}
          className="inline-flex items-center hover:text-foreground whitespace-nowrap select-none"
        >
          {label}
          <SortIcon campo={campo} ord={ord} dir={dir} />
        </Link>
      </TableHead>
    )
  }

  return (
    // O diálogo da NF fica no provider, fora das linhas (ver nf-saida-contexto).
    <NfSaidaProvider>
    <Table>
      <TableHeader>
        <TableRow>
          {th('modelo',         'Modelo')}
          <TableHead className="text-muted-foreground font-mono text-xs">Chassi</TableHead>
          {th('cor',            'Cor')}
          {th('loja',           'Loja')}
          {th('status',         'Status')}
          {th('disponibilidade','Disponibilidade')}
          <TableHead className="text-right">Ações</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {motos.map(moto => (
          <TableRow key={moto.id}>
            <TableCell className="font-medium">{moto.modelo}</TableCell>
            <TableCell className="font-mono text-xs text-muted-foreground">{moto.chassi}</TableCell>
            <TableCell>{moto.cor}</TableCell>
            <TableCell>
              {moto.lojaNome}
              {estaForaDoGrupoAtivo(moto.lojaId, idsDoGrupoAtivo) && <Badge variant="outline" className="ml-2">Outro grupo</Badge>}
            </TableCell>
            <TableCell>
              <MotoStatusIcon status={moto.status} />
            </TableCell>
            <TableCell>
              {moto.status === 'vendida' && moto.disponibilidade === null
                ? <Badge variant="outline" className="border-info/50 text-info bg-info/10">Ag. NF Saída</Badge>
                : moto.disponibilidade
                  ? <Badge variant={dispBadge[moto.disponibilidade]?.variant ?? 'secondary'}>
                      {dispBadge[moto.disponibilidade]?.label ?? moto.disponibilidade}
                    </Badge>
                  : null
              }
            </TableCell>
            <TableCell>
              <div className="flex items-center gap-1 justify-end">
                {(() => {
                  const descricao = `${moto.modelo} · ${moto.cor} (${moto.lojaNome})`
                  const podeAlterar = isAdmin || moto.lojaId === lojaUsuarioId
                  // isVendedor cobre quem vende sem ter 'vendedor' como papel principal.
                  const podeVenderAqui = podeAlterar || ((isVendedor ?? papel === 'vendedor') && podeVendedorReservarForaDaLoja(moto.lojaId))
                  return (
                    <>
                      {moto.status === 'vendida' && moto.disponibilidade === null
                        ? (
                          /* Vendida aguardando NF: Garantia + NF Saída (o diálogo fica fora da tabela) */
                          podeAlterar && podeGarantia.has(papel) && (
                            <>
                              <GarantiaButton
                                motoId={moto.id}
                                descricao={descricao}
                              />
                              <NfSaidaGatilhoLinha
                                motoId={moto.id}
                                descricao={descricao}
                                blingNfeId={moto.blingNfeId}
                              />
                            </>
                          )
                        )
                        : (
                          <>
                            {/* A mesma função da página da moto e da action decide quem vê o botão. */}
                            {motivoParaNaoMarcarChegada({ status: moto.status, arquivada: moto.arquivadaEm !== null }, { papel }, moto.lojaId === lojaUsuarioId) === null && (
                              <ChegouButton motoId={moto.id} descricao={descricao} />
                            )}
                            {podeAlterar && podeGarantia.has(papel) && (
                              <GarantiaButton
                                motoId={moto.id}
                                descricao={descricao}
                                motivoBloqueio={motivoParaNaoAbrirGarantia(moto.status)}
                              />
                            )}

                            {podeVenderAqui && podeVender.has(papel) && (
                              <>
                                {/* Montada/Garantia disponível: venda + reserva */}
                                {motivoParaNaoVender(moto.status) === null && moto.disponibilidade !== 'reservada' && moto.disponibilidade !== 'aguardando_aprovacao' && (moto.disponibilidade === 'disponivel' || moto.status === 'em_garantia') && (
                                  <VenderButton
                                    key={`vender-acao-${moto.id}`}
                                    motoId={moto.id}
                                    descricao={descricao}
                                    vendedorId={vendedorId}
                                    vendedorNome={vendedorNome}
                                    papel={papel}
                                    usuarios={usuarios}
                                    origens={origens}
                                    podeAprovarPagamentoSensivel={podeAprovarPagamentoSensivel}
                                    demandasCompativeis={demandasComSinal.filter(d => d.modeloId === moto.modeloId && d.lojaId === moto.lojaId)}
                                  />
                                )}
                                {/* Reservada: só finalizar venda, se o status deixa vender */}
                                {moto.disponibilidade === 'reservada' && moto.reservaValorEntrada && motivoParaNaoVender(moto.status) === null && (
                                  <VenderButton
                                    key={`vender-acao-${moto.id}`}
                                    motoId={moto.id}
                                    descricao={descricao}
                                    vendedorId={vendedorId}
                                    vendedorNome={vendedorNome}
                                    papel={papel}
                                    usuarios={usuarios}
                                    origens={origens}
                                    podeAprovarPagamentoSensivel={podeAprovarPagamentoSensivel}
                                    reservaAtiva={{
                                      valorEntrada: moto.reservaValorEntrada,
                                      valorTotal: moto.reservaValorTotal ?? '0',
                                      clienteNome: moto.reservaClienteNome ?? '',
                                      clienteCpf: moto.reservaClienteCpf ?? '',
                                      clienteCelular: moto.reservaClienteCelular ?? '',
                                      clienteEmail: moto.reservaClienteEmail ?? '',
                                      clienteCep: moto.reservaClienteCep ?? '',
                                      clienteLogradouro: moto.reservaClienteLogradouro ?? '',
                                      clienteNumero: moto.reservaClienteNumero ?? '',
                                      clienteComplemento: moto.reservaClienteComplemento ?? '',
                                      clienteBairro: moto.reservaClienteBairro ?? '',
                                      clienteCidade: moto.reservaClienteCidade ?? '',
                                      clienteEstado: moto.reservaClienteEstado ?? '',
                                      vendedorId: moto.reservaVendedorId ?? vendedorId,
                                      vendedorNome: moto.reservaVendedorNome,
                                      meioPagamento: moto.reservaMeioPagamento ?? 'pix',
                                      cartaoOperadora: moto.reservaCartaoOperadora,
                                      cartaoParcelas: moto.reservaCartaoParcelas,
                                      pagamentos: moto.reservaPagamentos,
                                    }}
                                  />
                                )}
                                {moto.disponibilidade === 'reservada' && moto.reservaId && (
                                  <a
                                    href={`/reservas/${moto.reservaId}/imprimir`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title="Imprimir comprovante da reserva"
                                    className={buttonVariants({ variant: 'ghost', size: 'icon' }) + ' h-8 w-8 text-muted-foreground hover:text-foreground'}
                                  >
                                    <Printer size={16} />
                                  </a>
                                )}
                                {moto.disponibilidade === 'reservada' && moto.reservaId && podeAlterar && podeCancelarReserva.has(papel) && (
                                  <CancelarReservaButton
                                    reservaId={moto.reservaId}
                                    descricao={descricao}
                                    clienteNome={moto.reservaClienteNome}
                                    valorEntrada={moto.reservaValorEntrada}
                                  />
                                )}
                                {/* Caixa ou em transporte ainda não reservada: só reserva */}
                                {soPodeReservar(moto) && (
                                  <VenderButton
                                    key={`vender-acao-${moto.id}`}
                                    motoId={moto.id}
                                    descricao={descricao}
                                    vendedorId={vendedorId}
                                    vendedorNome={vendedorNome}
                                    papel={papel}
                                    usuarios={usuarios}
                                    origens={origens}
                                    podeAprovarPagamentoSensivel={podeAprovarPagamentoSensivel}
                                    demandasCompativeis={demandasComSinal.filter(d => d.modeloId === moto.modeloId && d.lojaId === moto.lojaId)}
                                    soReserva
                                  />
                                )}
                              </>
                            )}

                            {podeAlterar && podeMontar.has(papel) && moto.status === 'caixa' && (
                              <MontarButton
                                motoId={moto.id}
                                descricao={descricao}
                                mecanicos={mecanicos}
                              />
                            )}

                            {podeAlterar && podeLogistica.has(papel) && moto.disponibilidade !== 'vendida' && (
                              moto.transferenciaPendente
                                ? (
                                  <span
                                    title={moto.transferenciaDestino ?? 'Transferência pendente'}
                                    className="h-8 w-8 flex items-center justify-center text-info cursor-default"
                                  >
                                    <ArrowLeftRight size={16} />
                                  </span>
                                )
                                : motivoParaNaoTransferir(moto.status) === null && (
                                  <LogisticaButton
                                    motoId={moto.id}
                                    descricao={descricao}
                                    lojaAtualId={moto.lojaId}
                                    lojas={lojas}
                                  />
                                )
                            )}
                          </>
                        )
                      }
                    </>
                  )
                })()}

                <Link
                  href={`/estoque/${moto.id}`}
                  prefetch={false}
                  className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'h-8 text-muted-foreground hover:text-foreground', AREA_DE_TOQUE_NO_CELULAR)}
                >
                  Ver moto
                </Link>
              </div>
            </TableCell>
          </TableRow>
        ))}
        {motos.length === 0 && (
          <TableRow>
            <TableCell colSpan={7} className="text-center text-muted-foreground py-8">
              Nenhuma moto encontrada.
            </TableCell>
          </TableRow>
        )}
      </TableBody>
    </Table>
    </NfSaidaProvider>
  )
}
