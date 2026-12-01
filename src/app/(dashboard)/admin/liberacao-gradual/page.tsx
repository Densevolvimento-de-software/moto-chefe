// Liberação gradual (#364, ADR-0022): o admin_geral vê as funções do código e liga para todos ou desliga.
import { exigirAcessoPagina } from '../components/admin-guard'
import { lerTelaDaLiberacao } from '@/lib/liberacao-gradual-leitura'
import { ROTA_LIBERACAO_GRADUAL } from '@/lib/liberacao-gradual-mudanca'
import { SEGUNDOS } from '@/lib/liberacao-gradual-tela'
import { LiberacaoGradual } from './components/liberacao-gradual'

export default async function LiberacaoGradualPage() {
  // Antes de qualquer busca (#579).
  await exigirAcessoPagina(ROTA_LIBERACAO_GRADUAL)
  const { funcoes, grupos, sobras } = await lerTelaDaLiberacao()

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Liberação gradual</h1>
        <p className="text-muted-foreground text-sm">
          Função nova que você liga primeiro para alguns grupos e depois para todos. Toque numa função para escolher quem vê.
          A mudança vale em até {SEGUNDOS} segundos.
        </p>
      </div>
      <LiberacaoGradual funcoes={funcoes} grupos={grupos} sobras={sobras} />
    </div>
  )
}
