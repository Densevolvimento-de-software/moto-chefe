// Open Finance por conta (#634, ADR-0028): o jeito de hoje de um grupo, lido do banco como o sync de PIX e o de Despesas o leem. Quem usa:
// a conversão do grupo (open-finance-conversao-gravacao.ts) e a trava contra o grupo ainda não convertido (open-finance-respostas.ts).
import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { grupos } from '@/lib/db/schema'
import { custoPixTaxaDoGrupo } from '@/lib/custo-pix-grupo'
import { cnpjUnicoAtivoDoGrupo } from '@/lib/grupo'
import { liberadaParaGrupo } from '@/lib/liberacao-gradual'
import { credencialMcpDoGrupoPorId } from '@/lib/mcpai-credencial'
import type { ConfigDeHoje } from '@/lib/open-finance-conversao'
import { contasLiberadasDespesa } from '@/lib/queries/despesa-contas-liberadas'

/**
 * O jeito de hoje do grupo, lido como o sync de PIX e o de Despesas o leem; `url` é só a PRÓPRIA (a global é de outra empresa), vazia sem ela.
 * Dentro de uma transação passa-se `tx`: a leitura vê o grupo trancado e não ocupa outra conexão do pool. Uma consulta por vez, porque a
 * conexão da transação é uma só.
 */
export async function configDeHoje(grupoId: string, exec: Pick<typeof db, 'select'> = db): Promise<{ hoje: ConfigDeHoje; url: string }> {
  const [grupo] = await exec.select({ contaId: grupos.contaId, ativo: grupos.ativo, ids: grupos.mcpaiContasPixIds }).from(grupos).where(eq(grupos.id, grupoId))
  if (!grupo) throw new Error('grupo sumiu')
  const url = (await credencialMcpDoGrupoPorId(grupoId, exec))?.url ?? ''
  const cnpjUnico = await cnpjUnicoAtivoDoGrupo(grupo.contaId, grupoId, exec)
  const linhasDespesa = await contasLiberadasDespesa(grupoId, exec)
  // A Liberação gradual não é dado do grupo trancado: vem da memória das liberações, que lê pelo `db` de propósito (liberacao-gradual.ts).
  const despesaContaOutroCnpj = await liberadaParaGrupo('despesas_conta_outro_cnpj', grupoId)
  const custoPixTaxa = await custoPixTaxaDoGrupo(grupoId, exec)
  // Os ids do Editar grupo só valem com URL própria, como na credencial do sync.
  return { url, hoje: { ativo: grupo.ativo, chavePropria: url !== '', cnpjUnico: cnpjUnico ?? '', contasPixIds: url ? grupo.ids : [], linhasDespesa, despesaContaOutroCnpj, custoPixTaxa } }
}
