import { useEffect, useState } from 'react'
import { horaBrt } from '@/lib/data-venda'
import { podeConsultar } from '@/lib/sefaz/nsu'

/**
 * A janela de 1 hora de um CNPJ na tela. `liberadoNoServidor` é o estado INICIAL: o 1º render tem que bater com o HTML do servidor,
 * e um `new Date()` do cliente daria outro rótulo (erro de hidratação). O relógio do cliente só entra no efeito, que libera o botão
 * sozinho na hora. `fechar` é para depois de uma leitura que gastou a janela, com sucesso ou não; a recusada antes dela não fecha nada.
 */
export function useJanelaSefaz(proximaConsultaEmIso: string | null, liberadoNoServidor: boolean) {
  const [liberado, setLiberado] = useState(liberadoNoServidor)

  // A janela é do servidor: props novas (a leitura de outra pessoa, ou a desta tela) trazem a janela de agora e valem mais que o estado
  // daqui. Props iguais não passam por aqui, e o botão que o relógio liberou segue liberado.
  useEffect(() => { setLiberado(liberadoNoServidor) }, [proximaConsultaEmIso, liberadoNoServidor])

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
