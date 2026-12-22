import { db } from '@/lib/db'
import { precificacaoLoja } from '@/lib/db/schema'
import { getUsuarioLogado } from '@/lib/auth'
import { usuarioPodeAcessar } from '@/lib/navegacao-servidor'
import { getGrupoAtivo } from '@/lib/grupo'
import { pixDoSimulador } from '@/lib/custo-pix'
import { custosDoPixDoGrupo } from '@/lib/custo-pix-da-conta'
import { SEM_TAXAS, lojaDaTelaDeTaxas, taxasDaLoja, taxasDeVenda } from '@/lib/taxas-da-loja'
import { asc, eq, and } from 'drizzle-orm'
import { SeletorDeLoja } from '@/components/seletor-de-loja'
import { SimuladorClient } from './components/simulador-client'
import { SimuladorAvista12x } from './components/simulador-avista-12x'
import { usaValor12x } from '@/lib/simulador-padrao'
import { redirect } from 'next/navigation'

const ADMINS = ['admin_geral', 'admin_socio']

export default async function SimuladorPage({ searchParams }: { searchParams?: Promise<{ loja?: string }> } = {}) {
  const usuario = await getUsuarioLogado()
  if (!usuarioPodeAcessar(usuario, '/simulador')) redirect('/dashboard')

  const grupo = await getGrupoAtivo(usuario)
  const isAdmin = ADMINS.includes(usuario.papel)
  // Taxas, padrão e frete são da loja (#882): o admin escolhe pelo ?loja=; os demais papéis ficam com a loja do cadastro.
  const { lojas, lojaId } = await lojaDaTelaDeTaxas(usuario, grupo.id, (await searchParams)?.loja)
  const lojaEscolhida = lojas.find(l => l.id === lojaId)

  const [taxasRow, modelos, custosDoPix] = await Promise.all([
    lojaId ? taxasDaLoja(lojaId) : undefined,
    // O preço também é da loja escolhida (#882).
    lojaId ? db.select().from(precificacaoLoja).where(and(eq(precificacaoLoja.lojaId, lojaId), eq(precificacaoLoja.ativo, true))).orderBy(asc(precificacaoLoja.nome)) : [],
    // O custo do PIX é do grupo, não da loja (#634): o da Precificação ou, no fluxo por conta, o das contas do PIX do grupo.
    custosDoPixDoGrupo(grupo),
  ])

  // A loja do frete é a escolhida acima (o seletor próprio do frete sai); simularFreteAction confere a loja de novo a cada cálculo.
  const lojasFrete = lojaEscolhida ? [lojaEscolhida] : []
  const taxas = { ...(taxasDeVenda(taxasRow) ?? SEM_TAXAS), custoPix: pixDoSimulador(custosDoPix) }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Simulador de Preços</h1>
        <p className="text-muted-foreground text-sm">Referência de valores e condições de pagamento</p>
      </div>
      {isAdmin && lojas.length >= 2 && lojaId && <SeletorDeLoja rotulo="Loja" lojas={lojas} lojaAtual={lojaId} className="sm:h-9" />}
      {usaValor12x(taxasRow?.padraoSimulador ?? 'taxas') ? (
        <SimuladorAvista12x
          key={lojaId}
          modelos={modelos.map(m => ({
            id: m.id,
            nome: m.nome,
            valorMinimo: m.valorMinimo,
            valor12x: m.valor12x ?? null,
            imagemUrl: m.imagemUrl ?? null,
          }))}
          lojasFrete={lojasFrete}
          isAdmin={false}
          lojaUsuarioId={lojaId}
        />
      ) : (
        <SimuladorClient
          key={lojaId}
          modelos={modelos.map(m => ({
            id: m.id,
            nome: m.nome,
            valorMinimo: m.valorMinimo,
            imagemUrl: m.imagemUrl ?? null,
          }))}
          taxas={taxas}
          lojasFrete={lojasFrete}
          isAdmin={false}
          lojaUsuarioId={lojaId}
        />
      )}
    </div>
  )
}
