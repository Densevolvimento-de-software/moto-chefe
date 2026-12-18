'use client'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import type { ResultadoDaConversaoNoGrupo } from '@/lib/open-finance-conversao-gravacao'
import { FRASE_NAO_CONVERTIDO } from '@/lib/open-finance-por-conta'
import type { ResultadoAction } from '@/lib/resultado-action'
import { fraseDaRecusaDaRota, fraseDoResultado, type FraseDoResultado } from '../frases-da-conversao'

type Props = {
  grupoId: string
  convertido: boolean
  /** A leitura ou a troca da URL está rodando: as duas mexem na mesma lista, então a conversão espera. */
  lendo: boolean
  /** A conversão está rodando (o hook é de quem chama, que trava também "Ler de novo" e a URL). */
  convertendo: boolean
  enviar: (corpo: { grupoId: string }) => Promise<ResultadoAction<ResultadoDaConversaoNoGrupo>>
}

const AJUDA = 'Copia para as respostas das contas o jeito de hoje do PIX e das Despesas. Só grava se ficar igual.'

// A conversão é uma vez só por grupo: o quadro fica no lugar da frase que a exige, acima da lista, e o resultado aparece perto do botão. O servidor
// decide tudo (papel, Liberação, regra e gravação); a tela só mostra o que ele devolveu e não deixa clicar de novo enquanto a conversão ou a página nova não termina.
export function ConversaoDoGrupo({ grupoId, convertido, lendo, convertendo, enviar }: Props) {
  const router = useRouter()
  // Um estado só para o resultado: sucesso e erro nunca aparecem juntos, e o novo pedido apaga o de antes.
  const [resultado, setResultado] = useState<FraseDoResultado | null>(null)
  // O refresh entra numa transição: `atualizando` fica ligado até a página nova chegar, e só então o botão volta (como o Salvar de cada conta).
  const [atualizando, comecarAtualizacao] = useTransition()

  async function converter() {
    setResultado(null)
    const r = await enviar({ grupoId })
    setResultado(r.ok ? fraseDoResultado(r.dados) : fraseDaRecusaDaRota(r.erro))
    // Convertida, descartada ou já convertida: a página nova tem a lista e o estado do grupo. Nas outras recusas nada mudou, e recarregar é só conferir.
    comecarAtualizacao(() => { router.refresh() })
  }

  const sucesso = resultado?.tipo === 'sucesso' ? resultado.frase : null
  const erro = resultado?.tipo === 'erro' ? resultado : null
  // Convertido o grupo, o quadro some e a frase de sucesso fica: sem esperar a página nova, para o botão não voltar a aparecer no meio.
  const mostrarQuadro = !convertido && sucesso === null

  return (
    <>
      <p role="status" className="border-success/35 bg-primary-soft text-success rounded-lg border px-3 py-2.5 text-sm font-medium empty:hidden">{sucesso}</p>
      {mostrarQuadro && (
        <div role="group" aria-labelledby="titulo-conversao" className="bg-muted/55 space-y-2 rounded-lg border p-3">
          <p id="titulo-conversao" className="text-sm font-semibold">{FRASE_NAO_CONVERTIDO}</p>
          <p className="text-muted-foreground text-xs">{AJUDA}</p>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" className="h-10 px-4 max-sm:h-11 max-sm:w-full" disabled={lendo || convertendo || atualizando} onClick={converter}>Converter</Button>
            <span role="status" className="text-muted-foreground text-sm">{convertendo && 'Convertendo... pode levar até 1 min e meio.'}</span>
          </div>
          <div role="alert" className="text-destructive text-sm empty:hidden">
            {erro && (
              <>
                <p>{erro.frase}</p>
                {erro.itens.length > 0 && <ul className="mt-1 list-disc space-y-1 pl-[18px]">{erro.itens.map(i => <li key={i}>{i}</li>)}</ul>}
              </>
            )}
          </div>
        </div>
      )}
    </>
  )
}
