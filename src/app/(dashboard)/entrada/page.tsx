import { getUsuarioLogado } from '@/lib/auth'
import { acessaModulo } from '@/lib/navegacao'
import { listarLojasDoGrupoAtivo, contaDoGrupoAtivo, cnpjsDoGrupo, grupoAtivoDaRequisicao } from '@/lib/grupo'
import { apelidosDosModelos, listarApelidosDaConta, listarModelosDaConta } from '@/lib/modelos-da-conta'
import { redirect } from 'next/navigation'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { hojeBrt } from '@/lib/data-venda'
import { podeEditarLapis } from '../pecas/papeis'
import { periodoPadrao } from '@/lib/entrada-importacoes-regras'
import { EntradaForm } from './components/entrada-form'
import { ImportacoesTab } from './components/importacoes-tab'

export default async function EntradaPage() {
  const usuario = await getUsuarioLogado()
  if (!acessaModulo(usuario, 'entrada')) redirect('/dashboard')

  const lojasOpts = await listarLojasDoGrupoAtivo(usuario, { comCd: true })

  const conta = await contaDoGrupoAtivo(usuario)
  // Cache da requisição: o mesmo objeto que contaDoGrupoAtivo acabou de ler, sem consulta nova.
  const grupo = await grupoAtivoDaRequisicao(usuario)
  const [modelosCadastrados, apelidos, cnpjsDoGrupoAtivo] = await Promise.all([
    // Só as marcas da Conta: modelo da nota de marca escondida aparece como não cadastrado.
    listarModelosDaConta(conta),
    // Apelidos que as notas usam ("DRIFT" para DRIFT CAR). Ligam o chassi do
    // infCpl ao item da nota na hora de ler a ficha fiscal.
    listarApelidosDaConta(conta),
    // Todos os CNPJs do grupo, sem filtro de ativo: a tela decide pela mesma lista que o servidor (#630).
    cnpjsDoGrupo(conta, grupo.id),
  ])

  const apelidosVisiveis = apelidosDosModelos(apelidos, modelosCadastrados)

  const modelosOpts = modelosCadastrados.map(({ id, modelo, marca }) => ({ id, modelo, marca }))
  // cnpjsDoGrupo não tem ORDER BY: sem ordenar aqui, a ordem das opções muda entre uma carga e outra.
  const cnpjsOrdenados = [...cnpjsDoGrupoAtivo].sort((a, b) =>
    (a.razaoSocial ?? '').localeCompare(b.razaoSocial ?? '', 'pt-BR') || a.cnpj.localeCompare(b.cnpj))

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
          <EntradaForm
            modelos={modelosOpts}
            lojas={lojasOpts}
            cnpjs={cnpjsOrdenados.map(({ id, cnpj, razaoSocial }) => ({ id, cnpj, razaoSocial }))}
            apelidos={apelidosVisiveis}
            podeMudarPreco={podeEditarLapis(usuario.papel)}
          />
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
