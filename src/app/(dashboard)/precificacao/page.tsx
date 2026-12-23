import { db } from '@/lib/db'
import { precificacaoLoja, motos, lojas, modelos as modelosTable } from '@/lib/db/schema'
import { catalogoDePrecificacao, chaveNome } from '@/lib/precificacao-modelos'
import { getUsuarioLogado } from '@/lib/auth'
import { usuarioPodeAcessar } from '@/lib/navegacao-servidor'
import { getGrupoAtivo } from '@/lib/grupo'
import { custoPixTaxaDoGrupo } from '@/lib/custo-pix-grupo'
import { grupoNoFluxoPorConta } from '@/lib/open-finance-sync-por-conta'
import { lojaDaTelaDeTaxas, taxasDaLoja } from '@/lib/taxas-da-loja'
import { veOGrupoInteiro } from '@/lib/lojas-do-escopo'
import { CHAVE_COPIAR_PRECOS_LOJAS } from '@/lib/liberacao-gradual-lista'
import { liberadaNaSessao } from '@/lib/liberacao-gradual-uso'
import { SeletorDeLoja } from '@/components/seletor-de-loja'
import { asc, eq, and, ne, sql } from 'drizzle-orm'
import { PrecificacaoClient } from './components/precificacao-client'
import { redirect } from 'next/navigation'
import { motoNaoArquivada } from '@/lib/queries/showroom'
import { TIPO_CD } from '@/lib/loja-cd'

export default async function PrecificacaoPage({ searchParams }: { searchParams?: Promise<{ loja?: string }> } = {}) {
  const usuario = await getUsuarioLogado()
  if (!usuarioPodeAcessar(usuario, '/precificacao')) redirect('/dashboard')

  const grupo = await getGrupoAtivo(usuario)
  // As taxas e o padrão do Simulador são da loja escolhida (#882); o `?loja=` forjado cai na primeira por nome.
  const { lojas: lojasDoSeletor, lojaId: lojaEscolhida } = await lojaDaTelaDeTaxas(usuario, grupo.id, (await searchParams)?.loja)

  const loja = lojasDoSeletor.find(l => l.id === lojaEscolhida)
  if (!loja) {
    return (
      <div className="space-y-2">
        <h1 className="text-2xl font-bold">Precificação</h1>
        <p className="text-sm text-muted-foreground">
          {lojasDoSeletor.length === 0
            ? 'Este grupo não tem loja ativa. Cadastre ou reative uma loja para configurar as taxas.'
            : 'Sua loja está desativada ou é um CD, que não vende. As taxas e os preços são de cada loja: peça a um administrador para trocar a sua loja no cadastro.'}
        </p>
      </div>
    )
  }
  const lojaId = loja.id
  // Quem não é admin fica com a loja do cadastro (a escolha é ignorada no servidor): o seletor só confundiria.
  const comSeletor = veOGrupoInteiro(usuario.papel) && lojasDoSeletor.length >= 2
  // Copiar preços (#932): só com o seletor e com a chave ligada para o grupo da loja dele; a action decide de novo no servidor.
  const copiarPara = (comSeletor && await liberadaNaSessao(usuario, CHAVE_COPIAR_PRECOS_LOJAS)) ? lojasDoSeletor.filter(l => l.id !== lojaId) : []

  const [taxasRow, custoPixTaxa, precos, catalogo, estoqueDisponivel, lojasEntrada] = await Promise.all([
    taxasDaLoja(lojaId),
    // No fluxo por conta o custo é de cada conta: a tela recebe `null` e o servidor recusa o campo (a mesma decisão, `grupoNoFluxoPorConta`).
    grupoNoFluxoPorConta(grupo.id).then(noFluxo => (noFluxo ? null : custoPixTaxaDoGrupo(grupo.id))),
    db.select().from(precificacaoLoja).where(eq(precificacaoLoja.lojaId, lojaId)).orderBy(asc(precificacaoLoja.nome)),
    // O estoque contado é o da loja escolhida: "sem preço" é por loja, e moto de outra loja não tem o que precificar aqui.
    catalogoDePrecificacao(grupo.contaId, [lojaId]),
    db
      .select({ nome: modelosTable.modelo, qtd: sql<number>`count(*)::int` })
      .from(motos)
      .innerJoin(modelosTable, eq(motos.modeloId, modelosTable.id))
      .where(and(eq(motos.disponibilidade, 'disponivel'), motoNaoArquivada(), eq(motos.lojaId, lojaId)))
      .groupBy(modelosTable.modelo),
    // Só as lojas que reservam (ativas, sem o CD, que não reserva moto); listarLojasDoGrupoAtivo não traz a porcentagem.
    db
      .select({ id: lojas.id, nome: lojas.nome, pct: lojas.entradaMinimaReservaPct })
      .from(lojas)
      .where(and(eq(lojas.grupoId, grupo.id), eq(lojas.ativa, true), ne(lojas.tipo, TIPO_CD)))
      .orderBy(asc(lojas.nome)),
  ])

  const estoquePorNome = Object.fromEntries(
    estoqueDisponivel.map(e => [chaveNome(e.nome), e.qtd])
  )
  const precoPorNome = new Map(precos.map(p => [chaveNome(p.nome), p]))

  // A lista é o catálogo da Conta (o de /admin/modelos, sem os ocultos), com
  // ou sem preço. Quem ainda não tem preço vem com
  // valorMinimo null e é isso que o cliente mostra como "Sem preço".
  const doCatalogo = catalogo.map(m => {
    const p = precoPorNome.get(chaveNome(m.modelo))
    return {
      id: p?.id ?? `modelo:${m.id}`,
      precId: p?.id ?? null,
      doCatalogo: true,
      nome: m.modelo,
      marca: m.marca as string | null,
      valorMinimo: p?.valorMinimo ?? null,
      custo: p?.custo ?? null,
      valor12x: p?.valor12x ?? null,
      ativo: p?.ativo ?? false,
      estoqueDisponivel: m.estoqueDisponivel,
    }
  })

  // Preços de nomes que não existem (mais) no catálogo — criados direto aqui
  // antes de o módulo Modelos ser a fonte única. Continuam editáveis para não
  // sumir preço que já está valendo em venda.
  const nomesDoCatalogo = new Set(catalogo.map(m => chaveNome(m.modelo)))
  const avulsos = precos
    .filter(p => !nomesDoCatalogo.has(chaveNome(p.nome)))
    .map(p => ({
      id: p.id,
      precId: p.id,
      doCatalogo: false,
      nome: p.nome,
      marca: null,
      valorMinimo: p.valorMinimo,
      custo: p.custo,
      valor12x: p.valor12x,
      ativo: p.ativo,
      estoqueDisponivel: estoquePorNome[chaveNome(p.nome)] ?? 0,
    }))

  const modelos = [...doCatalogo, ...avulsos].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))

  const taxas = taxasRow ?? {
    taxasCartao: {} as Record<string, number>,
    taxasDebito: {} as Record<string, number>,
    taxasLink: {} as Record<string, number>,
    taxasFinanciamento: {} as Record<string, number>,
    freteValorKm: '3.00',
    freteKmGratis: 40,
    freteValorFixo: '0.00',
    imposto: '0.06',
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Precificação</h1>
        <p className="text-muted-foreground text-sm">
          Configure as taxas de cada loja e os valores mínimos por modelo
        </p>
      </div>
      {comSeletor && <SeletorDeLoja rotulo="Loja" lojas={lojasDoSeletor} lojaAtual={lojaId} className="sm:h-9" />}
      <PrecificacaoClient
        key={lojaId}
        lojaId={loja.id}
        lojaNome={loja.nome}
        taxas={{
          taxasCartao: (taxas.taxasCartao ?? {}) as Record<string, number>,
          taxasDebito: (taxas.taxasDebito ?? {}) as Record<string, number>,
          taxasLink: (taxas.taxasLink ?? {}) as Record<string, number>,
          taxasFinanciamento: (taxas.taxasFinanciamento ?? {}) as Record<string, number>,
          freteValorKm: taxas.freteValorKm ?? '3.00',
          freteKmGratis: taxas.freteKmGratis ?? 40,
          freteValorFixo: taxas.freteValorFixo ?? '0.00',
          imposto: taxas.imposto ?? '0.06',
          custoPixTaxa: custoPixTaxa === null ? null : String(custoPixTaxa),
        }}
        modelos={modelos}
        padraoSimulador={taxasRow?.padraoSimulador ?? 'taxas'}
        lojasEntradaMinima={lojasEntrada}
        copiarPara={copiarPara}
      />
    </div>
  )
}
