import { notFound, redirect } from 'next/navigation'
import { eq, sql } from 'drizzle-orm'
import { exigirAcessoPagina } from '../../../components/admin-guard'
import { db } from '@/lib/db'
import { contas, grupos, openFinanceConversoes, usuarios } from '@/lib/db/schema'
import { liberadaParaGrupo } from '@/lib/liberacao-gradual'
import { CHAVE_OPEN_FINANCE_POR_CONTA } from '@/lib/liberacao-gradual-lista'
import { listarContasDoGrupo, titularesDaLista } from '@/lib/open-finance-contas'
import { travasDoGrupo } from '@/lib/open-finance-respostas'
import { ehUuid } from '@/lib/uuid'
import { ContasDoGrupo } from './components/contas-do-grupo'
import { marcaDaConversao, resumoDaLista } from './linhas-da-lista'

async function lerGrupo(id: string) {
  if (!ehUuid(id)) return null
  const [grupo] = await db.select({
    id: grupos.id, nome: grupos.nome, contaId: grupos.contaId, rede: contas.nome,
    // A URL é senha: daqui só sai se existe, e nunca o valor.
    temUrl: sql<boolean>`coalesce(btrim(${grupos.mcpaiEndpointUrl}), '') <> ''`,
    // Só o fato. A troca da URL avisa para conferir os IDs, e só o grupo não convertido ainda os edita no Editar grupo: a tela só recebe `temIdsPix` se não convertido.
    temIdsPix: sql<boolean>`coalesce(cardinality(${grupos.mcpaiContasPixIds}), 0) > 0`,
    // O marcador da conversão é o mesmo fato que o Salvar confere no servidor (`grupoConvertido`, open-finance-respostas.ts): sem ele, a página mostra as
    // perguntas sem aceitar resposta e o botão Converter. A chave do grupo é a chave primária do marcador, então a junção não multiplica linha. O autor
    // vem nulo quando o usuário foi apagado depois (a coluna é `on delete set null`).
    convertidoEm: openFinanceConversoes.convertidoEm,
    convertidoPor: usuarios.nome,
  }).from(grupos).innerJoin(contas, eq(contas.id, grupos.contaId))
    .leftJoin(openFinanceConversoes, eq(openFinanceConversoes.grupoId, grupos.id))
    .leftJoin(usuarios, eq(usuarios.id, openFinanceConversoes.conferidoPor))
    .where(eq(grupos.id, id)).limit(1)
  return grupo ?? null
}

export default async function OpenFinanceDoGrupoPage({ params }: { params: Promise<{ id: string }> }) {
  // Rota do PAI: o menu não tem item por id. Antes de qualquer consulta (review.md, #579). O papel é conferido de novo aqui porque a busca do
  // titular cruza Redes: o dado de outra Conta não pode depender só de o item Grupos continuar `soAdminGeral` na tabela do menu.
  const usuario = await exigirAcessoPagina('/admin/grupos')
  if (usuario.papel !== 'admin_geral') redirect('/dashboard')
  const { id } = await params
  const grupo = await lerGrupo(id)
  // Id que não é id, id inexistente e chave desligada respondem igual. A chave é a do grupo da página, não a do grupo ativo do menu (ADR-0022).
  if (!grupo || !(await liberadaParaGrupo(CHAVE_OPEN_FINANCE_POR_CONTA, grupo.id))) notFound()

  // Sem URL a lista guardada fica escondida (a URL foi removida no Editar grupo): nem a lê.
  const guardadas = grupo.temUrl ? await listarContasDoGrupo(grupo.contaId, grupo.id) : []
  // As travas de outro grupo leem nome de grupo e de Rede de outras Contas: só chegam aqui depois do papel admin_geral conferido, no topo da página.
  const [conhecidos, travas] = await Promise.all([
    titularesDaLista(grupo.contaId, guardadas.map(c => c.titularDocumento)),
    travasDoGrupo(grupo.contaId, grupo.id, guardadas.map(c => c.id)),
  ])
  const { linhas, presentes, ultimaLeitura } = resumoDaLista(guardadas, conhecidos, travas)

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Open Finance: {grupo.nome}</h1>
        <p className="text-muted-foreground text-sm">{grupo.rede} · uma URL para o grupo inteiro</p>
      </div>
      <ContasDoGrupo grupoId={grupo.id} temUrl={grupo.temUrl} temIdsPix={grupo.temIdsPix && grupo.convertidoEm === null} convertido={grupo.convertidoEm !== null} marcaDaConversao={grupo.convertidoEm && marcaDaConversao(grupo.convertidoEm, grupo.convertidoPor)} linhas={linhas} presentes={presentes} ultimaLeitura={ultimaLeitura} />
    </div>
  )
}
