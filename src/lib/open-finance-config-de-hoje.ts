// Open Finance por conta (#634, ADR-0028): o jeito de hoje de um grupo, lido do banco como o sync de PIX e o de Despesas o leem. Quem usa:
// a conversão do grupo (open-finance-conversao-gravacao.ts) e a trava contra o grupo ainda não convertido (open-finance-respostas.ts).
import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { grupos } from '@/lib/db/schema'
import { custoPixTaxaDoGrupo } from '@/lib/custo-pix-grupo'
import { cnpjUnicoAtivoDoGrupo } from '@/lib/grupo'
import { liberadaParaGrupo } from '@/lib/liberacao-gradual'
import { credencialMcpDoGrupoPorId } from '@/lib/mcpai-credencial'
import type { ConfigDeHoje, JeitoDeHojeDoGrupo } from '@/lib/open-finance-conversao'
import { contasLiberadasDespesa } from '@/lib/queries/despesa-contas-liberadas'

type Leitor = Pick<typeof db, 'select'>

/**
 * O jeito de hoje de um grupo SEM abrir a URL dele: a regra só precisa saber SE ele tem URL própria (`chavePropria`, já lido da coluna por quem chama),
 * nunca o valor. É o que a trava contra o grupo não convertido usa: URL de outro grupo que não abre não pode derrubar a página nem o Salvar deste.
 * Os ids do Editar grupo só valem com URL própria, como na credencial do sync. Uma consulta por vez, porque a conexão de uma transação é uma só.
 */
export async function jeitoDeHojeDoGrupo(grupo: { id: string; contaId: string; ativo: boolean; chavePropria: boolean; ids: readonly string[] }, exec: Leitor = db): Promise<JeitoDeHojeDoGrupo> {
  const cnpjUnico = await cnpjUnicoAtivoDoGrupo(grupo.contaId, grupo.id, exec)
  const linhasDespesa = await contasLiberadasDespesa(grupo.id, exec)
  // A Liberação gradual não é dado do grupo trancado: vem da memória das liberações, que lê pelo `db` de propósito (liberacao-gradual.ts).
  const despesaContaOutroCnpj = await liberadaParaGrupo('despesas_conta_outro_cnpj', grupo.id)
  return { ativo: grupo.ativo, chavePropria: grupo.chavePropria, cnpjUnico: cnpjUnico ?? '', contasPixIds: grupo.chavePropria ? grupo.ids : [], linhasDespesa, despesaContaOutroCnpj }
}

/**
 * O jeito de hoje do grupo, lido como o sync de PIX e o de Despesas o leem, para a conversão; `url` é só a PRÓPRIA (a global é de outra empresa),
 * vazia sem ela. Abre a URL cifrada (a conversão vai lê-la). Dentro de uma transação passa-se `tx`: a leitura vê o grupo trancado e não ocupa outra
 * conexão do pool.
 */
export async function configDeHoje(grupoId: string, exec: Leitor = db): Promise<{ hoje: ConfigDeHoje; url: string }> {
  const [grupo] = await exec.select({ contaId: grupos.contaId, ativo: grupos.ativo, ids: grupos.mcpaiContasPixIds }).from(grupos).where(eq(grupos.id, grupoId))
  if (!grupo) throw new Error('grupo sumiu')
  const url = (await credencialMcpDoGrupoPorId(grupoId, exec))?.url ?? ''
  const jeito = await jeitoDeHojeDoGrupo({ id: grupoId, contaId: grupo.contaId, ativo: grupo.ativo, chavePropria: url !== '', ids: grupo.ids }, exec)
  return { url, hoje: { ...jeito, custoPixTaxa: await custoPixTaxaDoGrupo(grupoId, exec) } }
}
