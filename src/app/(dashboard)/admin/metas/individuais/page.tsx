// Metas individuais do mês (#443), em Gestão > Metas. A guarda vem antes de qualquer busca (#579): sem papel
// que define, ou com a opção do grupo desligada, a página volta ao painel.
import { redirect } from 'next/navigation'
import { getUsuarioLogado } from '@/lib/auth'
import { getGrupoAtivo } from '@/lib/grupo'
import { podeAcessarComLiberacao } from '@/lib/navegacao-servidor'
import { hojeEmBrasilia } from '@/lib/meta-vendas'
import { ROTA_DEFINIR_METAS_INDIVIDUAIS } from '@/lib/metas-individuais'
import { linhasDoMesDoGrupo } from '@/lib/metas-individuais-banco'
import { MetasIndividuaisForm } from './components/metas-individuais-form'

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']

export default async function MetasIndividuaisPage() {
  const usuario = await getUsuarioLogado()
  if (!(await podeAcessarComLiberacao(usuario, ROTA_DEFINIR_METAS_INDIVIDUAIS))) redirect('/dashboard')

  const grupo = await getGrupoAtivo(usuario)
  const { ano, mes } = hojeEmBrasilia()
  const linhas = await linhasDoMesDoGrupo(grupo.id, ano, mes)

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Metas individuais</h1>
        <p className="text-muted-foreground text-sm">
          {MESES[mes - 1]} de {ano}. Meta em R$ de venda líquida por vendedor. Meta vazia ou zero tira o vendedor do
          acompanhamento do mês.
        </p>
      </div>
      <MetasIndividuaisForm ano={ano} mes={mes} linhas={linhas} />
    </div>
  )
}
