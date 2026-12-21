'use client'

import { useState } from 'react'
import { CheckCircle2, Copy, Loader2 } from 'lucide-react'
import { plural } from '@/lib/texto'
import { estadoDaSelecao, marcarVarias } from '@/lib/selecao'
import { Button } from '@/components/ui/button'
import { DialogoPassoAPasso, useEnvioDoLote } from '@/components/dialogo-passo-a-passo'
import type { PreviaDaCopia } from '@/lib/copiar-precos-loja'
import { copiarPrecosAction, previaCopiaPrecosAction } from '../actions'

type Loja = { id: string; nome: string }

const PASSOS = ['Escolher', 'Conferir']
const SEM_RESPOSTA = 'Sem resposta do servidor. Confira os preços das lojas antes de tentar de novo.'
const lojas = (n: number) => plural(n, 'loja', 'lojas')
const aviso = (texto: string | null) => texto && <p role="alert" className="border-l-2 border-l-destructive pl-3 text-sm text-destructive">{texto}</p>

/** Botão "Copiar para outras lojas" e o diálogo (#932). `destinos` são as lojas do seletor sem a de origem; o servidor confere tudo de novo. */
export function CopiarPrecos({ origem, destinos }: { origem: Loja; destinos: Loja[] }) {
  const [aberto, setAberto] = useState(false)
  // Diálogo novo a cada abertura: as lojas marcadas e o "pronto" de antes não voltam. A chave não muda com o revalidatePath da action.
  const [vez, setVez] = useState(0)
  return (
    <>
      <Button variant="outline" onClick={() => { setVez(v => v + 1); setAberto(true) }} className="gap-1.5"><Copy size={16} /> Copiar para outras lojas</Button>
      <CopiarPrecosDialog key={vez} aberto={aberto} onFechar={() => setAberto(false)} origem={origem} destinos={destinos} />
    </>
  )
}

/** 1 Escolher as lojas, 2 Conferir o que muda em cada uma, e o "pronto". Começa sem loja marcada: a cópia sobrescreve. */
export function CopiarPrecosDialog({ aberto, onFechar, origem, destinos }: { aberto: boolean; onFechar: () => void; origem: Loja; destinos: Loja[] }) {
  const [passo, setPasso] = useState(0)
  const [marcadas, setMarcadas] = useState<ReadonlySet<string>>(new Set())
  // As lojas que a prévia mostrou: a cópia leva estas, não a escolha de agora.
  const [conferidas, setConferidas] = useState<string[]>([])
  const conferencia = useEnvioDoLote<PreviaDaCopia>(SEM_RESPOSTA)
  const copia = useEnvioDoLote<PreviaDaCopia>(SEM_RESPOSTA)
  const ids = destinos.map(l => l.id)
  const n = marcadas.size
  const conferir = () => {
    const dessas = [...marcadas]
    return conferencia.enviar(() => previaCopiaPrecosAction(origem.id, dessas), () => { setConferidas(dessas); setPasso(1) })
  }
  const copiar = () => copia.enviar(() => copiarPrecosAction(origem.id, conferidas))
  const irPara = (p: number) => { conferencia.setErro(null); copia.setErro(null); setPasso(p) }
  const alternar = (quais: string[], marcar: boolean) => setMarcadas(antes => marcarVarias(antes, quais, marcar))

  const feito = copia.feito
  if (feito) {
    const total = feito.lojas.reduce((soma, l) => soma + l.mudam, 0)
    return (
      <DialogoPassoAPasso aberto={aberto} onFechar={onFechar} titulo="Copiar preços para outras lojas" passos={PASSOS} atual={null} enviando={false}
        rodape={<Button variant="outline" onClick={onFechar} className="h-12 w-full text-base">Fechar</Button>}>
        <div role="status" className="flex flex-col items-center gap-2 py-8 text-center">
          <CheckCircle2 className="size-10 text-primary-text" />
          <p className="text-base font-semibold">{plural(total, 'preço copiado', 'preços copiados')}</p>
          <p className="text-sm text-muted-foreground">{feito.lojas.map(l => `${l.nome}: ${l.mudam}`).join(' · ')}</p>
          <p className="text-xs text-muted-foreground">Ficou registrado no log.</p>
        </div>
      </DialogoPassoAPasso>
    )
  }

  const previa = conferencia.feito
  const total = previa?.lojas.reduce((soma, l) => soma + l.mudam, 0) ?? 0
  const rodapes = [
    <>
      <Button onClick={conferir} disabled={n === 0 || conferencia.enviando} className="h-12 w-full text-base">
        {conferencia.enviando ? <><Loader2 className="size-4 animate-spin" />Conferindo...</> : n === 0 ? 'Conferir' : `Conferir ${lojas(n)}`}
      </Button>
      <Button variant="ghost" onClick={onFechar} className="h-10 w-full text-muted-foreground">Cancelar</Button>
    </>,
    <>
      <Button onClick={copiar} disabled={copia.enviando || total === 0} className="h-12 w-full text-base">
        {copia.enviando ? <><Loader2 className="size-4 animate-spin" />Copiando...</> : `Copiar para ${lojas(conferidas.length)}`}
      </Button>
      <Button variant="ghost" onClick={() => irPara(0)} disabled={copia.enviando} className="h-10 w-full text-muted-foreground">Voltar e mudar as lojas</Button>
      <Button variant="ghost" onClick={onFechar} disabled={copia.enviando} className="h-10 w-full text-muted-foreground">Cancelar</Button>
    </>,
  ]

  return (
    <DialogoPassoAPasso aberto={aberto} onFechar={onFechar} titulo="Copiar preços para outras lojas" passos={PASSOS} atual={passo} enviando={copia.enviando}
      descricao={n > 0 ? `De ${origem.nome} para ${lojas(passo === 1 ? conferidas.length : n)}` : `De ${origem.nome}`} rodape={rodapes[passo]}>
      {passo === 0 && (
        <>
          <p className="rounded-md bg-info/10 px-3 py-2 text-sm text-info">
            Os preços de <b>{origem.nome}</b> vão para as lojas que você marcar. Só os modelos que as duas lojas já têm. Taxas não mudam.
          </p>
          <ul className="divide-y divide-border rounded-md border border-border">
            <li className="bg-muted">
              <label className="flex min-h-12 items-center gap-3 px-3 text-sm font-medium">
                <input type="checkbox" className="size-4 accent-primary" checked={estadoDaSelecao(ids, marcadas) === 'todas'} disabled={conferencia.enviando} onChange={e => alternar(ids, e.target.checked)} aria-label={`Marcar todas (${ids.length})`} />
                Marcar todas ({ids.length})
              </label>
            </li>
            {destinos.map(l => (
              <li key={l.id}>
                <label className="flex min-h-12 items-center gap-3 px-3 text-sm">
                  <input type="checkbox" className="size-4 accent-primary" checked={marcadas.has(l.id)} disabled={conferencia.enviando} onChange={e => alternar([l.id], e.target.checked)} aria-label={l.nome} />
                  {l.nome}
                </label>
              </li>
            ))}
          </ul>
          {aviso(conferencia.erro)}
        </>
      )}
      {passo === 1 && previa && (
        <>
          <p><b>{plural(total, 'preço muda', 'preços mudam')}</b> em {lojas(previa.lojas.length)}.</p>
          <ul className="divide-y divide-border rounded-md border border-border">
            {previa.lojas.map(l => (
              <li key={l.lojaId} className="space-y-1.5 p-3">
                <p className="font-semibold">{l.nome}</p>
                <div className="flex flex-wrap gap-1.5 text-xs">
                  <span className="rounded-full bg-success/10 px-2 py-0.5 font-semibold text-success">{plural(l.mudam, 'muda', 'mudam')}</span>
                  {l.iguais > 0 && <span className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground">{plural(l.iguais, 'já igual', 'já iguais')}</span>}
                  {l.fora.length > 0 && <span className="rounded-full bg-warning/10 px-2 py-0.5 font-semibold text-warning">{plural(l.fora.length, 'fica de fora', 'ficam de fora')}</span>}
                  {l.ficamInativos > 0 && <span className="rounded-full bg-warning/10 px-2 py-0.5 text-warning">{plural(l.ficamInativos, 'fica inativo', 'ficam inativos')}</span>}
                </div>
                {l.fora.length > 0 && <p className="text-xs text-warning">Só {previa.origem} tem: {l.fora.join(', ')}. Não é criado em {l.nome}.</p>}
              </li>
            ))}
          </ul>
          <div className="border-l-2 border-l-primary pl-3 text-sm">
            <p className="font-medium">Ao copiar</p>
            <ul className="mt-1.5 list-disc space-y-1 pl-5">
              <li>Valor mínimo, custo, valor em 12x, ativo e foto ficam iguais aos de {previa.origem}.</li>
              <li>Modelo que só a loja de destino tem fica como está.</li>
              {previa.repetidosNaOrigem.length > 0 && <li>Com nome repetido em {previa.origem}, não é copiado: {previa.repetidosNaOrigem.join(', ')}.</li>}
              <li>Não tem desfazer: para voltar, edite o preço na loja.</li>
              <li>Fica no log com seu nome e a data.</li>
            </ul>
          </div>
          {total === 0 && <p className="text-sm text-muted-foreground">Nenhum preço muda nas lojas marcadas.</p>}
          {aviso(copia.erro)}
        </>
      )}
    </DialogoPassoAPasso>
  )
}
