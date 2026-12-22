'use client'
import { Fragment, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatarCpfCnpj } from '@/lib/documento'
import type { GrupoDaTela, LinhaCnpj } from '@/lib/notagateway/notas-fiscais-tela'
import {
  detalheDasFaltas, lojasDoCnpj, razaoDoCnpj, resumoDaLogo, resumoDaNg, resumoDaRegra, resumoDoA1, resumoDoGrupo, SEM_NUMERACAO, seloDaLinha, textoDasFaltas,
  type Resumo, type Tom,
} from './resumo-cnpj'
import { PainelCnpj } from './painel-cnpj'

const COR_DO_PONTO: Record<Tom, string> = { verde: 'bg-success', ambar: 'bg-warning', cinza: 'bg-input' }

/** Ponto de 3 tons (certo, falta, sem nada) com o texto ao lado: a cor nunca fala sozinha. */
function Ponto({ tom, texto }: Resumo) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap text-sm ${tom === 'cinza' ? 'text-muted-foreground' : ''}`}>
      <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${COR_DO_PONTO[tom]}`} />{texto}
    </span>
  )
}

function Selo({ faltas }: { faltas: readonly string[] }) {
  const { pronto, texto } = seloDaLinha(faltas)
  return (
    <Badge className={pronto ? 'bg-success/15 text-success' : 'bg-warning/15 text-warning'}>
      {texto}
      {!pronto && <span className="sr-only">. Falta: {textoDasFaltas(faltas)}</span>}
    </Badge>
  )
}

function CabecalhoDoGrupo({ g, mostrarRede }: { g: GrupoDaTela; mostrarRede: boolean }) {
  return (
    <>
      <strong className="font-semibold text-foreground">{g.grupoNome}</strong>{' '}
      <span className="text-muted-foreground">{[mostrarRede ? g.contaNome : null, resumoDoGrupo(g.cnpjs)].filter(Boolean).join(' · ')}</span>
    </>
  )
}

/** Razão social e lojas do CNPJ, embaixo do número: o mesmo bloco na tabela e no cartão. */
function DetalheDoCnpj({ c }: { c: LinhaCnpj }) {
  return (
    <>
      {razaoDoCnpj(c) && <span className="block text-sm break-words text-muted-foreground">{razaoDoCnpj(c)}</span>}
      <span className="block text-xs break-words text-muted-foreground">{lojasDoCnpj(c)}</span>
    </>
  )
}

function CartaoDoCnpj({ c, onAbrir }: { c: LinhaCnpj; onAbrir: () => void }) {
  const campos: [string, Resumo][] = [
    ['Certificado A1', resumoDoA1(c.a1)], ['Nota Gateway', resumoDaNg(c.ng)], ['Regra fiscal', resumoDaRegra(c)], ['Logo', resumoDaLogo(c.logoEnviadaEm)],
  ]
  return (
    <button type="button" onClick={onAbrir} className="block w-full border-t p-3 text-left first:border-t-0 hover:bg-muted/50 md:p-4">
      <span className="flex items-center justify-between gap-2">
        <span className="min-w-0 font-semibold whitespace-nowrap">{formatarCpfCnpj(c.cnpj)}</span>
        <span className="flex shrink-0 items-center gap-1.5">
          <Selo faltas={c.faltas} />
          <ChevronRight size={16} aria-hidden className="text-muted-foreground" />
        </span>
      </span>
      <DetalheDoCnpj c={c} />
      <span className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2.5 md:grid-cols-4">
        {campos.map(([rotulo, resumo]) => (
          <span key={rotulo} className="flex min-w-0 flex-col gap-0.5">
            <span className="text-xs text-muted-foreground">{rotulo}</span>
            <Ponto {...resumo} />
          </span>
        ))}
      </span>
    </button>
  )
}

/**
 * Uma linha por CNPJ dos grupos que o usuário vê (#628), com o selo "pronto para emitir" que a emissão confere.
 * Tabela a partir de 1280 px, cartões abaixo. "Configurar" abre o painel do CNPJ, com o que ele grava.
 */
export function ListaCnpjs({ grupos, links, mostrarRede, podeEditarCredencial }: { grupos: GrupoDaTela[]; links: Record<string, string>; mostrarRede: boolean; podeEditarCredencial: boolean }) {
  // O painel guarda o id, não a linha: o que ele mostra é sempre o da lista que o servidor mandou por último.
  const [painel, setPainel] = useState<{ aberto: boolean; cnpjGrupoId: string | null }>({ aberto: false, cnpjGrupoId: null })
  const abrir = (cnpjGrupoId: string) => setPainel({ aberto: true, cnpjGrupoId })
  // Só o topo do painel conta a numeração, que vem da leitura da Nota Gateway que o painel faz; o selo da lista segue o das faltas da emissão.
  const [faltaNumeracao, setFaltaNumeracao] = useState(false)
  const alvo = grupos.flatMap(grupo => grupo.cnpjs.map(cnpj => ({ grupo, cnpj }))).find(x => x.cnpj.cnpjGrupoId === painel.cnpjGrupoId)
  if (grupos.length === 0) return null
  const faltasDoTopo = [...(alvo?.cnpj.faltas ?? []), ...(faltaNumeracao ? [SEM_NUMERACAO] : [])]

  return (
    <section className="space-y-5">
      <div className="hidden overflow-hidden rounded-xl border bg-card xl:block">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {['CNPJ', 'Certificado A1', 'Nota Gateway', 'Regra fiscal', 'Logo', 'Situação'].map(t => <TableHead key={t} className="px-3 text-muted-foreground">{t}</TableHead>)}
              <TableHead className="px-3"><span className="sr-only">Configurar</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {grupos.map(g => (
              <Fragment key={g.grupoId}>
                <TableRow className="bg-muted/50 hover:bg-muted/50">
                  <TableCell colSpan={7} className="px-3 py-2 text-sm"><CabecalhoDoGrupo g={g} mostrarRede={mostrarRede} /></TableCell>
                </TableRow>
                {g.cnpjs.map(c => (
                  <TableRow key={c.cnpjGrupoId}>
                    <TableCell className="max-w-72 px-3 py-3 whitespace-normal">
                      <span className="block font-semibold whitespace-nowrap">{formatarCpfCnpj(c.cnpj)}</span>
                      <DetalheDoCnpj c={c} />
                    </TableCell>
                    <TableCell className="px-3"><Ponto {...resumoDoA1(c.a1)} /></TableCell>
                    <TableCell className="px-3"><Ponto {...resumoDaNg(c.ng)} /></TableCell>
                    <TableCell className="px-3"><Ponto {...resumoDaRegra(c)} /></TableCell>
                    <TableCell className="px-3"><Ponto {...resumoDaLogo(c.logoEnviadaEm)} /></TableCell>
                    <TableCell className="px-3"><Selo faltas={c.faltas} /></TableCell>
                    <TableCell className="px-3 text-right">
                      <Button variant="outline" size="sm" aria-label={`Configurar ${formatarCpfCnpj(c.cnpj)}`} onClick={() => abrir(c.cnpjGrupoId)}>Configurar</Button>
                    </TableCell>
                  </TableRow>
                ))}
              </Fragment>
            ))}
          </TableBody>
        </Table>
      </div>

      <div className="space-y-5 xl:hidden">
        {grupos.map(g => (
          <div key={g.grupoId}>
            <h3 className="mb-2 text-sm"><CabecalhoDoGrupo g={g} mostrarRede={mostrarRede} /></h3>
            {g.cnpjs.length > 0 && (
              <div className="overflow-hidden rounded-xl border bg-card">
                {g.cnpjs.map(c => <CartaoDoCnpj key={c.cnpjGrupoId} c={c} onAbrir={() => abrir(c.cnpjGrupoId)} />)}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Painel do CNPJ: 576 px à direita no computador e a tela inteira no celular. O `key` recomeça o corpo a cada CNPJ: nada do anterior fica. */}
      <Sheet open={painel.aberto && !!alvo} onOpenChange={aberto => { if (!aberto) setPainel(p => ({ ...p, aberto: false })) }}>
        {alvo && (
          <SheetContent side="right" showCloseButton={false} className="gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
            <SheetHeader className="flex-row items-start justify-between gap-3 border-b p-4">
              <div className="min-w-0 space-y-1">
                <SheetDescription className="text-xs">{[alvo.grupo.grupoNome, mostrarRede ? alvo.grupo.contaNome : null].filter(Boolean).join(' · ')}</SheetDescription>
                <SheetTitle className="text-base leading-snug break-words">
                  {[formatarCpfCnpj(alvo.cnpj.cnpj), razaoDoCnpj(alvo.cnpj)].filter(Boolean).join(' · ')}
                </SheetTitle>
                <p className="text-xs text-muted-foreground">{lojasDoCnpj(alvo.cnpj)}</p>
                <div className="pt-1"><Selo faltas={faltasDoTopo} /></div>
                {faltasDoTopo.length > 0 && <p className="text-sm text-warning">{detalheDasFaltas(alvo.cnpj, faltasDoTopo)}</p>}
              </div>
              <SheetClose render={<Button variant="outline" size="sm" />}>Fechar</SheetClose>
            </SheetHeader>
            <PainelCnpj key={alvo.cnpj.cnpjGrupoId} grupoId={alvo.grupo.grupoId} c={alvo.cnpj} logoUrl={links[alvo.cnpj.cnpjGrupoId] ?? null} podeEditarCredencial={podeEditarCredencial} onFaltaNumeracao={setFaltaNumeracao} />
          </SheetContent>
        )}
      </Sheet>
    </section>
  )
}
