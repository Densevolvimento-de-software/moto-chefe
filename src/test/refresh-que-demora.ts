// Um `router.refresh()` que demora, como o do Next: o roteador abre a própria transição e a atualização suspende até `terminar()`. O roteador do
// teste é um mock, então a espera tem de vir daqui; o que a tela faz com ela (travar até o fim) é o que o teste confere. A tela também chama o
// refresh em outros momentos (ao abrir, depois da leitura), por isso a espera só vale depois de `ligar()`.
import { mock } from 'node:test'
import { startTransition, type ComponentType } from 'react'

/** O `router.refresh` do teste, um `mock.fn()`. */
type Refresh = ReturnType<typeof mock.fn>

export function refreshQueDemora(refresh: Refresh) {
  let ligado = false
  let liberar = () => {}
  let pedir: (espera: Promise<void>) => void = () => {}
  // React entra por import dinâmico: os globais do JSDOM (montarDom) têm de existir antes.
  const envolver = async <P extends object>(Tela: ComponentType<P>): Promise<ComponentType<P>> => {
    const { createElement, Suspense, use, useEffect, useState } = await import('react')
    const Espera = ({ espera }: { espera: Promise<void> | null }) => { if (espera) use(espera); return null }
    return function Raiz(props: P) {
      const [espera, setEspera] = useState<Promise<void> | null>(null)
      useEffect(() => { pedir = setEspera }, [])
      return createElement(Suspense, { fallback: null }, createElement(Espera, { espera }), createElement(Tela as ComponentType<object>, props))
    }
  }
  refresh.mock.mockImplementation(() => {
    if (!ligado) return
    const espera = new Promise<void>(ok => { liberar = ok })
    startTransition(() => pedir(espera))
  })
  return { envolver, ligar: () => { ligado = true }, terminar: () => { ligado = false; liberar() } }
}
