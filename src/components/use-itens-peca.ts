'use client'
import { useState } from 'react'
import { novaLinha, type ItemLinha } from '@/lib/itens-peca'

/** Estado das linhas de item de peça (venda e orçamento). As contas da linha moram em `@/lib/itens-peca`. */
export function useItensPeca() {
  const [itens, setItens] = useState<ItemLinha[]>(() => [novaLinha()])

  return {
    itens,
    /** Troca a lista inteira (ex.: carregar uma venda para edição). */
    substituir: setItens,
    adicionar: () => setItens(prev => [...prev, novaLinha()]),
    atualizar: (id: string, campo: keyof ItemLinha, valor: string) =>
      setItens(prev => prev.map(i => i.id !== id ? i : { ...i, [campo]: valor })),
    // Trocar a peça zera o preço ajustado: senão o valor da anterior gruda na nova.
    escolherPeca: (id: string, pecaId: string | null) =>
      setItens(prev => prev.map(i => i.id !== id ? i : { ...i, pecaId: pecaId ?? '', valor: '' })),
    remover: (id: string) => setItens(prev => prev.filter(i => i.id !== id)),
    limpar: () => setItens([novaLinha()]),
  }
}
