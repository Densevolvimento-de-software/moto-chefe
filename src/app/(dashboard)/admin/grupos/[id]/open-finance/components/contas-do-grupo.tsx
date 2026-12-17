'use client'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useAcaoDemorada } from '@/hooks/use-acao-demorada'
import type { ResultadoLeituraOpenFinance } from '@/lib/open-finance-contas'
import type { LinhaDaTela } from '../linhas-da-lista'
import { UrlDoGrupo } from './url-do-grupo'

type Props = { grupoId: string; temUrl: boolean; temIdsPix: boolean; linhas: LinhaDaTela[]; presentes: number; ultimaLeitura: string | null }

// A conta que sumiu segue na lista, riscada, com o dia da primeira falta.
const Conta = ({ l }: { l: LinhaDaTela }) => l.sumiuEm
  ? <><s className="font-normal">{l.rotulo}</s><small className="text-muted-foreground block text-xs">não veio na URL desde {l.sumiuEm}</small></>
  : <>{l.rotulo}</>
const Titular = ({ l }: { l: LinhaDaTela }) => (
  <>{l.titular}{l.titularDetalhe && <small className="text-muted-foreground block text-xs">{l.titularDetalhe}</small>}</>
)

// A leitura no mcp.ai leva de segundos a mais de 1 min, então roda aqui, depois de a lista guardada já ter aparecido (como o PIX, #126).
export function ContasDoGrupo({ grupoId, temUrl, temIdsPix, linhas, presentes, ultimaLeitura }: Props) {
  const router = useRouter()
  // Um hook só para a leitura e para a troca da URL: `pendente` trava os dois botões, porque os dois mexem na mesma lista.
  const { pendente, disparar } = useAcaoDemorada<ResultadoLeituraOpenFinance>('/api/admin/open-finance')
  const [alerta, setAlerta] = useState<string | null>(null)
  const [lendo, setLendo] = useState(false)
  const leuAoAbrir = useRef(false)

  async function ler() {
    setAlerta(null)
    setLendo(true)
    const r = await disparar({ grupoId })
    setLendo(false)
    // O hook não olha o status HTTP: a falha da leitura chega em `dados.ok`, a recusa da rota (sessão, papel, chave) em `r.erro`.
    if (!r.ok) setAlerta(r.erro)
    else if (!r.dados.ok) setAlerta(r.dados.erro)
    else if (r.dados.situacao === 'sem_contas') setAlerta(r.dados.aviso)
    // Lida, descartada (outra leitura mais nova já gravou) ou sem URL: a lista guardada que o refresh traz é a que vale.
    router.refresh()
  }

  useEffect(() => {
    if (temUrl && !leuAoAbrir.current) {
      leuAoAbrir.current = true
      ler()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <>
      <UrlDoGrupo grupoId={grupoId} temUrl={temUrl} temIdsPix={temIdsPix} ocupado={pendente} enviar={disparar} aoGravar={() => setAlerta(null)} />
      <section aria-labelledby="titulo-lista" className="bg-card space-y-3 rounded-lg border p-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="titulo-lista" className="text-base font-semibold">Contas do grupo{temUrl && ` (${presentes})`}</h2>
            {temUrl && ultimaLeitura && <p className="text-muted-foreground text-sm">Última leitura: {ultimaLeitura}</p>}
          </div>
          {temUrl && (
            <div className="flex items-center gap-2">
              <span role="status" className="text-muted-foreground text-sm">{lendo && 'Lendo as contas...'}</span>
              <Button type="button" variant="outline" size="sm" className="max-md:h-11" disabled={pendente} onClick={ler}>Ler de novo</Button>
            </div>
          )}
        </div>
        <p role="alert" className="text-destructive text-sm empty:hidden">{alerta}</p>
        {!temUrl
          ? <p className="text-muted-foreground text-sm">Este grupo ainda não tem URL. Cole a URL acima para ver as contas.</p>
          : (
            <>
              <ul className="space-y-3 lg:hidden">
                {linhas.map(l => (
                  <li key={l.id} className={`space-y-2 rounded-lg border p-3 ${l.sumiuEm ? 'bg-muted/60' : 'bg-card'}`}>
                    <div className="font-semibold"><Conta l={l} /></div>
                    <span className="text-muted-foreground block text-xs">Titular</span>
                    <div className="text-sm"><Titular l={l} /></div>
                  </li>
                ))}
              </ul>
              <div className="hidden lg:block">
                <Table>
                  <TableHeader><TableRow><TableHead>Conta</TableHead><TableHead>Titular</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {linhas.map(l => (
                      <TableRow key={l.id} className={l.sumiuEm ? 'bg-muted/60' : undefined}>
                        <TableCell className="font-semibold"><Conta l={l} /></TableCell>
                        <TableCell><Titular l={l} /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </>
          )}
      </section>
    </>
  )
}
