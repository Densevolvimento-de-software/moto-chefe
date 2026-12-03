'use client'
// Tela de definir metas individuais (#443): uma linha por vendedor do grupo; Salvar envia o mês inteiro de uma vez.
// O valor sai do campo sem o "R$" e vai ao servidor só se der para ler; vazio ou zero apaga a meta do mês.
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatarNumeroBR, parseNumeroBR } from '@/lib/numero-br'
import { fmtBRL } from '@/lib/preco-minimo'
import { MENSAGEM_META_INVALIDA, type LinhaDaMeta } from '@/lib/metas-individuais'
import { salvarMetasIndividuaisDoMesAction } from '../../metas-individuais-actions'

type Leitura = { ok: true; valor: number | null } | { ok: false }

const paraCampo = (valor: number | null) => (valor === null ? '' : `R$ ${formatarNumeroBR(valor)}`)

function lerCampo(texto: string): Leitura {
  const semPrefixo = texto.replace(/^\s*R\$/, '').trim()
  if (semPrefixo === '') return { ok: true, valor: null }
  const valor = parseNumeroBR(semPrefixo)
  return valor === null || valor < 0 ? { ok: false } : { ok: true, valor }
}

const valoresIniciais = (linhas: LinhaDaMeta[]) =>
  Object.fromEntries(linhas.map(l => [l.usuarioId, paraCampo(l.meta)]))

export function MetasIndividuaisForm({ ano, mes, linhas }: { ano: number; mes: number; linhas: LinhaDaMeta[] }) {
  const router = useRouter()
  const [valores, setValores] = useState(() => valoresIniciais(linhas))
  const [erro, setErro] = useState<string | null>(null)
  const [salvo, setSalvo] = useState(false)
  const [salvando, salvar] = useTransition()

  const algumIlegivel = linhas.some(l => !lerCampo(valores[l.usuarioId] ?? '').ok)

  function enviar() {
    if (algumIlegivel) return
    const envio = linhas.map(l => {
      const leitura = lerCampo(valores[l.usuarioId] ?? '')
      return { usuarioId: l.usuarioId, valor: leitura.ok ? leitura.valor : null }
    })
    setErro(null)
    setSalvo(false)
    salvar(async () => {
      const resposta = await salvarMetasIndividuaisDoMesAction(ano, mes, envio)
      if (resposta.ok) {
        setSalvo(true)
        router.refresh()
      } else {
        setErro(resposta.erro)
      }
    })
  }

  function cancelar() {
    setValores(valoresIniciais(linhas))
    setErro(null)
    setSalvo(false)
  }

  if (linhas.length === 0) {
    return (
      <p className="text-sm text-muted-foreground py-6 text-center bg-card border rounded-lg">
        Nenhum vendedor ativo neste grupo.
      </p>
    )
  }

  return (
    <div className="space-y-4">
      <div className="bg-card border rounded-lg overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-muted border-b">
            <tr>
              <th className="text-left px-4 py-2 text-xs font-medium text-muted-foreground">Vendedor</th>
              <th className="text-right px-4 py-2 text-xs font-medium text-muted-foreground w-52">Meta do mês (R$)</th>
              <th className="text-right px-4 py-2 text-xs font-medium text-muted-foreground">Já vendeu (líquido)</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {linhas.map(l => {
              const leitura = lerCampo(valores[l.usuarioId] ?? '')
              return (
                <tr key={l.usuarioId} className="hover:bg-muted">
                  <td className="px-4 py-2">{l.nome}</td>
                  <td className="px-4 py-2">
                    <Input
                      aria-label={`Meta de ${l.nome}`}
                      value={valores[l.usuarioId] ?? ''}
                      onChange={e => {
                        setSalvo(false)
                        setValores(v => ({ ...v, [l.usuarioId]: e.target.value }))
                      }}
                      placeholder="sem meta"
                      inputMode="decimal"
                      disabled={salvando}
                      className={`text-right ${leitura.ok ? '' : 'border-destructive/50'}`}
                    />
                    {!leitura.ok && (
                      <p role="alert" className="mt-1 text-right text-xs text-destructive">{MENSAGEM_META_INVALIDA}</p>
                    )}
                  </td>
                  <td className="px-4 py-2 text-right text-muted-foreground">{fmtBRL(l.vendido)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-3">
        {erro && <span role="alert" className="text-xs text-destructive">{erro}</span>}
        {salvo && <span role="status" className="text-xs text-muted-foreground">Metas salvas</span>}
        <Button variant="outline" onClick={cancelar} disabled={salvando}>Cancelar</Button>
        <Button onClick={enviar} disabled={salvando || algumIlegivel}>
          {salvando ? 'Salvando…' : 'Salvar metas'}
        </Button>
      </div>
    </div>
  )
}
