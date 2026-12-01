'use client'

// Gravação de grupo na folha (#364, B2): cada grupo tem o seu pedido. Enquanto grava mostra o valor pedido com
// "Salvando"; ao dar certo, o valor fica até a página trazer o estado novo e o "Salvo" some sozinho; se falha,
// o valor volta ao que estava e o erro fica junto do grupo. Um grupo gravando não trava os outros: o servidor
// grava uma função de cada vez.
import { useEffect, useRef, useState } from 'react'
import { fraseDaFalha, type FuncaoDaTela } from '@/lib/liberacao-gradual-tela'
import { semChave, soEnviando, type Pedido } from '@/lib/pedidos-otimistas'
import { alternarGrupoAction } from '../actions'

export const MS_DO_SALVO = 3000

type Erro = { valor: boolean; texto: string }

export const chaveDoGrupo = (funcao: string, grupoId: string) => `${funcao}:${grupoId}`

// `aoComecar`: roda quando uma gravação de grupo começa (a tela limpa a mensagem da função, que deixaria de valer).
export function useGravacaoDeGrupos(funcoes: FuncaoDaTela[], aoComecar?: () => void) {
  const [pedidos, setPedidos] = useState<Record<string, Pedido>>({})
  const [salvos, setSalvos] = useState<Record<string, true>>({})
  const [erros, setErros] = useState<Record<string, Erro>>({})
  const relogios = useRef(new Set<ReturnType<typeof setTimeout>>())

  // A página nova chegou: o valor pedido que já deu certo cede ao que veio do servidor.
  useEffect(() => { setPedidos(soEnviando) }, [funcoes])
  useEffect(() => { const r = relogios.current; return () => r.forEach(clearTimeout) }, [])

  async function alternar(funcao: string, grupoId: string, valor: boolean) {
    const k = chaveDoGrupo(funcao, grupoId)
    if (pedidos[k]?.enviando) return
    aoComecar?.()
    setErros(e => semChave(e, k)); setSalvos(s => semChave(s, k))
    setPedidos(p => ({ ...p, [k]: { valor, enviando: true } }))
    let motivo: string | undefined
    let deuCerto = false
    try {
      const r = await alternarGrupoAction({ chave: funcao, grupoId, ligado: valor })
      deuCerto = r.ok
      if (!r.ok) motivo = r.erro
    } catch {
      deuCerto = false
    }
    if (deuCerto) {
      setPedidos(p => ({ ...p, [k]: { valor, enviando: false } }))
      setSalvos(s => ({ ...s, [k]: true }))
      const relogio = setTimeout(() => { relogios.current.delete(relogio); setSalvos(s => semChave(s, k)) }, MS_DO_SALVO)
      relogios.current.add(relogio)
    } else {
      setPedidos(p => semChave(p, k))
      setErros(e => ({ ...e, [k]: { valor, texto: fraseDaFalha(motivo) } }))
    }
  }

  const gravando = (funcao: string) => Object.entries(pedidos).some(([k, p]) => p.enviando && k.startsWith(`${funcao}:`))
  // Grupos da função que estão gravando ou com o "Salvo" na tela: a lista os mantém visíveis mesmo fora do filtro.
  const emFoco = (funcao: string): Set<string> => new Set(
    [...Object.keys(pedidos), ...Object.keys(salvos)].filter(k => k.startsWith(`${funcao}:`)).map(k => k.slice(funcao.length + 1)))
  return { pedidos, salvos, erros, alternar, gravando, emFoco }
}
