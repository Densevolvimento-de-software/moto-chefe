import { AdminGuard, exigirAcessoPagina } from '../components/admin-guard'
import { ListaCnpjs } from './components/lista-cnpjs'
import { getUsuarioLogado } from '@/lib/auth'
import { linhasPorCnpj, type GrupoDaTela } from '@/lib/notagateway/notas-fiscais-tela'
import { podeGravarCredencialNg } from '@/lib/notagateway/credencial'
import { clienteSupabaseAdmin } from '@/lib/supabase/admin'
import { linksDasLogos } from '@/lib/logo-danfe'

/**
 * Link assinado de 1 hora da miniatura da logo de cada CNPJ: a cópia dele ou, só com vínculo inequívoco, a por grupo. O link nasce quando a
 * página é desenhada e a imagem só é pedida quando o painel abre: com a página aberta além da validade, a miniatura aparece quebrada até recarregar.
 */
async function linksDaLogo(grupos: GrupoDaTela[]) {
  const links = await linksDasLogos(grupos.flatMap(g => g.cnpjs), async caminhos => {
    const { data, error } = await clienteSupabaseAdmin().storage.from('logos-danfe').createSignedUrls(caminhos, 3600)
    // Só o nome do erro: o caminho leva o id do CNPJ. A tela segue como está: sem miniatura.
    if (error) console.error('[notas-fiscais] links das logos falharam:', error.name)
    return data ?? []
  })
  return Object.fromEntries(links)
}

/**
 * Configuração fiscal para a emissão de NF-e própria.
 *
 * Uma linha por CNPJ (#628): cada CNPJ tem contabilidade separada, e o MOVA vai ser vendido para outros
 * lojistas, cada um com a sua credencial, o seu certificado e a regra que o contador dele definir. O que cada
 * CNPJ grava fica no painel dele.
 */
export default async function NotasFiscaisPage() {
  await exigirAcessoPagina('/admin/notas-fiscais')
  const usuario = await getUsuarioLogado()
  // Só os grupos que o usuário vê: o sócio não enxerga nem mexe na configuração fiscal de outro CNPJ.
  const grupos = await linhasPorCnpj(usuario)
  const links = await linksDaLogo(grupos)

  return (
    <AdminGuard href="/admin/notas-fiscais">
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold">Notas Fiscais</h1>
          <p className="text-muted-foreground text-sm">
            Uma linha por CNPJ. Configurar abre o certificado, a credencial, a tributação e o logo daquele CNPJ.
          </p>
        </div>
        <ListaCnpjs grupos={grupos} links={links} mostrarRede={usuario.papel === 'admin_geral'} podeEditarCredencial={podeGravarCredencialNg(usuario.papel)} />
      </div>
    </AdminGuard>
  )
}
