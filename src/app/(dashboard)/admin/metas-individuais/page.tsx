// Metas individuais (#441): a opção de cada grupo, só para o admin_geral. A guarda vem antes de qualquer busca (#579).
import { exigirAcessoPagina } from '../components/admin-guard'
import { ROTA_METAS_INDIVIDUAIS } from '@/lib/metas-individuais-opcao'
import { listarGruposComMetasIndividuais } from '@/lib/metas-individuais-opcao-banco'
import { MetasIndividuaisOpcao } from './components/metas-individuais-opcao'

export default async function MetasIndividuaisPage() {
  await exigirAcessoPagina(ROTA_METAS_INDIVIDUAIS)
  const grupos = await listarGruposComMetasIndividuais()

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Metas individuais</h1>
        <p className="text-muted-foreground text-sm">
          Ligar ou desligar pede confirmação e vale na hora para os vendedores do grupo.
        </p>
      </div>
      <MetasIndividuaisOpcao grupos={grupos} />
      <p className="text-muted-foreground text-sm">
        Ao desligar: as metas cadastradas ficam guardadas, e o card some do painel dos vendedores do grupo.
      </p>
    </div>
  )
}
