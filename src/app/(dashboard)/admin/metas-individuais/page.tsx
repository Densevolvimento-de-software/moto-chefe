// Metas e comissão (#441, #511): a opção de metas, a forma da comissão e o simulador de cada grupo, só para o
// admin_geral. A guarda vem antes de qualquer busca (#579). O mês da troca sai de hoje em Brasília, no servidor.
import { exigirAcessoPagina } from '../components/admin-guard'
import { hojeBrt, mesBrt } from '@/lib/data-venda'
import { mesDaVigencia } from '@/lib/comissao-forma'
import { opcoesDaTela } from '@/lib/comissao-forma-tela'
import { ROTA_METAS_INDIVIDUAIS, TITULO_METAS_E_COMISSAO } from '@/lib/metas-individuais-opcao'
import { listarGruposComMetasIndividuais } from '@/lib/metas-individuais-opcao-banco'
import { MetasIndividuaisOpcao } from './components/metas-individuais-opcao'

export default async function MetasIndividuaisPage() {
  await exigirAcessoPagina(ROTA_METAS_INDIVIDUAIS)
  const agora = new Date()
  const hoje = hojeBrt(agora)
  const grupos = await listarGruposComMetasIndividuais()

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">{TITULO_METAS_E_COMISSAO}</h1>
        <p className="text-muted-foreground text-sm">
          Ligar ou desligar as metas pede confirmação e vale na hora para os vendedores do grupo.
          A forma da comissão vale a partir do mês seguinte.
        </p>
      </div>
      <MetasIndividuaisOpcao grupos={opcoesDaTela(grupos, mesBrt(agora))} mesDaVigencia={mesDaVigencia(hoje)} />
      <p className="text-muted-foreground text-sm">
        Ao desligar: as metas cadastradas ficam guardadas, e o card some do painel dos vendedores do grupo.
      </p>
      <p className="text-muted-foreground text-sm">
        Simulador de ganhos desligado: o simulador e o card Premiação OTE somem do painel dos vendedores do grupo.
      </p>
    </div>
  )
}
