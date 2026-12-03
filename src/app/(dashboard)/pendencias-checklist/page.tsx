import { notFound } from 'next/navigation'
import { getUsuarioLogado } from '@/lib/auth'
import { contaDoGrupoAtivo, listarLojaIdsDoGrupoAtivo } from '@/lib/grupo'
import { CHAVE_PENDENCIAS_CHECKLIST } from '@/lib/liberacao-gradual-lista'
import { exigirLiberacaoPagina } from '@/lib/liberacao-gradual-uso'
import { podeAcessarComLiberacao } from '@/lib/navegacao-servidor'
import { lojaIdsDoEscopo, veEGrupoInteiro } from '@/lib/escopo-lojas'
import { metricasDasPendencias } from '@/lib/pendencias-checklist'
import { listarPendenciasChecklist } from '@/lib/queries/pendencias-checklist'
import { PendenciasTela } from './components/pendencias-tela'

const ROTA = '/pendencias-checklist'

// Sem liberação ou sem papel é "não encontrado", não redirect: a tela não revela que existe.
export default async function PendenciasChecklistPage() {
  const usuario = await getUsuarioLogado()
  await exigirLiberacaoPagina(usuario, CHAVE_PENDENCIAS_CHECKLIST)
  if (!(await podeAcessarComLiberacao(usuario, ROTA))) notFound()
  const lojasDoGrupo = veEGrupoInteiro(usuario.papel) ? await listarLojaIdsDoGrupoAtivo(usuario) : []
  const pendencias = await listarPendenciasChecklist(await contaDoGrupoAtivo(usuario), lojaIdsDoEscopo(usuario, lojasDoGrupo))
  return <PendenciasTela metricas={metricasDasPendencias(pendencias)} pendencias={pendencias} />
}
