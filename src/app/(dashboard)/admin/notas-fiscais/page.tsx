import { AdminGuard, exigirAcessoPagina } from '../components/admin-guard'
import { db } from '@/lib/db'
import { notagatewayConfig, regrasFiscaisSaida, certificadosDigitais, motos, motosFiscal, lojas } from '@/lib/db/schema'
import { eq, sql, and, isNull } from 'drizzle-orm'
import { NotasFiscaisClient } from './components/painel-cnpj'
import { ListaCnpjs } from './components/lista-cnpjs'
import { getUsuarioLogado } from '@/lib/auth'
import { listarGruposVisiveis } from '@/lib/grupo'
import { credencialParaTela } from '@/lib/notagateway/credencial-tela'
import { linhasPorCnpj, regraParaTela, type GrupoDaTela } from '@/lib/notagateway/notas-fiscais-tela'
import { podeGravarCredencialNg } from '@/lib/notagateway/credencial'
import { clienteSupabaseAdmin } from '@/lib/supabase/admin'
import { linksDasLogos } from '@/lib/logo-danfe'
import { LogoDanfeCard } from './components/logo-danfe-card'
import { motoNaoArquivada } from '@/lib/queries/showroom'

/** Link assinado de 10 min da miniatura da logo de cada CNPJ: a cópia dele ou, só com vínculo inequívoco, a por grupo. */
async function linksDaLogo(grupos: GrupoDaTela[]) {
  const links = await linksDasLogos(grupos.flatMap(g => g.cnpjs), async caminhos => {
    const { data, error } = await clienteSupabaseAdmin().storage.from('logos-danfe').createSignedUrls(caminhos, 600)
    // Só o nome do erro: o caminho leva o id do CNPJ. A tela segue como está: sem miniatura.
    if (error) console.error('[notas-fiscais] links das logos falharam:', error.name)
    return data ?? []
  })
  return Object.fromEntries(links)
}

/**
 * Configuração fiscal para a emissão de NF-e própria.
 *
 * No topo, uma linha por CNPJ (#628): cada CNPJ tem contabilidade separada, e o MOVA vai ser vendido para outros
 * lojistas, cada um com a sua credencial, o seu certificado e a regra que o contador dele definir. Os cartões
 * abaixo ainda são por grupo, até o painel de cada CNPJ ocupar o lugar deles.
 */
export default async function NotasFiscaisPage() {
  await exigirAcessoPagina('/admin/notas-fiscais')
  const usuario = await getUsuarioLogado()
  const [todosGrupos, configs, regras, certificados, prontidao, { cnpjs, links }] = await Promise.all([
    // Só os grupos que o usuário vê: o sócio não enxerga nem mexe na configuração fiscal de outro CNPJ.
    listarGruposVisiveis(usuario),
    db.select().from(notagatewayConfig),
    db.select().from(regrasFiscaisSaida),
    db
      .select({
        grupoId: certificadosDigitais.grupoId,
        titular: certificadosDigitais.titular,
        cnpj: certificadosDigitais.cnpj,
        validoAte: certificadosDigitais.validoAte,
        uf: certificadosDigitais.uf,
      })
      .from(certificadosDigitais),
    // Quantas motos em estoque já têm ficha fiscal — é o que diz se o grupo
    // consegue emitir hoje ou vai esbarrar em conferência manual.
    db
      .select({
        grupoId: lojas.grupoId,
        emEstoque: sql<number>`count(*)::int`,
        comFicha: sql<number>`count(${motosFiscal.motoId})::int`,
      })
      .from(motos)
      .innerJoin(lojas, eq(lojas.id, motos.lojaId))
      .leftJoin(motosFiscal, eq(motosFiscal.motoId, motos.id))
      .where(and(eq(motos.disponibilidade, 'disponivel'), motoNaoArquivada()))
      .groupBy(lojas.grupoId),
    linhasPorCnpj(usuario).then(async cnpjs => ({ cnpjs, links: await linksDaLogo(cnpjs) })),
  ])

  const porGrupo = new Map(configs.map(c => [c.grupoId, c]))
  const regraPorGrupo = new Map(regras.map(r => [r.grupoId, r]))
  const certPorGrupo = new Map(certificados.map(c => [c.grupoId, c]))
  const prontoPorGrupo = new Map(prontidao.map(p => [p.grupoId, p]))

  const linhas = todosGrupos.map(g => {
    const cfg = porGrupo.get(g.id)
    const regra = regraPorGrupo.get(g.id)
    const cert = certPorGrupo.get(g.id)
    const pr = prontoPorGrupo.get(g.id)
    return {
      grupoId: g.id,
      grupoNome: g.nome,
      credencial: cfg ? credencialParaTela(cfg) : null,
      regra: regra ? regraParaTela(regra) : null,
      certificado: cert
        ? {
            titular: cert.titular,
            cnpj: cert.cnpj,
            uf: cert.uf,
            validoAte: cert.validoAte.toISOString(),
          }
        : null,
      estoque: { total: pr?.emEstoque ?? 0, comFicha: pr?.comFicha ?? 0 },
    }
  })

  return (
    <AdminGuard href="/admin/notas-fiscais">
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold">Notas Fiscais</h1>
          <p className="text-muted-foreground text-sm">
            Uma linha por CNPJ. Configurar abre o certificado, a credencial, a tributação e o logo daquele CNPJ.
          </p>
        </div>
        <ListaCnpjs grupos={cnpjs} mostrarRede={usuario.papel === 'admin_geral'} podeEditarCredencial={podeGravarCredencialNg(usuario.papel)} />
        <NotasFiscaisClient grupos={linhas} podeEditarCredencial={podeGravarCredencialNg(usuario.papel)} />
        <LogoDanfeCard grupos={cnpjs} links={links} />
      </div>
    </AdminGuard>
  )
}
