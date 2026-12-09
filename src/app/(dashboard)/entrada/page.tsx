import { getUsuarioLogado } from '@/lib/auth'
import { acessaModulo } from '@/lib/navegacao'
import { listarLojasDoGrupoAtivo, contaDoGrupoAtivo } from '@/lib/grupo'
import { apelidosDosModelos, listarApelidosDaConta, listarModelosDaConta } from '@/lib/modelos-da-conta'
import { redirect } from 'next/navigation'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { hojeBrt } from '@/lib/data-venda'
import { periodoPadrao } from '@/lib/entrada-importacoes-regras'
import { EntradaForm } from './components/entrada-form'
import { ImportacoesTab } from './components/importacoes-tab'

export default async function EntradaPage() {
  const usuario = await getUsuarioLogado()
  if (!acessaModulo(usuario, 'entrada')) redirect('/dashboard')

  const lojasOpts = await listarLojasDoGrupoAtivo(usuario)

  const conta = await contaDoGrupoAtivo(usuario)
  const [modelosCadastrados, apelidos] = await Promise.all([
    // Só as marcas da Conta: modelo da nota de marca escondida aparece como não cadastrado.
    listarModelosDaConta(conta),
    // Apelidos que as notas usam ("DRIFT" para DRIFT CAR). Ligam o chassi do
    // infCpl ao item da nota na hora de ler a ficha fiscal.
    listarApelidosDaConta(conta),
  ])

  const apelidosVisiveis = apelidosDosModelos(apelidos, modelosCadastrados)

  const modelosOpts = modelosCadastrados.map(({ id, modelo, marca }) => ({ id, modelo, marca }))

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Entrada de motos e peças</h1>
        <p className="text-muted-foreground text-sm">Registrar motos e peças recebidas pela nota fiscal</p>
      </div>
      <Tabs defaultValue="registrar">
        <TabsList>
          <TabsTrigger value="registrar">Registrar</TabsTrigger>
          <TabsTrigger value="importacoes">Importações</TabsTrigger>
        </TabsList>
        {/* keepMounted: trocar de aba não zera o que está digitado em Registrar. */}
        <TabsContent value="registrar" keepMounted>
          <EntradaForm modelos={modelosOpts} lojas={lojasOpts} apelidos={apelidosVisiveis} />
        </TabsContent>
        <TabsContent value="importacoes">
          <ImportacoesTab
            lojas={lojasOpts}
            lojaInicial={usuario.lojaId && lojasOpts.some(l => l.id === usuario.lojaId) ? usuario.lojaId : ''}
            periodoInicial={periodoPadrao(hojeBrt())}
          />
        </TabsContent>
      </Tabs>
    </div>
  )
}
