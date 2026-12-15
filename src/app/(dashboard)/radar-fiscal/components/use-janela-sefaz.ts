import { useEffect, useState } from 'react'
import { horaBrt } from '@/lib/data-venda'
import { podeConsultar } from '@/lib/sefaz/nsu'

/**
 * A janela de 1 hora de um CNPJ na tela. `liberadoNoServidor` é o estado INICIAL: o 1º render tem que bater com o HTML do servidor,
 * e um `new Date()` do cliente daria outro rótulo (erro de hidratação). O relógio do cliente só entra no efeito, que libera o botão
 * sozinho na hora. `fechar` é para depois de uma leitura: a que dá certo fecha a janela, e a recusada também.
 */
export function useJanelaSefaz(proximaConsultaEmIso: string | null, liberadoNoServidor: boolean) {
  const [liberado, setLiberado] = useState(liberadoNoServidor)

  useEffect(() => {
    if (liberado) return
    const proximaConsultaEm = proximaConsultaEmIso ? new Date(proximaConsultaEmIso) : null
    const id = setInterval(() => {
      if (podeConsultar({ proximaConsultaEm }, new Date())) setLiberado(true)
    }, 15_000)
    return () => clearInterval(id)
  }, [liberado, proximaConsultaEmIso])

  return { liberado, fechar: () => setLiberado(false), liberaAs: proximaConsultaEmIso ? horaBrt(proximaConsultaEmIso) : null }
}
