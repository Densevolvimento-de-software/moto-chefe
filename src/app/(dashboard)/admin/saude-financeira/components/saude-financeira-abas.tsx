'use client'

import { useState, type ReactNode } from 'react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ABAS, abaDaUrl, type AbaId } from '@/lib/saude-financeira/abas'

/**
 * Casca das abas: cada uma chega pronta da página (servidor) e fica montada, então trocar de aba não vai ao servidor nem apaga o que foi
 * digitado nela. A aba ativa vai para o `?aba=` da URL (sem entrada no histórico) para o link ser compartilhável; a página lê o mesmo
 * parâmetro para a aba inicial. `conteudos` tem uma chave por aba de `ABAS`: aba nova sem conteúdo não compila.
 */
export function SaudeFinanceiraAbas({ abaInicial, conteudos }: { abaInicial: AbaId; conteudos: Record<AbaId, ReactNode> }) {
  const [aba, setAba] = useState(abaInicial)
  function trocar(valor: unknown) {
    const id = abaDaUrl(valor)
    setAba(id)
    const busca = new URLSearchParams(window.location.search)
    busca.set('aba', id)
    window.history.replaceState(null, '', `?${busca}`)
  }
  return (
    <Tabs value={aba} onValueChange={trocar} className="gap-6">
      <TabsList variant="line" className="w-full justify-start overflow-x-auto border-b group-data-horizontal/tabs:h-11">
        {ABAS.map(a => <TabsTrigger key={a.id} value={a.id} className="flex-none px-3.5">{a.rotulo}</TabsTrigger>)}
      </TabsList>
      {ABAS.map(a => <TabsContent key={a.id} value={a.id} keepMounted className="space-y-6">{conteudos[a.id]}</TabsContent>)}
    </Tabs>
  )
}
