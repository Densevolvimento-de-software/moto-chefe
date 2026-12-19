import { exigirAcessoPagina } from '../components/admin-guard'
import { hojeBrt } from '@/lib/data-venda'
import { lerSaudeFinanceira } from '@/lib/saude-financeira/leitura'
import { resumirSaudeFinanceira } from '@/lib/saude-financeira/resumo'
import { SaudeFinanceiraPainel } from './components/saude-financeira-painel'

// Sem try/catch de propósito: se o banco falhar, o `(dashboard)/error.tsx` mostra o erro em vez de uma tela de zeros.
export default async function SaudeFinanceiraPage() {
  await exigirAcessoPagina('/admin/saude-financeira')
  const agora = new Date()
  const hoje = hojeBrt(agora)
  const resumo = resumirSaudeFinanceira(await lerSaudeFinanceira(hoje), hoje)
  return <SaudeFinanceiraPainel resumo={resumo} lidoEm={agora} />
}
