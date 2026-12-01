import { redirect } from 'next/navigation'
import { getUsuarioLogado } from '@/lib/auth'
import { exigirLiberacaoPagina } from '@/lib/liberacao-gradual-uso'
import { podeAcessarComLiberacao } from '@/lib/navegacao-servidor'
import { BotaoTeste } from './components/botao-teste'

// Página provisória da Liberação gradual (#363): sai quando a primeira função real entrar. Primeira
// linha útil: desligada é "não encontrado" para todo papel; depois, papel sem permissão volta ao Dashboard.
export default async function LiberacaoTestePage() {
  const usuario = await getUsuarioLogado()
  await exigirLiberacaoPagina(usuario, 'liberacao_de_teste')
  if (!(await podeAcessarComLiberacao(usuario, '/liberacao-teste'))) redirect('/dashboard')

  return (
    <div className="space-y-4 max-w-xl">
      <h1 className="text-xl font-bold">Liberação de teste</h1>
      <p className="text-muted-foreground text-sm">
        Página de teste da Liberação gradual. Só aparece com a liberação ligada para o seu grupo.
      </p>
      <BotaoTeste />
    </div>
  )
}
